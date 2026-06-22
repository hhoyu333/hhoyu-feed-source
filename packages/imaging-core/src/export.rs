use napi::bindgen_prelude::*;
use napi_derive::napi;
use crate::types::*;

/// Compress raw pixel buffer to WebP/JPEG/PNG.
#[napi]
pub fn export_image(
    pixel_data: Buffer,
    width: u32,
    height: u32,
    quality: f64,
    format: String,
) -> napi::Result<ExportResult> {
    let w = width as usize;
    let h = height as usize;
    let expected = w * h;
    let q = (quality * 100.0).clamp(0.0, 100.0) as u8;

    let is_16bit = pixel_data.len() >= expected * 2;
    let pixels: Vec<u8> = if is_16bit {
        let pixel_bytes = &pixel_data[..expected.min(pixel_data.len() / 2) * 2];
        let raw: Vec<i16> = pixel_bytes.chunks_exact(2)
            .map(|c| i16::from_ne_bytes([c[0], c[1]]))
            .collect();
        let mn = raw.iter().fold(i16::MAX, |a, &v| a.min(v));
        let mx = raw.iter().fold(i16::MIN, |a, &v| a.max(v));
        let range = (mx - mn).max(1) as f64;
        raw.iter().take(expected).map(|&v| (((v - mn) as f64 / range) * 255.0).clamp(0.0, 255.0) as u8).collect()
    } else {
        pixel_data[..expected.min(pixel_data.len())].to_vec()
    };

    let img = image::GrayImage::from_raw(w as u32, h as u32, pixels)
        .ok_or_else(|| napi::Error::from_reason("failed to create image"))?;
    let dyn_img = image::DynamicImage::ImageLuma8(img);

    let (out_bytes, out_fmt) = match format.as_str() {
        "jpeg" => {
            let mut buf = Vec::new();
            image::codecs::jpeg::JpegEncoder::new_with_quality(&mut buf, q)
                .encode_image(&dyn_img).map_err(|e| napi::Error::from_reason(e.to_string()))?;
            (buf, "jpeg")
        }
        "webp" => {
            let mut buf = Vec::new();
            let enc = image::codecs::webp::WebPEncoder::new_lossless(&mut buf);
            dyn_img.write_with_encoder(enc).map_err(|e| napi::Error::from_reason(e.to_string()))?;
            (buf, "webp")
        }
        _ => {
            let mut buf = Vec::new();
            dyn_img.write_to(&mut std::io::Cursor::new(&mut buf), image::ImageFormat::Png)
                .map_err(|e| napi::Error::from_reason(e.to_string()))?;
            (buf, "png")
        }
    };

    let size = out_bytes.len();
    Ok(ExportResult {
        data: Buffer::from(out_bytes),
        width: w as i32, height: h as i32,
        format: out_fmt.to_string(),
        size_bytes: size as i32,
    })
}

/// Anonymize DICOM metadata by clearing PHI fields.
#[napi]
pub fn anonymize_metadata(metadata: DicomSeriesMetadata) -> DicomSeriesMetadata {
    DicomSeriesMetadata {
        series_instance_uid: String::new(),
        series_number: String::new(),
        series_description: metadata.series_description,
        modality: metadata.modality,
        manufacturer: metadata.manufacturer,
        ..metadata
    }
}
