// 未座おみくじ: 羊が光った瞬間に刈る居合。反応の速さで運勢と演出が決まる。何も保存しない
import { ARCS, blow, GROUND, head, HOME, master, MID, PAST, REEDS, reeds, RX, RY, scenery, sheep, sickle, SPARKS, star, sword, TUFT, X } from "./omikuji_art.js";
import { draw, FEINTS, frames, judge, luredBy, PATIENCE, plan, shareText, SHOWS } from "./omikuji_rules.js";

const $ = (q) => document.querySelector(q), clamp = (v) => Math.min(1, Math.max(0, v));
const ease = (v) => 1 - (1 - clamp(v)) ** 3, calm = matchMedia("(prefers-reduced-motion: reduce)");
const SWEEP = .085, LEFT = .04, FADE = .12;   // 刃の光が弧を走り抜ける秒数、光が消えるまで、跡が消えるまで
$("#stage").innerHTML = `<svg viewBox="0 0 1000 660" fill="none" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
<defs><radialGradient id="fire"><stop stop-color="#FFE9B0" stop-opacity=".95"/><stop offset=".4" stop-color="#F0A04B" stop-opacity=".5"/><stop offset="1" stop-color="#F0A04B" stop-opacity="0"/></radialGradient>
<clipPath id="band"><path id="bandhole"/></clipPath></defs>
${Array.from({ length: 26 }, (_, i) => `<circle class="star" cx="${(i * 379) % 1000}" cy="${20 + (i * 173) % 330}" r="${1.500 + i % 3}"/>`).join("")}
${scenery}<rect id="dim" x="-1500" y="-1500" width="4000" height="4000" fill="#02030c"/><g id="reeds">${reeds}</g><rect id="mist" x="-1700" y="500" width="4400" height="130" fill="url(#mistfill)"/><path id="ground" d="M-1500 ${GROUND + 8}H2500"/><path id="comet"/><circle id="glow" cx="${X}" cy="${MID}" r="330" fill="url(#fire)"/>
${sheep}
<g id="walk"><g transform="scale(1.25)">${master}</g></g><g id="flying"><g transform="scale(1.25)">${sword}</g></g>
<g id="blows">${ARCS.map(({ trace }) => `<g><path class="trace" d="${trace}"/><path class="edge"/><path class="tip" d="${star(26)}"/></g>`).join("")}</g><path class="blow" id="one" d="${blow(X, MID - 20, -10, 620, 24)}"/><path class="blow" id="two" d="${blow(X, MID - 10, 14, 900, 46)}"/>
<g id="bits">${Array.from({ length: 34 }, () => `<path class="skin" d="${TUFT}"/>`).join("")}</g><g id="sparks">${SPARKS.map((s) => `<path class="spark" d="${star(s.r * 1.3)}"/>`).join("")}</g><circle id="flash" cx="${X}" cy="${MID}" r="520" fill="url(#fire)"/>
<text id="mark" class="big" x="400" y="290"></text><text id="sneeze" class="big" style="font-size:52px;fill:#dfe0e2" x="350" y="420">へくちっ</text><text id="word" class="word"></text>
<g id="cutin"><g clip-path="url(#band)"><rect x="-1500" y="0" width="4000" height="660" fill="#141b45"/><g id="rush">${Array.from({ length: 22 }, (_, i) => `<path d="M${-900 + i * 131} ${170 + (i * 83) % 310}h${220 + i * 57 % 260}" stroke="#E3C67B" stroke-width="${2 + i % 4}" opacity=".45"/>`).join("")}</g><g id="closeup" data-eye="open"><g transform="scale(4.600)">${head}</g></g></g><path id="rim" stroke="#E3C67B" stroke-width="7"/><path id="glint" fill="#fff" d="${star(70)}"/><text class="big" id="cry" style="font-size:96px;fill:#fffbe9" y="360">見切った</text></g>
<text id="grade" class="big" x="500" y="170"></text><text id="pct" class="word" x="500" y="232"></text></svg>`;
const main = $("main"), act = $("#act"), bits = [...$("#bits").children], sparks = [...$("#sparks").children], blows = [...$("#blows").children], who = $("#master");
const stalks = [...document.querySelectorAll(".reed > g")];
const show = (q, on) => { $(q).style.display = on ? "" : "none"; }, at = (q, x, y, r = 0, c = "") => $(q).setAttribute("transform", `translate(${x},${y}) rotate(${r} ${c})`);
let state = "ready", game = null, t0 = 0, lit = 0, end = 0, out = null, best = null, lots = [];
const set = (s) => { state = s; main.dataset.state = s; };
const eye = (k) => { for (const e of ["calmeye", "shuteye", "wide"]) { show(`#${e}`, e === k); } };
const word = (text, x, y) => { $("#word").textContent = text; $("#word").setAttribute("x", x); $("#word").setAttribute("y", y); };
/** 達人の姿。dir: 1 なら右、-1 なら左を向く */
const pose = (name, eyes, x, dir = 1, lean = 0) => { who.dataset.pose = name; who.dataset.eye = eyes; $("#walk").setAttribute("transform", `translate(${x},${GROUND}) scale(${dir},1)`); $("#lean").setAttribute("transform", `rotate(${lean})`); };

