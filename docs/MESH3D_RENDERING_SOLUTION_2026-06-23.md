# 3D骨面 渲染质量优化方案

**日期**：2026-06-23
**问题**：① 骨面/植体同色难分；② 配色不佳；③ 骨面粗糙、有破洞；④ 气道提取成方块。
**方法**：参考 3D Slicer / VTK 官方与牙科 CBCT 公开实践，分"立即生效（JS）"与"需重编（原生）"两层落地。

---

## 一、已实现

### A. 配色与材质（JS，已生效，无需重编）

依据牙科可视化的临床惯例——**骨=象牙哑光、植体=金属高光、气道=半透明蓝**——让各层一眼可分：

| 层 | 颜色 | 材质要点 | 文件 |
|---|---|---|---|
| 骨面 | 暖象牙 `#E8DFC8` | 低高光、哑光（specular 0.10 / power 12），不再塑料感 | `VtkJsMeshActorFactory.ts`（clinical 预设） |
| 植体/金属 | 钛冷灰蓝 `(0.62,0.69,0.78)` | **高高光**（specular 0.85 / power 60）模拟金属，明显区别于暖骨 | `VtkJsBoneWindowViewer.tsx`（金属块） |
| 气道 | 半透明蓝青 `(0.20,0.80,0.95)` | opacity 0.35，**默认隐藏**（分割仍粗糙时不喧宾夺主） | `VtkJsBoneWindowViewer.tsx`（气道块） |

> 临床密度配色另有惯例（蓝=高密度、红=低密度）可作为"骨密度热力图"模式备选，见下文扩展。

### B. 气道方块根因修复（原生，需 cargo 重编）

**根因**：气道阈值 `value < airway_threshold` 抓的是**全部空气**——既含内部气道腔，也含患者周围的**外部空气**。连通分量里最大的那块正是外部空气（贴着体数据外边界的巨大空腔）→ 渲染成青色方块。

**修复**（`lib.rs` 气道通道）：先用连通分量找出**接触体数据边界的分量**（外部空气必然贴边），将其剔除，只保留**内部最大连通块** = 真正的气道腔。`keep` 从 4 改为 1。

### C. 骨面平滑不足（原生，需重编）

`vtk_mesh_refine.cpp` 的 `vtkWindowedSincPolyDataFilter` 原 `SetPassBand(0.08)` 偏高（平滑很弱）。VTK 官方与文献建议曲面平滑用 **0.001 量级**。已调到 **0.02**（兼顾平滑与解剖细节）。

---

## 二、建议后续（更彻底解决骨面粗糙/破洞，附最佳实践与出处）

当前骨面 **646 万三角形**——这是把每个体素台阶都生成了面，既慢又"毛糙"。业界标准做法是"**抗锯齿 → 抽稀 → 平滑 → 补洞**"四步，建议在 `vtk_mesh_refine.cpp` 的管线里补齐：

### 1) Marching Cubes 前对 labelmap 做高斯抗锯齿（消除台阶根源）
二值 mask 直接 MC 会产生体素台阶。先 `vtkImageGaussianSmooth`（核 ~σ=1，size 5）再 MC，可从源头去台阶。文献证实"**高斯核 size 5 + 抽稀 reduction 0.1**"是精度/速度/质量的最佳平衡点。

### 2) 抽稀（6.4M → ~1M，越级提升流畅度与观感）
平滑前加 `vtkQuadricDecimation`（`SetTargetReduction(0.75~0.85)`，二次误差度量保形）。Marching Cubes 改进里普遍用 **Quadric Error Metric 边坍缩 + Taubin 平滑** 提升网格质量。
```cpp
auto decimate = vtkSmartPointer<vtkQuadricDecimation>::New();
decimate->SetInputConnection(mc->GetOutputPort());
decimate->SetTargetReduction(0.80);
```

### 3) 平滑参数（已降 passBand，可再调）
WindowedSinc 典型推荐：**iterations 20–30、passBand 0.001–0.02、featureAngle 120、非流形平滑开、坐标归一化**。骨面要保边界细节可保持 BoundarySmoothingOff。

### 4) 补洞（消除"破损"）
管线已含 `vtkFillHolesFilter`，但 `SetHoleSize(2.0)` 偏小。把 hole_size 调大（如 5~10mm 对应的体素尺度），并确认骨面通道**启用** fill_holes，可补掉皮质骨上的中小破洞。更顽固的非水密问题可参考 `pymeshfix` 思路（去自相交/奇异点后补片）。

### 5) 渲染观感（可选，JS 侧）
- **三点光照**：主光 + 补光 + 轮廓光，避免单光源死黑面（`clinical-lighting.ts` 已有基础，可增补）。
- **半透明气道用深度剥离**（depth peeling）避免穿透排序错误：`renderer.setUseDepthPeeling(true)`。
- **骨密度热力图模式**（备选）：按 HU 给骨面顶点上色（蓝=皮质骨/高密度、红=松质骨/低密度），辅助种植位点评估——对应文献中的密度可视化惯例。

---

## 三、需要重编的清单

| 改动 | 文件 | 重编 |
|---|---|---|
| 配色/材质（已实现） | `VtkJsMeshActorFactory.ts`、`VtkJsBoneWindowViewer.tsx` | 否（vite 实时） |
| 气道外部空气剔除（已实现） | `packages/imaging-core/src/lib.rs` | **是（cargo build + rename）** |
| 骨面平滑 passBand 0.02（已实现） | `packages/imaging-core/itk/vtk_mesh_refine.cpp` | **是（含 C++，CMake 会重编）** |
| 高斯抗锯齿 / 抽稀 / 补洞调参（建议） | `vtk_mesh_refine.cpp` | 是 |

**重编命令**（同前）：
```
cd F:\hhoyu-feed\twitter-feed\packages\imaging-core
cargo build --release
powershell -ExecutionPolicy Bypass -File scripts\rename-node-addon.ps1
```
> 本次改了 `.cpp`，cargo 会触发 C++ 重新编译（build.rs/CMake），耗时可能比上次长。

**预期**：气道从方块变为内部气道腔；骨面更平滑；骨/植体颜色分明。若仍偏毛糙，再上"高斯抗锯齿 + 抽稀"两步即可达到 3D Slicer 级别的观感。

---

## 参考来源
- 3D Slicer 用于 CBCT 分割与 3D 建模（牙槽骨/牙齿）：<https://www.researchgate.net/figure/D-slicer-view-of-a-CBCT-image_fig1_400652592>
- 开源牙科 CBCT 自动分割扩展 SlicerDentalSegmentator：<https://github.com/gaudot/SlicerDentalSegmentator>
- 开源牙科工具 SlicerAutomatedDentalTools（AMASSS/ALI-CBCT）：<https://github.com/DCBIA-OrthoLab/SlicerAutomatedDentalTools>
- 3D 平滑与网格简化参数（高斯核 size 5 + reduction 0.1 最优平衡）：<https://pmc.ncbi.nlm.nih.gov/articles/PMC8659505/>
- Marching Cubes 与平滑（Laplacian/Taubin/QEM）综述：<https://www.ncbi.nlm.nih.gov/pmc/articles/PMC8321043/>
- VTK `vtkWindowedSincPolyDataFilter`（Taubin、passBand）：<https://vtk.org/doc/nightly/html/classvtkWindowedSincPolyDataFilter.html>
