/* 把 @supabase/supabase-js 打成单文件 ESM 到 assets/vendor/，
   浏览器不再依赖 esm.sh / jsdelivr 等运行时 CDN。
   用法：node tools/build-vendor.cjs */
"use strict";

const path = require("path");
const esbuildPath = path.join(process.env.USERPROFILE, "cf-tool", "node_modules", "esbuild", "lib", "main.js");
const esbuild = require(esbuildPath);

const root = path.resolve(__dirname, "..");
const entry = path.join(root, "node_modules", "@supabase", "supabase-js", "dist", "index.mjs");
const outfile = path.join(root, "assets", "vendor", "supabase.mjs");
const realtimeStub = path.join(root, "tools", "realtime-stub.mjs");

esbuild
  .build({
    entryPoints: [entry],
    bundle: true,
    format: "esm",
    platform: "browser",
    minify: true,
    legalComments: "none",
    outfile: outfile,
    logLevel: "warning",
    alias: { "@supabase/realtime-js": realtimeStub }
  })
  .then(function () {
    console.log("vendor 产物：assets/vendor/supabase.mjs");
  })
  .catch(function (err) {
    console.error(err);
    process.exit(1);
  });
