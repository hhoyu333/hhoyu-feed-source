# ROI Local High-Quality Mesh Pipeline · Phase 0 只读审计报告

**日期**：2026-06-25
**范围**：只读扫描，未改任何代码。确认调用链、边界、可安全新增/勿动的文件，并给出最低侵入实现路径。

---

## 一、关键结论（先看这条）

**ROI 局部 Mesh 可以纯前端 JS 实现，无需重编原生 Rust、无需 Electron IPC。**
依据：`vtk.js` 自带 `Filters/General/ImageMarchingCubes` 与 `Filters/General/WindowedSincPolyDataFilter`。ROI 子体积很小（≤256³），在 JS 里跑 marching cubes + 平滑足够快。这条路径完全不碰现有 native mesh 管线（`nativeExtractAutoBoneMesh` / worker / IPC），天然满足"低侵入、可回滚"。

**`NormalizedROI` 已存在，就是 `RoiBox`**（`src/imaging/roi/roi-transparency.ts`），字段 = `centerWorld / halfSizeWorld / axesWorld / source / segments? / revision?`，单位是 SAL 患者世界 mm。**直接复用，不造新类型**；并且 `roiWorldBounds()` 正好把 oriented ROI 转成轴对齐 AABB（Phase 4 的 fallback 现成可用）。

---

## 二、当前 ROI：从 CPR 到 3D 的调用链

```
PanoramicViewer.tsx (CPR 定位线 / 局部观察按钮)
  └─ cprSelectionToRoiBox(centerWorld, viewSizeMm, depthMm, axesWorld)   // roi-transparency.ts
  └─ setCprSelection(start, end, box)        → 写入 ClinicalState.roiBox + roiEnabled=true
  └─ dispatch CustomEvent('hhoyu:roi-update', { box, enabled:true, autoFocus:true })
        │
        ▼
VtkJsBoneWindowViewer.tsx (toolbarMode='volume' = 内部观察3D)
  └─ window.addEventListener('hhoyu:roi-update', handler)   // ~3335 行
  └─ 挂载时也读 getClinicalState().roiBox（mount/deferred 两处重试）
  └─ applyRoiTransparency(state.mapper, box, 0.08)          // roi-transparency.ts，6 个裁剪面
  └─ roiEnabledRef.current = true; setRoiActive(true)
```

- ROI 单一真相源 = **`ClinicalState.roiBox`**（`src/imaging/state/clinicalState.ts`）。
- 切到内部观察3D 也有现成事件 `hhoyu:open-volume-clipping`（见第六节模式切换）。
- `normalizeRoiBox()` 已处理 `axesWorld` 缺失 → 退到 `IDENTITY_ROI_AXES_WORLD`（轴对齐 SAL fallback）。**Phase 2 的 normalize/SAL fallback 直接用它，不用自己写。**

## 三、当前 Mesh 生成调用链（全局，勿动）

```
VtkJsBoneWindowViewer.triggerMeshExtraction()   // ~1441 行
  └─ window.electronAPI.imaging → IPC 'imaging:extract-auto-bone-mesh'
  └─ desktop/electron/imagingWorker.ts · extractAutoBoneMesh
  └─ native nativeExtractAutoBoneMesh(handleId, threshold, ...)   // packages/imaging-core (Rust)
  └─ LayeredMeshResult { bone, metal, airway, mandible, teeth, metrics }
  └─ MeshLifecycleManager.addMesh(id, actor, renderer)   // src/imaging/mesh/MeshLifecycleManager.ts
       actor 由 VtkJsMeshActorFactory 生成
  └─ 磁盘缓存 meshDiskCache.ts（内存 + app-data/mesh-cache）
```

- **全局 Mesh 走 native（handle 级、全颌）**，这是牙根与骨面融合的根源（分辨率/分割上限）。
- `MeshLifecycleManager` API：`addMesh / replaceMesh / showMesh / hideMesh / removeMesh / getActive / clearAllMeshes`。**ROI 局部 Mesh 只要用新的 id（如 `roi-local-*`）走同一个 lifecycle，就能与全局层共存、独立显隐/移除，不影响 bone/metal/airway/mandible/teeth。**

