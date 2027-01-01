import { createRequire } from "node:module"; const pw = createRequire(import.meta.url)("playwright"); import fs from "node:fs";
const B=process.env.BASE, d=process.env.OUT; fs.mkdirSync(d,{recursive:true});
for (const name of ["webkit","chromium"]) { const b=await pw[name].launch();
 const phone=name==="webkit"; const p=await b.newPage({viewport:phone?{width:393,height:760}:{width:1280,height:900},hasTouch:phone});
 const errs=[]; p.on("pageerror",e=>errs.push(e.message)); p.setDefaultTimeout(15000);
 const shot=n=>p.screenshot({path:`${d}/${name}-${n}.jpg`,type:"jpeg",quality:55,animations:"disabled"});
 const say=async n=>console.log("@@",name,n,JSON.stringify(await p.evaluate(()=>({names:[...document.querySelectorAll(".op-tile .tile-name")].map(x=>x.textContent),verdict:document.querySelector("#verdict-numbers")?.innerText,enemy:document.querySelector("#enemy-plate")?.innerText.replace(/\s+/g," "),saved:Object.keys(localStorage)}))));
 await p.goto(B+"/FrameKillCalculator"); await p.locator(".demo").waitFor(); await shot("1-start");
 await p.locator(".demo").click(); await p.locator(".row-expanded").waitFor(); await p.waitForTimeout(900); await say("demo"); await shot("2-demo");
 await p.evaluate(()=>{localStorage.setItem("fkc-state-v1-sample-clockwork",JSON.stringify({v:1,enemy:{hp:30000,def:500,res:50,weight:4},rows:[],globalBuffIds:[],globalBuffLevels:{},inspire:{sources:{}}}))});
 await p.goto(B+"/FrameKillCalculator?example=clockwork"); await p.locator(".op-tile").nth(2).waitFor(); await p.waitForTimeout(900); await say("clockwork"); await shot("3-three");
 await p.locator('.personal .effect-toggle[data-buff-id="durian"]').click(); await p.waitForTimeout(1500); await say("durian"); await p.evaluate(()=>scrollTo(0,0)); await shot("4-kill");
 await p.waitForTimeout(600); await p.reload(); await p.locator(".op-tile").nth(2).waitFor(); await say("reload"); console.log("errors",name,JSON.stringify(errs)); await b.close(); }
