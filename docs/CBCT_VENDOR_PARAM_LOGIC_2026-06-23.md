# CBCT 厂商参数 · 统一逻辑与适配方案

**日期**：2026-06-23
**目标**：吸收 CDX-VIEW3DViewer 的厂商参数与 DICOM 工作流，打开 DICOM 时按厂商适配，并把项目内**所有**参数串成一条清晰、不冲突的链路。

---

## 一、从 CDX 学到的核心模型

CDX `VRPreset/CT/<厂商>/<解剖>/*.lpfx` 的组织方式揭示了一条铁律：

> **CBCT 灰度值不是标准 HU——每个厂商的刻度都不同。** 所以预设必须按 `MODALITY(CT) + MANUFACTURER(厂商) + BODYPART(Bone/Teeth/Tissue/Air)` 三元组组织。

- CDX 厂商清单：Asahi、Hitachi、Imtec、Instrumentarium、Kavo、Newtom、Rayscan、Sirona、Soredex、Xoran + Default。
- `.lpfx` 二进制解码：开头浮点 `ambient/diffuse/specular/power`（材质），其后是 TF 控制点（scalar→opacity / scalar→rgb）。
- 经验换算（项目 `vendorMeshPresets.ts` 已记录）：**pixel ≈ HU + 1024**；各厂商骨起始灰度不同（Hitachi≈1013、Asahi≈1671–2130…）。

**结论**：单一固定阈值在不同厂商/不同机器上必然失配——这正是我们"阈值 180 不适配某套 CBCT"的根因。

---

## 二、我们项目现有参数链路（已摸清）

`series.manufacturer` **确实**从 DICOM 标签 `(0008,0070)` 读出（`desktop/electron/ipc/imaging.ts:1621` → 流到 `series` → 渲染端）。链路是通的。但下游有**多套各自为政的参数系统**：

| 系统 | 文件 | 作用 | 是否感知厂商 | 灰度空间 |
|---|---|---|---|---|
| Mesh 阈值 | `vendorMeshPresets.ts` | 骨/金属/气道提取阈值 | ✅ 是 | HU-hint（pixel≈HU+1024） |
| 重采样 | `cbctDevicePresets.js` | spacing / 体素上限 | ✅ 键控厂商，但 `devices:{}` **目前为空** | 物理 mm |
| 体绘制 TF | `cbctVolumeRendering.ts` | 内部观察/全景 传输函数 | ❌ 否，用 `scalarStats` 自适应分位数 | 体数据原始 scalar |
| WL 预设 | `CornerstoneViewportLayout` `WINDOW_PRESETS` | 2D 切片窗宽窗位 | ❌ 否，**固定标准 CT HU**（骨窗 400/2000） | HU |
| 材质/视角 | `bonePresets.ts`、`jawViewPresets.ts`、`VtkJsMeshActorFactory` | 颜色/光照/相机 | ❌ 否 | — |

### ⚠ 不匹配风险（你担心的点，具体化）
1. **同一次 mesh 提取内不一致**（已修）：bone 阈值曾写死 180，metal/airway 却用厂商预设。
2. **WL 预设是 HU、数据是原始 scalar**：CBCT 原始灰度可能是 `-1536~11261`，套"骨窗 400/2000"对比度会偏。
3. **体绘制自适应、mesh 固定**：两者对"骨/金属在哪个灰度"判断可能不一致 → 切到 3D骨面和内部观察 3D 看到的边界对不上。
4. **两套厂商系统**（mesh 阈值 vs 重采样）无共同来源，未来易漂移。

---

## 三、统一参数逻辑（目标架构）

**一个真相来源**：打开 DICOM 时解析厂商 → 解析出**一个 `CbctVendorProfile`** → 同时喂给 mesh / 体绘制 / WL / 重采样。所有下游只读这一个 profile，杜绝漂移。

```
DICOM (0008,0070 Manufacturer)
        │  normalizeManufacturer()
        ▼
  CbctVendorProfile  ← 单一来源（建议把 vendorMeshPresets 扩成它）
    ├─ gray-scale 模型: rawLike? / pixel≈HU+offset
    ├─ mesh: boneThr / metalThr / airwayThr        → triggerMeshExtraction
    ├─ window/level: boneWL / softWL（按 profile 算）→ WINDOW_PRESETS
    ├─ volume TF style: 'bone'|'clinical'|…          → cbctVolumeRendering
    └─ resample: targetSpacing / maxVoxel            → cbctDevicePresets
```

