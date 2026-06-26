# HHOYU 医学影像 · 性能 / 安全 / 资源占用审计（2026-06-26）

> 只读审计，未改代码。范围：`src/components/dicom/*`、`src/imaging/*`、`src/services/dicom/*`、`desktop/electron/ipc/*`。
> 重点：CPU / GPU / 内存占用 + UI/UX。结论按优先级排序（P1 最高）。

> 跟进状态（2026-06-26 Codex）：M1 已加内存 LRU 上限；M2 经复核不在 viewer 缓存驱逐处释放 native handle，避免与 `DesktopDicomPage` 的句柄所有权 double-free；M3 已加磁盘 LRU；U2/U3/C2 已处理；S1 已确认启动顺序安全，S2 已加写路径 realpath 防护。另补桌面端 `/dicom` keep-alive，使当前患者资源绑定患者生命周期而不是导航生命周期。

---

## 0. 一句话总览

整体架构稳健——渲染有 FPS 节流与可见性门控、IPC 有来源校验与路径沙箱、原生骨面提取已下放到 worker 进程。**最值得修的是 3 个内存增长点**（meshExtractionCache 无上限、native 体数据驱逐不释放、磁盘缓存无上限）和**1 个 CPU 卡顿点**（ROI 局部 Mesh 的 marching cubes 在主线程）。安全面无高危。

---

## 1. 内存（优先级最高）

### M1 · `meshExtractionCache` 无上限，全会话不释放 — **P1**
`VtkJsBoneWindowViewer.tsx:513` 的 `const meshExtractionCache = new Map<string, any>()` 为模块级缓存，只 `get/set`，**从不驱逐、从不清空**。每个条目是一个病例的分层网格（骨/金属/气道/下颌/牙齿）的完整 `ArrayBuffer`（单病例可达数十～上百 MB）。连续打开多个病例时，内存随病例数线性增长，直到刷新/重启。
- 建议：仿照 `nativeImagingVolumeCache` 加 `LIMIT`（如 2–3），驱逐时把旧条目的 buffer 引用清掉；或改成 `WeakMap` 按 series 对象键。

### M2 · native 体数据缓存驱逐时未释放原生句柄 — **P1**
`VtkJsBoneWindowViewer.tsx:801-805` 驱逐超过 `NATIVE_VOLUME_CACHE_LIMIT(=2)` 的最旧条目时，只 `nativeImagingVolumeCache.delete(oldestKey)`，**没有调用 `electronAPI.imaging.releaseVolume(handleId)`**。JS 端 typed array 可被 GC，但 Rust/主进程侧的体数据句柄不会被回收 → 多病例切换时原生内存泄漏。
- 建议：驱逐前 `await volume.then(v => releaseVolume(v.handleId))`（容错忽略失败）。注意区分：当前活动租约用的是 `volumeLease.release()`（`:3201/:3672`，这条没问题），泄漏点专指**缓存驱逐路径**。

### M3 · `meshDiskCache` 磁盘无上限 / 无清理 — **P2**
`services/dicom/meshDiskCache.ts` 每病例写 `<key>.bin`+`<key>.json` 到 `APP_DATA/mesh-cache/`，**没有总量/数量上限，也没有 LRU 清理**。长期使用后该目录会持续增长占满磁盘。
- 建议：保存后按 `savedAt` 做 LRU，限制目录条目数（如 20 个病例）或总字节（如 1–2 GB），超限删最旧的 `.bin/.json/.stl`。

### 内存方面做得好的地方（保持）
- `imaging/core/volumeDataService.ts`：引用计数 + 保留计时器 + `removeVolume` 的释放范式是“黄金标准”，建议其它缓存向它看齐。
- `roiLocalMeshPolyDataCache.ts` 上限 2 且驱逐时 `polyData.delete?.()`；`scalarStatsCache` 用 `WeakMap`；`genericRenderWindow.delete()` 在卸载时调用（`:3660`）；这些都正确。

---

## 2. CPU

