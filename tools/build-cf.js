/* 衣模 YIMU — 生成 Cloudflare Pages 的发布目录 dist/
   1) 复用 tools/build-site.js 生成 public/（静态页白名单）
   2) 把 public/ 拷进 dist/
   3) 用 esbuild 把 worker/entry.mjs + lib/tryon-core.js 打包成一个 dist/_worker.js（高级模式）
   用法：node tools/build-cf.js
   依赖：esbuild（默认取 %USERPROFILE%\cf-tool\node_modules\esbuild，可用 CF_ESBUILD 覆盖） */

"use strict";

var fs = require("fs");
var path = require("path");
var os = require("os");
var cp = require("child_process");

var root = path.resolve(__dirname, "..");
var dist = path.join(root, "dist");

/* 1) 静态页 */
cp.execFileSync(process.execPath, [path.join(root, "tools", "build-site.js")], { stdio: "inherit" });

/* 2) 拷进 dist */
fs.rmSync(dist, { recursive: true, force: true });
fs.cpSync(path.join(root, "public"), dist, { recursive: true });
/* Cloudflare 用不到 Netlify 的配置，避免被当成静态文件暴露 */
fs.rmSync(path.join(dist, "netlify.toml"), { force: true });

/* 3) 打 worker */
var bin = process.env.CF_ESBUILD || path.join(os.homedir(), "cf-tool", "node_modules", "esbuild", "bin", "esbuild");
if (!fs.existsSync(bin)) {
  console.error("找不到 esbuild：" + bin + "\n先装：npm install esbuild");
  process.exit(1);
}

var res = cp.spawnSync(
  process.execPath,
  [
    bin,
    path.join(root, "worker", "entry.mjs"),
    "--bundle",
    "--format=esm",
    "--platform=neutral",
    "--target=es2022",
    "--outfile=" + path.join(dist, "_worker.js")
  ],
  { stdio: "inherit" }
);

if (res.status !== 0) {
  console.error("esbuild 打包失败");
  process.exit(res.status || 1);
}

var size = fs.statSync(path.join(dist, "_worker.js")).size;
console.log("dist/ 已生成，_worker.js " + Math.round(size / 1024) + " KB");
