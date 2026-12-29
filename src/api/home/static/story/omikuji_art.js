// 未座おみくじの絵（SVG の文字列）と形の計算。DOM に触らない
export const GROUND = 600, HOME = 150, PAST = 850;   // 地面の高さと、達人が立つ左右の位置
export const X = 520, MID = GROUND - 130;            // 羊の位置と、その毛のまん中の高さ
const RAD = Math.PI / 180;
const n1 = (v) => v.toFixed(1);
export const star = (r) => `M0 ${-r}L${n1(r * .16)} ${n1(-r * .16)}L${r} 0L${n1(r * .16)} ${n1(r * .16)}L0 ${r}L${n1(-r * .16)} ${n1(r * .16)}L${-r} 0L${n1(-r * .16)} ${n1(-r * .16)}Z`;
/** 納刀や火花で飛ぶ星。向きと速さは決め打ちで、散り方が毎回同じになる */
export const SPARKS = Array.from({ length: 30 }, (_, i) => ({ a: (i * 137.5) % 360 * RAD, far: 190 + (i * 53) % 190, r: 8 + (i * 7) % 16 }));

// ---- 羊 ----
const fleece = (cx, cy, rx, ry, bumps) => {
  const p = Array.from({ length: bumps }, (_, i) => { const a = (i * 360 / bumps + 9) * RAD; return [cx + rx * Math.cos(a), cy + ry * Math.sin(a)]; });
  return p.map(([x, y], i) => { const [u, v] = p[(i + 1) % bumps], r = Math.hypot(u - x, v - y) * .57; return `${i ? "" : `M${n1(x)} ${n1(y)}`}A${n1(r)} ${n1(r)} 0 0 1 ${n1(u)} ${n1(v)}`; }).join("") + "Z";
};
const curl = (cx, cy, r, deg, turns) => Array.from({ length: 27 }, (_, i) => {
  const t = i / 26, a = (deg + 360 * turns * t) * RAD, q = r * (1 - .8 * t);
  return `${i ? "L" : "M"}${n1(cx + q * Math.cos(a))} ${n1(cy + q * Math.sin(a))}`;
}).join("");
/** 散らばる毛のかけら */
export const TUFT = fleece(0, 0, 20, 16, 7);
export const RX = 60, RY = 48, CY = -45 - (RY - 25) * .92, ball = fleece(8, CY, RX, RY, 13);
const woolSvg = `<path class="skin" d="${ball}"/><path class="curls" d="${curl(-13, CY - 8, 14, 30, 1.4)}${curl(27, CY - 18, 13, 200, -1.4)}${curl(40, CY + 14, 12, 90, 1.4)}${curl(2, CY + 24, 10, 300, -1.3)}"/>`;
/** 左を向いた羊。毛は斜めに二つへ分けて持ち、割れるまでは .whole で1枚に見せる */
export const sheep = `<clipPath id="up"><path d="M-200-300H250V-125L-200-45Z"/></clipPath><clipPath id="down"><path d="M-200-45L250-125V60H-200Z"/></clipPath>
<g transform="translate(${X},${GROUND}) scale(1.7)"><g id="body"><ellipse class="shadow" rx="56" ry="9"/>
<g class="legs"><path d="M-17-24V-2M21-24V-2M-7-24V-2M31-24V-2"/></g><path class="hide" d="M-24-46C-14-60 26-60 36-46C44-34 34-22 6-22C-20-22-32-32-24-46Z"/>
<g id="top"><g clip-path="url(#up)">${woolSvg}</g></g><g id="low"><g clip-path="url(#down)">${woolSvg}</g></g>
<g id="head"><path class="skin" id="face" d="M-30-66C-38-60-50-46-52-38C-53-30-44-26-37-31C-28-38-20-50-20-60Z"/><path class="curls" id="calmeye" d="M-41-46q4 4 8 1"/><path class="curls" id="shuteye" d="M-41-50l8 3l-8 3"/><g id="wide"><circle cx="-37" cy="-48" r="5.500" fill="#fff" stroke="#2a2140" stroke-width="2"/><circle cx="-38" cy="-48" r="1.800" fill="#2a2140"/></g><path class="curls" d="M-24-56q9 1 13 9q-9 2-14-3"/><g id="fruit"><circle class="daidai" cx="-26" cy="-80" r="12"/><path class="leaf" d="M-26-91q5-11 17-9q-5 10-17 9Z"/></g></g></g></g>`;

