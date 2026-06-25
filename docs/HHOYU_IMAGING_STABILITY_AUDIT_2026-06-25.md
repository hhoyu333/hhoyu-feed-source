# HHOYU Imaging Global Stability & Performance Audit

**日期**：2026-06-25 · **范围**：只读审计，未改任何代码 · **目标**：稳定性 / 内存 / CPU / GPU·WebGL·VTK 资源 / 重复渲染·监听·拷贝

---

## 1. Executive Summary

总体健康度：**中等偏好**。最近修复了 ROI Local Mesh 的重渲染崩溃后，无活跃 P0。主要风险集中在 **内存（polyData 进全局状态、磁盘缓存无上限）** 与 **主线程阻塞（marching cubes 同步跑）**，以及一处 **订阅泄漏（clinical-orchestrator）**。

值得肯定的现状（已核对，无需动）：
- 全部 `hhoyu:*` 事件监听都成对 `add/removeEventListener`，无重复注册（layout / viewer / panoramic / orchestrator 均有 cleanup）。
- ROI local actors 用 **viewer-local ref** 管理，只 `removeActor` 自己创建的，**从不 `removeAllActors`**（不污染全局六层）。
- VTK `genericRenderWindow.delete()` 在 cleanup 调用（`VtkJsBoneWindowViewer.tsx:3253`）；神经管 tube 创建一次（2929-2931）+ 卸载 `deleteNerveCanalTube`（3225）。
- `volumeClipping` 与 `mesh3d` 是**互斥条件渲染**（`CornerstoneViewportLayout.tsx:277/286` 三元），**不会同时挂载** → scalarData 不会持续翻倍。
- viewer 内 `subscribeClinicalState(run)` 有 `return () => unsub()`（2527）正确卸载。

**Top 风险（按优先级）**
1. **P1** `localMesh.result.layers[].polyData` 把 vtkPolyData 存进全局 `ClinicalState` → 长期不释放。
2. **P1** ROI marching cubes 在**渲染主线程同步执行**（balanced/clinical 会卡 UI）。
3. **P1** `clinical-orchestrator.mountOrchestrator` 的 `subscribeClinicalState` **未捕获/未卸载** → 订阅者累积。
4. **P1/P2** `meshDiskCache` **无容量上限 / 无 LRU** → 磁盘慢性增长。
5. **P2** ROI local actor/mapper/polyData 只 `removeActor`，未 `.delete()` → GPU buffer 滞留至 GC。
6. **P2** 现状下"生成局部牙根 Mesh"**仍会完整生成全局 Mesh 再隐藏**（上轮稳妥修复的代价）→ CPU/GPU 浪费。
7. **P3** 频繁切模式重建 WebGL context + 重传 volume texture（GPU churn）。

---

## 2. Current Architecture Map（文字版）

**主渲染链路**
```
Electron(main/preload/ipc) ──DICOM──▶ native ITK 体数据(handleId)
  └─ desktop/electron/ipc/imaging.ts → worker(imagingWorker.ts) → Rust NAPI(packages/imaging-core)
DesktopDicomPage → DicomPage → CornerstoneViewportLayout（模式路由）
  ├─ panoramic   → PanoramicViewer（CPR / 全景 / 植入）
  ├─ volumeClipping → CornerstoneClippingVolumeViewer → VtkJsBoneWindowViewer(toolbarMode='volume')
  └─ mesh3d      → VtkJsBoneWindowViewer(toolbarMode='mesh')
状态总线：ClinicalState(发布订阅) + clinical-orchestrator(快照→提交渲染)
事件总线：window 'hhoyu:*'
```

**imagingVolume 来源**：viewer 用 `nativeHandleId` 本地构建 `{ geometry{dimensions,spacing,origin,direction}, scalarData: Int16Array, renderData: vtkImageData }`（每个 viewer 实例各建一份，互斥挂载）。

**全局 Mesh 链路**：`triggerMeshExtraction` → IPC `imaging:extract-auto-bone-mesh` → worker → Rust → 六层 → `MeshLifecycleManager.addMesh` + 磁盘缓存 `meshDiskCache`。

**ROI Local Mesh 链路（新增）**：
```
按钮(volume,roiActive才可点) → setRoiLocalMeshQueued + dispatch hhoyu:generate-roi-local-mesh
  → roiLocalMeshOrchestrator(running) → dispatch hhoyu:open-mesh3d
  → CornerstoneViewportLayout 切 mesh3d
  → mesh viewer: roiSubVolume(extractRoiSubVolume) → generateRoiLocalMesh(vtk.js MC,主线程)
  → setRoiLocalMeshReady(result 含 polyData) → ClinicalState.localMesh.result
  → tryDisplayRoiLocalMesh: createRoiLocalMeshActor → renderer.addActor(viewer-local ref) + 隐藏全局六层
```

