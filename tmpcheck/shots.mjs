// 直す前と後の見た目。幅ごとに、上端・下へスクロール・帯から開いた状態を撮る。
import { createRequire } from "node:module"; const pw = createRequire(import.meta.url)("playwright"); import fs from "node:fs";
fs.mkdirSync("shots",{recursive:true}); const tag=process.env.TAG, url=`http://localhost:${process.env.PORT}/FrameKillCalculator?example=roster`;
const b = await pw.webkit.launch();
for (const [w,h] of [[393,660],[320,560],[1280,740]]) {
  const phone=w<600; const c=await b.newContext({viewport:{width:w,height:h},hasTouch:phone,isMobile:phone,deviceScaleFactor:phone?2:1}); const p=await c.newPage(); p.setDefaultTimeout(8000);
  const s=n=>p.screenshot({path:`shots/${tag}-${w}-${n}.jpg`,type:"jpeg",quality:72});
  try {
  await p.goto(url); await p.locator(".op-tile").nth(2).waitFor(); await p.waitForTimeout(600); await s("0top");
  await p.locator('.detail-nav [data-section="buffs"]').click(); await p.evaluate(()=>scrollTo(0,phoneY=innerWidth<600?520:260)); await p.waitForTimeout(500); await s("1scrolled");
  if (phone) { const k=p.locator("#summary-bar.is-shown"); if (await k.count()) { await k.tap(); await p.waitForTimeout(400); await s("2opened");
      await p.locator("#enemy-plate").tap(); await p.waitForTimeout(300); await s("3enemy"); await p.locator(".fly-close:visible").last().tap(); await p.evaluate(()=>scrollBy(0,60)); await p.waitForTimeout(400); await s("4again");
      await p.locator("#summary-bar").tap(); await p.locator("#buff-tile").tap(); await p.evaluate(()=>scrollTo(0,700)); await p.waitForTimeout(400); await s("5buffs"); } }
  } catch(e) { console.log("ERR",w,e.message.slice(0,400)); await s("err"); }
  await c.close();
}
await b.close();
