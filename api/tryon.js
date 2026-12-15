/* 衣模 YIMU — Netlify Function：POST /api/tryon
   环境变量在 Netlify 站点设置里配置（见 README「接真实生成」）。
   兼容 Node 18 运行时，使用全局 fetch。 */

"use strict";

var core = require("../lib/tryon-core.js");

function headers() {
  return {
    "Access-Control-Allow-Origin": process.env.ALLOW_ORIGIN || "*",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store"
  };
}

function reply(statusCode, body) {
  return { statusCode: statusCode, headers: headers(), body: JSON.stringify(body) };
}

exports.handler = async function (event) {
  if (event.httpMethod === "OPTIONS") {
    return { statusCode: 204, headers: headers(), body: "" };
  }
  if (event.httpMethod !== "POST") {
    return reply(405, { error: { message: "只接受 POST" } });
  }

  var payload;
  try {
    payload = JSON.parse(event.body || "{}");
  } catch (e) {
    return reply(400, { error: { message: "请求体不是合法 JSON" } });
  }

  var cfg = core.getConfig();
  if (!cfg.publicBase) {
    var host = event.headers.host || event.headers.Host || "";
    if (host) cfg.publicBase = "https://" + host;
  }

  try {
    var result = await core.runTryon(payload, cfg);
    return reply(200, result);
  } catch (err) {
    var status = err && err.status ? err.status : 500;
    return reply(status, {
      error: { message: (err && err.message) || "生成失败", status: status }
    });
  }
};
