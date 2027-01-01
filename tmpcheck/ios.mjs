// iPhone シミュレーターの Safari を、画面のタップとソフトウェアキーボードで動かす。押す位置はページが知らせる。
import { execFileSync as x } from "node:child_process"; import fs from "node:fs"; import http from "node:http";
const sleep = ms => new Promise(r=>setTimeout(r,ms));
const list = JSON.parse(x("xcrun",["simctl","list","devices","available","-j"])).devices;
const dev = Object.entries(list).filter(([k])=>k.includes("iOS")).sort().reverse().flatMap(([k,v])=>v.map(d=>({...d,os:k.split(".").pop()}))).find(d=>/^iPhone 1[67]$/.test(d.name));
console.log("use",dev.os,dev.name);
const call = (m,p,b) => new Promise((ok,ng)=>{ const d=b?JSON.stringify(b):""; const r=http.request({host:"127.0.0.1",port:4723,path:p,method:m,headers:{"content-type":"application/json","content-length":Buffer.byteLength(d)}},res=>{ let t=""; res.on("data",c=>t+=c).on("end",()=>{ const v=JSON.parse(t).value; v?.error ? ng(new Error(p+" "+v.error+" "+String(v.message).slice(0,300))) : ok(v); }); }); r.on("error",ng); r.end(d); });
const t0=Date.now();
const sid = (await call("POST","/session",{capabilities:{alwaysMatch:{platformName:"iOS","appium:automationName":"XCUITest","appium:udid":dev.udid,"appium:bundleId":"com.apple.mobilesafari","appium:connectHardwareKeyboard":false,"appium:waitForIdleTimeout":0,"appium:waitForQuiescence":false,"appium:simulatorStartupTimeout":600000,"appium:wdaLaunchTimeout":900000,"appium:wdaConnectionTimeout":900000,"appium:newCommandTimeout":900}}})).sessionId;
console.log("session after",(Date.now()-t0)/1000|0,"s");
const s="/session/"+sid;
try { await call("POST",s+"/appium/settings",{settings:{waitForIdleTimeout:0,animationCoolOffTimeout:0,snapshotMaxDepth:12}}); } catch(e) { console.log(e.message); }
const ex = (script,a) => call("POST",s+"/execute/sync",{script,args:[a]});
const TOP = 62;
for (const [tag,port] of [["warm",3001],["before",3000],["after",3001]]) {
  const pos = async () => (await fetch(`http://localhost:${port}/__pos`)).json();
  const url = n => x("xcrun",["simctl","openurl",dev.udid,`http://localhost:${port}/FrameKillCalculator?example=roster&n=${n}`]);
  if (tag==="warm") { url(0); await sleep(9000); await ex("mobile: tap",{x:364,y:620}); await sleep(800); continue; }
  fs.mkdirSync(tag,{recursive:true}); let n=10;
  const shot = name => x("xcrun",["simctl","io",dev.udid,"screenshot",`${tag}/${tag}-${n++}-${name}.png`],{stdio:"ignore"});
  const step = async (name,f) => { fetch(`http://localhost:${port}/__log`,{method:"POST",body:"@@ "+tag+" "+name}); try { await f(); } catch(e) { console.log("FAILED",tag,name,e.message.slice(0,300)); } await sleep(1500); shot(name); const p=await pos(); console.log("@@",tag,name,JSON.stringify(p.state)); };
  const tap = async k => { const p=(await pos()).at[k]; if (!p) throw new Error("no position "+k); await ex("mobile: tap",{x:p[0],y:p[1]+TOP}); };
  // テンキーの配列: 下のキーボードの「7」の位置（数字と記号の1段目、7番目）。
  const key = async () => { const e=Object.values(await call("POST",s+"/element",{using:"accessibility id",value:"7"}))[0]; await call("POST",`${s}/element/${e}/click`,{}); };
  const swipe = (a,b) => ex("mobile: dragFromToForDuration",{duration:.1,fromX:20,fromY:a,toX:20,toY:b});
  await step("page",async()=>{ url(1); await sleep(7000); });
  await step("open",()=>tap("enemy"));
  await step("tapHP",()=>tap("hp"));
  await step("type",key);
  await step("tapDEF",()=>tap("def"));
  await step("tapWeight",()=>tap("weight"));
  await step("page2",async()=>{ url(2); await sleep(7000); });
  await step("buffs",()=>tap("buffs"));
  for (let i=1;i<=3;i++) await step("scroll"+i,()=>swipe(700,i===1?560:600));
  await step("growth",async()=>{ await swipe(300,420); await sleep(900); await tap("growth"); });
  await step("growthLv",()=>tap("level"));
  await step("closed",()=>tap("close"));
  await step("scroll4",()=>swipe(700,250));
  if (tag==="after") await step("bar",()=>tap("bar"));
  await step("enemyScrolled",()=>tap("enemy"));
  await step("HPScrolled",()=>tap("hp"));
  await step("typeScrolled",key);
}
await call("DELETE",s);
