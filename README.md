# 衣模 YIMU — AI 服装上身图网站

商家上传服装挂拍 / 平铺图 → 选模特与场景 → 生成模特穿着这件衣服的商品图。

这是一个**可直接打开、可直接部署**的多页站点：门禁登录页 / 营销首页 / 工作台 + 一个零依赖的接口转发层。前端流程完整可用；**没有配置供应商时是演示模式**（用示例图跑通全流程），配置后走真实生成。

---

## 目录

```
index.html                 站入口 = 登录 / 注册页（不做成营销页，后续迭代保持）
landing.html               介绍页（含可拖动的挂拍图 / 上身图对比），仅从登录页「先看看对比案例」进入
login.html                 旧地址兼容桩：跳到 index.html，保留 query 与 hash
studio.html                生成工作台（上传 → 配置 → 生成 → 下载）
reset.html                忘记密码落地页：邮件链接进来后设置新密码
netlify.toml               部署配置（函数目录、/api 路由）
.env.example               服务端环境变量模板

assets/css/site.css        全站样式（无预处理器、无构建）
assets/js/config.js        站点配置：apiBase、上传上限、Supabase 连接信息
assets/js/site.js          对比滑尺、toast、复制
assets/js/db.js            存档与登录封装：IndexedDB 本机层 + Supabase 云端层（ES Module）
assets/js/studio.js        工作台逻辑：上传压缩、配置、提示词、请求、结果、历史与登录
assets/js/auth.js          门禁页登录 / 注册 / 忘记密码接线（成功后跳转工作台）
assets/js/reset.js         重置链接落地页：校验恢复会话并更新新密码
assets/js/legacy.js        旧浏览器 / IE 兼容模式兜底提示（ES5 写法）
assets/vendor/supabase.mjs Supabase 客户端本地打包产物（esbuild 单文件 ESM），浏览器不再依赖 esm.sh / jsdelivr 等运行时 CDN
assets/img/before.jpg      你给的挂拍图（1200×1600，已压缩）
assets/img/after.jpg       你给的成图，同时用作演示模式的结果

supabase/schema.sql        Supabase 建表、RLS 策略与 Storage 桶脚本

server/local-server.js     本地服务：静态站点 + /api/tryon + /api/health + /api/image-search（零依赖）
lib/tryon-core.js          入参校验 + 提示词 + 供应商适配（前后端同一套提示词规则）
lib/image-search-core.js   网上穿搭图搜代理：供应商适配 + 字段归一化（so360 / bocha / brave / serper）
api/tryon.js               Netlify Function：POST /api/tryon
api/health.js              Netlify Function：GET /api/health
api/image-search.js        Netlify Function：POST/GET /api/image-search
```

---

## 入口约定（长期不变）

打开站点域名，第一个界面必须是**登录 / 注册页**，不做「先看营销页再登录」的落地页跳转。

- `https://yimu-model-studio.pages.dev/` → `index.html` → 登录 / 注册（登录成功进 `studio.html`）
- 登录页两条侧门：`游客进入工作台`（不阻塞体验）、`先看看对比案例` → `landing.html#case`
- **第一次来的人（登录成功或点游客进入）直接落到 `studio.html?tour=1`，即工作台里的新手教程**；`localStorage["yimu.tourDone"]` 已写过的人按原样进 `studio.html`
- 已有登录态打开根路径也不会被自动踢走，仍先看到登录页，只把「游客进入工作台」换成「以 xxx 进入工作台」
- `landing.html` 是介绍页，只作为被链接的二级页存在，导航里的「登录」回到 `index.html`
- 工作台 `studio.html` 不强制登录，导航「案例」指向 `landing.html#case`，品牌字回介绍页
- 旧地址 `/login` 仍可用：`login.html` 是跳转桩，落到 `index.html`

改版时不要把这个顺序倒过来；要加内容就加在介绍页或工作台里，不要挪到根路径。

---

## 新手引导（工作台内 5 步）

第一次打开工作台、或在首页点「用这张图走一遍完整流程」进来时，会在页面内逐层高亮讲 5 步：放服装图 → 设定模特与场景 → 点生成 → 预览与下载 → 记录自动留存。每步配一句话说明，右下角卡片可上一步 / 下一步 / 关闭。