**生命周期边界**：viewer 按 mode 挂载/卸载；cleanup 删 render window、神经管 tube、ROI actors、clip planes。`ClinicalState` 跨模式持久（含 localMesh）。

---

## 3. P0 / P1 / P2 / P3 Findings

> 文件 · 函数 · 等级 · 触发 · 影响 · 建议 · 是否立即修

**P1-A polyData 进全局 ClinicalState**
- `generateRoiLocalMesh.ts:133/142` 返回 `polyData: ghostPoly/toothPoly`；`clinicalState.ts:126 setRoiLocalMeshReady(result)` 存入 `localMesh.result`。
- 触发：每次"生成局部牙根 Mesh"。影响：vtkPolyData（含 GPU 可上传的 points/polys）**长期挂在全局状态**，仅 `clearRoiLocalMesh` 才释放；重复生成时旧 result 被覆盖但中间态可能并存。
- 建议：**ClinicalState 只存 metadata**（layer kind/visible/opacity/color/stats/warnings + requestId），**polyData 放 viewer-local ref/Map**（如 `roiLocalPolyByRequestRef`），显示完即可在 viewer 内管理。可回滚（改回存 polyData）。**建议尽快修。**

**P1-B marching cubes 阻塞主线程**
- `generateRoiLocalMesh.ts`（`runMarchingCubes`/`smoothPolyData`）在 `VtkJsBoneWindowViewer` 的 consumer 同步调用（无 worker）。
- 触发：balanced(≤192³)/clinical(≤256³) 子体积。影响：UI 卡顿数百 ms~秒级。
- 建议：先 **fast 预览（128³）即时 + 高质量延后**（`requestIdleCallback`）；中期 worker 化（vtk.js 可在 worker 跑 MC，传 transferable buffers）。可回滚。

**P1-C clinical-orchestrator 订阅未卸载**
- `clinical-orchestrator.ts:114` `subscribeClinicalState(()=>…)` **未捕获返回值**；`unmountOrchestrator()`（120）只置 `ctx=null`，不卸载。
- 触发：每次 `mountOrchestrator`（viewer 挂载/切模式）新增一个永久订阅者。影响：listeners Set 累积；每次 ClinicalState 变更都会空跑这些回调（CPU 轻微浪费 + 慢性泄漏）。
- 建议：捕获 `const unsub = subscribeClinicalState(...)`，在 `unmountOrchestrator` 调 `unsub()`。低风险、可回滚。**建议尽快修。**

**P1/P2-D meshDiskCache 无上限**
- `meshDiskCache.ts`：`APP_DATA_DIR/mesh-cache/<key>.json|.bin`，**无 limit/LRU/prune**。
- 触发：每个新病例。影响：磁盘慢性增长（每病例数 MB~数十 MB）。
- 建议：加 **总容量上限 + LRU 淘汰**（按 mtime/访问时间），或保留最近 N 个病例。可回滚。

**P2-E ROI local VTK 对象未 delete**
- `VtkJsBoneWindowViewer.tsx:2456 clearRoiLocalMeshActors` 只 `renderer.removeActor(item.actor)`，未 `actor.delete()/mapper.delete()`；polyData 引用也未断。
- 影响：GPU buffer / JS 对象滞留至 GC；重复生成累积。
- 建议：清理时同时 `mapper?.delete?.()`、`actor?.delete?.()`，并断开 polyData 引用。可回滚。

**P2-F 局部流程仍生成完整全局 Mesh**
- 现状（上轮稳妥修复）：`triggerMeshExtraction` 照常跑，局部就绪后隐藏全局。
- 影响：每次"生成局部牙根 Mesh"白跑一次重量级全局提取（CPU/GPU/IPC）。
- 建议：确认稳定后，用**无副作用**方式跳过全局（仅当 localMesh active 时不 `triggerMeshExtraction`，且**不要**在 `tryDisplayRoiLocalMesh` 里反向触发 `triggerMeshExtraction`/不要把 `meshStatus`/`triggerMeshExtraction` 放进它的依赖——那正是上次崩溃根因）。中风险，需谨慎验证。

**P2-G 切模式 WebGL context 重建 + volume 重传**
- 每次 mode 切换：旧 viewer 卸载（`genericRenderWindow.delete()`）+ 新 viewer 建 context + 重新上传 volume texture。
- 影响：切换瞬时 GPU churn / 短暂卡。属架构性（互斥挂载的代价），非泄漏。
- 建议：可选缓存 volume texture / 复用 context（复杂，列 P3）。

