/* 论坛种子目录本地静态服务（仅本机，用于登录取会话） */
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 5199);
const types = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".json": "application/json; charset=utf-8", ".jpg": "image/jpeg", ".png": "image/png" };

http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split("?")[0]);

  if (req.method === "POST" && p === "/save-session") {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      try {
        JSON.parse(body);
        fs.writeFileSync(path.join(__dirname, "session.json"), body);
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end("ok");
      } catch (e) {
        res.writeHead(400); res.end("bad session");
      }
    });
    return;
  }

  if (p === "/") p = "/login.html";
  const file = path.join(__dirname, path.normalize(p).replace(/^(\.\.[/\\])+/, ""));
  fs.readFile(file, (err, buf) => {
    if (err) { res.writeHead(404); res.end("not found"); return; }
    res.writeHead(200, { "Content-Type": types[path.extname(file)] || "application/octet-stream" });
    res.end(buf);
  });
}).listen(PORT, "127.0.0.1", () => console.log("seed server on http://127.0.0.1:" + PORT));
