# 医学影像 3D 模块代码审计报告

**范围**：3D骨面（`mesh3d` / toolbarMode='mesh'）与 内部观察 3D（`volumeClipping` / toolbarMode='volume'）
**日期**：2026-06-23
**核心文件**：
`src/components/dicom/VtkJsBoneWindowViewer.tsx`（4221 行，两种模式共用同一组件）、
`src/components/dicom/cbctVolumeRendering.ts`、
`src/imaging/mesh/*`、
`src/components/dicom/CornerstoneViewportLayout.tsx`

> 关键事实：`CornerstoneClippingVolumeViewer` 只是 `VtkJsBoneWindowViewer` 的薄包装（`toolbarMode='volume'`）。
> 因此「内部观察 3D」与「3D骨面」是同一个 4221 行组件的两种分支，问题相互牵连。

---

## 一、严重（功能损坏 / 资源泄漏，建议优先修）

### S1 · `meshCleanup` 作用域错误 → 金属植体与气道网格永远不渲染
`VtkJsBoneWindowViewer.tsx`
- `const meshCleanup = {…}` 声明在 `else` 块内（行 1420），却在块外被引用：
  - 行 1554 `meshCleanup.metalThreshold`（金属层）
  - 行 1582 `meshCleanup.airwayThreshold`（气道层）
- 金属/气道网格的构建逻辑**第一行**就引用它，触发 `ReferenceError`，被内层 `try/catch`（行 1569/1594）静默吞掉。
- **后果**：只要存在金属/气道层，`metal-implant`、`airway` 网格静默丢失，植体与气道永远不显示。
- **修复**：把金属/气道所需阈值提升到 `try` 顶层作用域（或单独保存为外层变量），不要依赖 `else` 内的块级 `const`。

### S2 · mesh actor 泄漏：`clearAllMeshes` 全项目从未调用
`MeshLifecycleManager.ts` / `VtkJsBoneWindowViewer.tsx`
- `clearAllMeshes()` 已实现，但 grep 全仓库无任何调用点。
- 主初始化 effect 的 cleanup（行 2828-2896）逐一 `delete()` 了 volumeActor/ghostActor/mapper/TF 等，**唯独没有清理 `meshLifecycleRef` 里的 bone/metal/airway actor**。
- 当该 effect 因依赖变化重建 renderer 时，旧 mesh actor 仍挂在已被 `delete` 的 renderer 上 → GPU 缓冲不释放、悬挂引用累积。
- **修复**：cleanup 中调用 `meshLifecycleRef.current.clearAllMeshes(state.renderer)`，并将 `meshActorRef/metalActorRef` 置空。

### S3 · 主初始化 effect 依赖含未记忆化对象/回调 → 频繁全量重建（性能）
`VtkJsBoneWindowViewer.tsx` 行 2897
- 依赖数组：`[applyCanalOverlay, compact, imageIds, nativeVolumeHandleId, onError, onStatusChange, resetCamera, scheduleRender, series, uid]`。
- `series`（对象）、`imageIds`（数组）、`onStatusChange/onError/resetCamera/applyCanalOverlay`（回调）若父组件每次 render 新建引用，则**整条 VTK 管线被销毁重建**：重新加载体数据 + 重传 GPU 纹理，代价极高，且会触发 S2 的泄漏。
- **修复**：父级用 `useMemo/useCallback` 稳定这些引用；`imageIds` 用内容 hash 而非数组引用作为依赖。

### S4 · `applyCbctRenderingStyle` 是「会抛错的死代码」
`cbctVolumeRendering.ts`（函数末尾）
- 函数签名用了未定义类型 `CbctRenderingStyleName`；函数体引用未定义符号 `resolveTransferDefinition`、`quality`、`property` → 一旦被调用必抛 `ReferenceError`，被外层 `try/catch` 整段吞掉。
- 已标注 `@dead-code`（MPR 移除后不再调用）但仍 `export`，无法通过严格类型检查，且留有被误调用的风险。
- 连带影响：该文件中 `getVolumeScalarStats` / `resolveAdaptiveTransferDefinition`（自适应传输函数）**唯一调用方就是这段死代码**，因此整套自适应 TF 逻辑当前不可达。实际生效的是大组件内的 `applyTransfer` + `resolveVtkVolumeMaterial`。
- **修复**：删除死代码与不可达的自适应 TF；若要保留自适应逻辑，应接回真实渲染路径。

