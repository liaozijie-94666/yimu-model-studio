/* 衣模 YIMU — 存档与登录封装（ES Module）
   两层存档：
     本机层：IndexedDB，游客也能用，刷新不丢；结果图以 dataURL 落本机。
     云端层：Supabase Auth（邮箱 + 密码）+ Postgres 表 generations + Storage 桶 generations。
   未在 config.js 填 supabaseUrl / supabaseAnonKey，或 CDN 加载失败时，云端方法不可用，本机层照常工作。

   表结构与存储桶策略见 supabase/schema.sql。 */

const CFG = window.YIMU_CONFIG || {};
const DB_NAME = "yimu-store";
/* 本机 IndexedDB 四张表：生成记录 / 发帖草稿 / 本地收藏 / 界面偏好与最近关键词 */
const STORE_RECORDS = "records";
const STORE_DRAFTS = "drafts";
const STORE_FAVORITES = "favorites";
const STORE_SETTINGS = "settings";
const BUCKET = "generations";
const FORUM_BUCKET = "forum";

const configured = Boolean(CFG.supabaseUrl && CFG.supabaseAnonKey);

let client = null;
let currentUser = null;
const authListeners = [];

/* ---------- 本机 IndexedDB ---------- */
function idb() {
  return new Promise(function (resolve, reject) {
    const req = indexedDB.open(DB_NAME, 2);
    req.onupgradeneeded = function () {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_RECORDS)) {
        db.createObjectStore(STORE_RECORDS, { keyPath: "id" });
      }
      if (!db.objectStoreNames.contains(STORE_DRAFTS)) {
        db.createObjectStore(STORE_DRAFTS, { keyPath: "id" });
      }
      if (!db.objectStoreNames.contains(STORE_FAVORITES)) {
        db.createObjectStore(STORE_FAVORITES, { keyPath: "id" });
      }
      if (!db.objectStoreNames.contains(STORE_SETTINGS)) {
        db.createObjectStore(STORE_SETTINGS, { keyPath: "key" });
      }
    };
    req.onsuccess = function () { resolve(req.result); };
    req.onerror = function () { reject(req.error); };
  });
}

function idbStore(store, mode, fn) {
  return idb().then(function (db) {
    return new Promise(function (resolve, reject) {
      const tx = db.transaction(store, mode);
      const req = fn(tx.objectStore(store));
      tx.oncomplete = function () { resolve(req && req.result !== undefined ? req.result : undefined); };
      tx.onerror = function () { reject(tx.error); };
    });
  });
}

async function idbPut(rec) {
  await idbStore(STORE_RECORDS, "readwrite", function (s) { return s.put(rec); });
}

async function idbAll() {
  return (await idbStore(STORE_RECORDS, "readonly", function (s) { return s.getAll(); })) || [];
}

async function idbGet(id) {
  return (await idbStore(STORE_RECORDS, "readonly", function (s) { return s.get(id); })) || null;
}

/* 通用表读写：草稿 / 收藏 / 设置 */
async function idbPutRow(store, row) {
  await idbStore(store, "readwrite", function (s) { return s.put(row); });
}

async function idbAllRows(store) {
  return (await idbStore(store, "readonly", function (s) { return s.getAll(); })) || [];
}

async function idbGetRow(store, key) {
  return (await idbStore(store, "readonly", function (s) { return s.get(key); })) || null;
}

async function idbDeleteRow(store, key) {
  await idbStore(store, "readwrite", function (s) { return s.delete(key); });
}

/* 发帖草稿：关闭弹窗 / 刷新后自动回填，发布成功后清除 */
async function draftSave(payload) {
  await idbPutRow(STORE_DRAFTS, Object.assign({ id: "post", updatedAt: Date.now() }, payload));
}

async function draftLoad() {
  return await idbGetRow(STORE_DRAFTS, "post");
}

async function draftClear() {
  await idbDeleteRow(STORE_DRAFTS, "post");
}

/* 本地收藏：与云端点赞互为镜像，离线也能记住本人收藏过的帖子 */
async function favoriteList() {
  return await idbAllRows(STORE_FAVORITES);
}

async function favoriteToggle(postId, meta) {
  const existing = await idbGetRow(STORE_FAVORITES, postId);
  if (existing) {
    await idbDeleteRow(STORE_FAVORITES, postId);
    return false;
  }
  await idbPutRow(STORE_FAVORITES, Object.assign({ id: postId, createdAt: Date.now() }, meta));
  return true;
}

/* 界面偏好 / 最近关键词 */
async function settingsGet(key, fallback) {
  const row = await idbGetRow(STORE_SETTINGS, key);
  return row && row.value !== undefined ? row.value : fallback;
}

