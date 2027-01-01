import { createRequire } from "node:module"; const pw = createRequire(import.meta.url)("playwright"); import fs from "node:fs";
const D="../src/api/fk_kill_calculator/", B=process.env.BASE; const src=fs.readFileSync("src/api/fk_kill_calculator/e2e.mjs","utf8");
const b=await pw.chromium.launch();
for (const m of src.matchAll(/import \{([^}]+)\} from ['"]\.\/(e2e_\w+\.mjs)['"]/g)) { const mod=await import(D+m[2]); for (const n of m[1].split(",").map(x=>x.trim()).filter(n=>/^run\w+Scenario$/.test(n))) { try { await mod[n](b,B); console.log("OK",n); } catch(e) { console.log("NG",n,String(e.stack).slice(0,900)); } } }
await b.close();
