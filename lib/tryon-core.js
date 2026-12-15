/* 衣模 YIMU — 生成接口核心逻辑
   被 server/local-server.js 与 api/tryon.js 共用。
   零依赖，Node 18+（依赖全局 fetch）。
   供应商适配：mock（本地连通测试）/ ark（火山方舟 Seedream 系）/ custom（自己填） */

"use strict";

var RATIO_SIZE = {
  "3:4": "1536x2048",
  "1:1": "2048x2048",
  "9:16": "1152x2048"
};

var ALLOWED = {
  model: ["gender", "age", "body", "skin", "hair", "pose"],
  gender: ["女", "男"],
  scene: ["米色影棚", "城市街拍", "咖啡馆", "户外自然光", "纯白底"],
  ratio: ["3:4", "1:1", "9:16"]
};

var MAX_GARMENTS = 5;
var MAX_DATA_URL = 14 * 1024 * 1024; /* 单张 base64 上限，约 10MB 原图 */
var MAX_COUNT = 8;

function HttpError(status, message) {
  var err = new Error(message);
  err.status = status;
  return err;
}

/* ---------- 配置 ---------- */
function getConfig() {
  var env = process.env;
  return {
    provider: String(env.YIMU_PROVIDER || "mock").toLowerCase(),
    useClientPrompt: String(env.USE_CLIENT_PROMPT || "0") === "1",
    ark: {
      base: (env.ARK_BASE_URL || "https://ark.cn-beijing.volces.com/api/v3").replace(/\/+$/, ""),
      key: env.ARK_API_KEY || "",
      model: env.ARK_MODEL || ""
    },
    custom: {
      url: env.CUSTOM_ENDPOINT || "",
      key: env.CUSTOM_API_KEY || ""
    },
    publicBase: (env.PUBLIC_BASE_URL || "").replace(/\/+$/, "")
  };
}

/* ---------- 提示词（与前端 buildPrompt 保持一致） ---------- */
function buildPrompt(model, scene, ratio) {
  var m = model || {};
  var lines = [
    "把服装图里的这件衣服穿在模特身上，重新拍一张商品图。",
    "模特：" + m.gender + "性，" + m.age + " 岁，" + m.body + "身形，" + m.skin + "肤色，" + m.hair + "，" + m.pose + "。",
    "场景：" + scene + "，光线柔和统一，地面与背景的关系自然。",
    "服装：以第 1 张图为准，保留版型、领口、袖长、腰线、图案、纽扣与走线，颜色不偏移，不添加原图没有的装饰。",
    "构图：人物全身入画，服装是画面主体，" + ratio + " 比例，四周留安全边距。",
    "限制：画面里不出现文字、水印、品牌标识或多余配饰。"
  ];
  return lines.join("\n");
}

/* ---------- 入参校验 ---------- */
function validate(payload) {
  if (!payload || typeof payload !== "object") throw HttpError(400, "请求体不是 JSON 对象");

  var garments = Array.isArray(payload.garments) ? payload.garments : [];
  if (!garments.length) throw HttpError(400, "至少需要一张服装图（garments）");
  if (garments.length > MAX_GARMENTS) throw HttpError(400, "服装图最多 " + MAX_GARMENTS + " 张");

  var images = garments.map(function (g, i) {
    var dataUrl = g && (g.dataUrl || g.url);
    if (!dataUrl || typeof dataUrl !== "string") throw HttpError(400, "第 " + (i + 1) + " 张图缺少 dataUrl");
    if (!/^data:image\//.test(dataUrl) && !/^https?:\/\//.test(dataUrl)) {
      throw HttpError(400, "第 " + (i + 1) + " 张图需要是 data URL 或 http(s) 地址");
    }
    if (dataUrl.length > MAX_DATA_URL) throw HttpError(413, "第 " + (i + 1) + " 张图太大，压缩后再上传");
    return { name: String((g && g.name) || "garment-" + (i + 1)).slice(0, 80), dataUrl: dataUrl };
  });

  var m = payload.model && typeof payload.model === "object" ? payload.model : {};
  var model = {};
  ALLOWED.model.forEach(function (key) {
    model[key] = String(m[key] || "").slice(0, 24);
  });
  if (!model.gender) model.gender = "女";

  var scene = ALLOWED.scene.indexOf(payload.scene) >= 0 ? payload.scene : ALLOWED.scene[0];
  var ratio = ALLOWED.ratio.indexOf(payload.ratio) >= 0 ? payload.ratio : "3:4";

  var count = Number(payload.count || 1);
  if (!isFinite(count)) count = 1;
  count = Math.max(1, Math.min(MAX_COUNT, Math.round(count)));

  return { images: images, model: model, scene: scene, ratio: ratio, count: count };
}

/* ---------- 供应商：mock ---------- */
function callMock(ctx) {
  var base = ctx.publicBase || "";
  return Promise.resolve([
    { url: base + "/assets/img/after.jpg", demo: true }
  ]);
}

/* ---------- 供应商：火山方舟（Seedream 系列）
   注意：字段名与模型 ID 以官方文档 / 控制台为准，这里给的是可直接改的骨架。 ---------- */
