import { createRequire } from "node:module"; const pw = createRequire(import.meta.url)("playwright"); import fs from "node:fs";
const B=process.env.BASE, d=process.env.OUT; fs.mkdirSync(d,{recursive:true});
for (const name of ["webkit","chromium"]) { const b=await pw[name].launch();
 const phone=name==="webkit"; const p=await b.newPage({viewport:phone?{width:393,height:760}:{width:1280,height:900},hasTouch:phone});
 const errs=[]; p.on("pageerror",e=>errs.push(e.message)); p.setDefaultTimeout(15000);
 const shot=n=>p.screenshot({path:`${d}/${name}-${n}.jpg`,type:"jpeg",quality:60,animations:"disabled"});
 const say=async n=>console.log("@@",name,n,JSON.stringify(await p.evaluate(()=>({tiles:[...document.querySelectorAll(".op-tile")].map(x=>x.innerText.replace(/\s+/g," ")),verdict:document.querySelector("#verdict-section")?.innerText.replace(/\s+/g," "),talent:[...document.querySelectorAll(".passive-control")].map(x=>(x.querySelector("input")?.checked?"[ON] ":"[off] ")+x.innerText.replace(/\s+/g," ")),saved:Object.keys(localStorage),wide:document.documentElement.scrollWidth-innerWidth}))));
 await p.goto(B+"/FrameKillCalculator?example=clockwork"); await p.locator(".op-tile").nth(2).waitFor(); await p.waitForTimeout(900); await say("clockwork"); await shot("1-three");
 await p.locator(".op-tile").nth(2).click(); await p.waitForTimeout(300); await p.locator('.detail-nav [data-section="traits"]').click(); await p.waitForTimeout(400);
 const sel=p.locator('[data-field="entryIdx"]').first(); const opts=await sel.locator("option").evaluateAll(o=>o.map(x=>[x.value,x.textContent]));
 const box=p.locator('input[data-passive="talent1:attackScale"]').first(); const tile=async()=>(await p.locator(".op-tile").nth(2).locator(".tile-value").innerText());
 for (const [v,t] of opts) { await sel.selectOption(v); await p.waitForTimeout(150); const on=await box.isChecked(), a=await tile(); await box.uncheck({force:true}); await p.waitForTimeout(150); const c=await tile(); console.log("@@",name,t.trim(),"初期ON:",on,a,"OFF:",c,(Number(a.replace(/,/g,""))/Number(c.replace(/,/g,""))).toFixed(4)); await box.check({force:true}); await p.waitForTimeout(100); }
 await box.scrollIntoViewIfNeeded(); await shot("2-talent"); await say("talent");
 console.log("errors",name,JSON.stringify(errs)); await b.close(); }
