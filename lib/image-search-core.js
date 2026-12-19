/* 衣模 YIMU — 网上穿搭图片搜索代理核心
   被 worker/entry.mjs（Cloudflare Pages）、api/image-search.js（Netlify）、
   server/local-server.js（本地开发）共用。零依赖，Node 18+ / Worker 全局 fetch。

   设计：
   - 论坛站内搜不到时，前端手动触发一次图搜，返回公开网络上的相关穿搭图片卡片；
   - 只做服务端转发与字段归一化，API Key 存服务端环境变量，不下发前端；
   - 图片版权归原作者与来源页面，前端只展示缩略图并回链来源，不落库原图。

   供应商（IMAGE_SEARCH_PROVIDER）：
   - so360 360 图片（默认，免 Key，解析结果页内嵌的图片 JSON，穿搭图池最贴近穿搭场景）
   - bocha  博查 web-search（带 images.value，需 IMAGE_SEARCH_API_KEY；作兜底）
   - brave  Brave 官方图片搜索 /res/v1/images/search
   - serper Serper Google Images（注意：Google 缩略图在部分网络环境可能打不开）
*/

"use strict";

var DEFAULT_BASE = {
  so360: "https://image.so.com",
  bocha: "https://api.bocha.cn",
  brave: "https://api.search.brave.com",
  serper: "https://google.serper.dev"
};

var UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36";

function HttpError(status, message) {
  var err = new Error(message);
  err.status = status;
  return err;
}

function getConfig(env, override) {
  env = env || (typeof process !== "undefined" && process.env) || {};
  override = override || {};
  var provider = String(override.provider || env.IMAGE_SEARCH_PROVIDER || "so360").toLowerCase();
  if (!DEFAULT_BASE[provider]) provider = "so360";
  return {
    provider: provider,
    key: env.IMAGE_SEARCH_API_KEY || "",
    base: String(env.IMAGE_SEARCH_BASE || DEFAULT_BASE[provider]).replace(/\/+$/, ""),
    count: Number(env.IMAGE_SEARCH_COUNT || 12)
  };
}

/* 边缘/本机内存缓存：同一关键词在同一隔离实例内短时间复用，避免重复跨境回源。
   Worker 模块级 Map 在温实例上跨请求保留；冷实例重建即重查，属于可接受折中。 */
var _cache = new Map();
var CACHE_TTL = 3600 * 1000;

function cacheKey(cfg, q) { return cfg.provider + "|" + q; }

function cacheGet(cfg, q) {
  var e = _cache.get(cacheKey(cfg, q));
  if (!e) return null;
  if (Date.now() - e.at > CACHE_TTL) { _cache.delete(cacheKey(cfg, q)); return null; }
  return e.value;
}

function cacheSet(cfg, q, value) {
  if (_cache.size > 200) _cache.clear();
  _cache.set(cacheKey(cfg, q), { at: Date.now(), value: value });
}

function clean(s) {
  return String(s == null ? "" : s).replace(/\s+/g, " ").trim();
}

function decodeEntities(s) {
  return clean(String(s == null ? "" : s)
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/&nbsp;/g, " "));
}

function domainOf(url) {
  if (!url) return "";
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch (e) {
    return "";
  }
}

/* 穿搭意图识别与相关性过滤：
   - 查询词本身不含服饰/穿搭词时，补一个“穿搭”后缀，把图片搜索往穿搭方向引导；
   - 按标题+摘要+来源做关键词打分，剔除明星/影视/历史人物/封面素材等明显跑题卡片；
   - 过滤后结果过少时回退未过滤列表，避免空态。 */
var FASHION_IN_QUERY = ["穿搭", "搭配"];

var FASHION_SIGNALS = ["穿搭", "搭配", "连衣裙", "短裙", "上衣", "外套", "夹克", "卫衣", "t恤", "服装", "裤", "鞋", "靴", "配饰", "女装", "男装", "时尚", "造型", "街拍", "模特", "洋装", "种草", "上身", "试穿", "款式", "版型", "洛丽塔", "lolita", "jsk", "汉服", "发型", "妆容", "品牌", "颜色", "裙撑", "lo娘", "lo裙", "套装", "衬衫", "针织", "打底", "合集", "示范", "灵感", "配色", "阔腿裤", "半身裙"];

