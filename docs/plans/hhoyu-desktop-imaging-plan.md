# HHOYU Dental Imaging Client — 完整改造计划

> Historical plan only. The implemented workspace has been consolidated under
> `/dicom`. Use `docs/DICOM_WORKSPACE_ARCHITECTURE.md` for current extension
> rules and rendering constraints.

## 现有项目分析

### 已有基础设施
| 模块 | 状态 | 可复用 |
|------|------|--------|
| 用户系统 | JWT auth, 4级角色(admin/provincial/city/user) | ✅ 全部复用 |
| 积分系统 | user_coins, coin_transactions, coin_shop_items | ✅ 全部复用 |
| 私信 | messages 表, 支持 media_url/media_type | ✅ 全部复用 |
| 帖子 | posts + likes + bookmarks + replies + retweets | ✅ 全部复用 |
| AI | 多 Provider(DeepSeek/OpenAI/Qwen/SD/火山引擎) | ✅ 全部复用 |
| 通知 | notifications 表 | ✅ 全部复用 |
| 素材库 | creator_assets, article_assets, ai_generated_assets | ✅ 扩展 |
| DICOM | cornerstone3D viewer (2D/MPR/3D/剪裁) | ✅ 现有组件移植 |
| 数据库 | SQLite (better-sqlite3) | ✅ 本地 + 云端双实例 |

### 技术栈
- 前端: React 18 + Vite 8 + Tailwind CSS 3 + React Router 7
- 后端: Express 5 + better-sqlite3 + JWT
- DICOM: cornerstone3D v4 (core/tools/dicom-image-loader) + vtk.js

---

## 改造计划 (11 阶段)

### 阶段 1: Electron 基础结构 [预计 2-3 小时]

**目标**: 可启动的 Electron 壳，加载现有网站作为 webview 验证通信

**文件清单**:
```
desktop/                          # 新建目录
├── package.json                  # Electron + electron-builder 配置
├── electron-builder.yml          # 打包配置
├── tsconfig.json                 # TypeScript 配置
├── src/
│   ├── main/                     # 主进程
│   │   ├── index.ts              # 入口, BrowserWindow 创建
│   │   ├── preload.ts            # 预加载脚本, contextBridge
│   │   ├── ipc/
│   │   │   ├── auth.ts           # token 本地存储与同步
│   │   │   ├── fs.ts             # 本地文件读取 (DICOM)
│   │   │   ├── gpu.ts            # GPU 状态监控
│   │   │   └── updater.ts       # 自动更新预留
│   │   └── menu.ts              # 菜单栏
│   └── renderer/                 # 渲染进程 (复用现有前端)
│       └── index.html            # 入口 HTML
├── resources/                    # 图标等资源
└── scripts/                      # 构建脚本
```

**关键决策**:
- Electron 版本: 33.x (最新稳定)
- 渲染进程: 直接加载 Vite dev server (开发) / 打包内嵌 (生产)
- 现有前端代码保留在 `twitter-feed/` 不变, Electron 渲染进程引用
- 通过 `contextBridge` 暴露 IPC API

---

### 阶段 2: 登录打通 [预计 1 小时]

**目标**: 客户端使用网站账号登录，token 持久化

**实现**:
1. preload.ts 暴露 `electronAPI.auth.login(username, password)`
2. 主进程调用 `POST /api/auth/login` 获取 JWT
3. token 保存到 `electron-store` (加密存储)
4. 渲染进程通过 IPC 获取 token 注入请求头
5. 登录页复用现有 AuthModal 组件
6. 顶部栏显示用户信息 (头像/昵称/积分/VIP)

---

### 阶段 3: DICOM 导入 [预计 2 小时]

**目标**: 本地文件夹选择/拖拽导入 DICOM 序列

**新增**:
```
desktop/src/main/ipc/dicom.ts    # 主进程 DICOM 文件读取
src/services/dicom/localImport.js # 前端 DICOM 导入服务
```