### C1 · ROI 局部 Mesh 的 marching cubes 在主线程 — **P1（卡顿）**
原生全颌骨面提取已下放到 `desktop/electron/imagingWorker.ts`（worker 进程，赞）。但 **vtk.js 的 ROI 局部 Mesh 路径**（`imaging/mesh/generateRoiLocalMesh.ts` + `MeshExtractionHook.ts` + `roi/cropImageDataToROI.ts`）的 `vtkImageMarchingCubes` + `WindowedSinc` 跑在主线程，全项目**没有任何 Web Worker**。生成局部牙根 Mesh 时会冻结 UI 一段时间。
- 建议（按成本递增）：① 生成前就用 `setTimeout(…,50)` 让出绘制（已有部分）；② 把子体积裁剪+MC 拆成分块 `await` 让步；③ 彻底版：放进 Web Worker（vtk.js 的 headless 数据管线可在 worker 跑，传 transferable buffer 回主线程建 actor）。

### C2 · ~15 处 `renderWindow.render()` 绕过 `scheduleRender` 合帧器 — **P2**
切换可见性的按钮（透视/植体/神经管/气道/下颌骨/牙齿，`:4571-4583`、`:4874` 等）直接 `vtkRef.current?.renderWindow?.render?.()`，没走 `scheduleRender`（`:1148`，带 60/30fps 上限 + 合帧 + 隐藏时跳过）。单次用户点击影响很小，但范式不一致，连点时会多渲染。
- 建议：统一改走 `scheduleRender('toggle:xxx')`。

### C3 · 事件监听 add(39)/remove(32) 略不平衡 — **P3**
`src/components/dicom + src/imaging` 内 `addEventListener` 39 次、`removeEventListener` 32 次。多数是一次性/window 级，但建议逐一核对 mesh3d/全景组件多次挂载卸载时是否有未解绑的 `hhoyu:*` 监听累积。

### CPU 做得好的地方（保持）
- `scheduleRender`：交互态 60fps、静止 30fps、`document.visibilityState==='hidden'` 与 `viewerVisibleRef` 跳过渲染——非常好。
- `clinical-orchestrator.ts` 的 `commitTimer` 批量提交、`runtime-stabilizer.ts` 的 rAF 合并。

---

## 3. GPU

### G1 · 多个 WebGL 上下文，需保证模式互斥 — **P1（核对项）**
每个 Cornerstone `RenderingEngine` = 1 个 WebGL 上下文：`CornerstoneDicomViewer`、`CornerstoneMprSystem`（含 3 视口）、`CornerstoneSegmentationViewer`、`NerveCanalViewer`、`PanoramicViewer`，外加 `VtkJsBoneWindowViewer` 的 1 个 `vtkGenericRenderWindow`。各处都有 `.destroy()` / `genericRenderWindow.delete()` 清理（好）。**风险只在于多模式同时挂载**——浏览器约 16 个上下文上限，超了会丢最旧上下文导致黑屏。
- 建议：确认路由/模式切换是**卸载旧模式再挂新模式**（互斥），而非同时驻留；可在 dev 下打点统计活动上下文数。

### G2 · 采样率/质量可调（保持）
`renderer/vtkVolumeQuality.ts` 用 `setSampleDistance / setImageSampleDistance / setMaximumSamplesPerRay / setAutoAdjustSampleDistances`，`cbctVolumeRendering.ts` 有 `setSampleDistanceMultiplier` + `autoAdjustSampleDistances(true)`——体绘制有完整的质量/性能档位，交互时降采样的能力具备。建议确认“交互中降质、停手后提质”的回升逻辑接到了 `interactionActiveRef`。

---

## 4. 安全（无高危，几处加固建议）

