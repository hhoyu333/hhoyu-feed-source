# 3D骨面 黄金参数快照（已验证可用）

**日期**：2026-06-23
**用途**：固化当前"显影效果良好"的全部参数。后续若调坏，按此恢复。
**前提**：原生改动需 `cargo build --release` + `rename-node-addon.ps1` 重编。

---

## 一、原生 mesh 提取（`packages/imaging-core/src/lib.rs` · `native_extract_auto_bone_mesh`）

### 骨阈值（P1 自适应，关键）
```
adaptive = if |percentile - otsu|/avg > 0.50 { (percentile+otsu)/2 } else { percentile }
  percentile = (p50 + 0.45*(p95-p50)).max(p20)   // 体数据采样直方图
  otsu       = otsu_threshold(sample, 256)
effective_threshold = adaptive，除非偏离厂商先验 >4× 或 <0.25× 才取 (adaptive+prior)/2
  vendor_prior = threshold 入参 = vendorPreset.boneThresholdHint
```

### 金属阈值
```
adaptive_metal = max(configured_metal, effective_threshold + 600, 1200)
  configured_metal = metalThreshold 入参 = vendorPreset.metalThresholdHint（默认 2800）
bone 标签带 = [effective_threshold, effective_metal_threshold)
metal 标签 = ≥ effective_metal_threshold
```

### 连通分量过滤（filter_channel）—— 含 off-by-one 修复
```
keep_ids 用 *idx + 1（与 1 基的 component_map 对齐）← 关键修复，勿改回 *idx
bone:   keep_largest=12, min_voxel=500, crop_margin=3
metal:  crop=0, keep=20, min=20, 平滑 min(20,5)=5
```

### 气道（只留内部腔）
```
aw_labels = value < airway_threshold（vendorPreset.airwayThresholdHint，默认 -500）
剔除"接触体数据外边界"的连通块（外部空气）← 关键，否则变方块
aw_filtered = filter_channel(aw_internal, crop=2, keep=1, min=200)
```

### 下颌骨拆分（Q2）
```
按连通分量：最大=上颌/颅骨(primary)，第二大(≥5000 体素)=下颌骨
primary/mandible 各自成网格
```

### 牙齿/牙根（Q4 v1，PDL 形态学）
```
enamel_thr = max(effective_metal_threshold * 0.80, effective_threshold + 350)
1) erode_once_6(bone_filtered)          // 打开牙周膜缝
2) 含 enamel 种子的连通块 = 牙齿
3) dilate_once_6_within × 2（重建，约束在 bone_filtered 内）
min 牙齿体素 = 500
```

---

## 二、原生网格平滑（`packages/imaging-core/itk/vtk_mesh_refine.cpp`）
```
vtkWindowedSincPolyDataFilter:
  SetPassBand(0.02)        ← 关键（原 0.08 太糙）
  SetNumberOfIterations(min(50, smoothing_iterations=20))
  BoundarySmoothingOff / FeatureEdgeSmoothingOff
vtkFillHolesFilter: SetHoleSize(2.0)
```

---

## 三、JS 提取参数（`VtkJsBoneWindowViewer.tsx` · triggerMeshExtraction · meshCleanup）
```
threshold:              vendorPreset.boneThresholdHint   // 不再写死 180
smoothingIterations:    20
cropMarginVoxel:        3
keepLargestComponents:  12
minComponentVoxelCount: 500
metalThreshold:         vendorPreset.metalThresholdHint
airwayThreshold:        vendorPreset.airwayThresholdHint
```

---

## 四、各层材质 / 颜色（已验证好看）

| 层 | 颜色 RGB | ambient | diffuse | specular | power | opacity | 备注 |
|---|---|---|---|---|---|---|---|
| 骨面(上颌/颅骨) | 0.912, 0.876, 0.784 | 0.22 | 0.82 | 0.10 | 12 | 0.90 | 暖象牙哑光（`VtkJsMeshActorFactory` clinical） |
| 下颌骨 | 0.72, 0.80, 0.87 | — | — | — | — | 0.92 | 冷象牙，区别上颌 |
| 植体/金属 | 0.62, 0.69, 0.78 | 0.20 | 0.45 | 0.85 | 60 | 1.0 | 钛金属冷灰蓝高光 |
| 牙齿 | 0.96, 0.94, 0.90 | — | — | 0.45 | 40 | 1.0 | 珍珠白釉质高光 |
| 气道 | 0.20, 0.80, 0.95 | — | — | — | — | 0.35 | 半透明蓝，**默认隐藏** |
| 骨面透视开关 | — | — | — | — | — | 0.38↔0.90 | 显示埋入骨内的植体 |