async function settingsSet(key, value) {
  await idbPutRow(STORE_SETTINGS, { key: key, value: value, updatedAt: Date.now() });
}

/* ---------- 图片小工具 ---------- */
function dataUrlToBlob(dataUrl) {
  const [head, b64] = dataUrl.split(",");
  const mime = /data:(.*?);/.exec(head || "")?.[1] || "image/jpeg";
  const bin = atob(b64 || "");
  const arr = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
  return new Blob([arr], { type: mime });
}

function blobToDataUrl(blob) {
  return new Promise(function (resolve, reject) {
    const reader = new FileReader();
    reader.onload = function () { resolve(reader.result); };
    reader.onerror = function () { reject(reader.error); };
    reader.readAsDataURL(blob);
  });
}

async function urlToDataUrl(url) {
  if (/^data:/.test(url)) return url;
  const res = await fetch(url, { mode: "cors" });
  if (!res.ok) throw new Error("图片下载失败 HTTP " + res.status);
  return blobToDataUrl(await res.blob());
}

function safeName(name, fallback) {
  const cleaned = String(name || fallback).replace(/[^a-zA-Z0-9._-]/g, "_");
  return cleaned || fallback;
}

/* ---------- 云端 ---------- */
async function cloudUpload(prefix, index, fileName, dataUrl) {
  const blob = dataUrlToBlob(dataUrl);
  const path = prefix + "/" + index + "-" + safeName(fileName, "image.jpg");
  const { error } = await client.storage.from(BUCKET).upload(path, blob, {
    contentType: blob.type || "image/jpeg",
    upsert: true
  });
  if (error) throw error;
  return path;
}

async function cloudSave(record) {
  if (!client) throw new Error("云端服务不可用");
  if (!currentUser) throw new Error("未登录");

  const prefix = currentUser.id + "/" + record.id;
  const garmentPaths = [];
  for (let i = 0; i < record.garments.length; i++) {
    const g = record.garments[i];
    const path = await cloudUpload(prefix + "/input", i, g.name, g.dataUrl);
    garmentPaths.push({ name: g.name, path: path });
  }

  const outputPaths = [];
  for (let i = 0; i < record.outputs.length; i++) {
    const o = record.outputs[i];
    const bytes = o.dataUrl || (await urlToDataUrl(o.url));
    const path = await cloudUpload(prefix + "/output", i, "output.jpg", bytes);
    outputPaths.push({ path: path });
  }

  const row = {
    user_id: currentUser.id,
    created_at: record.createdAt,
    provider: record.provider || "",
    model: record.model || {},
    scene: record.scene || "",
    ratio: record.ratio || "",
    count: record.count || 0,
    prompt: record.prompt || "",
    garments: garmentPaths,
    outputs: outputPaths,
    note: record.note || ""
  };

  const { data, error } = await client.from("generations").insert(row).select("id").single();
  if (error) throw error;
  return data.id;
}

function publicUrl(path) {
  return client.storage.from(BUCKET).getPublicUrl(path).data.publicUrl;
}

async function cloudList() {
  if (!client || !currentUser) return [];
  const { data, error } = await client
    .from("generations")
    .select("id, created_at, provider, model, scene, ratio, count, prompt, garments, outputs, note")
    .order("created_at", { ascending: false })
    .limit(50);
  if (error) throw error;

  return (data || []).map(function (row) {
    return {
      id: row.id,
      createdAt: row.created_at,
      provider: row.provider,
      model: row.model || {},
      scene: row.scene,
      ratio: row.ratio,
      count: row.count,
      prompt: row.prompt,
      note: row.note,
      synced: true,
      garments: (row.garments || []).map(function (g) {
        return { name: g.name, url: publicUrl(g.path) };
      }),
      outputs: (row.outputs || []).map(function (o) {
        return { url: publicUrl(o.path) };
      })
    };
  });
}

/* ---------- 论坛 ---------- */
function forumDisplayName(user) {
  const email = (user && user.email) || "";
  if (!email) return "匿名用户";
  return email.split("@")[0] || "匿名用户";
}

function forumPublicUrl(path) {
  if (!client) return path;
  return client.storage.from(FORUM_BUCKET).getPublicUrl(path).data.publicUrl;
}

async function forumUpload(prefix, index, fileName, dataUrl) {
  const blob = dataUrlToBlob(dataUrl);
  const path = prefix + "/" + index + "-" + safeName(fileName, "image.jpg");
  const { error } = await client.storage.from(FORUM_BUCKET).upload(path, blob, {
    contentType: blob.type || "image/jpeg",
    upsert: true
  });
  if (error) throw error;
  return path;
}

