/**
 * 依存なしの簡易静的サーバー（Node標準のみ）。
 * Windows / Mac / Linux 共通で `npm run serve` が動くようにするためのもの。
 * プロジェクトルートを http://localhost:8000 で配信する。
 */
"use strict";
const http = require("http");
const fs = require("fs");
const path = require("path");

const root = path.join(__dirname, "..");
const port = Number(process.env.PORT || 8000);
const types = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".md": "text/plain; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
};

/* 寸法プリセットの保存先ファイル（プロジェクト直下の presets.json）。
   テスト用に環境変数で差し替え可能。 */
const presetsFile = process.env.NUI_PRESETS_FILE || path.join(root, "presets.json");

const server = http.createServer((req, res) => {
  let urlPath0;
  try { urlPath0 = decodeURIComponent((req.url || "/").split("?")[0]); }
  catch (e) { res.writeHead(400); return res.end("Bad Request"); }
  if (urlPath0 === "/api/presets") {
    if (req.method === "GET") {
      fs.readFile(presetsFile, (err, data) => {
        res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
        res.end(err ? "{}" : data); // ファイルがなければ空のプリセットとして返す
      });
      return;
    }
    if (req.method === "POST") {
      const chunks = [];
      let size = 0;
      req.on("data", (c) => { size += c.length; if (size <= 1024 * 1024) chunks.push(c); });
      req.on("end", () => {
        let parsed;
        try { parsed = JSON.parse(Buffer.concat(chunks).toString("utf8")); }
        catch (e) { res.writeHead(400, { "Content-Type": "application/json" }); return res.end('{"ok":false}'); }
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
          res.writeHead(400, { "Content-Type": "application/json" }); return res.end('{"ok":false}');
        }
        const tmp = presetsFile + ".tmp";
        fs.writeFile(tmp, JSON.stringify(parsed, null, 2), (err) => {
          if (err) { res.writeHead(500, { "Content-Type": "application/json" }); return res.end('{"ok":false}'); }
          fs.rename(tmp, presetsFile, () => {
            res.writeHead(200, { "Content-Type": "application/json" });
            res.end('{"ok":true}');
          });
        });
      });
      return;
    }
    res.writeHead(405); return res.end("Method Not Allowed");
  }
  let urlPath = urlPath0;
  if (urlPath === "/") urlPath = "/index.html";
  const file = path.join(root, urlPath);
  if (file !== root && !file.startsWith(root + path.sep)) { res.writeHead(403); return res.end("Forbidden"); }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404); return res.end("Not Found"); }
    res.writeHead(200, { "Content-Type": types[path.extname(file)] || "application/octet-stream" });
    res.end(data);
  });
});
// 自分のPCからだけ開けるよう localhost に限定する（LAN内の他端末からは届かない）
server.listen(port, "127.0.0.1", () => {
  console.log(`Serving ${root}`);
  console.log(`Open http://localhost:${port}/  (stop: Ctrl+C)`);
});