// ---- 毛刈りの達人。右を向き、足もとが原点 ----
// 表情は親の data-eye（closed / open / shock）、姿勢は data-pose（ready / cut / lost）で切り替わる
export const head = `<path class="o-white" d="M-26-150C-46-146-46-116-30-108L-18-116Z"/><path class="o-white" d="M-14-166C-24-186 2-194 6-178C8-172 4-166 0-164Z"/><path class="o-tie" d="M-13-167L4-168"/>
  <path class="o-skin" d="M-30-132C-32-156-14-166 6-166C28-166 42-150 40-128C38-108 24-98 6-98C-14-98-28-110-30-132Z"/><path class="o-skin" d="M-28-134C-40-140-42-122-30-120"/>
  <path class="o-thin" d="M-4-157Q8-161 20-156M0-151Q9-154 18-150"/>
  <path class="o-white" d="M-24-122C-20-108-12-108-2-112C8-104 24-104 32-112C38-112 40-118 41-124C46-98 34-70 16-56C14-64 10-62 6-54C2-64-4-66-8-62C-20-78-28-100-24-122Z"/>
  <path class="o-white" d="M14-116C6-120-6-116-12-106C-2-104 8-106 14-112C20-106 32-104 40-108C36-116 24-120 14-116Z"/><path class="o-skin" d="M16-132Q26-122 16-118Q8-118 10-124"/>
  <g class="e closed"><path class="o-ink" d="M-10-130Q-3-125 5-130M22-130Q29-125 36-130"/></g>
  <g class="e open"><path d="M-12-133L7-128Q0-122-8-126ZM40-133L21-128Q28-122 36-126Z" fill="#fff" stroke="#231a33" stroke-width="2.500"/><circle cx="1" cy="-127.500" r="2.400" fill="#c0392b"/><circle cx="27" cy="-127.500" r="2.400" fill="#c0392b"/></g>
  <g class="e shock"><circle cx="-2" cy="-130" r="8" fill="#fff" stroke="#231a33" stroke-width="3"/><circle cx="29" cy="-130" r="8" fill="#fff" stroke="#231a33" stroke-width="3"/><path class="o-ink" d="M-1-130h.1M30-130h.1"/></g>
  <path class="o-white" d="M-18-140C-12-148 2-146 9-138L6-132C-2-138-10-138-18-134ZM46-140C40-148 28-146 21-138L24-132C30-138 38-138 46-134Z"/>`;