**P3-H 调试/快照全局变量**：`window.__worldSnapshot`、`window.debug*` 等长期挂 window（小对象，影响小）。建议生产构建剥离。

**P3-I 双 viewer 各建 scalarData**：互斥挂载 → 仅切换瞬时双份。影响小。

---

## 4. Memory Hotspots

| 热点 | 路径 | 说明 | 建议 |
|---|---|---|---|
| **localMesh.result.polyData** | ClinicalState 全局 | vtkPolyData 长期驻留 | **移到 viewer-local ref**（P1-A） |
| meshDiskCache | 磁盘 | 无上限 | 加 LRU/容量上限（P1/P2-D） |
| ROI local actor/mapper/polyData | renderer | 只 removeActor 不 delete | 清理时 delete（P2-E） |
| 全局 Mesh result | worker→viewer | 每次局部流程白生成一份 | 跳过全局（P2-F） |
| scalarData | imagingVolume×viewer | 互斥挂载，瞬时双份 | 影响小（P3-I） |
| subVolume.scalarData | tryExtractRoiSubVolume | **临时拷贝，生成后即可 GC** | 现状 OK（仅 stats 留存） |

**估算**：单病例 scalarData 通常数十~上百 MB（Int16，dims³×2B）；ROI subVolume ≤256³×2B≈33MB（临时）；ROI polyData 视面数，常 1~10MB/层。最该治理的是 **polyData 不进全局** + **磁盘缓存上限**。

---

## 5. CPU Hotspots

1. **ROI marching cubes 同步主线程**（P1-B）——最大 CPU/UI 阻塞点。
2. **clinical-orchestrator 累积订阅**（P1-C）——每次状态变更空跑 N 个回调。
3. **局部流程白跑全局提取**（P2-F）——重复重量级计算。
4. 交互期已有降质（`applyRenderQuality(interacting)` + `scheduleRender` 合并）——**良好**，无需动。
5. 建议核查（未发现明显问题，建议插桩确认）：CPR 重采样是否每次 ROI 更新都重跑、横断面绘制节流。

---

## 6. GPU / WebGL Hotspots

- **WebGL context 数**：3D viewer 单 context（`genericRenderWindow` 2851），cleanup `.delete()`（3253）——**无持久泄漏**。MPR/CPR 各自 context，但模式互斥，峰值受控。
- **volume texture 重传**：切模式重建 → 重传（P2-G）。
- **ROI local buffer**：每次生成新 polyData → 新 GPU buffer；旧的未 `.delete()`（P2-E）。
- 降级策略已存在（interaction sampleDistance / FXAA-only / ghost 透明）——**良好**。
- 建议：清理 ROI 时 `mapper.delete()`；确认切模式后 context 计数回落（插桩 `getActiveContextCount`）。

---

## 7. ROI Local Mesh Pipeline Review

- **点击无反应**：已修（兜底读 `roiBoxRef.current` + 全链路日志），按钮仅 `roiActive` 可点。
- **requestId 去重**：`lastExtractedRoiRequestRef` / `lastDisplayedRoiLocalMeshRequestRef` 可靠（同 id 不重复处理/显示）。
- **subVolume dims=0**：`extractRoiSubVolume` 有"ROI AABB outside volume"保护 → 返回 dims[0,0,0] + warning；`generateRoiLocalMesh` 空 dims → "Empty ROI sub-volume"。**fail-soft 完整。**
- **world→index fallback**：内联 AABB + origin/spacing，`direction` 非 near-identity 加 warning `Direction matrix not fully applied`。偏移风险已显式告警。
- **切模式重复显示**：viewer-local ref + requestId 去重，离开 mesh 清理，**不重复叠加**。
- **重复生成清旧 actor**：`clearRoiLocalMeshActors` 在显示前调用 → 不叠加（但未 `.delete()`，见 P2-E）。
- **隐患**：polyData 进全局（P1-A）+ 主线程 MC（P1-B）+ 局部仍跑全局（P2-F）。

---

## 8. VTK Lifecycle Review

- render window：`.delete()` ✓（3253）。
- 全局 mesh actor：`MeshLifecycleManager.removeMesh(id, renderer)`（hide/show/remove）✓。
- 神经管 tube：建一次 + `deleteNerveCanalTube` ✓。
- ROI box / clip planes：`removeActor` + `deleteRoiClipPlanes`（roi-transparency）✓。
- **ROI local actor/mapper/polyData：仅 removeActor，未 delete（P2-E）** ✗ ——唯一明显缺口。