/* 发布新帖：先建空行拿 id，再把图片传到本人目录，最后回填 images */
async function forumCreate(post) {
  if (!client) throw new Error("云端服务不可用");
  if (!currentUser) throw new Error("未登录");

  const row = {
    user_id: currentUser.id,
    title: String(post.title || "").trim(),
    body: String(post.body || "").trim(),
    category: post.category,
    tags: post.tags || [],
    author_name: forumDisplayName(currentUser),
    images: []
  };

  const { data: inserted, error: insErr } = await client
    .from("forum_posts")
    .insert(row)
    .select("id")
    .single();
  if (insErr) throw insErr;

  const postId = inserted.id;
  const prefix = currentUser.id + "/" + postId;
  const images = [];
  const files = post.images || [];
  for (let i = 0; i < files.length; i++) {
    const g = files[i];
    const path = await forumUpload(prefix, i, g.name, g.dataUrl);
    images.push({ name: g.name, path });
  }
  if (images.length) {
    const { error: updErr } = await client
      .from("forum_posts")
      .update({ images })
      .eq("id", postId);
    if (updErr) throw updErr;
  }
  return postId;
}

/* 帖子列表：category 服务端过滤，关键词在标题/正文/标签上客户端匹配 */
async function forumList(opts) {
  if (!client) return { posts: [], liked: {} };
  opts = opts || {};
  const sortCol = opts.sort === "liked" ? "likes_count" : "created_at";
  let query = client
    .from("forum_posts")
    .select("id, created_at, title, body, category, tags, images, author_name, likes_count, comments_count, user_id")
    .order(sortCol, { ascending: false })
    .limit(100);
  if (opts.category) query = query.eq("category", opts.category);

  const { data, error } = await query;
  if (error) throw error;

  let posts = data || [];
  const kw = (opts.q || "").trim().toLowerCase();
  if (kw) {
    posts = posts.filter(function (p) {
      const tags = (p.tags || []).join(" ").toLowerCase();
      return (p.title || "").toLowerCase().includes(kw)
        || (p.body || "").toLowerCase().includes(kw)
        || tags.includes(kw);
    });
  }

  const liked = {};
  if (currentUser) {
    const { data: likes } = await client
      .from("forum_likes")
      .select("post_id")
      .eq("user_id", currentUser.id);
    (likes || []).forEach(function (l) { liked[l.post_id] = true; });
  }
  return { posts, liked };
}

async function forumGet(id) {
  if (!client) return null;
  const { data, error } = await client
    .from("forum_posts")
    .select("id, created_at, title, body, category, tags, images, author_name, likes_count, comments_count, user_id")
    .eq("id", id)
    .single();
  if (error) throw error;
  return data;
}

async function forumComments(postId) {
  if (!client) return [];
  const { data, error } = await client
    .from("forum_comments")
    .select("id, body, author_name, created_at, user_id")
    .eq("post_id", postId)
    .order("created_at", { ascending: true });
  if (error) throw error;
  return data || [];
}

async function forumAddComment(postId, body) {
  if (!client) throw new Error("云端服务不可用");
  if (!currentUser) throw new Error("未登录");
  const { error } = await client.from("forum_comments").insert({
    post_id: postId,
    user_id: currentUser.id,
    body: String(body || "").trim(),
    author_name: forumDisplayName(currentUser)
  });
  if (error) throw error;
}

async function forumToggleLike(postId, liked) {
  if (!client) throw new Error("云端服务不可用");
  if (!currentUser) throw new Error("未登录");
  if (liked) {
    const { error } = await client.from("forum_likes")
      .delete()
      .eq("post_id", postId)
      .eq("user_id", currentUser.id);
    if (error) throw error;
  } else {
    const { error } = await client.from("forum_likes").insert({
      post_id: postId,
      user_id: currentUser.id
    });
    if (error) throw error;
  }
}

async function forumDeletePost(postId) {
  if (!client) throw new Error("云端服务不可用");
  if (!currentUser) throw new Error("未登录");
  const { error } = await client.from("forum_posts").delete().eq("id", postId);
  if (error) throw error;
}

async function forumDeleteComment(commentId) {
  if (!client) throw new Error("云端服务不可用");
  if (!currentUser) throw new Error("未登录");
  const { error } = await client.from("forum_comments").delete().eq("id", commentId);
  if (error) throw error;
}

/* 登录后把本机未归档的记录逐条上传到云端 */
async function migrateLocal() {
  if (!client || !currentUser) return;
  const locals = (await idbAll()).filter(function (r) { return !r.synced; });
  for (const rec of locals) {
    try {
      const cloudId = await cloudSave(rec);
      await idbPut(Object.assign({}, rec, { synced: true, cloudId: cloudId }));
    } catch (err) {
      console.warn("归档失败，保留本机记录：", err);
    }
  }
}

