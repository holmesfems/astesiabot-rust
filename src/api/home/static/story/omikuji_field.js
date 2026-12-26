// 未座おみくじの絵（SVG）。斜め上から見た盤面、出現の予告の帯、羊、チェーンソーを持った毛刈りの人、爆発
import { COLS, FPS, GATE, GOAL, HORIZON, inRange, LEAD, PIECE, ROWS } from "./omikuji_rules.js";

export const W = 1000, H = 660;
const RAD = Math.PI / 180, RISE = 30;   // RISE: 高台の高さ
const n1 = (v) => v.toFixed(1);

/** 盤面のマス (x, y) を画面へ。[横, 縦, その奥行きでの大きさ]。奥の行ほど小さい */
export function project(x, y) {
  const v = (y + .5) / ROWS, k = .84 + .16 * v;
  return [W / 2 + (x - (COLS - 1) / 2) * 188 * k, 212 + 400 * v * (.88 + .12 * v), k];
}
const at = (x, y, lift = 0) => { const [u, v] = project(x, y); return `${n1(u)} ${n1(v - lift)}`; };
const quad = (x, y, lift = 0, d = .47) => `M${at(x - d, y - d, lift)}L${at(x + d, y - d, lift)}L${at(x + d, y + d, lift)}L${at(x - d, y + d, lift)}Z`;

const cells = Array.from({ length: COLS * ROWS }, (_, i) => [i % COLS, Math.floor(i / COLS)]);
const road = (c) => c[1] === GATE[1];

function floor() {
  return cells.map((c) => {
    const [x, y] = c;
    if (road(c)) { return `<path class="road" d="${quad(x, y)}"/>`; }
    return `<path class="wall" d="M${at(x - .47, y + .47, RISE)}L${at(x + .47, y + .47, RISE)}L${at(x + .47, y + .47)}L${at(x - .47, y + .47)}Z"/><path class="high" d="${quad(x, y, RISE)}"/><path class="fine" d="${quad(x, y, RISE, .38)}"/>`;
  }).join("");
}
/** 門。床の枠と、上へ伸びる光の箱 */
function gate([x, y], cls) {
  const up = 92, d = .4, [a, b, c, e] = [[x - d, y - d], [x + d, y - d], [x + d, y + d], [x - d, y + d]];
  const posts = [a, b, c, e].map((p) => `M${at(...p)}L${at(...p, up)}`).join("");
  return `<g class="${cls}"><path class="glow" d="M${at(...e)}L${at(...c)}L${at(...c, up)}L${at(...e, up)}Z"/><path d="${quad(x, y, 0, d)}${quad(x, y, up, d)}${posts}"/></g>`;
}

const fleece = (cx, cy, rx, ry, bumps) => {
  const p = Array.from({ length: bumps }, (_, i) => { const a = (i * 360 / bumps + 9) * RAD; return [cx + rx * Math.cos(a), cy + ry * Math.sin(a)]; });
  return p.map(([x, y], i) => { const [u, v] = p[(i + 1) % bumps], r = Math.hypot(u - x, v - y) * .57; return `${i ? "" : `M${n1(x)} ${n1(y)}`}A${n1(r)} ${n1(r)} 0 0 1 ${n1(u)} ${n1(v)}`; }).join("") + "Z";
};
const curl = (cx, cy, r, deg, turns) => Array.from({ length: 27 }, (_, i) => {
  const t = i / 26, a = (deg + 360 * turns * t) * RAD, q = r * (1 - .8 * t);
  return `${i ? "L" : "M"}${n1(cx + q * Math.cos(a))} ${n1(cy + q * Math.sin(a))}`;
}).join("");

/** 羊1匹。足もとが原点で、左を向く。最後の1匹は、鏡餅のつもりで頭に橙をのせている。.bare は毛を刈られた姿 */
export const sheep = (last) => `<g class="sheep${last ? " last" : ""}"><ellipse class="shadow" rx="44" ry="9"/><g class="turn"><g class="legs a"><path d="M-17-24V-2M21-24V-2"/></g><g class="legs b"><path d="M-7-24V-2M31-24V-2"/></g>
  <g class="trunk"><path class="hide" d="M-24-46C-14-60 26-60 36-46C44-34 34-22 6-22C-20-22-32-32-24-46Z"/><path class="skin wool" d="${fleece(8, -45, 37, 25, 11)}"/><path class="curls wool" d="${curl(-6, -48, 10, 30, 1.4)}${curl(17, -54, 9, 200, -1.4)}${curl(27, -36, 9, 90, 1.4)}${curl(5, -32, 7, 300, -1.3)}"/>
  <path class="skin face" d="M-30-66C-38-60-50-46-52-38C-53-30-44-26-37-31C-28-38-20-50-20-60Z"/><path class="curls wool" d="M-41-46q4 4 8 1M-24-56q9 1 13 9q-9 2-14-3"/><path class="curls hide" d="M-24-56q9 1 13 9q-9 2-14-3"/><circle class="hide eye" cx="-37" cy="-48" r="4"/><path class="skin wool" d="${fleece(-25, -67, 10, 7, 6)}"/>
  ${last ? '<g class="fruit"><circle class="daidai" cx="-26" cy="-88" r="12"/><path class="leaf" d="M-26-99q5-11 17-9q-5 10-17 9Z"/></g>' : ""}</g></g></g>`;