**功能**:
1. `dialog.showOpenDialog` 选择文件夹
2. 递归扫描 `.dcm` 文件
3. `dicom-parser` 解析 metadata (不加载像素数据)
4. 按 SeriesInstanceUID 分组
5. 显示序列预览卡片 (modality, slices, spacing, manufacturer)
6. 导入到本地 SQLite 病例库

---

### 阶段 4: Axial Viewer [预计 1 小时]

**目标**: 基本 2D DICOM 查看器 (单序列切片浏览)

**复用**: 现有 `CornerstoneDicomViewer.tsx` + `DicomViewer2D.jsx`
**改动**: `wadouri:` → 本地文件路径 (通过自定义 imageLoader)
**功能**: 窗宽窗位调节, 切片滚动, 缩放平移

---

### 阶段 5: MPR [预计 2 小时]

**目标**: 三平面联动 + 十字定位线

**复用**: 现有 `CornerstoneMprViewer.tsx`
**新增**: 十字线渲染, 三平面点击同步, 坐标/灰度值显示

---

### 阶段 6: 测量工具 [预计 2 小时]

**目标**: 长度/角度/ROI + 种植辅助测量

**新增**:
```
src/components/dicom/MeasurementTools.tsx     # 测量工具栏
src/components/dicom/MeasurementPanel.tsx     # 测量列表面板
src/services/dicom/measurements.js           # 测量数据管理 (JSON)
```

**种植辅助测量**:
- 牙槽嵴高度
- 牙槽嵴宽度
- 距神经管距离
- 距上颌窦距离
- 距邻牙距离

---

### 阶段 7: 神经管绘制 [预计 3 小时]

**目标**: 下颌神经管手动绘制 + 3D 投影

**新增**:
```
src/components/dicom/NerveCanalTool.tsx       # 神经管绘制工具
src/components/dicom/NerveCanalPanel.tsx      # 神经管列表面板
src/services/dicom/nerveCanal.js             # 曲线插值 + JSON
```

**功能**:
1. 手动逐点在 Axial/Coronal/Sagittal 上打点
2. Catmull-Rom 曲线插值
3. 节点可拖动编辑
4. 半径可调
5. 3D Volume 中渲染为管状
6. 三视图投影显示
7. 导出 `nerve_canals.json`

---

### 阶段 8: 3D Volume + 病例素材 [预计 2 小时]

**目标**: 3D Volume Rendering + 病例截图生成

**复用**: `CornerstoneClippingVolumeViewer.tsx`, `CornerstoneVolumeViewer.tsx`
**新增**:
```
src/components/dicom/CaseExporter.tsx         # 病例素材导出面板
src/services/dicom/screenshotService.js       # 截图生成
```

**截图输出**:
- `cover.webp` (512 thumb + 1920 full)
- `axial.webp`, `coronal.webp`, `sagittal.webp`, `3d.webp`
- `measurements.json`, `nerve_canals.json`, `metadata.json`

---

### 阶段 9: DICOM 脱敏 + 上传同步 [预计 2 小时]

**目标**: 脱敏后上传素材到云端

**新增**:
```
src/services/dicom/anonymizer.js              # 脱敏工具
src/components/dicom/UploadCenter.tsx         # 上传同步面板
```

**脱敏规则**: 移除 PatientName, PatientID, BirthDate, InstitutionName 等
**上传内容**: 仅 WebP/PNG 截图 + JSON metadata (禁止 .dcm)
**上传队列**: 失败重试, 进度显示, 断点续传预留

---

### 阶段 10: 网站联动 [预计 3 小时]

**目标**: 云端病例卡片 + 私信/帖子联动

**新增数据库表** (服务端):
```sql
imaging_cases       -- 云端病例 (anonymized)
imaging_assets      -- 病例素材 (截图/JSON)
imaging_measurements -- 测量记录
imaging_nerve_canals -- 神经管记录
imaging_shares      -- 分享记录
```

**新增 API**:
```
POST /api/imaging/cases           # 创建病例
POST /api/imaging/assets          # 上传素材
POST /api/imaging/measurements    # 上传测量
POST /api/imaging/nerve-canals    # 上传神经管
POST /api/imaging/send-to-dm      # 发送病例卡片到私信
POST /api/imaging/create-post     # 创建含病例卡片的帖子
GET  /api/imaging/cases/:id       # 获取病例详情
```