/** フェイント kind の p（0〜1）のときの絵 */
function feint(kind, p) {
  if (kind === "sneeze") {   // 溜めてから、びくっとする
    const pull = clamp(p / .35), jerk = p > .35 ? Math.exp(-(p - .35) * 7) : 0;
    at("#body", p < .35 ? 5 * pull : -13 * jerk, p < .35 ? 0 : -9 * jerk); eye("shuteye"); show("#sneeze", p > .35);
  }
  if (kind === "mikan") { const wob = Math.sin(p * Math.PI * 4) * (1 - p); at("#fruit", 15 * wob, -14 * Math.abs(wob), 40 * wob, "-26 -70"); eye("wide"); }
  if (kind === "comet") { const x = 1000 - 900 * p, y = 40 + 230 * p; show("#comet", true); $("#comet").setAttribute("d", `M${x} ${y}l170-44`); $("#comet").style.opacity = Math.sin(p * Math.PI); }
  if (kind === "hatena") { show("#mark", true); $("#mark").textContent = "？"; }
}
/** 斬撃。a: 走ってからの秒数。走った直後が太く、すぐ消える */
const strike = (el, a, sec = .3) => { const on = a >= 0 && a < sec; el.style.display = on ? "" : "none"; if (on) { el.style.opacity = 1 - clamp((a - sec * .35) / (sec * .65)); } };
/** 毛を散らす。many: 数 */
function scatter(a, many) { bits.forEach((el, i) => { const on = i < many && a >= 0 && a < 2.6; el.style.display = on ? "" : "none"; if (on) { const r = i * 2.4, far = (180 + i * 67 % 330) * ease(a / .8); el.setAttribute("transform", `translate(${X + Math.cos(r) * far},${MID - 20 + Math.sin(r) * far * .75 + 55 * a * a}) rotate(${i * 40 + a * 70})`); el.style.opacity = 1 - clamp((a - 1.4) / 1.2); } }); }
function twinkle(a, x, y, many, k) { sparks.forEach((el, i) => { const on = i < many && a >= 0 && a < .9; el.style.display = on ? "" : "none"; if (on) { const { a: r, far } = SPARKS[i], e = ease(a / .9); el.setAttribute("transform", `translate(${x + Math.cos(r) * far * k * e},${y + Math.sin(r) * far * k * e}) rotate(${a * 100})`); el.style.opacity = 1 - (a / .9) ** 2; } }); }

