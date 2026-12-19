/* 衣模 YIMU — 生成 Netlify 的 publish 目录
   只把站点要用的静态文件搬进 public/，避免 server/、lib/、.env.example 被一起发到公网。
   用法：node tools/build-site.js   （netlify.toml 里已配成 build 命令） */

"use strict";

var fs = require("fs");
var path = require("path");

var root = path.resolve(__dirname, "..");
var out = path.join(root, "public");

/* 白名单：要发布的静态文件 / 目录 */
var FILES = ["index.html", "landing.html", "login.html", "studio.html", "forum.html", "reset.html", "netlify.toml", "_headers"];
var DIRS = ["assets"];

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });

var copied = [];

FILES.forEach(function (name) {
  var src = path.join(root, name);
  if (!fs.existsSync(src)) return;
  fs.copyFileSync(src, path.join(out, name));
  copied.push(name);
});

DIRS.forEach(function (name) {
  var src = path.join(root, name);
  if (!fs.existsSync(src)) return;
  fs.cpSync(src, path.join(out, name), { recursive: true });
  copied.push(name + "/");
});

/* 本地演示用的 404 兜底：不暴露服务器文件，只给一句人话 */
fs.writeFileSync(
  path.join(out, "404.html"),
  '<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8">' +
    "<title>页面不存在 · 衣模 YIMU</title>" +
    '<meta name="viewport" content="width=device-width,initial-scale=1">' +
    "<style>body{margin:0;min-height:100vh;display:grid;place-content:center;gap:14px;background:#f5efe4;color:#24211c;font:15px/1.7 -apple-system,'PingFang SC','Microsoft YaHei',sans-serif;text-align:center}" +
    "h1{font:400 28px/1.3 'Songti SC','SimSun',serif;margin:0}p{color:#5b544a;margin:0}" +
    "a{color:#6e5334}</style></head><body><h1>这个页面不存在</h1>" +
    '<p>可能是链接写错了。<a href="/">回首页</a> 或 <a href="/studio.html">去工作台</a>。</p></body></html>\n',
  "utf8"
);
copied.push("404.html");

console.log("public/ 已生成：" + copied.join(", "));
