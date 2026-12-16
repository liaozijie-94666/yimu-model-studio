/* 论坛示例帖批量写入脚本（演示数据）
 * 用法：
 *   1. 在站点页面登录本人账号，把会话写入 ./session.json：
 *      { "access_token": "...", "user_id": "...", "email": "..." }
 *   2. node tools/forum-seed/seed-forum.mjs seed
 *      node tools/forum-seed/seed-forum.mjs verify
 * 说明：以本人身份经 Supabase REST / Storage 写入，遵守 RLS；
 *       帖子为演示示例数据，需在作品说明文档中标注。
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, "..", "..");

const SUPABASE_URL = "https://gnzdyabwcxectkymelqj.supabase.co";
const ANON_KEY = "sb_publishable_pv3Y8Tmtpe0GF2pTZVvVGA_4o1uHvHa";

const sessionFile = path.join(__dirname, "session.json");
const postsFile = path.join(__dirname, "posts.json");
const imagesDir = path.join(__dirname, "images");

const mode = process.argv[2] || "verify";

function baseHeaders(token) {
  return {
    apikey: ANON_KEY,
    Authorization: `Bearer ${token}`,
    "Content-Type": "application/json",
  };
}

async function getSession() {
  if (!fs.existsSync(sessionFile)) throw new Error("缺少 session.json");
  const session = JSON.parse(fs.readFileSync(sessionFile, "utf8"));
  if (!session.access_token || !session.user_id) throw new Error("session.json 缺少 access_token / user_id");
  return session;
}

async function apiFetch(url, options, token) {
  const res = await fetch(url, {
    ...options,
    headers: { ...baseHeaders(token), ...(options.headers || {}) },
  });
  const text = await res.text();
  let body = null;
  try { body = text ? JSON.parse(text) : null; } catch { body = text; }
  if (!res.ok) {
    throw new Error(`${res.status} ${res.statusText}: ${typeof body === "string" ? body : JSON.stringify(body)}`);
  }
  return body;
}

async function seed() {
  const session = await getSession();
  const posts = JSON.parse(fs.readFileSync(postsFile, "utf8"));
  const authorName = (session.email || "").split("@")[0] || "匿名用户";
  const now = Date.now();
  const gapMs = (26 * 60 + 30) * 60 * 1000; // 每帖错开约 26.5 小时

  console.log(`准备写入 ${posts.length} 条示例帖，作者：${authorName}（${session.user_id}）`);

  for (let i = 0; i < posts.length; i++) {
    const p = posts[i];
    const created_at = new Date(now - (posts.length - 1 - i) * gapMs).toISOString();

    const row = {
      user_id: session.user_id,
      title: p.title,
      body: p.body || "",
      category: p.category,
      tags: p.tags || [],
      images: [],
      author_name: authorName,
      created_at,
    };

    const inserted = await apiFetch(
      `${SUPABASE_URL}/rest/v1/forum_posts`,
      {
        method: "POST",
        headers: { Prefer: "return=representation" },
        body: JSON.stringify(row),
      },
      session.access_token
    );
    const postId = Array.isArray(inserted) ? inserted[0].id : inserted.id;
    console.log(`[${i + 1}/${posts.length}] 已建帖 ${postId} · ${p.category} · ${p.title}`);

    if (p.image) {
      const imgPath = path.join(imagesDir, p.image);
      if (!fs.existsSync(imgPath)) throw new Error(`配图不存在：${p.image}`);
      const bytes = fs.readFileSync(imgPath);
      const storagePath = `${session.user_id}/${postId}/0-${p.image}`;
      await apiFetch(
        `${SUPABASE_URL}/storage/v1/object/forum/${storagePath}`,
        {
          method: "POST",
          headers: {
            "Content-Type": "image/jpeg",
            "x-upsert": "true",
          },
          body: bytes,
        },
        session.access_token
      );
      const images = [{ name: p.image, path: storagePath }];
      await apiFetch(
        `${SUPABASE_URL}/rest/v1/forum_posts?id=eq.${postId}`,
        {
          method: "PATCH",
          headers: { Prefer: "return=representation" },
          body: JSON.stringify({ images }),
        },
        session.access_token
      );
      console.log(`    配图已上传：${p.image}`);
    }
  }
  console.log("全部写入完成。");
}

async function verify() {
  const session = fs.existsSync(sessionFile) ? JSON.parse(fs.readFileSync(sessionFile, "utf8")) : null;
  const token = session?.access_token || ANON_KEY;
  const rows = await apiFetch(
    `${SUPABASE_URL}/rest/v1/forum_posts?select=id,category,title,author_name,images,likes_count,comments_count,created_at&order=created_at.desc`,
    { method: "GET" },
    token
  );
  console.log(`当前帖子数：${rows.length}`);
  const byCat = {};
  for (const r of rows) byCat[r.category] = (byCat[r.category] || 0) + 1;
  console.log("分类统计：", byCat);
  for (const r of rows) {
    console.log(`- [${r.category}] ${r.title} ｜ 图 ${(r.images || []).length} ｜ 赞 ${r.likes_count} ｜ 评 ${r.comments_count} ｜ ${r.author_name}`);
  }
}

try {
  if (mode === "seed") await seed();
  else await verify();
} catch (err) {
  console.error("失败：", err.message);
  process.exit(1);
}
