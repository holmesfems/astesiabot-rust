import { createRequire } from "node:module"; const pw = createRequire(import.meta.url)("playwright");
import { runMobileScenario } from "../src/api/fk_kill_calculator/e2e_mobile.mjs";
const b = await pw.chromium.launch(); try { await runMobileScenario(b,(process.env.BASE ?? "http://localhost:"+process.env.PORT)); } catch(e) { console.log("FAIL mobile",e.stack); } await b.close();
