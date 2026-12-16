/* 衣模 YIMU — 网上穿搭图片搜索代理核心
   被 worker/entry.mjs（Cloudflare Pages）、api/image-search.js（Netlify）、
   server/local-server.js（本地开发）共用。零依赖，Node 18+ / Worker 全局 fetch。

   设计：
   - 论坛站内搜不到时，前端手动触发一次图搜，返回公开网络上的相关穿搭图片卡片；
   - 只做服务端转发与字段归一化，API Key 存服务端环境变量，不下发前端；
   - 图片版权归原作者与来源页面，前端只展示缩略图并回链来源，不落库原图。

   供应商（IMAGE_SEARCH_PROVIDER）：
   - bocha  博查（默认，国内可注册，web-search 里带 images.value，Bing 兼容结构）
   - brave  Brave 官方图片搜索 /res/v1/images/search
   - serper Serper Google Images（注意：Google 缩略图在部分网络环境可能打不开）
*/

"use strict";

var DEFAULT_BASE = {
  bocha: "https://api.bocha.cn",
  brave: "https://api.search.brave.com",
  serper: "https://google.serper.dev"
};

function HttpError(status, message) {
  var err = new Error(message);
  err.status = status;
  return err;
}

function getConfig(env) {
  env = env || (typeof process !== "undefined" && process.env) || {};
  var provider = String(env.IMAGE_SEARCH_PROVIDER || "bocha").toLowerCase();
  if (!DEFAULT_BASE[provider]) provider = "bocha";
  return {
    provider: provider,
    key: env.IMAGE_SEARCH_API_KEY || "",
    base: String(env.IMAGE_SEARCH_BASE || DEFAULT_BASE[provider]).replace(/\/+$/, ""),
    count: Number(env.IMAGE_SEARCH_COUNT || 12)
  };
}

function clean(s) {
  return String(s == null ? "" : s).replace(/\s+/g, " ").trim();
}

function domainOf(url) {
  if (!url) return "";
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch (e) {
    return "";
  }
}

/* 归一化成统一卡片结构 */
function normalize(item, provider) {
  var out = { title: "", thumbnail: "", image: "", url: "", source: "" };
  if (!item || typeof item !== "object") return null;

  if (provider === "bocha") {
    // Bing 兼容：name / contentUrl / thumbnailUrl / hostPageUrl
    out.title = clean(item.name || item.title);
    out.image = clean(item.contentUrl || item.imageUrl || item.mediaUrl);
    out.thumbnail = clean(item.thumbnailUrl || item.thumbnail?.src || out.image);
    out.url = clean(item.hostPageUrl || item.url || item.webSearchUrl);
  } else if (provider === "brave") {
    out.title = clean(item.title);
    out.image = clean(item.source_img || item.image || (item.thumbnail && item.thumbnail.original));
    out.thumbnail = clean((item.thumbnail && (item.thumbnail.src || item.thumbnail.original)) || out.image);
    out.url = clean(item.url);
  } else {
    // serper
    out.title = clean(item.title);
    out.image = clean(item.imageUrl);
    out.thumbnail = clean(item.thumbnailUrl || out.image);
    out.url = clean(item.link || item.url);
  }

  out.source = clean(item.siteName || item.source || domainOf(out.url));
  if (!out.title) out.title = out.source ? "相关穿搭图 · " + out.source : "相关穿搭图片";
  if (!out.thumbnail && !out.image) return null;
  if (!out.thumbnail) out.thumbnail = out.image;
  return out;
}

function pickList(data, provider) {
  if (!data || typeof data !== "object") return [];
  if (provider === "bocha") {
    var imgs = (data.images && data.images.value) || [];
    if (imgs.length) return imgs;
    // 个别查询 images 为空时，退回网页结果里的站点图兜底
    var pages = (data.webPages && data.webPages.value) || [];
    return pages.map(function (p) {
      return { name: p.name, url: p.url, hostPageUrl: p.url, contentUrl: p.siteIcon, siteName: p.siteName };
    });
  }
  if (provider === "brave") return data.results || [];
  return data.images || [];
}

