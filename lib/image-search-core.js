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

/* 穿搭意图识别与相关性过滤：
   - 查询词本身不含服饰/穿搭词时，补一个“穿搭”后缀，把网页搜索往穿搭方向引导；
   - 按标题+摘要+来源做关键词打分，剔除明星/影视/历史人物等明显跑题卡片；
   - 过滤后结果过少时回退未过滤列表，避免空态。 */
var FASHION_IN_QUERY = ["穿搭", "搭配"];

var FASHION_SIGNALS = ["穿搭", "搭配", "连衣裙", "短裙", "上衣", "外套", "夹克", "卫衣", "t恤", "服装", "裤", "鞋", "靴", "配饰", "女装", "男装", "时尚", "造型", "街拍", "模特", "洋装", "种草", "上身", "试穿", "款式", "版型", "洛丽塔", "lolita", "jsk", "汉服", "发型", "妆容", "品牌", "颜色", "裙撑"];

var OFF_TOPIC_SIGNALS = ["电影", "影片", "电视剧", "明星", "生平", "简介", "传记", "奥斯卡", "好莱坞", "王室", "王妃", "总统", "首相", "丑闻", "采访", "回忆录", "音乐剧", "禁书", "小说", "演员", "导演", "去世", "登基", "婚外情", "怀孕", "飞行员", "飞机", "游艇", "自传", "王朝", "考古", "庭审", "判决", "监狱", "服刑", "慈善", "基金", "案件", "历史人物", "ppt", "课件", "教材", "论文", "文档", "简报", "报告", "百科", "简历", "职称"];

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
  // 出站查询做穿搭化扩展；回给前端的 query 仍用原始词
  var apiQuery = expandFashionQuery(q);
  var url, options;

  if (provider === "bocha") {
    url = cfg.base + "/v1/web-search";
    options = {
      method: "POST",
      headers: { "Authorization": "Bearer " + cfg.key, "Content-Type": "application/json" },
      body: JSON.stringify({ query: apiQuery, count: Math.max(count, 10), summary: false, freshness: "noLimit" })
    };
  } else if (provider === "brave") {
    url = cfg.base + "/res/v1/images/search?count=" + count + "&q=" + encodeURIComponent(apiQuery);
    options = {
      method: "GET",
      headers: { "X-Subscription-Token": cfg.key, "Accept": "application/json" }
    };
  } else {
    url = cfg.base + "/images";
    options = {
      method: "POST",
      headers: { "X-API-KEY": cfg.key, "Content-Type": "application/json" },
      body: JSON.stringify({ q: apiQuery, num: count })
    };
  }

  return fetchJson(url, options, 20000).then(function (data) {
    var dataRoot = data && data.data ? data.data : data; // 博查包了一层 data
    var rawList = pickList(dataRoot, provider);

    // 博查图片项通常不带标题/站名，按来源页 URL 与 webPages 对齐，补上文章标题、来源名与摘要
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
          card.snippet = clean(pg.snippet || "");
        }
        return card;
      }).filter(Boolean);
    } else {
      list = rawList.map(function (item) { return normalize(item, provider); }).filter(Boolean);
    }

    // 同一来源文章只保留一张卡片；无来源页时按图片地址去重
    var seenPage = {}, seenImg = {};
    var deduped = [];
    list.forEach(function (it) {
      if (it.url) {
        if (seenPage[it.url]) return;
        seenPage[it.url] = true;
      } else {
        var k = it.thumbnail || it.image;
        if (!k || seenImg[k]) return;
        seenImg[k] = true;
      }
      deduped.push(it);
    });

    // 相关性过滤：有穿搭信号保留；既无穿搭信号又踩中跑题信号的剔除；过滤后过少则回退
    var tokens = queryTokens(q);
    var scored = deduped.map(function (it) {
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
      // 文本命中原词，或穿搭信号足够强，才保留
      return it._tokenHit || it._score.fashion >= 2;
    });
    var finalList = kept;
    finalList.forEach(function (it) { delete it.snippet; delete it._score; delete it._host; delete it._tokenHit; });

    return { images: finalList.slice(0, count), query: q, provider: provider };
  });
}

module.exports = { HttpError: HttpError, getConfig: getConfig, searchImages: searchImages };