---

## 二、中等（正确性 / 质量）

### M1 · 重新初始化后骨面消失且无法自动重建
行 2180 自动触发 effect 守卫 `meshStatus !== 'idle'`。viewer 因依赖变化重建后 renderer 全新、无 mesh，但组件 `meshStatus` 仍是上一轮的 `'ready'`（或失败时 `'error'`）→ 不再自动提取，骨面空白且不重试。
**修复**：重建（新 renderer 实例）时把 `meshStatus` 复位为 `idle`，或以 renderer 实例为键判断是否需要重提取。

### M2 · `MeshCache` 模块级全局 store + 无淘汰 → 无界内存增长
`MeshCache.ts` 用模块级 `let store = new Map()`、`let totalHits`。`createMeshCache()` 并不创建新 store，所有实例共享同一全局 Map，且无 LRU/容量上限。每条 `MeshExtractResult` 持有完整 polyData → 长会话只增不减。
**修复**：store 改为闭包内创建；加入最大条目数 / LRU 淘汰。

### M3 · `MeshPipelineController.clearCache()` 调用不存在的方法
`MeshPipelineController.ts`：`clearCache()` 调 `cache.clear()`，但 `MeshCacheStore` 接口只有 `invalidate()`，无 `clear()` → 一旦调用即 `TypeError`。
此外 controller 的 get/set 与 `MeshCache` 各自做了一层 `{result, timestamp}` 包装，靠两层互相抵消「巧合」工作，极脆弱、易在改动时回归。
**修复**：统一缓存读写契约；`clearCache` 改用 `invalidate()`。

### M4 · 法线在平滑之前计算 → 平滑后法线失真，着色伪影
`VtkNativeMeshExtractor.ts`：管线顺序为 MarchingCubes → PolyDataNormals → WindowedSinc Smooth。平滑移动顶点后，先前计算的 point normals 不再匹配几何 → 光照/高光出现条纹与暗带。
**修复**：调整为 Smooth → Normals（平滑后再重算法线）。

### M5 · 裁剪深度 clamp 上限 96 与 `/100` 不一致
`VtkJsBoneWindowViewer.tsx` 行 1318/1364：`clamp(depth, 0, 96)`，但行 1330 `planeProjection = front - (front-back) * (clampedDepth/100)`。深度最多到 96%，**最深处约 4% 的内部区域永远切不到**；`96` 为无注释魔数。
**修复**：统一为 0..100（或注释明确上限语义）。

### M6 · stale-closure 链（自动触发 + 回调）
`triggerMeshExtraction` 的 `useCallback` 依赖（行 1622）缺 `toolbarMode / metalVisible / ghostBoneEnabled / series.manufacturer`；内部行 1563 用 `metalVisible`、行 1612 用 `toolbarMode` 取的是初次快照值。自动触发 effect（行 2183）又未把 `triggerMeshExtraction` 列入依赖。
**修复**：补全依赖，或对易变值改用 ref 读取最新。

### M7 · `useEffect` 依赖里放 `roiEnabledRef.current`
行 1062：把 ref 的 `.current` 放进依赖数组无意义——ref 变化不触发 re-render，effect 不会因它重跑，反而误导维护者。
**修复**：改用 state，或在 effect 内直接读取 ref。

### M8 · 顶层 `window.debugXXX = …` 每次 render 重新赋值
行 1664-1672 挂在组件函数体顶层（非 effect），每次 render 重建闭包并覆盖全局，捕获过期 state。
**修复**：移入只运行一次的 `useEffect`，并在 cleanup 删除。

---

## 三、优化 / 失效功能

### O1 · 抽稀 / 补洞 / 去孤岛全是空操作（JS 管线）
`VtkNativeMeshExtractor.ts`：`tryDecimation` / `tryHoleFilling` / `tryIslandCleanup` 因 `vtkQuadricDecimation` / `vtkFillHolesFilter` / `vtkConnectivityFilter` 不在 vtk.js bundle，全部原样返回；island cleanup 还依赖永不存在的 `window.vtkConnectivityFilter`。
`balanced/clinical` 预设里的 `targetReduction`、`holeFilling` 形同虚设，`MeshExtractionHook` 传的 `targetTriangles:80000` 从不生效 → 三角形不被精简。
实际查看器走的是 native worker（`extractAutoBoneMesh` / `extractLabelmapMesh`），这套 JS 管线疑似未接通的半死代码。
**建议**：明确该 JS 管线用途——要么走 worker 实现真正的 decimation/补洞/去孤岛，要么移除以免误导。

