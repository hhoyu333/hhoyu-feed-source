use std::fs;
use std::path::Path;
use napi_derive::napi;
use crate::types::*;

#[napi]
pub fn scan_dicom_folder(folder_path: String) -> napi::Result<SeriesScanResult> {
    let dir = Path::new(&folder_path);
    if !dir.exists() || !dir.is_dir() {
        return Err(napi::Error::from_reason(format!("Folder not found: {}", folder_path)));
    }
    let paths = list_dicom_files(dir)?;
    if paths.is_empty() {
        return Ok(SeriesScanResult { series: vec![], total_files: 0, total_size_bytes: 0.0, errors: vec!["No DICOM files found".into()] });
    }
    let mut errors: Vec<String> = vec![];
    let mut map: std::collections::HashMap<String, SeriesScanEntry> = std::collections::HashMap::new();
    let mut tsize: f64 = 0.0;
    for p in &paths {
        match read_meta(p) {
            Ok(m) => {
                tsize += m.size as f64;
                let e = map.entry(m.uid.clone()).or_insert_with(|| SeriesScanEntry {
                    series_instance_uid: m.uid.clone(), series_number: m.num.clone(),
                    series_description: m.desc.clone(), modality: m.modality.clone(),
                    slice_count: 0, file_paths: vec![], total_size_bytes: 0.0,
                });
                e.slice_count += 1; e.file_paths.push(m.path); e.total_size_bytes += m.size as f64;
            }
            Err(e) => errors.push(format!("{}", e)),
        }
    }
    Ok(SeriesScanResult { series: map.into_values().collect(), total_files: paths.len() as i32, total_size_bytes: tsize, errors })
}

struct Meta { path: String, size: u64, uid: String, num: String, desc: String, modality: String }

fn list_dicom_files(dir: &Path) -> napi::Result<Vec<String>> {
    let mut v = vec![];
    fn walk(p: &Path, v: &mut Vec<String>) -> std::io::Result<()> {
        if p.is_dir() {
            for e in fs::read_dir(p)? {
                let ep = e?.path();
                if ep.is_dir() { walk(&ep, v)? }
                else if ep.is_file() {
                    let x = ep.extension().and_then(|s| s.to_str()).unwrap_or("").to_lowercase();
                    if x.is_empty() || x == "dcm" || x == "ima" { v.push(ep.to_string_lossy().to_string()) }
                }
            }
        }
        Ok(())
    }
    walk(dir, &mut v).map_err(|e| napi::Error::from_reason(e.to_string()))?;
    Ok(v)
}

fn read_meta(path: &str) -> napi::Result<Meta> {
    let size = fs::metadata(path).map_err(|e| napi::Error::from_reason(e.to_string()))?.len();
    let data = fs::read(path).map_err(|e| napi::Error::from_reason(e.to_string()))?;
    let b = &data[..65536.min(data.len())];
    let off = if b.len() >= 132 && &b[128..132] == b"DICM" { 132 }
        else if b.len() >= 4 && &b[0..4] == b"DICM" { 4 }
        else { return Err(napi::Error::from_reason(format!("{}: no DICM magic", path))) };
    let mut o = off;
    let (mut uid, mut num, mut desc, mut modality) = (String::new(), String::new(), String::new(), String::new());
    while o + 8 <= b.len() {
        let grp = u16::from_le_bytes([b[o], b[o+1]]);
        let elm = u16::from_le_bytes([b[o+2], b[o+3]]);
        let vr = std::str::from_utf8(&b[o+4..o+6]).unwrap_or("??");
        o += 6;
        // SAFETY FIX (2026-06-21 audit): the outer loop only guarantees
        // `o + 8 <= b.len()` (checked before this `o` was advanced), which
        // is not enough headroom for the 4-byte length field read below.
        // Without this check, a file truncated right after an OB/OW/OF/SQ/UN
        // VR + 2 reserved bytes causes an out-of-bounds index panic.
        let len: usize = if ["OB","OW","OF","SQ","UN"].contains(&vr) { o += 2; if o + 4 > b.len() { break } u32::from_le_bytes([b[o],b[o+1],b[o+2],b[o+3]]) as usize }
            else { u16::from_le_bytes([b[o],b[o+1]]) as usize };
        o += 2;
        if len == 0 || o + len > b.len() { break }
        let v = &b[o..o+len];
        match (grp, elm) {
            (0x0020, 0x000E) => uid = String::from_utf8_lossy(v).trim().into(),
            (0x0020, 0x0011) => num = String::from_utf8_lossy(v).trim().into(),
            (0x0008, 0x103E) => desc = String::from_utf8_lossy(v).trim().into(),
            (0x0008, 0x0060) => modality = String::from_utf8_lossy(v).trim().into(),
            _ => {}
        }
        o += len;
    }
    if uid.is_empty() { return Err(napi::Error::from_reason(format!("{}: no SeriesInstanceUID", path))) }
    Ok(Meta { path: path.into(), size, uid, num, desc, modality })
}