const blade = `<path class="o-steel" d="M0-4L112-14Q122-14 126-8Q116-4 108-4L0 4Z"/><path class="o-guard" d="M-3-10V10"/><path class="o-hilt" d="M-5 0H-30"/>`;
export const sword = `<g class="o-sword">${blade}</g>`;
export const master = `<g id="master" data-eye="closed" data-pose="ready"><ellipse class="shadow" rx="62" ry="12"/><g id="lean">
  <path class="o-geta" d="M-56-3H-24M22-3H56"/><path class="o-hakama" d="M-28-64C-44-40-54-20-58-6H-14L-2-36L12-6H60C52-24 40-44 28-64Z"/><path class="o-thin" d="M-22-54L-38-8M-10-54L-24-8M10-54L26-8M22-54L44-8"/>
  <path class="o-sheath" d="M4-66L-88-38"/>
  <path class="o-haori" d="M-32-104C-46-86-46-66-38-52L36-54C42-70 40-90 28-104Z"/><path class="o-obi" d="M-38-66H37V-56H-38Z"/>${head}
  <g class="pose ready"><g transform="translate(20,-70) rotate(163)"><path class="o-guard" d="M4-9V9"/></g><path class="o-hilt" d="M18-70L46-79"/><path class="o-haori" d="M-20-100C-24-78-6-62 22-64L28-78C10-78 2-88 2-100Z"/><circle class="o-skin" cx="32" cy="-74" r="9"/></g>
  <g class="pose cut"><g transform="translate(86,-84) rotate(4)">${blade}</g><path class="o-haori" d="M0-100C14-104 40-100 60-94L58-74C40-76 16-76 2-82Z"/><circle class="o-skin" cx="66" cy="-84" r="9"/></g>
  <g class="pose lost"><path class="o-haori" d="M10-100C24-112 40-130 48-144L64-132C56-112 40-90 22-80Z"/><circle class="o-skin" cx="58" cy="-146" r="9"/><path class="o-haori" d="M-16-100C-32-112-46-126-52-140L-66-128C-62-108-46-88-28-80Z"/><circle class="o-skin" cx="-60" cy="-142" r="9"/></g></g></g>`;
/** (x, y) を中心にした、三日月のように細い斬撃 */
export const blow = (x, y, deg, long, thick) => { const a = deg * Math.PI / 180, c = Math.cos(a), s = Math.sin(a), p = (u, v) => `${(x + u * c - v * s).toFixed(1)} ${(y + u * s + v * c).toFixed(1)}`; return `M${p(-long, 0)}Q${p(0, -thick * 1.6)} ${p(long, 0)}Q${p(0, thick * .4)} ${p(-long, 0)}Z`; };

// ---- 決闘の場: 満月の夜の、すすきの原 ----
export const MOON = { x: 540, y: 262, r: 172 };
const moon = (() => {
  const { r } = MOON, slope = Math.tan(14 * Math.PI / 180) * 400;   // 二の太刀と同じ傾きで割れる
  const face = `<circle r="${r}" fill="url(#moonlight)"/><g fill="#c9b987" opacity=".35"><circle cx="-62" cy="-48" r="34"/><circle cx="40" cy="-88" r="20"/><circle cx="72" cy="22" r="42"/><circle cx="-34" cy="62" r="25"/><circle cx="-104" cy="30" r="15"/><circle cx="16" cy="112" r="17"/></g>`;
  return `<clipPath id="moon-a"><path d="M-400-400H400V${slope}L-400${-slope}Z"/></clipPath><clipPath id="moon-b"><path d="M-400${-slope}L400 ${slope}V400H-400Z"/></clipPath>
    <g transform="translate(${MOON.x},${MOON.y})"><circle id="halo" r="330" fill="url(#moonglow)"/><g id="moon"><g id="moon-up"><g clip-path="url(#moon-a)">${face}</g></g><g id="moon-low"><g clip-path="url(#moon-b)">${face}</g></g></g></g>`;
})();
const cloud = (x, y, w) => `<path d="M${x} ${y}h${w}M${x + w * .2} ${y + 13}h${w * .55}M${x + w * .35} ${y - 12}h${w * .4}"/>`;
/** すすき1本。根もとが原点 */
const reed = (h, lean) => `<path class="stalk" d="M0 0Q${lean * .15} ${-h * .6} ${lean} ${-h}"/><path class="plume" d="M${lean * .72} ${-h * .84}Q${lean} ${-h * 1.02} ${lean + 13} ${-h * 1.2}M${lean * .8} ${-h * .88}Q${lean + 8} ${-h} ${lean + 25} ${-h * 1.1}M${lean * .85} ${-h * .92}Q${lean + 14} ${-h * .98} ${lean + 32} ${-h}"/>`;
/** 人と羊の立つ所（150・520・850 のまわり）は低くして、姿を隠さない */
export const REEDS = Array.from({ length: 46 }, (_, i) => { const x = -620 + i * 49 + (i * 37) % 31, near = Math.min(...[150, 520, 850].map((c) => Math.abs(x - c))); return { x, h: (near < 110 ? 48 : 105) + (i * 53) % 55, lean: 14 + (i * 29) % 24 }; });
export const scenery = `<defs><radialGradient id="moonlight" cx=".42" cy=".38"><stop stop-color="#fff8dc"/><stop offset="1" stop-color="#e6d59c"/></radialGradient><radialGradient id="moonglow"><stop offset=".4" stop-color="#f3e3ae" stop-opacity=".34"/><stop offset="1" stop-color="#f3e3ae" stop-opacity="0"/></radialGradient>
  <linearGradient id="mistfill" x2="0" y2="1"><stop stop-color="#8fa0d8" stop-opacity="0"/><stop offset=".6" stop-color="#8fa0d8" stop-opacity=".2"/><stop offset="1" stop-color="#8fa0d8" stop-opacity="0"/></linearGradient></defs>
  ${moon}<g id="clouds">${cloud(-700, 170, 380)}${cloud(-60, 330, 420)}${cloud(620, 205, 300)}${cloud(1250, 290, 400)}</g>
  <path class="hill far" d="M-1500 608V520Q-900 430-420 505T180 500T760 470T1400 500T2500 480V608Z"/><path class="hill" d="M-1500 608V560Q-800 520-300 562T400 556T1000 552T2500 540V608Z"/>`;