### 做得好（保持）
- **IPC 来源校验**：`ipc/guard.ts` 的 `trustedHandle` 在每个 fs/imaging/auth 处理器前 `assertTrustedSender`，按 `senderFrame.origin === trustedOrigin` 校验——远程子框架/加载的网页无法调用原生接口。
- **路径沙箱**：读路径 `assertApprovedReadPath`（限 `APP_DATA_DIR` 或经对话框批准的根，且 `realpathSync` 解析符号链接防 junction 绕过）；写/删/JSON 用 `resolveAppDataPath` 严格限制在 `APP_DATA_DIR`。
- **ZIP 加固**：zip-slip（拒 `..`/绝对路径）+ zip-bomb（条目数 10 万上限、解压 2GB 上限）。
- **读取限幅**：`read-partial` 16MB、`read-file-chunk` 256MB 上限。

### S1 · 早启动期来源校验“放行” — **P3**
`assertTrustedSender`：`if (!trustedOrigin) return`（注释为 early-boot 边角）。理论上在 `setTrustedOrigin` 调用前注册的处理器可被无校验调用。
- 建议：确保 `setTrustedOrigin` 在 `registerFsHandlers()` 之前执行；或在未配置时**默认拒绝**。

### S2 · 写路径未做符号链接解析 — **P3（理论）**
读路径用 `realNormalized` 防符号链接逃逸，写/删路径（`resolveAppDataPath`）只 `path.resolve` 不解析符号链接。若 `APP_DATA_DIR` 内被放入指向外部的符号链接，理论上可写到目录外。风险低（该目录由 App 独占）。
- 建议：写路径也做一次 `realpathSync(dir)` 校验。

---

## 5. UI/UX

### U1 · （今日已修）3D骨面空状态遮罩盖住「打开 Mesh」按钮 + 空库死循环
空状态遮罩从 `z-20` 改 `z-[5] + pointer-events-none`；空库点击改为优雅回退 idle + 顶部温和提示；并补了「就地生成 3D 骨面」回退按钮（`pointer-events-auto`）。已修复，列此备忘。

### U2 · 「神经管」显隐按钮缺少 ●/○ 状态指示 — **P2（一致性）**
右下控制栏里 透视/植体/气道/下颌骨/牙齿 都有 `●/○`，唯独 `:4575` 的「神经管」按钮没有（它实时读 `actor.getVisibility()` 但不渲染状态）。用户看不出当前开关状态。
- 建议：给神经管按钮加 `canalVisible` 状态 + `●/○`，与其它层一致。

### U3 · 生成中遮罩仍覆盖左上工具栏 — **P3**
`meshStatus==='generating'` 的全屏 `z-20 bg-black/85` 遮罩会盖住「打开 Mesh / 骨面观察」切换按钮。生成中这些按钮本应禁用，影响不大，但视觉上工具栏被吞。
- 建议：与 idle 一致，生成遮罩也降到工具栏之下或留出顶部安全区。

### U4 · 做得好（保持）
控制栏 4200ms/900ms 自动隐藏的沉浸式交互、模式切换时 `clearRoiLocalMesh`、ROI 局部 Mesh 按钮仅在 `roiActive` 可点（防误触）——都是好的细节。

---

## 6. 建议执行顺序（投入产出比）

1. **M1 + M2**（内存：meshExtractionCache 加上限 + 体数据驱逐时 releaseVolume）— 改动小、收益大，直接抑制多病例内存增长。
2. **M3**（磁盘缓存 LRU 上限）— 防止长期占满磁盘。
3. **U2 + U3**（神经管状态指示 + 生成遮罩层级）— 纯 UI，低风险。
4. **C2**（render 调用统一走 scheduleRender）— 一致性清理。
5. **C1**（ROI 局部 Mesh worker 化）— 收益大但工程量最大，建议单独排期，且严守“不动 native/IPC/全局六层 Mesh 契约”的护栏。
6. **G1 核对 + S1/S2 加固**— 确认项 / 防御性加固。

> 护栏提醒：改影像渲染前先读 `AGENTS.md` 与 `.hoyu-skills/cbct-3d-golden-params.md`、`docs/ROI_LOCAL_MESH_AUDIT_2026-06-25.md`；改分享/OG 前先读 `.hoyu-skills/share-pipeline.md`。本轮仅审计，未触碰这些链路。