**新增前端组件**:
```
src/components/imaging/CaseCard.jsx           # 病例卡片 (私信/帖子内嵌)
src/components/imaging/CaseDetailModal.jsx    # 病例详情弹窗
src/components/imaging/ImagingLibrary.jsx     # 云端病例库页面
```

**私信联动**: 发送含 cover + 标题 + 测量摘要的 CaseCard
**帖子联动**: 创建帖子时可插入 CaseImagingCard 组件

---

### 阶段 11: 打包 + 自动更新 [预计 2 小时]

**目标**: Windows/macOS 可安装包

**electron-builder 配置**:
- Windows: .exe (NSIS) + .msi
- macOS: .app + .dmg (arm64 + x64)
- Apple Silicon 优先
- 代码签名预留 (env 变量)
- 自动更新: electron-updater 预留

---

## 本地数据库设计 (客户端 SQLite)

```sql
-- 本地病例库
CREATE TABLE local_cases (
  case_local_id TEXT PRIMARY KEY,
  patient_alias TEXT NOT NULL,
  modality TEXT,
  study_date TEXT,
  imported_at TEXT DEFAULT (datetime('now')),
  image_count INTEGER,
  voxel_size TEXT,
  dicom_dir TEXT NOT NULL,            -- 原始 DICOM 文件夹路径
  has_cloud_sync INTEGER DEFAULT 0,
  cloud_case_id INTEGER,
  metadata_json TEXT                   -- 序列信息 JSON
);

-- 本地测量记录
CREATE TABLE local_measurements (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  case_local_id TEXT REFERENCES local_cases(case_local_id),
  type TEXT,                          -- length/angle/roi/implant
  label TEXT,
  data_json TEXT,                     -- 测量数据
  created_at TEXT DEFAULT (datetime('now'))
);

-- 本地神经管
CREATE TABLE local_nerve_canals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  case_local_id TEXT REFERENCES local_cases(case_local_id),
  side TEXT,                          -- left/right
  radius REAL,
  points_json TEXT,                   -- 控制点
  curve_json TEXT,                    -- 插值曲线
  created_at TEXT DEFAULT (datetime('now'))
);
```

---

## 关键架构决策

1. **Web ↔ Desktop 代码共享**: 所有 DICOM 组件在 `src/components/dicom/` 下，路径用 `file://` protocol 时自动切换本地 imageLoader
2. **云端数据库扩展**: 服务端新增 imaging_* 表，与现有 posts/messages 通过外键关联
3. **安全边界**: 客户端可读写本地文件，服务端只接收脱敏后的非 DICOM 数据
4. **IPC 通信**: Electron 主进程暴露有限 API (文件读取/选择、token 管理、GPU 查询)，渲染进程通过 contextBridge 调用
5. **双数据库**: 客户端用本地 SQLite 存病例索引（不存像素），服务端用云数据库存脱敏素材

---

## 文件改动汇总

| 操作 | 路径 | 说明 |
|------|------|------|
| 新建 | `desktop/` | Electron 项目 |
| 新建 | `src/pages/imaging/` | 本地工作站页面 |
| 修改 | `src/App.jsx` | 新增 imaging 路由 |
| 新建 | `server/routes/imaging.js` | 影像 API |
| 新建 | `server/db/migrations/XXX_imaging.sql` | 数据库迁移 |
| 修改 | `server/index.js` | 注册 imaging 路由 |
| 新建 | `src/components/imaging/` | 病例卡片等组件 |

---

## 禁止事项

- ❌ 不上传原始 .dcm 文件 (默认, 可配置白名单)
- ❌ 不硬编码 Windows 路径 (反斜杠/C:)
- ❌ 不在主线程解析 DICOM (必须 Worker)
- ❌ AI 不自动诊断
- ❌ 私信/帖子不直接加载原始 DICOM

## 完成标准

每阶段必须满足: 无 JS 错误, 浏览器验证, 实际可交互