## 四、当前神经管 overlay 调用链

```
NerveCanalViewer.tsx（标注/编辑） + hhoyu:nerve-canal-updated / -case-saved / request-canal-state
  └─ VtkJsBoneWindowViewer: pendingCanalsRef（{left,right} 点集 + visible）
  └─ createNerveCanalTube / updateNerveCanalTube / deleteNerveCanalTube（renderer 里的管状 actor）
  └─ state.canalTubes = { left, right }，由 syncCanalVisibility() 控制可见（cutting 时显示）
  └─ collectNervePoints(pendingCanalsRef.current) → 世界坐标点集
```

- ROI 的 nerve 层可**直接复用** `collectNervePoints()` 拿点 + 用 `roiWorldBounds()` 裁剪到 ROI；没有神经管时 fail-soft，warnings 加 "No nerve canal found in ROI"。

## 五、mesh3d 模式：是真实渲染，不是占位

- `CornerstoneViewportLayout.tsx` 有三模式 `MODES`：`panoramic`(全景/植入)、`volumeClipping`(内部观察3D)、`mesh3d`(3D骨面)。
- mesh3d 实际渲染：`<VtkJsBoneWindowViewer toolbarMode="mesh">`（独立实例，按 mode 条件挂载），通过 MeshLifecycleManager 渲染六层真实 Mesh。**不是占位页。**
- volumeClipping 与 mesh3d 是**两个独立实例**（切模式时卸载/挂载）。两个实例都各自用 `nativeHandleId` 构建 `imagingVolume`（含 `scalarData: Int16Array`、`geometry{dimensions,spacing,origin,direction}`、`renderData: vtkImageData`）。
- **含义**：切到 mesh3d 后，mesh 实例**自己也持有 scalarData**，可在本地直接对 ROI 跑 marching cubes，无需把大体数据跨实例传递。

## 六、模式切换与事件总线（Phase 6 的接入点）

现有 `hhoyu:` 事件：`roi-update`、`open-volume-clipping`、`nerve-canal-updated`、`nerve-canal-case-saved`、`request-canal-state`、`cpr-coordinate-marker`。

- `CornerstoneViewportLayout.tsx:173` 已监听 `hhoyu:open-volume-clipping` 切到内部观察3D。
- **`hhoyu:open-mesh3d` 的镜像接入点就在这里**：照抄那个 handler，加一个切到 `mesh3d` 的监听即可。
- PanoramicViewer 已有"生成 ROI + 切内部观察3D"的先例（2699 行），新链路完全沿用同一模式。

## 七、数据契约与状态扩展计划

- **类型**（Phase 1）：新增 `src/imaging/mesh/roi-local-mesh.ts`，`NormalizedROI = RoiBox`（type alias，复用现有契约）；`RoiLocalMeshRequest/Layer/Result` 按需求定义。**不碰 `LayeredMeshResult`。**
- **状态**（Phase 3）：`ClinicalState` 增加可选字段 `localMesh?: { status:'idle'|'running'|'ready'|'failed'; currentRequest?; result?; error? }`，用现有 `updateClinicalState()/subscribeClinicalState()`。**不建第二套全局状态。**
- **编排器**（Phase 3）：现有 `clinical-orchestrator.ts` 是**渲染提交层**（snapshot→commit），不是异步任务编排。新增 `roiLocalMeshOrchestrator.ts` 监听 `hhoyu:generate-roi-local-mesh`，**写入 ClinicalState.localMesh**（即挂到同一真相源，符合"不重复造全局状态"）。

## 八、推荐数据流（最低侵入）

