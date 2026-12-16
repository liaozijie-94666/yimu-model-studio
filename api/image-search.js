/* 衣模 YIMU — Netlify Function：POST/GET /api/image-search
   环境变量在 Netlify 站点设置里配置（见 README「网上穿搭图片流」）。
   兼容 Node 18 运行时，使用全局 fetch。 */

"use strict";

var imgSearch = require("../lib/image-search-core.js");

function headers() {
  return {
    "Access-Control-Allow-Origin": process.env.ALLOW_ORIGIN || "*",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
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
  if (event.httpMethod !== "GET" && event.httpMethod !== "POST") {
    return reply(405, { error: { message: "只接受 GET 或 POST" } });
  }

  var query = "";
  if (event.httpMethod === "GET") {
    query = (event.queryStringParameters && event.queryStringParameters.query) || "";
  } else {
    var payload;
    try {
      payload = JSON.parse(event.body || "{}");
      query = payload.query || "";
    } catch (e) {
      return reply(400, { error: { message: "请求体不是合法 JSON" } });
    }
  }

  var cfg = imgSearch.getConfig(process.env);
  try {
    var result = await imgSearch.searchImages(query, cfg);
    return reply(200, result);
  } catch (err) {
    var status = err && err.status ? err.status : 500;
    return reply(status, {
      error: { message: (err && err.message) || "图搜失败", status: status }
    });
  }
};
