// 天球儀の彫刻と遊星歯車。画面を再描画しても同じ SVG と回転角を使い続ける。
const get = (root, selector) => root.querySelector(selector);
const svg = (parent,name,attrs) => {
  const el = document.createElementNS("http://www.w3.org/2000/svg",name);
  for (const [key,val] of Object.entries(attrs)) el.setAttribute(key,val);
  parent.append(el);
  return el;
};

const teeth = {sun:28,planet:16,ring:60};
const pitch = 1.8;
const degree = Math.PI/180;
const round = x => +x.toFixed(3);
const polar = (r,a) => [round(Math.cos(a)*r),round(Math.sin(a)*r)];
function ringPath(r) {
  return "M"+r+" 0a"+r+" "+r+" 0 1 0 "+(-2*r)+" 0a"+r+" "+r+" 0 1 0 "+(2*r)+" 0Z";
}
function cutGear(count,internal) {
  const r = count*pitch;
  const pressure = 20*degree;
  const base = r*Math.cos(pressure);
  const sign = internal?-1:1;
  const tip = r+sign*3.28, root = r-sign*4.06;
  const width = distance => {
    const a = Math.acos(Math.min(1,base/distance));
    const v = Math.tan(pressure)-pressure-Math.tan(a)+a;
    return Math.PI/(2*count)+v*sign-.09/r;
  };
  const contour = [root,root+(tip-root)*.28,r,r+(tip-r)*.55,tip];
  const points = [];
  for(let i=0;i<count;i++) {
    const a = i*2*Math.PI/count;
    for(const rad of contour) points.push(polar(rad,a-width(rad)));
    for(const rad of contour.slice().reverse()) points.push(polar(rad,a+width(rad)));
  }
  return "M"+points.join("L")+"Z"+ringPath(round(internal?r+7:r-7.1));
}
function makeWheel(g,number) {
  const large = number===teeth.sun;
  const hole = round(number*pitch-7.2);
  const n = large?8:5;
  const h = large?14:7.5;
  svg(g,"path",{class:"dial-cut",d:cutGear(number,false)});
  const bridge = "M-4 "+(-h+2)+"Q-1.2 "+(-hole*.73)+" -3.8 "+(-hole)+"L3.8 "+(-hole)+"Q1.2 "+(-hole*.73)+" 4 "+(-h+2)+"Z";
  for(let i=0;i<n;i++) {
    const arm = svg(g,"g",{transform:"rotate("+(i*360/n)+")"});
    svg(arm,"path",{d:bridge,class:"dial-spoke"});
    svg(arm,"circle",{cy:-hole-1.62,r:.83,fill:"var(--night)",class:"dial-filigree"});
  }
  svg(g,"circle",{r:h,class:"dial-chip"});
  svg(g,"circle",{r:h-2.6,stroke:"currentColor","stroke-width":.8,class:"dial-filigree"});
  svg(g,"circle",{r:large?5:3.55,fill:"url(#dial-gilding)"});
  svg(g,"path",{d:"M-1.9 0h3.8",stroke:"var(--dark-brass)","stroke-width":1.12});
}
function inscribe(root) {
  const ticks = [];
  for(let j=0;j<=72;j++) {
    const rad = Math.PI*j/72;
    const point = distance => (180+Math.cos(rad)*distance).toFixed(2)+" "+(176-Math.sin(rad)*distance).toFixed(2);
    ticks.push("M"+point(154)+"L"+point(j%6===0?129:j%3===0?135:143));
  }
  get(root,".dial-graduations").setAttribute("d",ticks.join(" "));
  const ring = get(root,".dial-annulus");
  svg(ring,"path",{d:cutGear(teeth.ring,true),class:"dial-cut"});
  const rim = get(root,".dial-index-ring");
  for(let i=0;i<12;i++) {
    const detail=svg(rim,"g",{transform:"rotate("+(i*30)+")"});
    svg(detail,"path",{d:"M-23 -115.74A118 118 0 0 1 23 -115.74",stroke:"currentColor","stroke-width":i%3===0?2.2:1});
    svg(detail,"path",{d:"M26.8-114.5l3.6-1.4 2.8 3.1-3.8 1.4Z",fill:"currentColor"});
  }
  const carrier = get(root,".dial-carrier");
  const sun = get(root,".dial-sun");
  const petal = (teeth.sun+teeth.planet)*pitch;
  svg(carrier,"circle",{r:petal,stroke:"currentColor",opacity:.62,"stroke-width":1});
  svg(carrier,"circle",{r:petal+4,stroke:"currentColor",opacity:.33,"stroke-width":.8});
  const planets = [];
  for(let k=0;k<4;k++) {
    const point = polar(petal,degree*(45+90*k));
    const axle = svg(carrier,"g",{transform:"translate("+point+")"});
    const wheel = svg(axle,"g",{class:"dial-pinion"});
    makeWheel(wheel,teeth.planet);
    planets.push(wheel);
  }
  makeWheel(sun,teeth.sun);
  const planet = get(root,".dial-planet"), moon = get(root,".dial-moon");
  const spin = (item,a)=>item.setAttribute("transform","rotate("+round(a)+")");
  function orbit(item,t){
    const d = round(1+.11*Math.sin(t));
    item.setAttribute("transform","translate("+round(Math.cos(t)*145)+" "+round(Math.sin(t)*30)+") scale("+d+")");
  }
  return angle => {
    // 内歯車を固定し、太陽歯車と各遊星の自転を歯数比でキャリアの角度に合わせる。
    spin(carrier,angle);
    spin(sun,angle*(1+teeth.ring/teeth.sun));
    for(const item of planets) spin(item,-angle*teeth.ring/teeth.planet);
    spin(rim,-angle*.72);
    const t = (-38-angle*2.5)*degree;
    orbit(planet,t);
    orbit(moon,t+Math.PI);
  };
}