---

## 五、渲染
```
抗锯齿：仅 FXAA（MSAA setMultiSamples(0) 关闭）  // enableRenderAntiAliasing
```

---

## 六、厂商预设（`src/services/dicom/vendorMeshPresets.ts`）
默认 `bone=200, metal=2800, airway=-500`。覆盖 CDX 全部厂商：default/hitachi/asahi/imtec/kavo/newtom/sirona/xoran/rayscan/instrumentarium/soredex。
`series.manufacturer` 来自 DICOM `(0008,0070)`。

---

## 七、调参速查（出问题先看这里）
- 骨面太糙/有洞 → `vtk_mesh_refine.cpp` passBand（↓更平滑）、FillHoles holeSize
- 骨面/金属粘连 → `vendorMeshPresets` 的 metal 阈值
- 气道变方块 → 检查 lib.rs 气道"剔除边界连通块"是否还在
- 牙齿漏/过分割 → lib.rs `enamel_thr` 系数(0.80) 或腐蚀次数(1)
- 下颌骨没分出 → lib.rs 第二大连通块阈值(5000)
- 上下颌/牙齿颜色 → viewer 各层 setColor + `VtkJsMeshActorFactory`
- 换厂商/数据失配 → 阈值已自适应；厂商值仅作先验护栏

> 详细原理见同目录 `CBCT_VENDOR_PARAM_LOGIC_*` 与 `MESH3D_RENDERING_SOLUTION_*`。

---

## 八、内部观察 3D · 两模式渲染逻辑（2026-06-25 新增）

**目标**：医学检查 / 医患沟通 两个按钮职责清晰、显示逻辑互不干扰。

| 按钮（volume 模式） | viewMode | profile | 梯度不透明度 | 期望效果 |
|---|---|---|---|---|
| **医学检查** | `clinical` | `paperQuality` | **剖开时开**（开窗/聚焦/ROI 任一） | 剖面显示精细骨内结构、牙髓腔、植体螺丝腔 |
| **医患沟通** | `communication` | `patientComm` | **永远关** | 骨面始终光滑，无精细内部（= 今天之前的观感）；ghost 骨开 |

**关键实现**（`VtkJsBoneWindowViewer.tsx`）：
- `syncCutOpenDetail()`：`showDetail = viewModeRef.current === 'clinical' && cutting`，只有 clinical 且在剖开时才 `setUseGradientOpacity(true)`；否则一律关。
- `cutting = depthRef>0 || focusModeRef!=='none' || roiEnabledRef`（开窗/聚焦/ROI 都算剖开）。
- 由 effect `[depth, focusMode, roiActive]` + `applyViewMode` 切换时各调一次 → **幂等**，反复切换不累积漂移（这是"反复切换掉画质"的根因修复）。
- `viewModeRef` 与 `viewMode` state 同步（含 mesh 模式直接 `setViewMode` 的情况）。

**剖开梯度 ramp（4 个可调数，`syncCutOpenDetail` 内）**：
```
GradientOpacityMinimumValue=4,   MinimumOpacity=0.0   // 平坦内部 → 透明
GradientOpacityMaximumValue=160, MaximumOpacity=1.0   // 强边界 → 不透明
```
- 细节太弱 → 调低 Max（80–120）；太噪 → 调高 Max 或抬高 Min。

> 注意：`applyTransfer` 第 642 行 `setUseGradientOpacity(0, false)` 写死 false（CDX 兼容）——梯度的"开"完全由 `syncCutOpenDetail` 接管，**勿在 applyTransfer 里改回按 profile 开梯度**，否则又会和模式门槛打架。

## 九、易回退的坑（务必保留，2026-06-25）

1. **渲染质量 / ROI 聚焦按钮：禁止 `Object.entries([[...]])` 包裹数组**
   - 4 处按钮（2×渲染质量 high/standard/screenshot/fast、2×聚焦 none/nerve/custom）必须直接 `([[...]] as Array<[T,string]>).map(([id,label])=>…)`。
   - 一旦套上 `Object.entries`，id 会变成 `'0'/'1'/'2'`、label 变成数组 → `VTK_VOLUME_QUALITY_PROFILES['0']` undefined → 点击崩 `voxelStepMultiplier`，按钮文字显示成 "high高清体绘制"。
2. **行尾**：仓库已加 `.gitattributes`（`* text=auto eol=lf`）。改文件用保留行尾的写法，避免整仓 CRLF/LF 噪音 diff。
3. **梯度归属**：剖开梯度只由 `syncCutOpenDetail` 控制，且只在 `clinical` 模式生效。