- 第 1 步带「用这张案例图开始」按钮，直接把 `assets/img/before.jpg` 载进上传区（走与手动上传相同的压缩逻辑），访客不用自备素材也能把全流程跑完。http 失败会自动重试一次，弱网下也能载入。
- **教程内点「生成」不调用 `/api/tryon`、不消耗方舟额度**：走 `runTourDemo()`，本地跑 3 秒进度条，结果用案例 01 的成品图 `assets/img/after.jpg` 出 2 张，写一条标签为「教程示例」的记录，并自动跳到第 4 步。这条记录只留本机，不往账号/Storage 上传。
- 引导层右上角固定「教程模式 · 不消耗生成额度」提示 + 「跳过教程」按钮；跳过后写 `tourDone`，不再自动弹。
- 看完或跳过都写 `localStorage["yimu.tourDone"] = "1"`，之后不再自动弹出；顶部「新手引导」标签可随时重放。
- `studio.html?tour=1` ~ `?tour=5` 可直达任意一步，答辩演示时按需跳转，不用连点。
- 引导元素是静态 DOM，点击绑定不等云端；自动弹出等界面渲染完再开始。Supabase 客户端改成后台加载（`db.js`），CDN 慢也不拖住首屏。

---

## 三种跑法

**1. 只看页面**
双击 `studio.html` 直接进工作台（或 `landing.html` 看介绍页）。上传、配置、进度条、下载都是真实的，只是接口调用在 `file://` 下发不出去，所以停在演示模式。`index.html` 是登录门禁页，未接云端时也能从「游客进入」跳过。

**2. 本地全链路（推荐先跑这个）**
```bash
node server/local-server.js
```
打开 `http://localhost:8787/studio.html` → 展开「接入真实的生成接口」→ 接口地址填 `http://localhost:8787/api` → 保存 → 测试连通 → 生成。
默认供应商是 `mock`：链路是真的（上传 → POST → 服务端校验 → 返回 → 下载），只是返回示例图。这一层跑通，再换真供应商就只剩一个函数要改。

Supabase 客户端已本地打包到 `assets/vendor/supabase.mjs`（浏览器直连本地文件，不再走 esm.sh 等运行时 CDN）。本站未用到实时订阅，`tools/build-vendor.cjs` 用 `tools/realtime-stub.mjs` 空桩替换 `@supabase/realtime-js`（连带 phoenix WebSocket），把包体从约 227KB 压到约 169KB；三个页面 `<link rel="modulepreload">` 预拉该模块，云端客户端 8 秒未就绪即降级为本机模式，不卡在加载态。升级 `@supabase/supabase-js` 后，先 `npm install`，再执行 `node tools/build-vendor.cjs` 重新生成该产物即可。

**3. 部署到 Netlify**
```bash
node tools/build-site.js        # 生成 public/：只含两页 + assets + 404，不带 server/、lib/ 源码
npx netlify-cli deploy --build --prod
```
`netlify.toml` 已配好 `command = "node tools/build-site.js"`、`publish = "public"`、`functions = "api"`，函数走 esbuild 打包，所以 `api/*.js` 可以直接 `require("../lib/tryon-core.js")`。部署完在 Site settings → Environment variables 加供应商变量，工作台「接口地址」填 `https://你的域名/api`。

---

## 接口约定

**POST** `{apiBase}/tryon`

```json
{
  "garments": [
    { "name": "front.jpg", "dataUrl": "data:image/jpeg;base64,..." }
  ],
  "model": {
    "gender": "女", "age": "25–30", "body": "匀称",
    "skin": "自然", "hair": "长直发", "pose": "正面站立"
  },
  "scene": "米色影棚",
  "ratio": "3:4",
  "count": 2,
  "prompt": "前端预览用的提示词，服务端默认不采用"
}
```

```json
{
  "images": [{ "url": "https://..." }],
  "provider": "ark",
  "demo": false,
  "ratio": "3:4",
  "prompt": "服务端实际使用的提示词",
  "ms": 23140
}
```

失败返回对应状态码 + `{ "error": { "message": "...", "status": 502 } }`。
**GET** `{apiBase}/health` → `{ "ok": true, "provider": "mock", "demo": true }`

上限：服装图 ≤ 5 张、单张 base64 ≤ 14MB、`count` ≤ 8、比例只能是 `3:4 / 1:1 / 9:16`、场景五选一。前端上传时会先用 canvas 压到长边 1600px 再转 base64，所以实际请求通常在 1–2MB。

**POST/GET** `{apiBase}/image-search` —— 论坛站内无匹配时的手动兜底图搜（纯图片流，不接大模型总结）。

请求：`{ "query": "洛丽塔" }`（GET 走 `?query=`）。返回：