var OFF_TOPIC_SIGNALS = ["电影", "影片", "电视剧", "明星生平", "传记", "奥斯卡", "好莱坞", "王室", "王妃", "总统", "首相", "丑闻", "回忆录", "音乐剧", "禁书", "小说", "演员", "导演", "去世", "登基", "婚外情", "怀孕", "飞行员", "自传", "王朝", "考古", "庭审", "判决", "监狱", "服刑", "案件", "历史人物", "ppt", "课件", "教材", "论文", "文档", "简报", "报告", "百科", "简历", "职称", "电子书", "阅读", "封面", "下载", "头像", "壁纸", "素材", "logo", "模型", "设计图", "划线", "消防"];

var OFF_TOPIC_HOSTS = ["book118.com", "max.book118", "docin.com", "doc88.com", "renrendoc.com", "docin.cn"];

function expandFashionQuery(q) {
  var low = q.toLowerCase();
  var has = FASHION_IN_QUERY.some(function (t) { return low.indexOf(t.toLowerCase()) >= 0; });
  return has ? q : q + " 穿搭";
}

function queryTokens(q) {
  return String(q || "").toLowerCase()
    .split(/[\s,，、/]+/)
    .filter(function (t) { return t.length >= 2 && ["穿搭", "搭配", "女装", "男装"].indexOf(t) < 0; });
}

function scoreText(text, host) {
  var low = String(text || "").toLowerCase();
  var hostLow = String(host || "").toLowerCase();
  var fashion = 0, off = 0;
  FASHION_SIGNALS.forEach(function (t) { if (low.indexOf(t.toLowerCase()) >= 0) fashion++; });
  OFF_TOPIC_SIGNALS.forEach(function (t) { if (low.indexOf(t.toLowerCase()) >= 0) off++; });
  OFF_TOPIC_HOSTS.forEach(function (h) { if (hostLow.indexOf(h) >= 0) off++; });
  return { fashion: fashion, off: off };
}

