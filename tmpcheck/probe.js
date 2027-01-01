(()=>{const q=[];const t0=performance.now();
const r=s=>{const e=document.querySelector(s);if(!e)return 0;const b=e.getBoundingClientRect();return (b.top|0)+"~"+(b.bottom|0)};
const L=(n,x)=>{const v=visualViewport,h=document.querySelector("#hud");q.push([performance.now()-t0|0,n,"sy"+(scrollY|0),"ih"+innerHeight,"vv"+(v.height|0)+"+"+(v.offsetTop|0)+"x"+v.scale.toFixed(2),"hud"+r("#hud")+(h?getComputedStyle(h).position:""),"fly"+r(".flyout:popover-open"),"hp"+r("#enemy-hp"),"bar"+(document.querySelector("#summary-bar.is-shown")?1:0),x??""].join(" "))};
const flush=()=>{if(q.length)fetch("/__log",{method:"POST",body:q.splice(0).join("\n")})};setInterval(flush,250);
addEventListener("scroll",()=>L("scroll"),true);visualViewport.addEventListener("resize",()=>L("vvresize"));visualViewport.addEventListener("scroll",()=>L("vvscroll"));addEventListener("resize",()=>L("resize"));
for(const n of["focusin","focusout","pointerdown","pointercancel","click","input"])addEventListener(n,e=>L(n,(e.target.id||e.target.className||e.target.tagName)+(n==="input"?"="+e.target.value:"")),true);
const P=HTMLElement.prototype,h=P.hidePopover,s=P.showPopover;P.hidePopover=function(){L("HIDE",new Error().stack.split("\n").slice(1,4).join("<"));return h.call(this)};P.showPopover=function(){s.call(this);L("SHOW")};
addEventListener("load",()=>setTimeout(()=>L("LOADED",navigator.userAgent+" coarse"+matchMedia("(pointer:coarse)").matches),1500));})();
