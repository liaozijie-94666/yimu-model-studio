/* 衣模 YIMU — 本地开发服务器
   用法：node server/local-server.js  → http://localhost:8787
   零依赖（Node 18+）。同时提供静态站点与 /api/tryon、/api/health。 */

"use strict";

var http = require("node:http");
var fs = require("node:fs");
var path = require("node:path");
var core = require("../lib/tryon-core.js");
var imgSearch = require("../lib/image-search-core.js");

var ROOT = path.resolve(__dirname, "..");
var PORT = Number(process.env.PORT || 8787);
var MAX_BODY = 14 * 1024 * 1024;

/* ---------- 读 .env（不覆盖已存在的环境变量） ---------- */
(function loadEnv() {
  var file = path.join(ROOT, ".env");
  if (!fs.existsSync(file)) return;
  var text = fs.readFileSync(file, "utf8");
  text.split(/\r?\n/).forEach(function (line) {
    var m = line.match(/^\s*([A-Za-z0-9_]+)\s*=\s*(.*)$/);
    if (!m) return;
    var key = m[1];
    var val = m[2].trim().replace(/^["']/, "").replace(/["']$/, "");
    if (!process.env[key]) process.env[key] = val;
  });
})();

var MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".md": "text/markdown; charset=utf-8",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".txt": "text/plain; charset=utf-8"
};

function corsHeaders() {
  return {
    "Access-Control-Allow-Origin": process.env.ALLOW_ORIGIN || "*",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS"
  };
}

function sendJson(res, status, obj) {
  var body = JSON.stringify(obj);
  res.writeHead(status, Object.assign({ "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" }, corsHeaders()));
  res.end(body);
}

function sendText(res, status, text) {
  res.writeHead(status, Object.assign({ "Content-Type": "text/plain; charset=utf-8" }, corsHeaders()));
  res.end(text);
}

function readBody(req) {
  return new Promise(function (resolve, reject) {
    var size = 0;
    var chunks = [];
    req.on("data", function (chunk) {
      size += chunk.length;
      if (size > MAX_BODY) {
        reject(new Error("请求体超过 " + Math.round(MAX_BODY / 1024 / 1024) + "MB"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", function () {
      resolve(Buffer.concat(chunks).toString("utf8"));
    });
    req.on("error", reject);
  });
}

function serveStatic(res, pathname) {
  var rel;
  try {
    rel = decodeURIComponent(pathname);
  } catch (e) {
    sendText(res, 400, "路径不合法");
    return;
  }
  if (rel === "/" || rel === "") rel = "/index.html";
  var file = path.resolve(ROOT, "." + rel);

  if (file !== ROOT && file.indexOf(ROOT + path.sep) !== 0) {
    sendText(res, 403, "禁止访问");
    return;
  }

  fs.stat(file, function (err, stat) {
    if (err) {
      sendText(res, 404, "没有这个文件：" + rel);
      return;
    }
    if (stat.isDirectory()) {
      file = path.join(file, "index.html");
    }
    fs.readFile(file, function (readErr, data) {
      if (readErr) {
        sendText(res, 404, "没有这个文件：" + rel);
        return;
      }
      var ext = path.extname(file).toLowerCase();
      res.writeHead(200, {
        "Content-Type": MIME[ext] || "application/octet-stream",
        "Cache-Control": "no-store"
      });
      res.end(data);
    });
  });
}

var server = http.createServer(function (req, res) {
  var full = "http://" + (req.headers.host || "localhost") + (req.url || "/");
  var url = new URL(full);
  var pathname = url.pathname;

  if (req.method === "OPTIONS") {
    res.writeHead(204, corsHeaders());
    res.end();
    return;
  }

  if (pathname === "/api/health") {
    var cfg = core.getConfig();
    sendJson(res, 200, {
      ok: true,
      provider: cfg.provider,
      demo: cfg.provider === "mock",
      time: new Date().toISOString()
    });
    return;
  }

  if (pathname === "/api/tryon") {
    if (req.method !== "POST") {
      sendJson(res, 405, { error: { message: "只接受 POST" } });
      return;
    }
    readBody(req)
      .then(function (text) {
        var payload;
        try {
          payload = JSON.parse(text || "{}");
        } catch (e) {
          throw core.HttpError(400, "请求体不是合法 JSON");
        }
        var cfg = core.getConfig();
        if (!cfg.publicBase) cfg.publicBase = "http://" + (req.headers.host || "localhost:" + PORT);
        return core.runTryon(payload, cfg);
      })
      .then(function (result) {
        sendJson(res, 200, result);
      })
      .catch(function (err) {
        var status = err && err.status ? err.status : 500;
        sendJson(res, status, { error: { message: (err && err.message) || "生成失败", status: status } });
      });
    return;
  }

  if (pathname === "/api/image-search") {
    if (req.method !== "GET" && req.method !== "POST") {
      sendJson(res, 405, { error: { message: "只接受 GET 或 POST" } });
      return;
    }
    var query = "";
    var providerOverride = "";
    var cfg = imgSearch.getConfig(process.env, { provider: providerOverride });
    var runSearch = function (q, provider) {
      var runCfg = provider ? imgSearch.getConfig(process.env, { provider: provider }) : cfg;
      imgSearch.searchImages(q, runCfg)
        .then(function (result) { sendJson(res, 200, result); })
        .catch(function (err) {
          var status = err && err.status ? err.status : 500;
          sendJson(res, status, { error: { message: (err && err.message) || "图搜失败", status: status } });
        });
    };
    if (req.method === "GET") {
      runSearch(url.searchParams.get("query") || "", url.searchParams.get("provider") || "");
    } else {
      readBody(req)
        .then(function (text) {
          var payload;
          try { payload = JSON.parse(text || "{}"); } catch (e) { throw imgSearch.HttpError(400, "请求体不是合法 JSON"); }
          runSearch(payload.query || "", payload.provider || "");
        })
        .catch(function (err) {
          var status = err && err.status ? err.status : 500;
          sendJson(res, status, { error: { message: (err && err.message) || "图搜失败", status: status } });
        });
    }
    return;
  }

  if (req.method !== "GET" && req.method !== "HEAD") {
    sendText(res, 405, "只支持 GET");
    return;
  }

  serveStatic(res, pathname);
});

server.listen(PORT, function () {
  var cfg = core.getConfig();
  var demo = cfg.provider === "mock";
  console.log("");
  console.log("  衣模 YIMU 本地服务已启动");
  console.log("  页面：http://localhost:" + PORT + "/studio.html");
  console.log("  接口：http://localhost:" + PORT + "/api/tryon  （provider: " + cfg.provider + "）");
  if (demo) {
    console.log("  当前是 mock 供应商：接口链路能跑通，但返回的是示例图。");
    console.log("  在 .env 里配置 ARK_API_KEY / ARK_MODEL，并把 YIMU_PROVIDER 改成 ark，才是真实生成。");
  }
  console.log("");
});