/* 归一化成统一卡片结构 */
function normalize(item, provider) {
  var out = { title: "", thumbnail: "", image: "", url: "", source: "" };
  if (!item || typeof item !== "object") return null;

  if (provider === "so360") {
    out.title = decodeEntities(item.title || item.litetitle);
    out.image = clean(item.img || item.img_url);
    out.thumbnail = clean(item.thumb || item.thumb_bak || out.image);
    out.url = clean(item.link || item.url);
    out.source = clean(item.site || item.dspurl || domainOf(out.url));
  } else if (provider === "bocha") {
    // Bing 兼容：name / contentUrl / thumbnailUrl / hostPageUrl
    out.title = clean(item.name || item.title);
    out.image = clean(item.contentUrl || item.imageUrl || item.mediaUrl);
    out.thumbnail = clean(item.thumbnailUrl || (item.thumbnail && item.thumbnail.src) || out.image);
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

  var rawSrc = typeof item.source === "string" ? item.source : "";
  out.source = clean(item.siteName || rawSrc || out.source || domainOf(out.url));
  if (!out.title) out.title = out.source ? "相关穿搭图 · " + out.source : "相关穿搭图片";
  if (!out.thumbnail && !out.image) return null;
  if (!out.thumbnail) out.thumbnail = out.image;
  return out;
}

/* 独立超时竞速：Worker 环境下 abort 未必能掐断挂起的 fetch，
   因此用 Promise.race 单独兜底，到点直接按超时拒绝，不等待挂起连接。 */
function withTimeout(promise, ms, label) {
  var timeout = new Promise(function (_, reject) {
    setTimeout(function () { reject(HttpError(504, label + " 调用超时（" + Math.round(ms / 1000) + " 秒）")); }, ms);
  });
  return Promise.race([promise, timeout]);
}

function fetchJson(url, options, timeoutMs) {
  var controller = ("AbortController" in globalThis) ? new AbortController() : null;
  if (controller && options) options.signal = controller.signal;
  var settle = function () { if (controller) controller.abort(); };
  var promise = fetch(url, options)
    .then(function (res) {
      return res.text().then(function (text) {
        settle();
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
      settle();
      throw err;
    });
  return withTimeout(promise, timeoutMs || 10000, "图搜接口");
}

function fetchText(url, options, timeoutMs) {
  var controller = ("AbortController" in globalThis) ? new AbortController() : null;
  if (controller && options) options.signal = controller.signal;
  var promise = fetch(url, options)
    .then(function (res) {
      return res.text().then(function (text) {
        if (controller) controller.abort();
        if (!res.ok) throw HttpError(502, "图片搜索返回 " + res.status);
        return text;
      });
    })
    .catch(function (err) {
      if (controller) controller.abort();
      throw err;
    });
  return withTimeout(promise, timeoutMs || 10000, "图片搜索");
}

/* 360 图片：结果页 HTML 内嵌了一批扁平图片对象（含 thumb / img / link / site / title） */
function parse360(html) {
  if (!html) return [];
  var objs = html.match(/\{[^{}]*"thumb":"[^"]+"[^{}]*\}/g) || [];
  var out = [];
  objs.forEach(function (chunk) {
    try {
      var j = JSON.parse(chunk);
      var card = normalize(j, "so360");
      if (card) out.push(card);
    } catch (e) { /* 跳过无法解析的片段 */ }
  });
  return out;
}

/* 去重：同一来源文章只保留一张；无来源页时按图片地址去重 */
function dedup(list) {
  var seenPage = {}, seenImg = {}, out = [];
  list.forEach(function (it) {
    if (it.url) {
      if (seenPage[it.url]) return;
      seenPage[it.url] = true;
    } else {
      var k = it.thumbnail || it.image;
      if (!k || seenImg[k]) return;
      seenImg[k] = true;
    }
    out.push(it);
  });
  return out;
}

/* 相关性过滤：命中原词或穿搭信号足够强；既无穿搭信号又踩中跑题信号的剔除 */
function filterRelevance(list, q) {
  var tokens = queryTokens(q);
  var scored = list.map(function (it) {
    var host = domainOf(it.url);
    var text = [it.title, it.snippet, it.source].join(" ");
    var s = scoreText(text, host);
    var low = text.toLowerCase();
    it._host = host;
    it._score = s;
    it._tokenHit = tokens.some(function (t) { return low.indexOf(t) >= 0; });
    return it;
  });
  var kept = scored.filter(function (it) {
    var docHost = OFF_TOPIC_HOSTS.some(function (h) { return it._host.indexOf(h) >= 0; });
    if (docHost || it._score.off > it._score.fashion) return false;
    return it._tokenHit || it._score.fashion >= 2;
  });
  var finalList = kept.length >= 3 ? kept : scored; // 过滤过狠时回退未过滤，避免空态
  finalList.forEach(function (it) { delete it.snippet; delete it._score; delete it._host; delete it._tokenHit; });
  return finalList;
}

/* ---- 各数据源 ---- */

function searchSo360(q, cfg) {
  var url = cfg.base + "/i?q=" + encodeURIComponent(q) + "&src=tab_www";
  return fetchText(url, {
    method: "GET",
    headers: { "User-Agent": UA, "Referer": "https://image.so.com/" }
  }, 6000).then(function (html) {
    return dedup(parse360(html));
  });
}

function searchBocha(q, cfg, count) {
  if (!cfg.key) return Promise.reject(HttpError(503, "博查兜底未配置 IMAGE_SEARCH_API_KEY"));
  var url = cfg.base + "/v1/web-search";
  var options = {
    method: "POST",
    headers: { "Authorization": "Bearer " + cfg.key, "Content-Type": "application/json" },
    body: JSON.stringify({ query: q, count: Math.max(count, 10), summary: false, freshness: "noLimit" })
  };
  return fetchJson(url, options, 10000).then(function (data) {
    var dataRoot = data && data.data ? data.data : data;
    var imgs = (dataRoot.images && dataRoot.images.value) || [];
    var pages = (dataRoot.webPages && dataRoot.webPages.value) || [];
    var pageByUrl = {};
    pages.forEach(function (p) { if (p && p.url) pageByUrl[p.url] = p; });

    var list = imgs.map(function (item) {
      var card = normalize(item, "bocha");
      if (!card) return null;
      var pg = card.url ? pageByUrl[card.url] : null;
      if (pg) {
        if (clean(pg.name)) card.title = clean(pg.name);
        if (clean(pg.siteName)) card.source = clean(pg.siteName);
        card.snippet = clean(pg.snippet || "");
      }
      return card;
    }).filter(Boolean);

    if (!list.length) {
      // 个别查询 images 为空时，退回网页结果里的站点图兜底
      list = pages.map(function (p) {
        return normalize({ name: p.name, url: p.url, hostPageUrl: p.url, contentUrl: p.siteIcon, siteName: p.siteName }, "bocha");
      }).filter(Boolean);
    }
    return dedup(list);
  });
}

function searchBrave(q, cfg, count) {
  var url = cfg.base + "/res/v1/images/search?count=" + count + "&q=" + encodeURIComponent(q);
  return fetchJson(url, {
    method: "GET",
    headers: { "X-Subscription-Token": cfg.key, "Accept": "application/json" }
  }, 10000).then(function (data) {
    return dedup((data.results || []).map(function (it) { return normalize(it, "brave"); }).filter(Boolean));
  });
}

function searchSerper(q, cfg, count) {
  var url = cfg.base + "/images";
  return fetchJson(url, {
    method: "POST",
    headers: { "X-API-KEY": cfg.key, "Content-Type": "application/json" },
    body: JSON.stringify({ q: q, num: count })
  }, 10000).then(function (data) {
    return dedup((data.images || []).map(function (it) { return normalize(it, "serper"); }).filter(Boolean));
  });
}

function runSource(provider, q, cfg, count) {
  switch (provider) {
    case "bocha": return searchBocha(q, cfg, count);
    case "brave": return searchBrave(q, cfg, count);
    case "serper": return searchSerper(q, cfg, count);
    default: return searchSo360(q, cfg);
  }
}

function searchImages(query, cfg) {
  var q = clean(query).slice(0, 80);
  if (q.length < 2) return Promise.reject(HttpError(400, "关键词至少 2 个字"));

  var cached = cacheGet(cfg, q);
  if (cached) return Promise.resolve(cached);

  var count = Math.min(Number(cfg.count) || 12, 16);
  // 出站查询做穿搭化扩展；回给前端的 query 仍用原始词
  var apiQuery = expandFashionQuery(q);

  // 数据源：配了 Key 时博查在前（边缘回源稳定、3–4 秒），配置源作为补充并行竞速；
  // 谁先返回有效图片就用谁，单个源卡住/超时不再阻塞整体（Worker 侧中止未必掐断挂起连接）。
  var sources = [cfg.provider];
  if (cfg.provider !== "bocha" && cfg.key) sources.unshift("bocha");

  var lastError = null;
  var winner = new Promise(function (resolve) {
    var pending = sources.length;
    sources.forEach(function (provider) {
      runSource(provider, apiQuery, cfg, count)
        .then(function (list) {
          if (list && list.length) { resolve({ provider: provider, list: list }); return; }
          pending -= 1;
          if (pending === 0) resolve(null);
        })
        .catch(function (err) {
          lastError = err;
          pending -= 1;
          if (pending === 0) resolve(null);
        });
    });
  });

  return withTimeout(winner, 15000, "图搜整体").then(function (hit) {
    if (!hit) {
      if (lastError) throw lastError;
      return { images: [], query: q, provider: cfg.provider };
    }
    var filtered = filterRelevance(hit.list, q).slice(0, count);
    var result = { images: filtered, query: q, provider: hit.provider };
    cacheSet(cfg, q, result);
    return result;
  });
}

module.exports = { HttpError: HttpError, getConfig: getConfig, searchImages: searchImages };