---

## 9. Event Listener Review

| 事件 | add | remove | 结论 |
|---|---|---|---|
| hhoyu:open-volume-clipping | layout:175 | 176 | ✓ |
| hhoyu:open-mesh3d | layout:202 | 203 | ✓ |
| hhoyu:generate-roi-local-mesh | orchestrator:68 | 76（uninstall）+ install 守卫 | ✓ |
| hhoyu:roi-update | viewer:3607 | 3608 | ✓ |
| hhoyu:nerve-canal-updated/-case-saved | viewer:3294/95 | 3319/20 | ✓ |
| hhoyu:cpr-coordinate-marker | viewer:3357 | 3358 | ✓ |
| hhoyu:request-canal-state / -case-saved | panoramic:1178/1245 | 1179/1248 | ✓ |
| **ClinicalState subscribe（orchestrator）** | clinical-orchestrator:114 | **无（P1-C）** | ✗ |

**结论**：window 事件**全部平衡**；唯一泄漏是 clinical-orchestrator 的 ClinicalState 订阅未卸载。

---

## 10. Recommended Instrumentation（只加日志，不大改）

统一格式：`console.info('[HHOYU Perf]', { stage, durationMs, memoryMB, actorCount, ctxCount, requestId })`

建议插桩点：
- DICOM load / volume upload / first render（init effect 各阶段）
- CPR generation duration（panoramicCompute 包裹）
- ROI apply duration（applyRoiTransparency）
- subVolume extraction（已有 `durationMs` in stats，提升为 Perf 日志）
- ROI marching cubes duration（generateRoiLocalMesh，已有 stats.durationMs）
- actor creation / render frame duration
- memory：`scalarData.byteLength`、`subVolume bytes`、`polyData 估算(points*12+polys*16)`
- `actorCount = renderer.getActors().length`、WebGL context 计数
- ClinicalState listeners 数量（暴露 `getListenerCount()` 调试）——直接验证 P1-C

---

## 11. Optimization Roadmap

- **里程碑 1（稳定性）**：P1-C 订阅卸载 → P1-A polyData 出全局 → P2-E delete 清理。
- **里程碑 2（性能）**：P1-B fast 预览 + 延后高质量 → P2-F 安全跳过全局。
- **里程碑 3（资源）**：P1/P2-D 磁盘缓存上限 → 插桩验证 → P2-G context/texture 复用（可选）。

---

## 12. Safe Fix Plan（待你确认后逐条做，均可回滚）

1. **P1-C**（最低风险先做）：`clinical-orchestrator` 捕获并在 `unmountOrchestrator` 卸载订阅。验证：`getListenerCount()` 切模式多次后不增长。
2. **P1-A**：`RoiLocalMeshLayer` 在 ClinicalState 里去掉 `polyData`（只留 metadata），polyData 存 `roiLocalPolyByRequestRef`（viewer-local Map，按 requestId）。验证：多次生成后 `localMesh.result` 不含 vtk 对象；内存曲线平。
3. **P2-E**：`clearRoiLocalMeshActors` 增加 `mapper?.delete?.()`/`actor?.delete?.()`。验证：重复生成后 actor/GPU buffer 数回落。
4. **P1/P2-D**：`meshDiskCache` 加容量上限 + LRU。验证：超限后旧文件被淘汰。
5. **P1-B / P2-F**：fast 预览 + 延后高质量；确认稳定后无副作用跳过全局（**严禁**把 `meshStatus`/`triggerMeshExtraction` 放进 `tryDisplayRoiLocalMesh` 依赖——上次崩溃根因）。
6. **插桩**（第10节）先行，量化收益后再优化 P2-G。

---

## 13. Rollback Plan

- 每条修复均为**局部、增量、可单独回退**：
  - P1-C：还原为不卸载（一行）。
  - P1-A：把 polyData 改回存 ClinicalState。
  - P2-E：移除 delete 调用。
  - P1/P2-D：移除 LRU。
  - P1-B/P2-F：还原同步生成 / 还原"全局照常跑"。
- 全程不动 native/Rust/IPC/worker、不动 Cornerstone3D/CPR/全局 Mesh 契约。
- 改前后用第10节插桩 + `debugRoiLocalMesh()` / `debugRoiSubVolumeLastStats()` 对比验证。

---

> 强约束遵守：本轮**仅审计**，未改任何代码；未发现需立即热修的 P0（上次的渲染崩溃已在前序修复）。建议从 **P1-C → P1-A → P2-E** 开始（风险最低、收益明确）。