```
[内部观察3D] 按钮"生成局部牙根 Mesh"
  └─ 读 ClinicalState.roiBox（normalizeRoiBox；缺 axesWorld→SAL 轴对齐 fallback）
  └─ dispatch hhoyu:generate-roi-local-mesh { roi, source:'volumeClipping', quality:'balanced', includeNerve, includeGhostBone, toothEnhance }
        │
roiLocalMeshOrchestrator（监听）
  └─ 校验 ROI → requestId → ClinicalState.localMesh={status:'running',currentRequest}
  └─ dispatch hhoyu:open-mesh3d { source:'roi-local-mesh', requestId }
        │
CornerstoneViewportLayout（监听 open-mesh3d）→ 切到 mesh3d → 挂载 mesh 实例
        │
[3D骨面 / mesh viewer] 见 localMesh.status==='running'
  └─ extractRoiSubVolume：用本实例 imagingVolume.scalarData + roiWorldBounds() 裁 AABB 子体（尺寸保护 128/192/256³）
  └─ generateRoiLocalMesh：vtkImageMarchingCubes → WindowedSincPolyDataFilter 平滑 →（可选 decimate）
       · local-bone / local-tooth-root（高阈值+中央连通域；不稳定则降级为同 polyData + 增强材质）
       · ghost-bone（透明灰白 0.08~0.18）
       · nerve-canal（collectNervePoints + 裁剪到 ROI；无则 warning）
       · debug-roi-box（可选线框）
  └─ MeshLifecycleManager.addMesh('roi-local-*', actor, renderer)
  └─ 相机 focus 到 roi.centerWorld；ClinicalState.localMesh={status:'ready',result}
```

## 九、文件边界

**可安全新增（不影响现有）**
- `src/imaging/mesh/roi-local-mesh.ts`（类型契约）
- `src/imaging/mesh/roiLocalMeshOrchestrator.ts`（事件编排，fail-soft）
- `src/imaging/mesh/roiSubVolume.ts`（extractRoiSubVolume，AABB fallback + 尺寸保护）
- `src/imaging/mesh/generateRoiLocalMesh.ts`（vtk.js marching cubes + 平滑）
- 可选 `src/components/dicom/RoiLocalMeshViewer.tsx`（若不想动 mesh viewer，可独立；否则用现有 mesh 实例 + MeshLifecycle 新 id）

**小幅、受控修改（仅加，不重写）**
- `clinicalState.ts`：加可选 `localMesh` 字段 + 一个 setter。
- `VtkJsBoneWindowViewer.tsx`（volume）：加一个按钮 + dispatch（**不写 mesh 逻辑**）。
- `VtkJsBoneWindowViewer.tsx`（mesh）或新 viewer：订阅 localMesh、调用 generator、加层（用新 id）。
- `CornerstoneViewportLayout.tsx`：加 `hhoyu:open-mesh3d` 监听（照抄 open-volume-clipping）。

**暂时不要大改（高风险，勿动）**
- native mesh 管线：`packages/imaging-core/*`（Rust）、`imagingWorker.ts`、IPC `imaging:extract-auto-bone-mesh`。
- 全局 Mesh 的 `triggerMeshExtraction` / 六层 id / meshDiskCache。
- `roi-transparency.ts` 契约（只读用，不改语义）。
- Cornerstone3D / CPR / PanoramicViewer 主流程、SAL（`packages/imaging-engine/src/sal/*`）只读复用。
- `clinical-orchestrator.ts` 渲染提交层（不塞异步任务逻辑进去）。

## 十、已知限制（先行声明）

- 牙根与骨面**第一版不做语义分离**；以"局部牙根增强（高阈值中央连通域）+ 周围骨透明（ghost）+ 神经管高亮"达成医患沟通观感。
- oriented ROI 第一版先 **AABB fallback**（保留 `axesWorld` 元数据，为后续 oriented reslice 预留）。
- JS marching cubes 在超大 ROI 上可能偏慢 → 用 128/192/256³ 尺寸上限 + 降采样保护。

## 十一、回滚方式

- 全部为**新增文件** + 几处**纯增量**改动；删除新增文件 + 撤掉按钮/监听/`localMesh` 字段即可完全回滚，现有 CPR / volumeClipping / 全局 Mesh / 神经管不受影响。
- 新增能力全程 fail-soft：无 ROI / 无神经管 / 生成失败都不影响原 3D。

---

> 下一步：经你确认本审计后，进入 **Phase 1**（新增 `roi-local-mesh.ts` 类型契约，`NormalizedROI=RoiBox` 适配）。