// 共有する計算条件から独立した、この端末での再生設定。
const pauseKey = "fkc-sky-paused";
export const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
export function clockwork(root) {
  const position = inscribe(root);
  const toggle = get(root,".dial-clock-toggle");
  let paused = false, optedIn = false;
  try { paused = localStorage.getItem(pauseKey) === "1"; } catch { /* このページ内だけ保持 */ }
  let frame = 0, rate = 0, angle = 0, stamp = null, engageAt = 0;
  let visible = false, engaged = false;
  const stopped = () => paused || (reducedMotion.matches && !optedIn);

  function step(time) {
    frame = 0;
    if (stopped() || document.hidden || !visible || !root.isConnected) return;
    const dt = stamp === null ? 0 : Math.min(.08,Math.max(0,(time-stamp)/1000));
    stamp = time;
    const demand = engaged && time >= engageAt ? 1 : 0;
    const prior = rate;
    rate = demand + (rate-demand)*Math.exp(-dt/(demand ? .34 : .105));
    if (Math.abs(rate-demand) < .009) rate = demand;
    if (prior || rate) {
      // 4度/秒のキャリアに対し、軌道上の星は2.5倍速で36秒に一周する。
      angle += (prior+rate)*.5*dt*4;
      position(angle);
    }
    if (engaged || rate) frame = requestAnimationFrame(step);
    else stamp = null;
  }
  function sync() {
    const off = stopped();
    toggle.hidden = !engaged;
    toggle.classList.toggle("dial-paused",off);
    toggle.setAttribute("aria-label",off ? "天球儀を動かす" : "天球儀を一時停止");
    if (off || document.hidden || !visible || (!engaged && !rate)) {
      if (!engaged) rate = 0;
      if (frame) cancelAnimationFrame(frame);
      frame = 0;
      stamp = null;
    } else if (!frame) frame = requestAnimationFrame(step);
  }
  position(0);
  toggle.addEventListener("click",() => {
    paused = !stopped();
    optedIn = !paused && reducedMotion.matches;
    try { localStorage.setItem(pauseKey,paused ? "1" : "0"); } catch { /* 保存できなくても操作は可能 */ }
    sync();
  });
  const observer = new IntersectionObserver(entries => {
    visible = entries.at(-1).isIntersecting;
    sync();
  });
  observer.observe(root);
  reducedMotion.addEventListener("change",() => { optedIn = false; sync(); });
  document.addEventListener("visibilitychange",sync);
  return (on, crossing) => {
    engaged = on;
    if (crossing) engageAt = performance.now()+140;
    sync();
  };
}