/* ---------- 认证 ---------- */
function subscribeAuth(cb) {
  authListeners.push(cb);
  cb(currentUser);
}

async function signIn(email, password) {
  if (!client) await loadCloud();
  if (!client) throw new Error("云端服务不可用");
  const { data, error } = await client.auth.signInWithPassword({ email, password });
  if (error) throw error;
  return data;
}

async function signUp(email, password) {
  if (!client) await loadCloud();
  if (!client) throw new Error("云端服务不可用");
  const { data, error } = await client.auth.signUp({ email, password });
  if (error) throw error;
  return data;
}

async function signOut() {
  if (!client) return;
  await client.auth.signOut();
}

/* 重置链接落地页地址：跟当前页同目录下的 reset.html */
function resetRedirectUrl() {
  try {
    var url = new URL(window.location.href);
    return url.origin + url.pathname.replace(/\/[^/]*$/, "/") + "reset.html";
  } catch (e) {
    return "reset.html";
  }
}

/* 忘记密码：给邮箱发重置链接（不返回原密码，原密码是哈希，无法还原） */
async function resetPassword(email) {
  if (!client) await loadCloud();
  if (!client) throw new Error("云端服务不可用");
  const { error } = await client.auth.resetPasswordForEmail(email, {
    redirectTo: resetRedirectUrl()
  });
  if (error) throw error;
}

/* 从邮件链接进来后，用新密码更新当前会话账号 */
async function updatePassword(password) {
  if (!client) throw new Error("云端服务不可用");
  const { data, error } = await client.auth.updateUser({ password });
  if (error) throw error;
  return data;
}

const API = {
  configured: configured,
  cloudReady: function () { return Boolean(client); },
  whenReady: function () { return cloudPromise || loadCloud(); },
  currentUser: function () { return currentUser; },
  onAuth: subscribeAuth,
  signIn: signIn,
  signUp: signUp,
  signOut: signOut,
  resetPassword: resetPassword,
  updatePassword: updatePassword,
  localSave: idbPut,
  localList: idbAll,
  localGet: idbGet,
  localDraftSave: draftSave,
  localDraftLoad: draftLoad,
  localDraftClear: draftClear,
  localFavoriteList: favoriteList,
  localFavoriteToggle: favoriteToggle,
  localSettingsGet: settingsGet,
  localSettingsSet: settingsSet,
  localMarkSynced: async function (id, cloudId) {
    const rec = await idbGet(id);
    if (rec) await idbPut(Object.assign({}, rec, { synced: true, cloudId: cloudId || null }));
  },
  cloudSave: cloudSave,
  cloudList: cloudList,
  migrateLocal: migrateLocal,
  forumCreate: forumCreate,
  forumList: forumList,
  forumGet: forumGet,
  forumComments: forumComments,
  forumAddComment: forumAddComment,
  forumToggleLike: forumToggleLike,
  forumDeletePost: forumDeletePost,
  forumDeleteComment: forumDeleteComment,
  forumPublicUrl: forumPublicUrl
};

/* 云端客户端改为后台加载：先把本机层交给界面，CDN 慢也不拖住首屏；
   8 秒仍未就绪就按失败降级，避免页面一直停在「正在加载」。 */
let cloudPromise = null;
function loadCloud() {
  if (!configured) return Promise.resolve();
  if (cloudPromise) return cloudPromise;
  var ready = import("/assets/vendor/supabase.mjs").then(function (mod) {
    client = mod.createClient(
      String(CFG.supabaseUrl).replace(/\/+$/, ""),
      CFG.supabaseAnonKey
    );
    client.auth.getSession().then(function ({ data }) {
      currentUser = data && data.session ? data.session.user : null;
      authListeners.forEach(function (cb) { cb(currentUser); });
    });
    client.auth.onAuthStateChange(function (_event, session) {
      currentUser = session ? session.user : null;
      authListeners.forEach(function (cb) { cb(currentUser); });
      if (session) migrateLocal();
    });
  });
  var timeout = new Promise(function (_, reject) {
    setTimeout(function () { reject(new Error("云端客户端加载超时（8 秒）")); }, 8000);
  });
  cloudPromise = Promise.race([ready, timeout])
    .catch(function (err) {
      console.warn("Supabase 客户端加载失败，仅使用本机存档：", err);
      client = null;
    });
  return cloudPromise;
}

async function init() {
  window.YIMU_DB = API;
  document.dispatchEvent(new CustomEvent("yimu:db-ready", { detail: API }));
  loadCloud();
}

init();