export const reeds = REEDS.map(({ x, h, lean }) => `<g class="reed" transform="translate(${x},608)"><g>${reed(h, lean)}</g></g>`).join("");

// ---- 弧の斬撃。つぶれた円の一部を、刃の光が走り抜ける ----
/** (x, y) を弧のまん中が通る。rx・ry: 円の大きさ、deg: 傾き、way: 走る向き（1 か -1） */
export const swing = (x, y, rx, ry, deg, way) => {
  const a = deg * Math.PI / 180, c = Math.cos(a), s = Math.sin(a), half = 74 * Math.PI / 180;
  /** 弧の上の位置 u（0〜1）。k は中心からの近さで、1 なら弧の外側のふち */
  return (u, k = 1) => { const t = Math.PI / 2 + way * (u * 2 - 1) * half, p = rx * k * Math.cos(t), q = ry * (Math.sin(t) * k - 1); return [x + p * c - q * s, y + p * s + q * c]; };
};
/** 弧の tail から head までを、head に近いほど太い鎌の形にする。whole なら、まん中が太い三日月 */
export function sickle(arc, tail, head, thick, whole = false) {
  const N = 24, out = [], back = [];
  for (let i = 0; i <= N; i++) {
    const t = i / N, u = tail + (head - tail) * t, w = thick * (whole ? Math.sin(Math.PI * t) : 1.75 * t ** 1.4 * Math.sqrt(1 - t));
    out.push(arc(u)); back.unshift(arc(u, 1 - w));
  }
  return `M${[...out, ...back].map(([x, y]) => `${x.toFixed(1)} ${y.toFixed(1)}`).join("L")}Z`;
}
// 斬る場所は、羊のまわりの楕円へまんべんなく散らす（一点で交わると、花のように見える）。傾きは、位置の回り方（2.4 = 137.5度）とずらす。揃うと全部が中心を向く
export const ARCS = Array.from({ length: 28 }, (_, i) => { const far = Math.sqrt(((i * 11) % 28 + .5) / 28), a = i * 2.4, arc = swing(X + Math.cos(a) * far * 215, MID - 35 + Math.sin(a) * far * 135, 130 + i * 47 % 130, 65 + i * 37 % 85, (i * 51) % 360, i % 2 ? 1 : -1); return { arc, trace: sickle(arc, 0, 1, .15, true) }; });