**自适应为主、厂商为辅（关键设计原则）**：
- 真正稳的做法不是写死厂商阈值，而是**从体数据自身的直方图分位数**算阈值（体绘制 `getVolumeScalarStats` 的 `p62/p70/p78…` 已经在做，且有 `rawLike` 判定）。
- **厂商 profile 作为"先验/兜底/交叉校验"**：当数据可识别为标准刻度时用厂商值；当 `rawLike`（未校准）时改用分位数推导，厂商值仅做合理性约束。
- 这样无论哪个厂商、哪台机器、是否校准，骨/金属/气道阈值都自洽，且 mesh 与体绘制看到的是**同一套阈值** → 边界一致。

---

## 四、本次已实现（安全、不影响现有工作流）

1. **bone 阈值统一来源**（`VtkJsBoneWindowViewer.tsx`）：`meshThreshold` 改为 `vendorPreset.boneThresholdHint`，与 metal/airway 同出一处。
2. **补齐 Soredex 厂商**（`vendorMeshPresets.ts`）：CDX 有、我们缺；并加 `scanora/cranex` 别名，去掉 `normalizeManufacturer` 里重复的 kavo 判断。
3. 厂商清单现已覆盖 CDX 全部：default、hitachi、asahi、imtec、kavo、newtom、sirona、xoran、rayscan、instrumentarium、**soredex**。

> tsc 全程零新增错误。

---

## 五、建议后续（按优先级，逐步消除不匹配）

**P1 — ✅ 已实现（骨阈值）**：`lib.rs` 的骨阈值已改为"自适应百分位（p50+0.45·(p95−p50)）+ Otsu 交叉验证"为主、厂商 `boneThresholdHint` 作先验/护栏（偏差 >4× 或 <0.25× 才与先验混合）。与体绘制 `scalarStats` 同为数据驱动 → 3D骨面与内部观察 3D 边界一致。
> 仍可选：把**金属阈值**也改成数据驱动（如非空气体素 p97 分位），目前金属是相对骨阈值的半自适应（bone+600 floor），多数情况够用。

**P2 — WL 预设按 profile / 数据自适应**
`WINDOW_PRESETS` 不再用固定 HU，而是：标准刻度数据用 HU 值；`rawLike` 数据用 `min/max + 分位数`算 center/width。避免 CBCT 原始灰度套 HU 窗导致对比度失真。

**P3 — 合并两套厂商系统为单一 `CbctVendorProfile`**
把 `vendorMeshPresets`（阈值）与 `cbctDevicePresets`（重采样）合进一个 profile resolver，打开 DICOM 时解析一次、全局共享。`cbctDevicePresets.json` 的 `devices:{}` 用 CDX 厂商填充默认 spacing。

**P4 —（可选）吸收 CDX 的 TF 数值**
若要更贴近 CDX 观感，可写个 `.lpfx` 解析器，按厂商/解剖提取 TF 控制点与材质，转成我们 `CBCT_RENDERING_STYLES` 的格式。当前自适应 TF 已够用，此项为锦上添花。

---

## 六、参数对照速查（避免改错地方）

| 想调什么 | 改哪里 |
|---|---|
| 骨/金属/气道**提取阈值** | `src/services/dicom/vendorMeshPresets.ts`（按厂商） |
| 骨面提取的**平滑/连通块/裁剪** | `VtkJsBoneWindowViewer.tsx` `meshCleanup`（smoothingIterations/keepLargestComponents…） |
| 骨面**网格平滑** passBand/补洞 | `packages/imaging-core/itk/vtk_mesh_refine.cpp`（需重编） |
| 气道"只留内部腔" | `packages/imaging-core/src/lib.rs` 气道通道（需重编） |
| **体绘制**配色/不透明度/梯度 | `cbctVolumeRendering.ts` `CBCT_RENDERING_STYLES` |
| **2D 窗宽窗位**预设 | `CornerstoneViewportLayout.tsx` `WINDOW_PRESETS` |
| 骨面/植体**材质颜色** | `VtkJsMeshActorFactory.ts` + `VtkJsBoneWindowViewer.tsx` 各层 setColor |
| **重采样** spacing/体素上限 | `cbctDevicePresets.js` + `settings/cbct-device-presets.json` |

> 改任何一处前，先确认它的"灰度空间"（HU / 原始 scalar / 物理 mm），跨空间直接套数值就是不匹配的根源。
