# 分享链路说明（桌面弹窗引导 + ?action=share 深链 + 网页 CTA）

**日期**：2026-06-25
**适用**：网页端（www.hhoyu.com）与桌面端（Electron，加载同一套前端）。
**目的**：统一全局分享；桌面端复用网页成熟分享；并避免微信/小红书分享卡片变空白或被判"可疑/钓鱼"。

---

## 一、整体流程

```
                ┌──────────────── 网页端（浏览器，含微信内置浏览器）────────────────┐
点击分享 ──▶ shareHhoyuContent()                                                  │
                │  navigator.share 可用 → 系统分享面板（成熟方式，微信/小红书/抖音）  │
                └────────────────────────────────────────────────────────────────┘

                ┌──────────────── 桌面端（Electron, navigator.share 不可用）────────┐
点击分享 ──▶ shareHhoyuContent()                                                  │
                │  1) 预拼公网卡片地址 toPublicShareUrl()（干净规范 URL）            │
                │  2) 复制「标题+说明+链接」到剪贴板                                  │
                │  3) 派发 hhoyu:show-share → ShareModal 引导弹窗                     │
                │       └─ 点「打开网页卡片去分享」→ 默认浏览器打开                    │
                │            https://www.hhoyu.com/post/<id>?action=share            │
                └────────────────────────────────────────────────────────────────┘
                                          │
                ┌──────── 浏览器落到 /post/<id>?action=share（深链直达）────────────┐
                │  App.jsx 检测 ?action=share → autoShareWanted=true                │
                │  PostDetailModal 顶部弹「一键分享」CTA → 点击触发 navigator.share   │
                │  （这一次点击=用户手势，直接弹系统分享面板，一点即分享）           │
                └────────────────────────────────────────────────────────────────┘
```

## 二、改动文件

| 文件 | 改动 |
|---|---|
| `src/utils/share.js` | 桌面分支：拼公网地址 + 复制 + 派发弹窗；`toPublicShareUrl()` **剔除 `action` 参数**；新增 `electron-web` 文案 |
| `src/components/ShareModal.jsx` | 自定义平台弹窗 → **教程引导弹窗**；「打开网页卡片」用 `?action=share` 深链 |
| `src/components/ActionBar.jsx` | 全局分享改走 `shareHhoyuContent`（网页/桌面统一） |
| `src/App.jsx` | 挂载 `ShareModal`；`/post/:id` 解析时检测 `?action=share` → 传 `autoShare` |
| `src/components/PostDetailModal.jsx` | `autoShare` 为真时顶出「一键分享」CTA → `shareHhoyuContent` |

## 三、`?action=share` 契约（务必遵守）

- **只用于"导航/唤起"**：仅在桌面端打开浏览器、以及落地页判断"是否自动弹分享"时使用。
- **绝不进入被分享的链接**：真正复制/分享出去的是**干净的规范 URL**（不带 `action`）。
  - `toPublicShareUrl()` 已 `searchParams.delete('action')`，即使误传也会被剔除。
  - 各处分享 URL 都用 `window.location.origin + '/post/' + id` 现拼（不取 `location.href`，因此天然不含 `action`）。
- **建议（网页端可选增强）**：落地页执行完 CTA 逻辑后，用 `history.replaceState` 把地址栏的 `?action=share` 去掉，避免用户手动从地址栏复制到脏链接。

## 四、微信/小红书富卡片 —— ✅ 服务端 OG meta 已实现（已核对）

分享到微信/小红书时，平台**爬虫抓取页面的 meta 标签**生成富卡片。**经核对 `server/index.js`，服务端已经做好了动态 OG 注入**，无需再加：

- **占位符**：`index.html` / `dist/index.html` 含 `<!--OG_META-->`（已确认存在）。
- **`/post/:id` 动态 OG**（`server/index.js` 约 553–595 行，路由 `^/post/(\d+)/?$`）：按帖子查库，生成
  `og:title`（`<作者> 在 HHOYU 的帖子`）、`og:description`（正文前 200 字，`escapeHtml` 防注入）、
  `og:image`（**绝对 https** `${BASE_URL}${images[0]}` / 头像 / 默认 `og-cover.jpg`）、
  `og:url`（**干净** `${BASE_URL}/post/<id>`，不含 action）、`og:type=article` + Twitter Card。
- **首页/其它路由兜底**：catch-all（约 686 行）注入 `defaultOgTags`（站点级 OG），不会空白。
- **默认图**：`public/og-cover.jpg` + `dist/og-cover.jpg`（1200×630）均存在。
- **与深链兼容**：`/post/<id>?action=share` 的查询串不影响 Express 路由匹配，爬虫/浏览器仍拿到注入 OG 的 HTML。

> 结论：**卡片不会空白**。前端分享 URL 用的就是干净的 `…/post/<id>`，与服务端 `og:url` 完全一致。

**只需在部署时复核（不是新增工作）**：

2. **URL 干净 + HTTPS + 不带可疑参数**
   - 分享链接必须是 `https://www.hhoyu.com/post/<id>`，**不带 `action=share` 等临时参数**（已保证）。
   - 避免追加 `utm_*` 等一堆跟踪参数；微信对参数多/跳转多的链接更易判"可疑"。

3. **微信额外项（如需在微信内分享卡片可控）**
   - 域名需在微信公众平台配置 **JS 安全域名**，并用 **JS-SDK（`wx.config` + `updateAppMessageShareData`）** 设置标题/描述/图标，卡片才完全可控。
   - 没接 JS-SDK 时，微信回退到 OG meta —— 所以**第 1 点的 OG 是底线**。

4. **小红书/抖音**
   - 主要也读 OG meta；图需绝对 https、可公开访问（无需登录）。
   - 内容尽量"先复制文案+链接、再粘贴发布"（桌面弹窗已自动复制），避免依赖平台抓取失败时的空描述。

## 五、部署检查清单

- [ ] 网页端部署本次 `App.jsx` + `PostDetailModal.jsx`（否则深链能打开卡片，但不自动弹 CTA）。
- [x] `/post/:id` 服务端**动态 OG meta** —— ✅ 已实现于 `server/index.js`（部署时确保 `dist/` 是最新构建、`<!--OG_META-->` 占位仍在）。
- [x] `og:image` **绝对 https**、默认图 `og-cover.jpg` 存在 —— ✅ 已满足（注意帖子首图需免登录可公开访问）。
- [ ] 确认分享链接为 `https://www.hhoyu.com/post/<id>`，**无 `action=share` / 无多余跟踪参数**。
- [ ]（可选）落地后 `replaceState` 清掉地址栏 `?action=share`。
- [ ]（可选，微信内卡片完全可控）接入微信 JS-SDK 并配置 JS 安全域名。

## 六、桌面端验证（前端，刷新即生效）

1. 点任意帖子/素材的分享 → 弹出引导弹窗（教程 + 「打开网页卡片去分享」）。
2. 点「打开网页卡片去分享」→ 默认浏览器打开 `…/post/<id>?action=share`。
3. 浏览器落地页（线上已部署后）→ 顶部「一键分享」CTA → 点击弹系统分享面板。
4. 复制出来的链接应为**干净** `https://www.hhoyu.com/post/<id>`。

---

> 一句话：**分享链接永远干净规范，`action=share` 只管"唤起"不管"分享"；卡片不空白的前提是服务端给 `/post/:id` 输出 OG meta。**
