import http from "node:http";
// iPhone シミュレーターの Safari を、画面のタップとソフトウェアキーボードで動かす（Appium の native 操作だけを使う）。
import { execFileSync as x } from "node:child_process"; import fs from "node:fs";
const sleep = ms => new Promise(r=>setTimeout(r,ms));
const list = JSON.parse(x("xcrun",["simctl","list","devices","available","-j"])).devices;
const dev = Object.entries(list).filter(([k])=>k.includes("iOS")).sort().reverse().flatMap(([k,v])=>v.map(d=>({...d,os:k.split(".").pop()}))).find(d=>/^iPhone 1[67]$/.test(d.name));
console.log("use",dev.os,dev.name);
const call = (m,p,b) => new Promise((ok,ng)=>{ const d=b?JSON.stringify(b):""; const r=http.request({host:"127.0.0.1",port:4723,path:p,method:m,headers:{"content-type":"application/json","content-length":Buffer.byteLength(d)}},res=>{ let t=""; res.on("data",c=>t+=c).on("end",()=>{ const v=JSON.parse(t).value; v?.error ? ng(new Error(p+" "+v.error+" "+String(v.message).slice(0,500))) : ok(v); }); }); r.on("error",ng); r.end(d); });
const t0=Date.now();
const sid = (await call("POST","/session",{capabilities:{alwaysMatch:{platformName:"iOS","appium:automationName":"XCUITest","appium:udid":dev.udid,"appium:bundleId":"com.apple.mobilesafari","appium:connectHardwareKeyboard":false,"appium:simulatorStartupTimeout":400000,"appium:wdaLaunchTimeout":400000,"appium:wdaConnectionTimeout":400000,"appium:newCommandTimeout":600}}})).sessionId;
console.log("session after",(Date.now()-t0)/1000|0,"s");
const s="/session/"+sid;
const find = async p => Object.values(await call("POST",s+"/element",{using:"-ios predicate string",value:p}))[0];
const tap = async p => call("POST",`${s}/element/${await find(p)}/click`,{});
const ex = (script,a) => call("POST",s+"/execute/sync",{script,args:[a]});
const kb = async () => { try { await find("type=='XCUIElementTypeKeyboard'"); return true; } catch { return false; } };
const field = l => `type=='XCUIElementTypeTextField' AND label BEGINSWITH '${l}'`;
for (const [tag,port] of [["before",3000],["after",3001]]) {
  fs.mkdirSync(tag,{recursive:true}); let n=0;
  const shot = name => x("xcrun",["simctl","io",dev.udid,"screenshot",`${tag}/${tag}-${n++}-${name}.png`],{stdio:"ignore"});
  const step = async (name,f) => { console.log("@@",tag,name); fetch(`http://localhost:${port}/__log`,{method:"POST",body:"@@ "+tag+" "+name}); try { await f(); } catch(e) { console.log("FAILED",tag,name,e.message.slice(0,300)); } await sleep(1800); shot(name); console.log("keyboard",await kb()); };
  await step("page",async()=>{ x("xcrun",["simctl","openurl",dev.udid,`http://localhost:${port}/FrameKillCalculator?example=roster`]); await sleep(7000); });
  const enemy = "type=='XCUIElementTypeButton' AND label CONTAINS '術耐性'";
  await step("open",()=>tap(enemy));
  if (tag==="before" ) { const src = await call("GET",s+"/source"); console.log([...src.matchAll(/<XCUIElementType(TextField|Button|Other)[^>]*label="([^"]{1,40})"[^>]*x="(-?\d+)" y="(-?\d+)"/g)].map(m=>m.slice(1).join(":")).join(" | ").slice(0,3500)); }
  await step("tapHP",()=>tap(field("HP")));
  await step("type",()=>tap("type=='XCUIElementTypeKey' AND label=='7'"));
  await step("tapDEF",()=>tap(field("防御")));
  await step("tapWeight",()=>tap(field("重量")));
  await step("reload",async()=>{ x("xcrun",["simctl","openurl",dev.udid,`http://localhost:${port}/FrameKillCalculator?example=roster&r=2`]); await sleep(6000); });
  const swipe = (a,b) => ex("mobile: dragFromToForDuration",{duration:.15,fromX:200,fromY:a,toX:200,toY:b});
  await step("scrolled",async()=>{ await swipe(700,420); await sleep(900); await swipe(700,480); });
  await step("growth",()=>tap("type=='XCUIElementTypeButton' AND label BEGINSWITH '育成'"));
  await step("growthLv",()=>tap(field("レベル")));
  await step("closed",async()=>{ await tap("type=='XCUIElementTypeButton' AND label=='閉じる'"); });
  if (tag==="after") await step("bar",()=>tap("type=='XCUIElementTypeButton' AND label CONTAINS '編集中'"));
  await step("enemyScrolled",()=>tap(enemy));
  await step("HPScrolled",()=>tap(field("HP")));
  await step("typeScrolled",()=>tap("type=='XCUIElementTypeKey' AND label=='8'"));
}
await call("DELETE",s);