function fetchJson(url, options, timeoutMs) {
  var controller = new AbortController();
  var timer = setTimeout(function () { controller.abort(); }, timeoutMs || 20000);
  return fetch(url, options)
    .then(function (res) {
      return res.text().then(function (text) {
        clearTimeout(timer);
        var data = null;
        try { data = text ? JSON.parse(text) : null; } catch (e) { data = null; }
        if (!res.ok) {
          var msg = (data && data.error && (data.error.message || data.error)) || text.slice(0, 300) || ("HTTP " + res.status);
          throw HttpError(res.status === 401 || res.status === 403 ? 502 : 502, "图搜接口返回 " + res.status + "：" + (typeof msg === "string" ? msg : JSON.stringify(msg)));
        }
        return data;
      });
    })
    .catch(function (err) {
      clearTimeout(timer);
      if (err && err.name === "AbortError") throw HttpError(504, "图搜接口调用超时（20 秒）");
      throw err;
    });
}

function searchImages(query, cfg) {
  var q = clean(query).slice(0, 80);
  if (q.length < 2) return Promise.reject(HttpError(400, "关键词至少 2 个字"));
  if (!cfg.key) return Promise.reject(HttpError(503, "图搜服务暂未配置：请在服务端环境变量填写 IMAGE_SEARCH_API_KEY"));

  var count = Math.min(Number(cfg.count) || 12, 16);
  var provider = cfg.provider;
  var url, options;

  if (provider === "bocha") {
    url = cfg.base + "/v1/web-search";
    options = {
      method: "POST",
      headers: { "Authorization": "Bearer " + cfg.key, "Content-Type": "application/json" },
      body: JSON.stringify({ query: q, count: Math.max(count, 10), summary: false, freshness: "noLimit" })
    };
  } else if (provider === "brave") {
    url = cfg.base + "/res/v1/images/search?count=" + count + "&q=" + encodeURIComponent(q);
    options = {
      method: "GET",
      headers: { "X-Subscription-Token": cfg.key, "Accept": "application/json" }
    };
  } else {
    url = cfg.base + "/images";
    options = {
      method: "POST",
      headers: { "X-API-KEY": cfg.key, "Content-Type": "application/json" },
      body: JSON.stringify({ q: q, num: count })
    };
  }

  return fetchJson(url, options, 20000).then(function (data) {
    var dataRoot = data && data.data ? data.data : data; // 博查包了一层 data
    var rawList = pickList(dataRoot, provider);

    // 博查图片项通常不带标题/站名，按来源页 URL 与 webPages 对齐，补上文章标题与来源名
    var list;
    if (provider === "bocha") {
      var pages = (dataRoot.webPages && dataRoot.webPages.value) || [];
      var pageByUrl = {};
      pages.forEach(function (p) { if (p && p.url) pageByUrl[p.url] = p; });
      list = rawList.map(function (item) {
        var card = normalize(item, provider);
        if (!card) return null;
        var pg = card.url ? pageByUrl[card.url] : null;
        if (pg) {
          if (clean(pg.name)) card.title = clean(pg.name);
          if (clean(pg.siteName)) card.source = clean(pg.siteName);
        }
        return card;
      }).filter(Boolean);
    } else {
      list = rawList.map(function (item) { return normalize(item, provider); }).filter(Boolean);
    }

    var seen = {};
    var images = [];
    list.forEach(function (it) {
      var k = it.url || it.thumbnail || it.image;
      if (!k || seen[k]) return;
      seen[k] = true;
      images.push(it);
    });
    return { images: images.slice(0, count), query: q, provider: provider };
  });
}

module.exports = { HttpError: HttpError, getConfig: getConfig, searchImages: searchImages };