```json
{
  "images": [{ "title": "…", "thumbnail": "https://…", "image": "https://…", "url": "https://来源页", "source": "域名" }],
  "query": "洛丽塔",
  "provider": "so360"
}
```

主源 360 图片免 Key；配置了 `IMAGE_SEARCH_API_KEY` 时与博查网页图并行竞速，先出图者优先。所有源都不可用时返回 504 + `{ "error": { "message" } }`，前端降级为提示并可重试，不报错。

---

## 接真实生成：三条路

### A. 火山方舟（Seedream 系）
`.env` 里：
```
YIMU_PROVIDER=ark
ARK_API_KEY=你的密钥
ARK_MODEL=你的模型接入点 ID
```
`lib/tryon-core.js` 的 `callArk()` 给了请求骨架（`model / prompt / image / size / response_format / watermark`）。**这些字段名和尺寸取值随版本会变**，第一次接通前请对照官方文档核对一遍，特别是参考图字段（有的版本叫 `image`，有的支持多张数组）。

### B. 阿里云等专用虚拟试穿模型
这类模型是"人像图 + 服装图"两路输入，对服装细节的保真通常比通用生图更稳，但要求先有人物图（你可以固定一张模特底图来做一致性）。
接法：在 `lib/tryon-core.js` 里新写一个 `callDashScope()`，`YIMU_PROVIDER=dashscope`，参数按对方文档映射到 `ctx.images` / `ctx.prompt`。

### C. 自己搭（ComfyUI / 自训模型）
```
YIMU_PROVIDER=custom
CUSTOM_ENDPOINT=https://你的服务/tryon
CUSTOM_API_KEY=可选
```
你的服务收到 `{ prompt, images, size, count }`，返回 `{ images: [{ url }] }` 即可，前端不用改一行。

> **关键提醒：多数图像接口要的是可公网访问的 URL，不是 base64。**
> 生产环境建议：前端先把图传到对象存储（Supabase Storage / OSS / S3）拿 URL，再把 URL 传给 `/tryon`。工作台现在传 base64 只是为了让你不接存储也能把链路跑通 —— 换 URL 只需要改 `studio.js` 里 `runReal()` 的 `payload` 构造。

---

## 网上穿搭图片流（论坛兜底）

论坛搜索只匹配站内帖子；站内 0 结果且有关键词时，空态出现「看看网上相关穿搭」按钮，**手动点击才调用** `/api/image-search`，返回公开网络的穿搭图片卡片（缩略图 + 标题 + 来源回链），不自动触发、不调大模型做总结。

代理层相关性处理：查询词自动补"穿搭"后缀引导到穿搭结果；同一来源文章只出一张卡片；按标题/摘要/来源做关键词打分，剔除明星影视、历史人物、课件文档等跑题页面，并要求卡片文本命中原词或穿搭信号足够强。

环境变量（服务端，CF Pages / Netlify / 本地 `.env` 同一套）：

```
IMAGE_SEARCH_PROVIDER=so360       # 默认 360 图片（免 Key）；可选 bocha / brave / serper
IMAGE_SEARCH_API_KEY=            # bocha/brave/serper 的 Key，只存服务端环境变量，不下发前端
IMAGE_SEARCH_BASE=               # 可选，覆盖默认接口地址
IMAGE_SEARCH_COUNT=12            # 卡片上限，最大 16
```

- **主源**：360 图片结果页内嵌数据，免注册免 Key，穿搭图池最贴近场景；配了 Key 时博查在前、360 在后**并行竞速**，谁先返回有效图片就用谁。
- **超时与兜底**：360 侧 6 秒、博查侧 10 秒独立超时截断，整体 15 秒硬兜底（Worker 内 abort 未必掐断挂起连接，故用 Promise.race 单独兜底）；同关键词在 Worker 内存缓存 1 小时；前端 20 秒未返回则提示超时并可重试。
- **其他**：博查开放平台 open.bocha.cn 可注册创建 API Key；换 Brave / Serper 时改 `IMAGE_SEARCH_PROVIDER` 并填对应 Key 即可。
- **版权**：卡片只展示缩略图并回链来源页，不落库原图；图片版权归原作者与来源页面所有。
- **降级**：所有源都不可用时，前端显示提示并提供「重试」，不影响站内浏览。

---

## 存档与登录（Supabase）

