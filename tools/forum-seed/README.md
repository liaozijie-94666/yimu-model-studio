# 论坛示例帖种子工具（演示数据）

本目录用于向社区论坛批量写入演示示例帖，便于在没有真实用户发帖时展示完整的列表、分类筛选、搜索、详情与评论界面。

## 数据口径（务必在作品说明文档中保持一致）

- 这 18 条帖子均由**本人账号**（`liaozijie3899@qq.com`）登录后写入，属于**演示示例数据**，不是其他真实用户的反馈或评价。
- **未伪造点赞数与评论数**：所有帖子初始 `likes_count = 0`、`comments_count = 0`，后续由真实互动产生。
- 帖子配图为内部生图 / 本地样例（平铺、挂拍穿搭图），**不消耗方舟付费 API 额度**；图片已上传到 Supabase `forum` 存储桶。
- 分类分布：穿搭分享 6、单品展示 4、求搭配建议 3、上新预告 2、日常闲聊 3；其中 16 条带图、2 条纯文字闲聊。

## 文件说明

| 文件 | 作用 | 是否入库 |
| --- | --- | --- |
| `posts.json` | 18 条示例帖文案（标题 / 正文 / 分类 / 标签 / 配图文件名） | 是 |
| `seed-forum.mjs` | 批量写入（`seed`）与只读核验（`verify`）脚本 | 是 |
| `login.html` | 本地登录页，把本人会话写入 `localStorage` | 是 |
| `server.mjs` | 本机静态服务，含 `/save-session` 接口回写会话文件 | 是 |
| `images/` | 本地配图 JPG（大图，已上传云端，不入库） | 否（已忽略） |
| `session.json` | 本机会话令牌（临时，含 access_token，**严禁入库、严禁外发**） | 否（已忽略） |

## 使用步骤

1. 启动本机服务：`node tools/forum-seed/server.mjs`，打开 `http://127.0.0.1:5199/login.html`，用本人账号登录；页面把会话回写到 `session.json`。
2. 写入示例帖：`node tools/forum-seed/seed-forum.mjs seed`。
3. 只读核验：`node tools/forum-seed/seed-forum.mjs verify`（统计帖子数、分类、配图数、赞/评计数）。

## 安全说明

- 脚本仅使用公开 anon/publishable 密钥与本人登录会话，写入时遵守 Supabase RLS（只能写本人 `user_id` 下的记录）。
- `session.json` 已在根目录 `.gitignore` 中排除；如令牌过期，重新走 `login.html` 登录刷新即可。