function callArk(ctx, cfg) {
  if (!cfg.ark.key || !cfg.ark.model) {
    throw HttpError(500, "ARK_API_KEY 或 ARK_MODEL 没有配置");
  }
  var body = {
    model: cfg.ark.model,
    prompt: ctx.prompt,
    image: ctx.images, /* 参考图：建议传公网可访问的 URL；是否接受 data URL 以文档为准 */
    size: RATIO_SIZE[ctx.ratio] || "1536x2048",
    response_format: "url",
    watermark: false
  };

  return fetchJson(cfg.ark.base + "/images/generations", body, cfg.ark.key)
    .then(function (data) {
      var items = data.data || data.images || [];
      var out = items.map(function (item) {
        if (!item) return null;
        if (item.url) return { url: item.url };
        if (item.b64_json) return { url: "data:image/png;base64," + item.b64_json };
        return null;
      }).filter(Boolean);
      if (!out.length) throw HttpError(502, "供应商没有返回图片：" + shortJson(data));
      return out;
    });
}

/* ---------- 供应商：自定义（把自己的模型服务接进来） ---------- */
function callCustom(ctx, cfg) {
  if (!cfg.custom.url) throw HttpError(500, "CUSTOM_ENDPOINT 没有配置");
  var body = {
    prompt: ctx.prompt,
    images: ctx.images,
    ratio: ctx.ratio,
    size: RATIO_SIZE[ctx.ratio] || "1536x2048",
    count: 1
  };
  return fetchJson(cfg.custom.url, body, cfg.custom.key)
    .then(function (data) {
      var items = data.images || data.data || [];
      var out = items.map(function (item) {
        if (typeof item === "string") return { url: item };
        if (item && (item.url || item.dataUrl)) return { url: item.url || item.dataUrl };
        if (item && item.b64_json) return { url: "data:image/png;base64," + item.b64_json };
        return null;
      }).filter(Boolean);
      if (!out.length) throw HttpError(502, "自定义接口没有返回 images 字段");
      return out;
    });
}

function fetchJson(url, body, key) {
  var controller = new AbortController();
  var timer = setTimeout(function () { controller.abort(); }, 150000);
  var headers = { "Content-Type": "application/json" };
  if (key) headers.Authorization = "Bearer " + key;

  return fetch(url, {
    method: "POST",
    headers: headers,
    body: JSON.stringify(body),
    signal: controller.signal
  })
    .then(function (res) {
      return res.text().then(function (text) {
        clearTimeout(timer);
        var data = null;
        try { data = JSON.parse(text); } catch (e) { data = null; }
        if (!res.ok) {
          var msg = (data && data.error && (data.error.message || data.error)) || text.slice(0, 300) || ("HTTP " + res.status);
          throw HttpError(502, "供应商返回 " + res.status + "：" + (typeof msg === "string" ? msg : JSON.stringify(msg)));
        }
        if (!data) throw HttpError(502, "供应商返回的不是 JSON");
        return data;
      });
    })
    .catch(function (err) {
      clearTimeout(timer);
      if (err && err.name === "AbortError") throw HttpError(504, "供应商调用超时（150 秒）");
      throw err;
    });
}

function shortJson(obj) {
  try { return JSON.stringify(obj).slice(0, 240); } catch (e) { return "[unserializable]"; }
}

/* ---------- 主流程 ---------- */
function runTryon(payload, cfg) {
  cfg = cfg || getConfig();
  var started = Date.now();
  var ctx = validate(payload);

  ctx.prompt = cfg.useClientPrompt && typeof payload.prompt === "string" && payload.prompt.trim()
    ? payload.prompt.slice(0, 2000)
    : buildPrompt(ctx.model, ctx.scene, ctx.ratio);

  var provider = cfg.provider;
  var images = ctx.images.map(function (i) { return i.dataUrl; });

  var one = function () {
    if (provider === "mock") return callMock({ publicBase: cfg.publicBase });
    if (provider === "ark") return callArk({ prompt: ctx.prompt, images: images, ratio: ctx.ratio }, cfg);
    if (provider === "custom") return callCustom({ prompt: ctx.prompt, images: images, ratio: ctx.ratio }, cfg);
    throw HttpError(500, "未知的 YIMU_PROVIDER：" + provider);
  };

  /* 逐张串行请求：多数图像接口一次只稳定出一张，批量在这里拼起来。
     mock 会把同一张示例图返回 count 次，只为演示"一次出多张"的流程，
     接真实供应商后每张都是独立生成。 */
  var limit = ctx.count;
  var results = [];
  var chain = Promise.resolve();
  for (var i = 0; i < limit; i += 1) {
    chain = chain.then(function () {
      return one().then(function (list) {
        results = results.concat(list);
      });
    });
  }

  return chain.then(function () {
    return {
      images: results.slice(0, limit),
      provider: provider,
      demo: provider === "mock",
      ratio: ctx.ratio,
      prompt: ctx.prompt,
      ms: Date.now() - started
    };
  });
}

module.exports = {
  getConfig: getConfig,
  buildPrompt: buildPrompt,
  validate: validate,
  runTryon: runTryon,
  HttpError: HttpError,
  RATIO_SIZE: RATIO_SIZE
};
