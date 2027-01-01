// Chromium / WebKit で、キーボードが出たときのブラウザーの動きを3通り真似して敵の欄を触る。
import { createRequire } from "node:module"; const pw = createRequire(import.meta.url)("playwright"); import fs from "node:fs";
fs.mkdirSync("shots",{recursive:true});
const url = `http://localhost:${process.env.PORT ?? 3000}/FrameKillCalculator?example=roster`;
// iOS: レイアウトは変わらず visualViewport だけが縮み、隠れる欄が見えるように下へずれる。
const iosKeyboard = () => { const vv=new EventTarget(); const s={width:innerWidth,height:innerHeight,offsetTop:0,offsetLeft:0,scale:1,pageTop:0,pageLeft:0};
  for (const k in s) Object.defineProperty(vv,k,{get:()=>s[k]}); Object.defineProperty(window,"visualViewport",{configurable:true,value:vv});
  window.__kb=(h,top)=>{s.height=h;s.offsetTop=top;vv.dispatchEvent(new Event("resize"));vv.dispatchEvent(new Event("scroll"));window.dispatchEvent(new Event("scroll"));document.dispatchEvent(new Event("scroll"));}; };
let bad=0;
for (const [name,type] of [["chromium",pw.chromium],["webkit",pw.webkit]]) {
  const b = await type.launch();
  for (const mode of ["ios-pan","resize-content","resize-and-scroll"]) for (const scrolled of [false,true]) {
    const c = await b.newContext({viewport:{width:393,height:660},hasTouch:true,isMobile:true,deviceScaleFactor:2}); const p = await c.newPage(); p.setDefaultTimeout(8000);
    if (mode==="ios-pan") await p.addInitScript(iosKeyboard);
    const tag=[name,mode,scrolled?"scrolled":"top"].join(" ");
    try {
      await p.goto(url); await p.locator(".op-tile").nth(2).waitFor(); 
      if (scrolled) { await p.evaluate(()=>scrollTo(0,300)); await p.waitForTimeout(250); const k=p.locator("#summary-bar"); if (await k.count() && await k.isVisible()) { await p.screenshot({path:`shots/${tag.replaceAll(" ","_")}-compact.png`}); await k.tap(); await p.waitForTimeout(250);} }
      await p.locator("#enemy-plate").tap(); await p.waitForTimeout(150);
      const fs0=await p.evaluate(()=>getComputedStyle(document.querySelector("#enemy-hp")).fontSize);
      await p.locator("#enemy-hp").tap(); 
      if (mode==="ios-pan") await p.evaluate(()=>{const r=document.activeElement.getBoundingClientRect();__kb(330,Math.max(0,Math.min(330,r.bottom-250)));});
      else { await p.setViewportSize({width:393,height:330}); if (mode==="resize-and-scroll") await p.evaluate(()=>scrollBy(0,180)); }
      await p.waitForTimeout(400);
      const r=await p.evaluate(()=>{const e=document.querySelector("#enemy-hp"),q=e.getBoundingClientRect(),v=visualViewport,f=e.closest(".flyout"),o=f.matches(":popover-open"),w=f.getBoundingClientRect();
        return {open:o,focus:document.activeElement===e,hp:[q.top|0,q.bottom|0],box:[w.top|0,w.bottom|0],view:[v.offsetTop|0,v.offsetTop+v.height|0],seen:o&&q.top>=Math.max(w.top,v.offsetTop)&&q.bottom<=Math.min(w.bottom,v.offsetTop+v.height)}});
      await p.screenshot({path:`shots/${tag.replaceAll(" ","_")}.png`});
      if (!r.seen||!r.focus) bad++;
      console.log(r.seen&&r.focus?"OK ":"NG ",tag,"font"+fs0,JSON.stringify(r));
    } catch(e) { bad++; console.log("ERR",tag,e.message.slice(0,900), await p.evaluate(()=>JSON.stringify({sy:scrollY,held:document.body.className,bar:document.querySelector("#summary-bar")?.className,fly:!!document.querySelector(".flyout:popover-open"),hud:document.querySelector("#hud").getBoundingClientRect().top,max:document.documentElement.scrollHeight}))); }
    await c.close();
  }
  await b.close();
}
console.log("bad",bad);