### O2 · 体绘制叠加 FXAA + MSAA(4) → 双重抗锯齿、GPU 浪费
`enableRenderAntiAliasing`（行 505）同时 `setUseFXAA(true)` + `setMultiSamples(4)` + `setMSAA(4)`。体绘制边缘本就较软，FXAA 之外再加 4× MSAA 收益低、负担高。
**建议**：二选一（体绘制通常保留 FXAA 即可），降低 GPU 压力。

### O3 · `getVolumeScalarStats` 主线程同步排序 12 万样本
虽有 `WeakMap` 缓存，首次仍在主线程对约 120000 样本 `sort`，可能卡顿一帧。（当前因 S4 死代码暂不可达，若恢复自适应 TF 需注意。）
**建议**：移至 worker，或用直方图近似分位数避免全量排序。

### O4 · 模块级单例 state 影响多实例
`MeshExtractionHook`（currentRoi/currentThreshold/controller）与 `MeshLODController`（lastLod/lastDistance）均为模块级全局，多个 viewer 实例会互相串扰；LOD 的 medium/low 降采样实际未接入提取流程（仅注释）。
**建议**：状态收敛到实例/闭包；LOD 接通或移除。

### O5 · 死参数
`MeshExtractionHook` 向 `extractMesh` 传 `targetTriangles`、`smoothPasses`，但 `extractMesh` 完全忽略（用 `config.smoothIterations`）。清理以免误导。

---

## 四、修复优先级建议

| 优先级 | 条目 | 类型 |
|---|---|---|
| P0 | S1 金属/气道网格不渲染 | 功能损坏 |
| P0 | S2 mesh actor 泄漏 | 内存/GPU |
| P0 | S3 effect 全量重建 | 性能 |
| P1 | S4 死代码 / M1 重建后骨面消失 / M3 clearCache 崩溃 | 正确性 |
| P1 | M4 法线顺序 / M5 裁剪深度上限 | 渲染质量 |
| P2 | M2 缓存无界 / M6 stale closure / O1 空操作管线 | 质量/优化 |
| P3 | M7 M8 O2-O5 | 健壮性/性能细节 |

---

## 五、复核说明

本报告基于静态代码审计。S1、S2、S4、M3 为代码路径可直接确认的问题；S3、C 类性能项依赖父组件（`CornerstoneViewportLayout` 及更上层）对 props 的记忆化情况，建议结合实际父级渲染行为复测。`meshCleanup`（S1）建议在修复后用一例含金属植体的 DICOM 验证金属层确实显示。

---

## 六、修复记录（2026-06-23，按等级顺序）

| 编号 | 状态 | 修改文件 | 改动摘要 |
|---|---|---|---|
| **S1** | ✅ 已修 | `VtkJsBoneWindowViewer.tsx` | 将 `meshCleanup` 提升到 `try` 顶层 `let … \| null`，金属/气道处用 `?.` 安全访问 → 金属植体、气道网格不再被 ReferenceError 静默丢弃 |
| **S2** | ✅ 已修 | `VtkJsBoneWindowViewer.tsx` | cleanup 中调用 `clearAllMeshes(state.renderer)` 并置空 `meshActorRef/metalActorRef` → 重建时释放 mesh GPU 资源 |
| **M1** | ✅ 已修 | `VtkJsBoneWindowViewer.tsx` | 随 S2 在 teardown 复位 `meshStatus='idle'` → 重建后自动重新提取骨面 |
| **S3** | ✅ 已修 | `VtkJsBoneWindowViewer.tsx` | 新增 `seriesRef`，effect 内读 `seriesRef.current`，依赖由整个 `series` 对象收窄为 `series?.id` → 祖先重建 series 对象不再触发整条 VTK 管线重建 |
| **S4** | ✅ 已修（**修正定性**） | `cbctVolumeRendering.ts` | **并非死代码**：`PanoramicViewer.tsx:842`（全景/植入 3D）实时调用。重写函数：补 `quality` 参数、用 `CBCT_RENDERING_STYLES[style]` 解析、从 viewport 取 `property`、失败改 DEV 告警 → 全景/植入体绘制恢复传输函数样式 |
| **M3** | ✅ 已修 | `MeshPipelineController.ts` | `cache.clear()` → `cache.invalidate()`，避免 `clearCache()` 抛 `TypeError` |
| **M4** | ✅ 已修 | `VtkNativeMeshExtractor.ts` | 交换 Phase 2/3：平滑在前、法线在后（基于平滑后几何重算）→ 消除着色伪影 |
| **M5** | ⛔ 撤销（误报） | — | 裁剪深度滑块 `max="96"`、显示 `{depth}%`，`/100` 即百分比换算，自洽；96% 封顶为避免整体被裁空，属有意设计 |

