// 確認用: 静的ファイルだけ手元の枝から返し、残りは本番から取る。
import http from "node:http"; import fs from "node:fs"; import path from "node:path";
const root = path.resolve("src/api/fk_kill_calculator/static"), origin = "https://astesiabot.com";
const types = {".js":"text/javascript",".css":"text/css",".svg":"image/svg+xml"};
const cache = new Map();
http.createServer(async (q,s) => {
  const p = decodeURIComponent(new URL(q.url,"http://x").pathname);
  const m = p.match(/^\/FrameKillCalculator\/static\/(?:v\d+\/)?(.+)$/);
  if (p === "/health") return s.end("ok");
  if (m) { const f = path.join(root,m[1]); if (!f.startsWith(root) || !fs.existsSync(f)) { s.statusCode=404; return s.end(); }
    s.setHeader("content-type",types[path.extname(f)]); s.setHeader("cache-control","no-store"); return s.end(fs.readFileSync(f)); }
  try { if (!cache.has(p)) { const r = await fetch(origin+p+(p==="/FrameKillCalculator"?"":new URL(q.url,"http://x").search)); cache.set(p,[r.status,r.headers.get("content-type"),Buffer.from(await r.arrayBuffer())]); }
    const [c,t,b] = cache.get(p); s.statusCode=c; s.setHeader("content-type",t ?? "text/plain"); s.end(b);
  } catch (e) { s.statusCode=502; s.end(String(e)); }
}).listen(3000,()=>console.log("ready"));
