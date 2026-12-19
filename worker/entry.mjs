/* 衣模 YIMU — Cloudflare Pages 高级模式 Worker（构建时被打包成 dist/_worker.js）
   路由：
     POST /api/tryon   → 生成（走 lib/tryon-core.js 的供应商适配）
     GET  /api/health  → 健康检查
     其余              → 交给静态资源（env.ASSETS）
   环境变量在 Cloudflare Pages 项目设置里配（YIMU_PROVIDER / ARK_* / CUSTOM_*）。 */

import core from "../lib/tryon-core.js";
import imgSearch from "../lib/image-search-core.js";

const ARK_BASE_DEFAULT = "https://ark.cn-beijing.volces.com/api/v3";

function cfgFromEnv(env, origin) {
  return {
    provider: String(env.YIMU_PROVIDER || "mock").toLowerCase(),
    useClientPrompt: String(env.USE_CLIENT_PROMPT || "0") === "1",
    ark: {
      base: String(env.ARK_BASE_URL || ARK_BASE_DEFAULT).replace(/\/+$/, ""),
      key: env.ARK_API_KEY || "",
      model: env.ARK_MODEL || ""
    },
    custom: {
      url: env.CUSTOM_ENDPOINT || "",
      key: env.CUSTOM_API_KEY || ""
    },
    publicBase: String(env.PUBLIC_BASE_URL || origin || "").replace(/\/+$/, "")
  };
}

function headers(env) {
  return {
    "Access-Control-Allow-Origin": env.ALLOW_ORIGIN || "*",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store"
  };
}

function reply(env, status, body) {
  return new Response(JSON.stringify(body), { status, headers: headers(env) });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === "/api/tryon" || url.pathname === "/api/health" || url.pathname === "/api/image-search") {
      if (request.method === "OPTIONS") {
        return new Response(null, { status: 204, headers: headers(env) });
      }
    }

    if (url.pathname === "/api/health" && request.method === "GET") {
      const cfg = cfgFromEnv(env, url.origin);
      return reply(env, 200, {
        ok: true,
        provider: cfg.provider,
        demo: cfg.provider === "mock",
        time: new Date().toISOString()
      });
    }

    if (url.pathname === "/api/tryon") {
      if (request.method !== "POST") {
        return reply(env, 405, { error: { message: "只接受 POST" } });
      }
      let payload;
      try {
        payload = JSON.parse((await request.text()) || "{}");
      } catch (e) {
        return reply(env, 400, { error: { message: "请求体不是合法 JSON" } });
      }
      const cfg = cfgFromEnv(env, url.origin);
      try {
        const result = await core.runTryon(payload, cfg);
        return reply(env, 200, result);
      } catch (err) {
        const status = err instanceof Response ? err.status : (err && err.status) || 500;
        return reply(env, status, {
          error: { message: (err && err.message) || "生成失败", status }
        });
      }
    }

    if (url.pathname === "/api/image-search") {
      if (request.method !== "GET" && request.method !== "POST") {
        return reply(env, 405, { error: { message: "只接受 GET 或 POST" } });
      }
      let query = "";
      let providerOverride = "";
      if (request.method === "GET") {
        query = url.searchParams.get("query") || "";
        providerOverride = url.searchParams.get("provider") || "";
      } else {
        let payload;
        try {
          payload = JSON.parse((await request.text()) || "{}");
          query = payload.query || "";
          providerOverride = payload.provider || "";
        } catch (e) {
          return reply(env, 400, { error: { message: "请求体不是合法 JSON" } });
        }
      }
      const cfg = imgSearch.getConfig(env, { provider: providerOverride });
      try {
        const result = await imgSearch.searchImages(query, cfg);
        return reply(env, 200, result);
      } catch (err) {
        const status = err instanceof Response ? err.status : (err && err.status) || 500;
        return reply(env, status, {
          error: { message: (err && err.message) || "图搜失败", status }
        });
      }
    }

    if (env.ASSETS) return env.ASSETS.fetch(request);
    return new Response("Not found", { status: 404 });
  }
};