### 尚未处理（建议 DICOM 验证后再做）
- **M2** MeshCache 模块级全局 store + 无淘汰 → 加 LRU/容量上限（需同步调整 `MeshPipelineController` 的双层包装契约，避免回归）
- **M6** `triggerMeshExtraction` / 自动触发 effect 的 stale-closure 链（补依赖或改 ref）
- **M7** `useEffect` 依赖里放 `roiEnabledRef.current`（无效依赖）
- **M8** 顶层 `window.debugXXX=` 每次 render 重新赋值（移入一次性 effect）
- **O1** JS 端 decimation/补洞/去孤岛空操作（确认是否接 worker 或移除）
- **O2-O5** FXAA+MSAA 双抗锯齿、scalarStats 主线程排序、模块级单例、死参数

### 验证建议
1. **全景/植入 3D（S4）**：加载 CBCT 序列切到「全景/植入」，确认体绘制有正确骨窗配色与渐变（修复前为无传输函数的灰白/默认外观）。
2. **3D骨面（S1）**：用含种植体的病例，确认金属层（白色）与气道层正确显示。
3. **模式来回切换（S2/M1/S3）**：在「3D骨面 / 内部观察 3D / 全景」间多次切换并切换病例，确认无内存持续增长、骨面能自动重建。
4. 本机无 tsc/esbuild，未跑类型检查；请在你的环境 `npm run build`（或 typecheck）后再做上述验证。


---

## 七、修复记录（第二批 · 2026-06-23）

延续审计后续，补完中等严重度（M）项与一处优化（O5）。均已 tsc 验证：总错误 157→154（修掉双层包装 2 个 + 越界属性 1 个既有类型错误），零新增。

| 编号 | 状态 | 文件 | 改动 |
|---|---|---|---|
| **M2** | ✅ 已修 | `MeshCache.ts` / `MeshPipelineController.ts` | 缓存加 `MAX_CACHE_ENTRIES=16` 上限 + 最旧淘汰，消除无界增长；移除 controller 里"靠巧合工作"的双层 `{result,timestamp}` 包装，直接存取 `MeshExtractResult`（同时修掉 2 个既有类型错误） |
| **M6** | ✅ 已修 | `VtkJsBoneWindowViewer.tsx` | `triggerMeshExtraction` 的 useCallback 依赖补回实际读取的 `metalVisible / series?.manufacturer / toolbarMode`，消除 stale-closure（金属可见性、厂商预设、模式判断不再用过期快照） |
| **M7** | ✅ 已修 | `VtkJsBoneWindowViewer.tsx` | 从 useEffect 依赖数组移除无效的 `roiEnabledRef.current`（ref 放依赖无意义） |
| **O5** | ✅ 已修 | `MeshExtractionHook.ts` | 删除 `extractMesh` 忽略的死参数 `targetTriangles`(越界属性类型错误)、`smoothPasses` |

### 暂缓（记录原因，留待专门一轮）
- **M8**（顶层 `window.debugXXX=` 每次 render 重新赋值）：涉及十余处、分散在 196KB 活文件中的大范围重构，仅 DEV 期 cosmetic，风险/收益不划算，单独一轮处理。
- **O1**（JS 端 decimation/补洞/去孤岛空操作）：非实时路径（实时走 native worker），已有注释说明；要么接 worker、要么整体移除，属设计决策。
- **O2**（FXAA+MSAA 双抗锯齿）：会改变渲染抗锯齿外观，刻意留到 DICOM 验证之后单独做，避免干扰对 P0/P1 修复的肉眼判读。
- **O3**（scalarStats 主线程排序）：移到 worker 改动较大、收益有限（有 WeakMap 缓存），低优先。
- **O4**（MeshExtractionHook/LOD 模块级单例）：多实例串扰，非实时主路径，低影响，低优先。