/** 毛刈りの人。右を向き、足もとが原点。表情は親の data-mood（calm / grin / shock）で切り替わる */
const shearer = `<g id="shearer" data-mood="calm" transform="translate(${at(...PIECE).replace(" ", ",")})"><ellipse class="shadow" rx="62" ry="13"/><circle id="heat" cx="20" cy="-80" r="120"/><g id="person">
  <path class="boot" d="M-30-26H-6V-4Q-6 0-10 0H-30Q-36 0-35-6ZM6-26H30Q31-14 40-9Q44-6 42 0H10Q6 0 6-4Z"/>
  <path class="shirt" d="M-34-84C-46-70-48-52-40-44L-26-52L-24-26H26L28-60L36-84C24-98-22-98-34-84Z"/>
  <path class="overall" d="M-27-62H29L31-24H4L2-34L-2-24H-29ZM-20-62L-24-90M22-62L24-90"/><path class="overall patch" d="M-12-56H14V-42Q14-38 10-38H-8Q-12-38-12-42Z"/>
  <path class="hair" d="M-44-128C-50-104-42-88-30-86C-16-84 24-84 36-90C46-100 46-116 42-130Z"/>
  <path class="face" d="M-34-134C-36-104-22-90 4-90C30-90 42-106 40-134C38-160-32-160-34-134Z"/><path class="hair" d="M-36-128C-34-146-16-148-2-146C-10-140-14-132-16-124C-22-120-32-118-36-128ZM40-130C40-142 32-147 22-147C24-140 32-134 40-130Z"/>
  <path class="hair" d="M-38-126C-46-150-32-166-16-164L-14-176L0-166L12-178L18-164C36-164 48-148 42-126C38-140 30-146 20-146C6-142-10-150-20-146C-30-142-34-136-38-126Z"/>
  <path class="blush" d="M-8-108h.1M34-108h.1"/>
  <g class="mood calm"><path class="ink" d="M2-126V-119M26-126V-119M8-104Q15-99 22-104"/></g>
  <g class="mood grin"><path class="ink" d="M-5-122Q2-128 9-121M20-121Q27-128 34-122M-6-134L8-131M22-131L35-135"/><path class="teeth" d="M-4-111Q16-105 36-113Q32-94 14-94Q0-95-4-111Z"/><path class="ink thin" d="M4-108V-99M12-107V-95M20-107V-95M28-109V-99M-1-103Q16-99 33-104"/></g>
  <g class="mood shock"><circle class="white" cx="2" cy="-122" r="10"/><circle class="white" cx="28" cy="-122" r="10"/><path class="ink" d="M3-122h.1M29-122h.1M-8-138Q0-144 8-139M22-139Q30-144 38-138"/><ellipse class="gape" cx="16" cy="-101" rx="7" ry="9"/></g>
  <g class="hat"><path class="straw" d="M-28-146C-28-178-14-184 4-184C22-184 34-178 34-146Z"/><path class="band" d="M-29-156H34V-146H-29Z"/><path class="straw" d="M-58-143C-40-152 46-152 66-143C48-132-42-132-58-143Z"/></g>
  <path class="scarf" d="M-22-92C-8-84 18-84 30-93L32-82C18-73-10-73-25-81ZM-20-84L-38-66L-24-62L-10-79Z"/>
  <g class="saw"><path class="chain" d="M70-72L166-84Q178-84 178-74Q178-65 167-63L72-52Z"/><path class="bar" d="M70-68L164-80Q173-80 173-74Q173-68 165-67L72-56Z"/>
    <path class="motor" d="M26-78Q26-84 32-84H66Q74-84 74-76V-50Q74-42 66-42H34Q26-42 26-50Z"/><path class="grip" d="M34-84C34-102 66-102 66-84M26-70H12Q6-70 6-62Q6-54 12-54H26"/><path class="ink thin" d="M36-72H58M36-64H58M36-56H50"/></g>
  <path class="shirt arm" d="M-36-80C-30-62-14-56 6-58L10-70C-6-70-14-78-18-88Z"/><circle class="face" cx="10" cy="-63" r="8"/><path class="shirt arm" d="M30-86C44-88 54-92 56-96L46-104C40-100 30-98 24-96Z"/><circle class="face" cx="52" cy="-98" r="8"/></g>
  <path class="puff" d="M-6-52q-12-4-14 6M-18-60q-16-4-18 8"/><path class="bang" d="M84-196L78-160M108-184L92-154"/></g>`;

