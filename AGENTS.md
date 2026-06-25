# AGENTS.md — 给所有 AI agent 的护栏与必读

> 本文件供任何 AI 编码 agent（Claude / Cursor / Codex / 其它）进入本仓库时阅读。
> 改动相关模块前，请先读对应的"护栏文档"，**不要破坏既有链路与完整性**。

## ⚠ 关键不变量（DO NOT BREAK）

### 1. 分享链路（桌面弹窗引导 + `?action=share` 深链 + 服务端 OG）
改动"分享 / OG meta / 深链 / 帖子详情 / Electron 打开外链"前，**必读**：
- `../.hoyu-skills/share-pipeline.md`（权威要求与不变量）
- `docs/SHARE_PIPELINE_2026-06-25.md`（完整逻辑）

核心铁律（详见上面两份）：
- 分享出去的链接永远干净规范：`https://www.hhoyu.com/post/<id>`，**绝不带 `action=share` 或多余跟踪参数**（否则微信/小红书卡片空白或被判可疑/钓鱼）。
- `?action=share` 只负责"唤起浏览器 / 落地自动弹分享"，永不进入被分享的链接。
- 富卡片靠服务端 OG：`server/index.js` 的 `/post/:id` 路由按 **path 匹配、忽略查询串**，所以带不带 `?action=share` 都会拿到注入 OG 的 HTML；`<!--OG_META-->` 占位、catch-all 默认 OG、`og:url` 干净、`og:image` 绝对 https 都不可拆。
- 全局分享统一走 `src/utils/share.js` 的 `shareHhoyuContent`；桌面端不要程序化直发微信/抖音。

### 2. CBCT 3D 影像（mesh3d / 内部观察3D / ROI 局部 Mesh）
改动影像渲染前，参考：
- `.hoyu-skills/cbct-3d-golden-params.md`、`docs/GOLDEN_PARAMS_SNAPSHOT_2026-06-23.md`（黄金参数，调坏可恢复）
- `docs/ROI_LOCAL_MESH_AUDIT_2026-06-25.md`（ROI 局部 Mesh 链路）
- 禁止 `Object.entries([[...]])` 包裹质量/聚焦按钮数组（会让 id 变 '0'/'1' 导致崩溃，见黄金参数文档第九章）。
- 不要改 native（`packages/imaging-core` Rust）/ IPC / worker / 全局六层 Mesh 的稳定契约，除非明确需要并重编验证。

## 约定
- 改动用保留行尾的写法（仓库有 `.gitattributes`，`* text=auto eol=lf`）。
- 文档/护栏更新时，同步更新对应 skill 的"变更记录"。

> 详细背景见 `docs/` 与 `.hoyu-skills/`。
