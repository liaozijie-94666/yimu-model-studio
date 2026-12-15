/* 衣模 YIMU — Netlify Function：GET /api/health
   工作台里「测试连通」按钮会调它。 */

"use strict";

var core = require("../lib/tryon-core.js");

function headers() {
  return {
    "Access-Control-Allow-Origin": process.env.ALLOW_ORIGIN || "*",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Allow-Methods": "GET, OPTIONS",
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store"
  };
}

exports.handler = async function (event) {
  if (event.httpMethod === "OPTIONS") {
    return { statusCode: 204, headers: headers(), body: "" };
  }

  var cfg = core.getConfig();
  return {
    statusCode: 200,
    headers: headers(),
    body: JSON.stringify({
      ok: true,
      provider: cfg.provider,
      demo: cfg.provider === "mock",
      time: new Date().toISOString()
    })
  };
};