// ---- 出現の予告 ----
const LANE_Y = 78, LANE_X = project(...GATE)[0], PER_FRAME = 744 / HORIZON;
/** 門を出るまで残り left フレームの羊が、帯のどこに映るか */
export const laneAt = (left) => [LANE_X - left * PER_FRAME, LANE_Y];
function lane() {
  const x0 = LANE_X - HORIZON * PER_FRAME, [, top] = project(GATE[0], GATE[1] - .5);
  let ticks = "", names = "";
  for (let s = 1; s <= HORIZON / FPS; s++) {
    const x = n1(laneAt(s * FPS)[0]), big = s % 3 === 0;
    ticks += `M${x} ${LANE_Y + 14}v${big ? 24 : 12}`;
    if (big) { names += `<text x="${x}" y="${LANE_Y + 74}">${s}秒</text>`; }
  }
  return `<g id="lane"><path class="rail" d="M${n1(x0)} ${LANE_Y + 14}H${n1(LANE_X)}"/><path class="drop" d="M${n1(LANE_X)} ${LANE_Y + 14}V${n1(top - 60)}"/><g id="ruler"><path class="rail" d="${ticks}"/>${names}</g><path class="door" d="M${n1(LANE_X)} ${LANE_Y - 44}V${LANE_Y + 40}"/><g id="queue"></g></g>`;
}
/** 予告の帯の羊。小さいので、正確な位置は足もとの針で示す */
export const runner = (last) => `<g><g transform="scale(-.62,.62)">${sheep(last)}</g><path class="pin" d="M0 2L6 14L0 26L-6 14Z"/></g>`;

const star = (r) => `M0 ${-r}L${n1(r * .16)} ${n1(-r * .16)}L${r} 0L${n1(r * .16)} ${n1(r * .16)}L0 ${r}L${n1(-r * .16)} ${n1(r * .16)}L${-r} 0L${n1(-r * .16)} ${n1(-r * .16)}Z`;
/** 爆発で飛ぶ星。向きと速さは決め打ちで、散り方が毎回同じになる */
export const SPARKS = Array.from({ length: 30 }, (_, i) => ({ a: (i * 137.5) % 360 * RAD, far: 190 + (i * 53) % 190, r: 8 + (i * 7) % 16 }));

/** 結果で見せる印: 269F の線と、押したときの最後の羊の位置 */
export function marks(left) {
  const x = n1(laneAt(LEAD)[0]), u = Math.max(40, laneAt(left)[0]), side = left < LEAD ? 1 : -1;
  return `<path class="goalpost" d="M${x} ${LANE_Y - 34}V${LANE_Y + 40}"/><text class="ideal" x="${x}" y="${LANE_Y - 44}">${LEAD}F</text>`
    + (left === LEAD ? "" : `<g class="mine"><path transform="translate(${n1(u)},${LANE_Y + 14})" d="${star(16)}"/><text x="${n1(u + side * 14)}" y="${LANE_Y - 6}" text-anchor="${side > 0 ? "start" : "end"}">押した所</text></g>`);
}

export function fieldSvg() {
  const [bx, by] = project(PIECE[0] + 1, PIECE[1]);
  return `<svg id="field" viewBox="0 0 ${W} ${H}" fill="none" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <defs><radialGradient id="fire"><stop stop-color="#FFE9B0" stop-opacity=".95"/><stop offset=".4" stop-color="#F0A04B" stop-opacity=".5"/><stop offset="1" stop-color="#F0A04B" stop-opacity="0"/></radialGradient></defs>
    ${lane()}<g id="marks"></g>
    <g id="board">${floor()}<g id="range">${cells.filter(inRange).map((c) => `<path d="${quad(c[0], c[1], road(c) ? 0 : RISE, .44)}"/>`).join("")}</g><path class="route" d="M${at(...GATE)}L${at(...GOAL)}"/>${gate(GATE, "gate")}${gate(GOAL, "goal")}
    <g id="flock"></g>${shearer}
    <g id="blast" transform="translate(${n1(bx)},${n1(by - 40)})"><circle class="burst" r="150"/><ellipse class="ring" rx="150" ry="92"/>${SPARKS.map((s) => `<path class="spark" d="${star(s.r)}"/>`).join("")}</g></g></svg>`;
}