/** 風と月。gust: 斬ったあとの突風（0〜1） */
function night(now, gust, cut, faint) {
  const w = calm.matches ? 0 : now / 1000;
  for (const [i, el] of stalks.entries()) { el.setAttribute("transform", `rotate(${(2.5 * Math.sin(w * 1.1 + REEDS[i].x * .006) + 26 * gust * (.7 + .3 * Math.sin(w * 22 + i))).toFixed(1)})`); }
  $("#clouds").setAttribute("transform", `translate(${(w * 9) % 640 - 320},0)`); $("#mist").setAttribute("transform", `translate(${120 * Math.sin(w * .2)},0)`);
  at("#moon-up", 30 * cut, 7.5 * cut - 9 * cut); at("#moon-low", -30 * cut, 9 * cut - 7.5 * cut); $("#moon").classList.toggle("full", !cut); $("#moon").style.opacity = 1 - .62 * faint; $("#halo").style.opacity = 1 - .5 * faint;
}
/** 刈ってから age 秒の絵。画面の揺れ幅を返す */
function scene(age) {
  const g = out.show, s = SHOWS[g], a = age - s.first, fall = age - (s.chin ?? 99), shake = (v, k) => calm.matches || v < 0 || v > .3 ? 0 : k * (1 - v / .3) * Math.sin(v * 90);
  let shift = 0;
  if (g === "凶") {   // 固い毛に当たって、刀が飛んでいく
    const back = ease((a - .12) / .6), hit = X - 215;
    pose(a < .12 ? "cut" : "lost", a < .12 ? "open" : "shock", a < .12 ? HOME + (hit - HOME) * a / .12 : hit + (HOME - 10 - hit) * back, 1, a < .12 ? 0 : -16 * Math.sin(clamp((a - .12) / .5) * Math.PI));
    $("#body").classList.toggle("steel", a < .6); eye(a > .5 ? "calmeye" : "wide"); shift = shake(a - .12, 14); twinkle(a - .12, X - 95, MID, 16, .55);
    if (a > .12 && a < .95) { word("ガキィン！", X, 330); show("#word", true); }
    const f = clamp((a - .12) / .85); show("#flying", a >= .12);   // 刃を下にして地面に刺さる
    $("#flying").setAttribute("transform", `translate(${X - 100 - 75 * f},${MID - 10 - 900 * f * (1 - f) + (GROUND - 138 - MID + 10) * f}) rotate(${f < 1 ? -80 - 910 * f : 90 + 5 * Math.sin((a - .97) * 60) * Math.exp(-(a - .97) * 7)})`);
    return shift;
  }
  const cutin = s.cutin && age < s.cutin;
  show("#dim", Boolean(s.cutin) && age < s.chin); $("#dim").style.opacity = .5;
  if (cutin) {
    const p = age / s.cutin, open = Math.min(ease(p / .16), 1 - clamp((p - .9) / .1)), h = 140 * open;
    show("#cutin", true); const top = `M-1500 ${470 - h}L2500 ${190 - h}`, low = `L2500 ${190 + h}L-1500 ${470 + h}Z`; $("#bandhole").setAttribute("d", top + low); $("#rim").setAttribute("d", `${top}M-1500 ${470 + h}L2500 ${190 + h}`);
    $("#closeup").setAttribute("transform", `translate(${240 + 50 * p},930)`); $("#closeup").dataset.eye = p < .3 ? "closed" : "open"; at("#rush", -700 * p, 0);
    show("#glint", p > .3 && p < .62); $("#glint").setAttribute("transform", `translate(${380 + 50 * p},340) rotate(${120 * p}) scale(${Math.sin(clamp((p - .3) / .32) * Math.PI)})`);
    $("#cry").setAttribute("x", 730 - 25 * p); $("#cry").style.opacity = clamp((p - .32) / .1);
    pose("ready", "open", HOME); return 0;
  }
  // 一の太刀で斬り抜け、大吉だけ振り向いて二の太刀で戻る
  const slow = g === "末吉";
  if (a < 0) { pose("ready", "closed", HOME, 1, slow ? 5 * Math.sin(age * 14) : 0); if (slow) { word("よいしょ", HOME + 30, 330); show("#word", true); } }
  else if (s.second && age >= s.second) { pose(fall >= -.15 ? "ready" : "cut", fall >= -.15 ? "closed" : "open", HOME, -1); }
  else if (s.turn && age >= s.turn) { pose("ready", "open", PAST, -1); }
  else { pose(fall >= -.12 ? "ready" : "cut", fall >= 0 && slow ? "shock" : "closed", PAST, 1, fall >= 0 && slow ? 14 : 0); }
  strike($("#one"), a, slow ? .5 : .32); $("#one").style.scale = slow ? "1 .35" : "";
  for (const [i, el] of blows.entries()) {   // だんだん速く。動きを減らす設定では、ちらつくので出さない
    const t = i < s.many && !calm.matches ? age - (s.from + (s.to - s.from) * Math.sqrt(i / s.many)) : -1, on = t >= 0 && t < SWEEP + FADE;
    el.style.display = on ? "" : "none"; if (!on) { continue; }
    const [trace, edge, tip] = el.children, p = ease(t / SWEEP) * .4 + clamp(t / SWEEP) * .6, run = t < SWEEP + LEFT, [x, y] = ARCS[i].arc(p);
    trace.style.opacity = t < SWEEP ? 0 : .9 * (1 - (t - SWEEP) / FADE); edge.style.display = tip.style.display = run ? "" : "none";
    if (run) { const left = 1 - clamp((t - SWEEP) / LEFT); edge.setAttribute("d", sickle(ARCS[i].arc, Math.max(0, p - .75), p, .24)); edge.style.opacity = left; tip.setAttribute("transform", `translate(${x.toFixed(1)},${y.toFixed(1)}) rotate(${t * 400}) scale(${(.5 + .8 * left).toFixed(2)})`); tip.style.opacity = left; }
  }
  if (s.second) { strike($("#two"), age - s.second, .5); }
  const busy = s.many && age > s.from && age < s.to; if (busy && !calm.matches) { at("#body", 3 * Math.sin(age * 80), 2 * Math.cos(age * 95)); }
  shift = shake(a, slow ? 0 : 6) + (s.second ? shake(age - s.second, 16) : 0) + (busy && !calm.matches ? 2 * Math.sin(age * 70) : 0);
  // 納刀すると、毛が落ちる
  eye("calmeye");
  if (fall >= 0) {
    if (fall < .6) { word("チン", s.second ? HOME + 50 : PAST - 50, 335); show("#word", true); }
    if (g === "大吉" || g === "吉") { show("#top", false); show("#low", false); scatter(fall, g === "大吉" ? 34 : 18); if (g === "大吉") { twinkle(fall, X, MID, 30, 1.35); $("#flash").style.opacity = .9 * (1 - clamp(fall / .6)); } }
    else if (slow) { scatter(fall, 1); if (fall > .6) { word("腰が……", PAST - 40, 335); show("#word", true); } }
    else {
      $("#body").classList.remove("whole"); const e = ease(fall / .8), gone = 1 - clamp((fall - .45) / .4);
      at("#top", 95 * e, -150 * Math.sin(e * 1.9)); $("#top").style.opacity = gone; if (g === "中吉") { at("#low", 45 * e, 40 * e); $("#low").style.opacity = gone; }
    }
    if (["大吉", "吉", "中吉"].includes(g)) { eye("wide"); $("#head").setAttribute("transform", ""); $("#face").style.fill = "#f0c9b4"; }
    if (g === "小吉") { eye("wide"); }
  }
  return shift;
}
function paint(now) {
  if (state === "wait" && (now - t0) / 1000 >= game.signal) { lit = now; set("now"); }
  if (state === "now" && now - lit > PATIENCE * 1000) { finish({ kind: "late" }, now); }
  const t = (now - t0) / 1000, age = state === "done" ? (now - end) / 1000 : 0;
  for (const q of ["#comet", "#mark", "#sneeze", "#word", "#dim", "#cutin", "#flying", "#one", "#two"]) { show(q, false); }
  for (const el of [...blows, ...bits, ...sparks]) { el.style.display = "none"; }
  at("#body", 0, 0); at("#fruit", 0, 0); at("#head", -(RX - 37) * .9, -(RY - 25) * .75); at("#top", 0, 0); at("#low", 0, 0); show("#top", true); show("#low", true);
  $("#top").style.opacity = $("#low").style.opacity = 1; $("#face").style.fill = ""; $("#flash").style.opacity = 0; $("#body").classList.add("whole"); $("#body").classList.remove("steel"); eye("calmeye");
  let shift = 0;
  if (state === "done") { shift = scene(age); } else { pose("ready", state === "now" ? "open" : "closed", HOME, 1, state === "ready" ? 0 : 4); }
  if (state === "wait") { const f = game.feints.find((k) => t >= k.at && t < k.at + FEINTS[k.kind].sec); if (f) { feint(f.kind, (t - f.at) / FEINTS[f.kind].sec); } }
  if (state === "now") { eye("wide"); show("#mark", true); $("#mark").textContent = "！"; }
  const s = out && SHOWS[out.show], done = state === "done", since = done ? age - (s.second && age >= s.second ? s.second : s.first) : -1;
  night(now, done && out.show !== "凶" && since >= 0 ? Math.exp(-since * 2.2) * (s.second && age >= s.second ? 1 : .55) : 0, done && s.second ? ease((age - s.second - .25) / .6) : 0, done ? clamp((age - s.tell) / .25) : 0);
  $("#body").classList.toggle("gold", state === "now" || Boolean(out && s.chin && age < s.chin && ["大吉", "吉"].includes(out.show))); $("#glow").style.opacity = state === "now" ? 1 : 0;
  $("#stage svg").style.translate = shift ? `${shift.toFixed(1)}px 0` : "";
  $("#grade").style.opacity = $("#pct").style.opacity = state === "done" ? clamp((age - s.tell) / .2) : 0;
  if (state === "done" && age >= s.tell && !out.told) { tell(); }
  if (state === "done" && age > s.tell + .35 && act.disabled) { act.disabled = false; act.classList.remove("spent"); act.textContent = "もう一度"; }
}
function start(now) {
  game = plan();
  out = null; t0 = now; set("wait"); act.textContent = "刈る"; $("#say").textContent = "……"; $("#result").classList.remove("on");
}
function finish(result, now) {
  const verdict = judge(result); out = { ...result, verdict, show: verdict.grade }; end = now; set("done"); act.disabled = true; act.classList.add("spent"); $("#say").textContent = "……";
}
/** 演出が終わってから、運勢とくじを出す */
function tell() {
  out.told = true; const { grade, line, record } = out.verdict;
  if (out.kind === "cut") { best = Math.min(best ?? Infinity, frames(out.sec)); }
  lots = draw(grade); $("#grade").textContent = grade; $("#pct").textContent = record;
  $("#say").textContent = best === null ? "刈るのは、羊が光ってから" : `ここまでの最速 ${best}F`;
  $("#slip h2").textContent = grade; $("#slip .line").textContent = line;
  $("#lots").replaceChildren(...lots.map(([name, text]) => { const p = document.createElement("p"), b = document.createElement("b"); b.textContent = name; p.append(b, text); return p; }));
  $("#copied").textContent = ""; $("#result").classList.add("on");
}
/** when: 入力が起きた時刻。処理が遅れても、押した瞬間で決める */
function press(when) {
  const now = performance.now(), early = () => finish({ kind: "early", lure: luredBy(game, (when - t0) / 1000) }, now);
  if (state === "wait") { if (when - t0 > 300) { early(); } }
  else if (state === "now") { if (when < lit) { early(); } else { finish({ kind: "cut", sec: (when - lit) / 1000 }, now); } }
  else if (state === "done" && !out.told) { if (now - end > 1000) { end = now - SHOWS[out.show].tell * 1000; } }   // 長い演出は、もう一度押すと飛ばせる
  else if (!act.disabled) { start(now); }
}
// 勝負と演出の間は、画面のどこを押してもよい。結果を読んでいる間は、触っただけで次を始めない
const busy = () => state === "wait" || state === "now" || (state === "done" && !out.told);
main.addEventListener("pointerdown", (e) => { if (e.button === 0 && !e.target.closest("a,#copy") && (busy() || e.target === act)) { press(e.timeStamp); } });
act.addEventListener("click", (e) => { if (e.detail === 0) { press(e.timeStamp); } });
addEventListener("keydown", (e) => { if (e.key === " " && !e.target.closest?.("a,#copy")) { e.preventDefault(); if (!e.repeat) { press(e.timeStamp); } } });
addEventListener("keyup", (e) => { if (e.key === " " && e.target === act) { e.preventDefault(); } });
// 裏に回ったら、その勝負は無かったことにする
document.addEventListener("visibilitychange", () => { if (document.hidden && (state === "wait" || state === "now")) { set("ready"); act.textContent = "構える"; $("#say").textContent = "羊が光ったら、刈れ"; } });
$("#copy").addEventListener("click", async () => {
  try { await navigator.clipboard.writeText(shareText(out.verdict, lots, $("link[rel=canonical]")?.href)); $("#copied").textContent = "写しました"; } catch { $("#copied").textContent = "写せませんでした"; }
});
act.disabled = false;
(function loop() { paint(performance.now()); requestAnimationFrame(loop); })();