生成记录默认存两层：**本机层**用 IndexedDB，游客刷新页面不丢；**云端层**接 Supabase 后，登录用户的记录归档到 Postgres，结果图转存到 Supabase Storage，绕开方舟 TOS 签名链接 24 小时失效的问题。未填 Supabase 连接信息时，云端层自动停用，本机层照常工作。历史列表点开任意一条，可回看当时上传的服装图、模特/场景/比例/张数/提示词与结果图。

### 从零开通（约 10 分钟）

1. 打开 [supabase.com](https://supabase.com) 注册 → **New project**，选区域、设数据库密码，等实例初始化完成。
2. 左侧 **SQL Editor → New query**，把仓库 `supabase/schema.sql` 整份粘贴进去 → **Run**。会建好：
   - `generations` 表（生成设定、提示词、服装图与结果图路径、时间），行级安全策略只允许读写自己的记录；
   - `generations` 存储桶，对象路径为 `<user_id>/<record_id>/input|<output>/<n>.jpg`，归属策略按路径第一段校验。
3. **Authentication → Providers → Email**：原型阶段可以关掉 **Confirm email**（注册即可登录，不用等收件箱）；正式上线建议保留邮箱确认。
   - **Authentication → URL 配置（Redirect URLs）**：把站点域名加进允许列表，例如 `https://yimu-model-studio.pages.dev/reset.html`，否则重置邮件里的链接会被 Supabase 拒绝。
4. **Project Settings → API**，复制两项：
   - **Project URL** → 填到 `assets/js/config.js` 的 `supabaseUrl`；
   - **anon public** key（新控制台叫 **publishable** key）→ 填到 `supabaseAnonKey`。
   这个 anon key 是公开的客户端 key，只能按 RLS 访问本人数据；**不要**把 service_role key 写到前端。
5. 重新打包部署：`node tools/build-cf.js`，再走现有 Cloudflare Pages 部署流程。

### 行为约定

- **本机四张 IndexedDB 表**：`records`（生成历史）、`drafts`（发帖草稿，关弹窗/刷新自动回填，发布成功后清除）、`favorites`（本地收藏/点赞镜像）、`settings`（最近搜索关键词等偏好）；关闭应用重开后数据仍在。
- **游客**：可以直接生成，记录只存在本机浏览器；清理浏览器数据会一起清掉。
- **登录后**：本机未归档的记录自动逐条上传到云端；之后新生成的图同时写本机和云端。
- **结果图持久化**：生成返回后，前端把结果图字节拉下来存成 dataURL 落本机；云端归档时再上传到 Storage，不再依赖方舟的临时签名链接。
- 免费档 Storage 约 1GB；本机 IndexedDB 受浏览器配额限制（一般几十 MB），长期大量历史以云端为准。
- **忘记密码**：登录页「忘记密码？」输入注册邮箱，Supabase 发一封重置链接邮件；点链接回到 `reset.html` 设置新密码。库里存的是密码哈希、不可逆，**无法把原密码发回邮箱**；邮件可能进垃圾箱；对不存在的邮箱也照常返回成功（防止枚举账号）。重置链接有时效，过期需重新发起。
- **浏览器兼容**：站点用了 ES Module、CSS 变量、Flex/Grid，只保证 Edge / Chrome 等现代浏览器（极速模式）正常；IE 及其兼容模式下样式与脚本会失效，页面顶部有旧浏览器兜底提示。若联想/国产浏览器把站点自动切到「IE 模式」，在地址栏右侧切回「极速模式」即可。

---

## 上线前必须处理的 5 件事

1. **密钥只在服务端。** 目前就是这样：前端没有任何密钥，`apiBase` 只是地址。
2. **收窄 CORS。** `.env` 里把 `ALLOW_ORIGIN` 从 `*` 改成你的域名。
3. **加限流和额度。** 接口模板没有账号体系，谁拿到地址都能 POST；真上线前要接登录、按账号扣额度、限制并发。
4. **素材与日志。** 图片只用于本次生成、默认不落盘；日志里绝不要打印 base64。
5. **合规。** AI 生成人物在多数电商 / 内容平台需要标注为虚拟模特；商用范围以供应商条款为准；童装涉及未成年人形象，当前版本不开放。

---

## 线上部署状态（2026-11-07）

### EdgeOne：单文件演示版（已上线）

EdgeOne Pages 的可用工具只接受**一份 HTML 文本**，不能传目录、不能跑函数。因此上线的是单文件演示版：

- **线上地址**：https://mcp.edgeone.site/share/P69H3TSHkbLnZBmW2oCJF
- **上线内容**：`deploy/衣模-单页演示版.html` —— 把首页（对比滑尺）、工作台、定价三块压成一页，样式与脚本全部内联，两张图改走公网 CDN 地址。
- **数量语义**：选 1 / 2 / 4 张就出几张卡片（本地 mock 与线上演示都按所选数量返回，同一张示例图重复，接真实供应商后每张独立生成）。
- **能力边界**：上传、设定、进度、结果、下载都是真实交互；最终图像是示例图（演示模式），**没有** `/api` 接口，也**不是**三页导航结构。

### Netlify：站点已建、构建通过，但部署被账户额度挡下（未上线）

- 站点已创建：`https://yimu-model-studio.netlify.app`（site id `42e2d047-7edd-48c4-8daa-9d45b03def74`），**目前没有发布任何内容**。
- 本地构建与函数打包都成功：`node tools/build-site.js` 生成 `public/`（5 个文件 + assets），`api/health.js`、`api/tryon.js` 用 esbuild 打包通过。
- 部署（CLI `deploy --build --prod` 与直接调 API 上传 zip 两条路都试过）返回 **403**：
  `Account credit usage exceeded - new deploys are blocked until credits are added`。
  即账户（Free / credit-free 计划）额度耗尽，平台层面阻止新部署，改代码或改配置都无法绕过。
- 恢复办法：到 Netlify 后台 Team → Billing / Plans 加 credits 或绑定支付方式，然后重跑一次
  ```bash
  node "$env:USERPROFILE\netlify-tool\node_modules\netlify-cli\bin\run.mjs" deploy --build --prod
  ```
  （本机 `netlify-cli` 装在 `%USERPROFILE%\netlify-tool`，版本 15.0.0。用 `npx netlify-cli@latest` 装不上：本机 npm 走镜像源，缺 `@netlify/edge-functions-dev@2.0.7`。）

### Cloudflare Pages：已上线（当前正式部署）

**线上地址：<https://yimu-model-studio.pages.dev>**

#### 真实出图已接通（方舟 Seedream 4.0）

线上 `GET /api/health` → `{"ok":true,"provider":"ark","demo":false}`，说明线上 Worker 已不再是演示模式。

- **实测链路**：用 `assets/img/before.jpg`（用户那张挂拍原图）打线上 `POST /api/tryon`，返回 1 张方舟真图，`provider=ark`、`demo=false`。成片是模特穿同款米色 V 领交叉针织裙、米色影棚、无水印，与目标产物一致。
- **模型 ID**：`doubao-seedream-4-0-20260415`（一次成功，未走回退）。
- **参考图格式**：直接传 `data:image/jpeg;base64,` 的 data URL 可行（347KB 请求体），不需要先把图上传到公网。
- **耗时**：本机直连方舟 11 秒/张；走 Cloudflare 边缘出境访问北京方舟 **约 45–48 秒/张**（2 张实测 97 秒）。前端超时已从 180 秒放宽到 **420 秒**，4 张约 3 分钟。
- **结果链接有效期**：方舟返回的是 TOS 签名 URL，**24 小时后失效**。要长期保存就在出图后立即下载。
- **额度**：探针与实测共消耗 4 张，方舟新账号 200 张剩余约 196 张。
- **环境变量（已写入 Pages 项目，加密存储）**：
  ```
  YIMU_PROVIDER=ark
  ARK_API_KEY=ark-****（仅后台可见，未写入任何项目文件）
  ARK_MODEL=doubao-seedream-4-0-20260415
  ```
  用 `wrangler pages secret put` 写入后必须**重新部署**才生效（已做）。
- **换模型或换 key**：重新 `secret put` 对应变量 → `pwsh -File tools\deploy-cf.ps1 -AccountId ...` 重部署即可，代码不用改。

#### 部署与复部署
项目名 `yimu-model-studio`，生产分支 `main`，账号 ID `4c7b882d0ba684ba1e2b0c283fb03e13`（不放在 URL 里的密钥类信息，仅为复部署记录）。

| 检查项 | 结果 |
| --- | --- |
| `GET /` | 200 |
| `GET /studio.html` | 200 |
| `GET /assets/js/config.js` | 200，`apiBase:"/api"` |
| `GET /api/health` | 200 `{"ok":true,"provider":"ark","demo":false}` |
| `POST /api/tryon`（真服装图，`count:1`） | 200，返回方舟真图，耗时 45.7 秒 |
| `POST /api/tryon`（`count:2`） | 200，两张独立真图，总耗时 97.2 秒 |

- **打包**：`node tools/build-cf.js` → `dist/`（静态两页 + assets + `_worker.js` 13.9KB）。`_worker.js` 由 esbuild 把 `worker/entry.mjs` 与 `lib/tryon-core.js` 打成一个 ESM，走 Pages 高级模式：`/api/tryon`、`/api/health` 由 Worker 处理，其余请求交给 `env.ASSETS`。
- **本地实测**（`wrangler pages dev dist --port 8788`）：`/api/health`、`/api/tryon`（count=4 出 4 张）、静态页均 200。
- **重新部署**（token 只需 Account 权限 `Cloudflare Pages: Edit`）：
  ```powershell
  $env:CLOUDFLARE_API_TOKEN="你的token"
  pwsh -File tools\deploy-cf.ps1 -AccountId 4c7b882d0ba684ba1e2b0c283fb03e13
  ```
  脚本会依次：打包 → 定账号 → 建/复用项目 → `wrangler pages deploy dist`。成功后打印 `https://yimu-model-studio.pages.dev`。
- **为什么必须传 `-AccountId`**：最小权限 token 调 `/client/v4/accounts` 返回 `success=true` 但 `result` 为空数组，`/memberships`、`/user` 都是 403，`wrangler whoami` 也只提示缺 `User Details:Read`。这不是 token 无效，是 Pages 权限本身不含账号读取；账号 ID 要从 dashboard 打开 Workers & Pages 后看地址栏那串 32 位十六进制。
- **环境变量**：见上文「真实出图已接通」，已写入并生效。

### 桌面版打包与下载

- **壳工程**：`desktop/main.js`（Electron 主进程）+ `desktop/preload.js`（注入 `window.YIMU_DESKTOP` 与云端接口基址）；窗口加载随包分发的本地 `public/index.html`，登录、社区与生成接口仍访问云端演示环境。
- **出包**：`npm run dist`（先 `build:site` 重建 `public/`，再 electron-builder），产物在 `dist-desktop/`：`yimu-setup-${version}.exe`（NSIS 安装包，可选安装目录、建快捷方式）与 `yimu-portable-${version}.exe`（免安装便携版）。
- **托管方式**：Cloudflare Pages 单文件上限 25 MiB，75 MB 安装包放不进静态站点；安装包上传到 GitHub Releases（v1.0.0），站点导航 / 首屏 / 收尾 CTA / 登录门禁页的「下载桌面版」按钮指向 Release 资产直链，便携版与历史版本在 Release 页查看。
- **更新版本**：改完源码 → `npm run dist` 重打 → 在 Release 页上传新资产（版本号对齐 `package.json`），站点按钮链接随版本号更新。

### 换平台的通用做法

站点要带真实接口，必须用支持服务端函数的平台（Netlify / Cloudflare Pages / Vercel / 自建）。前端一行都不用改：`assets/js/config.js` 里 `apiBase` 留空是演示模式，填 `"/api"`（同源）或完整地址就走真实接口。

---

## 已知限制（重要，别在客户面前说反）

- **纯生图 ≠ 专业试穿。** 版型大体能对上，但印花细节、品牌 logo、强反光面料、复杂刺绣容易漂移；特别宽松或超长款，垂坠感会不真实。
- **人物一致性没有解决。** 每次生成的脸都不一样，同一件衣服出 4 张会是 4 个人。要固定模特，需要 seed 或固定参考人像（方案 B 天然解决这一点）。
- **不能替代实物信息。** 尺码、面料成分、真实垂坠都无法从生成图验证。
- **演示模式的结果是示例图。** 用的是你给的第二张成图（`assets/img/after.jpg`），它不代表你自己商品生成出来的效果。
- **页面上的文案是原型设定。** 耗时已按实测改为「约 45–55 秒/张」（走 Cloudflare 访问方舟），单张成本 ¥0.20；登录与生成记录已接 Supabase，按账号计费、额度扣减尚未实现。

---

## 下一步可以做的

- **模特库**：固定 3–6 张脸做人物一致性，商家按风格选
- **批量**：导入 CSV（款号 + 图片 URL），跑队列、导出 zip
- **同款对照**：同一件的实拍图 vs 生成图并排，方便挑图
- **账号与额度**：登录与生成记录已接 Supabase（邮箱密码 + 本机归档迁移）；按账号扣额度、限制并发还没做
- **换 URL 版图片流**：前端直传对象存储，后端只收 URL（去掉 base64 后请求体积能降一个数量级）
