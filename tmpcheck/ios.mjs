import { execFileSync as x, spawn } from "node:child_process"; import fs from "node:fs";
const out = "shots"; fs.mkdirSync(out,{recursive:true});
const sleep = ms => new Promise(r=>setTimeout(r,ms));
const list = JSON.parse(x("xcrun",["simctl","list","devices","available","-j"])).devices;
const all = Object.entries(list).filter(([k])=>k.includes("iOS")).flatMap(([k,v])=>v.map(d=>({...d,os:k.split(".").pop()})));
console.log(all.map(d=>d.os+" "+d.name).join("\n"));
const dev = all.reverse().find(d=>/^iPhone 1\d$/.test(d.name)) ?? all.find(d=>/iPhone/.test(d.name));
console.log("use",dev.os,dev.name,dev.udid);
x("defaults",["write","com.apple.iphonesimulator","ConnectHardwareKeyboard","-bool","false"]);
try { x("xcrun",["simctl","boot",dev.udid]); } catch {}
x("open",["-a","Simulator"]); x("xcrun",["simctl","bootstatus",dev.udid,"-b"],{stdio:"ignore",timeout:600000});
await sleep(8000);
const shot = n => { x("xcrun",["simctl","io",dev.udid,"screenshot",`${out}/${n}.png`],{stdio:"ignore"}); };
const drv = spawn("safaridriver",["-p","4555"],{stdio:"inherit"}); await sleep(2500);
const call = async (m,p,b) => { const r = await fetch("http://localhost:4555"+p,{method:m,headers:{"content-type":"application/json"},body:b?JSON.stringify(b):undefined}); const j = await r.json(); if (j.value?.error) throw new Error(p+" "+JSON.stringify(j.value)); return j.value; };
let sid;
for (let i=0;i<4 && !sid;i++) try { sid = (await call("POST","/session",{capabilities:{alwaysMatch:{browserName:"Safari",platformName:"iOS","safari:useSimulator":true,"safari:deviceUDID":dev.udid}}})).sessionId; } catch(e) { console.log("retry",e.message); await sleep(8000); }
const s = "/session/"+sid;
const js = (script,...args) => call("POST",s+"/execute/sync",{script,args});
const el = async css => Object.values(await call("POST",s+"/element",{using:"css selector",value:css}))[0];
const tap = async css => call("POST",`${s}/element/${await el(css)}/click`,{});
const type = async (css,text) => call("POST",`${s}/element/${await el(css)}/value`,{text});
const probe = `window.__log=[];const t0=performance.now();
const L=(n,x)=>{const r=s=>{const e=document.querySelector(s)?.getBoundingClientRect();return e?[e.top|0,e.bottom|0]:0};const v=visualViewport;
 __log.push([performance.now()-t0|0,n,"sy"+(scrollY|0),"ih"+innerHeight,"vv"+[v.width|0,v.height|0,v.offsetTop|0,v.pageTop|0,v.scale.toFixed(2)],"plate"+r("#enemy-plate"),"hud"+r("#hud")+getComputedStyle(document.querySelector("#hud")).position,"fly"+r(".flyout:popover-open"),"hp"+r("#enemy-hp"),x??""].join(" "))};
window.__L=L;addEventListener("scroll",e=>L("scroll",e.target.id||e.target.className||"doc"),true);visualViewport.addEventListener("resize",()=>L("vvresize"));visualViewport.addEventListener("scroll",()=>L("vvscroll"));addEventListener("resize",()=>L("resize"));
for(const n of["focusin","focusout","pointerdown","pointercancel","click"])addEventListener(n,e=>L(n,e.target.id||e.target.className||e.target.tagName),true);
const h=HTMLElement.prototype.hidePopover;HTMLElement.prototype.hidePopover=function(){L("HIDE",new Error().stack.replace(/\\n/g," < "));return h.call(this)};
const sh=HTMLElement.prototype.showPopover;HTMLElement.prototype.showPopover=function(){const r=sh.call(this);L("SHOW");return r};`;
const dump = async n => { const l = await js("const l=__log;__log=[];return l"); console.log("== "+n+"\n"+l.join("\n")); };
const fields = (process.env.FIELDS ?? "#enemy-hp,#enemy-def,#enemy-res,#enemy-weight").split(",");
const url = process.env.URL_ ?? `http://localhost:${process.env.PORT ?? 3000}/FrameKillCalculator?example=roster`;
try {
  for (const where of ["top","scrolled"]) {
    await call("POST",s+"/url",{url}); await js("localStorage.clear()"); await call("POST",s+"/url",{url});
    for (let i=0;i<40;i++) { if (await js("return !!document.querySelector('.op-tile')")) break; await sleep(500); }
    await js(probe);
    console.log(await js("return JSON.stringify({ua:navigator.userAgent,iw:innerWidth,ih:innerHeight,hud:document.querySelector('#hud').offsetHeight,nav:document.querySelector('.toolnav-bar').offsetHeight,coarse:matchMedia('(pointer:coarse)').matches,fs:getComputedStyle(document.querySelector('#enemy-hp')).fontSize})"));
    if (where === "scrolled") { await tap('.detail-nav [data-section="buffs"]'); await sleep(500); await js("scrollTo(0,260)"); await sleep(800); }
    shot(where+"-0-page"); await dump(where+" page");
    for (const f of fields) {
      if (await js("return !document.querySelector('.flyout:popover-open #enemy-hp')")) { await tap("#enemy-plate"); await sleep(900); shot(where+"-1-open"); }
      await tap(f); await sleep(2200); shot(where+"-2"+f.replace("#","-")); await dump(where+" tap "+f);
      console.log("RESULT",where,f,await js("return JSON.stringify({open:!!document.querySelector('.flyout:popover-open #enemy-hp'),active:document.activeElement.id,rect:document.querySelector(arguments[0]).getBoundingClientRect().toJSON(),vv:[visualViewport.height,visualViewport.offsetTop,visualViewport.scale]})",f));
      try { await type(f,"7"); await sleep(600); console.log("value",await js("return document.querySelector(arguments[0]).value",f)); } catch(e) { console.log("type failed",e.message.slice(0,200)); }
      await js("document.activeElement.blur()"); await sleep(1200);
    }
  }
} catch (e) { console.log("ERR",e); shot("error"); process.exitCode=1; }
finally { try { await call("DELETE",s); } catch {} drv.kill(); }
