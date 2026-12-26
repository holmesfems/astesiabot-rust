// 未座おみくじ: 269フレーム後に爆ぜるスキルを先読みで押し、最後の羊が門を出た瞬間にどれだけ近づけたかで運勢が決まる。
// 何も保存しない
import { drawSky } from "./chart.js";
import { fieldSvg, laneAt, marks, project, runner, sheep, SPARKS } from "./omikuji_field.js";
import { draw, FPS, GATE, herd, HORIZON, judge, LEAD, place, record, shareText, STAGES } from "./omikuji_rules.js";

const $ = (q) => document.querySelector(q);
const main = $("main"), stage = $("#stage"), act = $("#act"), say = $("#say");
const calm = matchMedia("(prefers-reduced-motion: reduce)");
const GUARD = 12;            // 「始める」の二度押しを、発動と取らないフレーム数
const AFTER = 40;            // 爆発を見せてから運勢を出すまで
const clamp = (v) => Math.min(1, Math.max(0, v));

stage.insertAdjacentHTML("afterbegin", fieldSvg());
const SIZE = 1.28;           // 盤面の羊の大きさ
const heat = $("#heat"), shearer = $("#shearer"), person = $("#person"), blast = $("#blast"), sparks = [...blast.querySelectorAll(".spark")], count = $("#count"), glow = $("#field .gate .glow");
let flockEls = [], queueEls = [];

let step = 0, played = null, best = null, flock = null, verdict = null, fortune = null;
let state = "ready", clock = 0, seen = 0, loop = 0;   // clock: 始めてからのミリ秒
const LIMIT = 100;           // 裏のタブから戻ったときなどに、羊が一気に進まないようにする
const time = (now) => clock + Math.min(LIMIT, Math.max(0, now - seen));

function put(text) { if (say.textContent !== text) { say.textContent = text; } }

/** 群れを決めて、羊と予告を並べる。手前の羊ほど後から描く */
function gather() {
  const stage = STAGES[step], last = (i) => i === flock.spawns.length - 1;
  flock = herd(stage); verdict = null; fortune = null; $("#marks").replaceChildren();
  $("#flock").innerHTML = flock.spawns.map((_, i) => sheep(last(i))).join(""); $("#queue").innerHTML = flock.spawns.map((_, i) => runner(last(i))).join("");
  flockEls = [...$("#flock").children]; queueEls = [...$("#queue").children];
  $("#lane").style.display = stage.lane ? "" : "none"; $("#ruler").style.display = stage.ruler ? "" : "none";
  $("#stage-name").textContent = stage.name;
  $("#stage-note").textContent = stage.note ?? `予告なし。羊は${flock.beat}Fおきに、全部で${flock.spawns.length}匹`;
}

function paint(f) {
  const since = verdict ? f - verdict.hit : -1, hit = since >= 0;
  flockEls.forEach((el, i) => {
    const x = place(flock, i, f);
    if (x === null) { el.style.display = "none"; return; }
    const [u, v, k] = project(x, GATE[1]), bare = hit && verdict.caught[i], moving = !bare && x > place(flock, i, f + 1), beat = Math.sin(x * Math.PI * 4);
    const hop = bare ? 46 * Math.sin(Math.PI * clamp(since / 14)) : moving ? 3 * Math.abs(beat) : 0;
    el.style.display = ""; el.classList.toggle("bare", bare);
    el.setAttribute("transform", `translate(${u.toFixed(1)},${v.toFixed(1)}) scale(${(k * SIZE).toFixed(3)})`);
    el.querySelector(".turn").setAttribute("transform", `translate(0,${calm.matches ? 0 : (-hop).toFixed(1)})`);
    el.querySelector(".a").setAttribute("transform", `skewX(${moving ? (14 * beat).toFixed(1) : 0})`);
    el.querySelector(".b").setAttribute("transform", `skewX(${moving ? (-14 * beat).toFixed(1) : 0})`);
  });
  queueEls.forEach((el, i) => {
    const left = flock.spawns[i] - f;
    el.style.display = left > 0 && left <= HORIZON ? "" : "none";
    if (left > 0) { const [u, v] = laneAt(left); el.setAttribute("transform", `translate(${u.toFixed(2)},${v})`); }
  });
  // 羊が出た瞬間に門を光らせる
  const fresh = Math.min(...flock.spawns.map((s) => f - s).filter((d) => d >= 0), 99);
  glow.style.fillOpacity = (.28 + .6 * clamp(1 - fresh / 9)).toFixed(2);

  const run = verdict ? f - verdict.press : -1, burning = run >= 0 && !hit;
  shearer.dataset.mood = hit ? "shock" : burning ? "grin" : "calm";
  heat.style.opacity = burning ? .15 + .85 * run / LEAD : 0;
  const shake = calm.matches ? 0 : burning ? 1 + 2.5 * run / LEAD : 0, jump = hit && !calm.matches ? 34 * Math.sin(Math.PI * clamp(since / 12)) : 0;
  person.setAttribute("transform", `translate(${(shake * Math.sin(f * 5)).toFixed(1)},${(shake * .5 * Math.cos(f * 7) - jump).toFixed(1)})`);
  person.style.setProperty("--spin", burning && !calm.matches ? -Math.floor(f * 9) : 0);
  person.querySelector(".hat").setAttribute("transform", hit ? `translate(${(-10 * clamp(since / 8)).toFixed(1)},${(-30 * clamp(since / 8)).toFixed(1)}) rotate(${(-14 * clamp(since / 8)).toFixed(1)})` : "");
  count.hidden = !burning; if (burning) { count.textContent = LEAD - Math.floor(run); }

  const boom = hit ? clamp((since + 1) / 28) : 0, out = 1 - (1 - boom) ** 3, on = boom > 0 && boom < 1;
  blast.style.display = on ? "" : "none";
  if (on) {
    blast.firstElementChild.setAttribute("transform", `scale(${(1 + 1.6 * out).toFixed(3)})`); blast.firstElementChild.style.opacity = 1 - boom;
    blast.children[1].setAttribute("transform", `scale(${(.3 + 1.7 * out).toFixed(3)})`); blast.children[1].style.opacity = 1 - boom;
    sparks.forEach((el, i) => { const { a, far } = SPARKS[i]; el.setAttribute("transform", `translate(${(Math.cos(a) * far * out).toFixed(1)},${(Math.sin(a) * far * .7 * out).toFixed(1)}) rotate(${(boom * 90).toFixed(0)})`); el.style.opacity = 1 - boom * boom; });
  }
  $("#board").setAttribute("transform", on && boom < .5 && !calm.matches ? `translate(${(9 * Math.sin(f * 2.6) * (1 - 2 * boom)).toFixed(1)},${(6 * Math.cos(f * 3.1) * (1 - 2 * boom)).toFixed(1)})` : "");
}

function talk(f) {
  if (verdict && f >= verdict.hit) { put(verdict.loss < 0 ? "一匹、残った" : "羊は、丸刈りになった"); return; }
  if (verdict) { put("もう止められない"); return; }
  const rest = flock.spawns.filter((s) => s > f).length;
  put(rest > 1 ? `あと${rest}匹。橙をのせた羊が最後` : rest ? "次が、最後の一匹" : "羊は、もう全部出ている");
}

function tick(now) {
  clock = time(now); seen = now;
  const f = clock * FPS / 1000; paint(f); talk(f);
  if (verdict && f >= verdict.hit + AFTER) { loop = 0; reveal(); return; }
  loop = requestAnimationFrame(tick);
}

function begin() {
  cancelAnimationFrame(loop); if (fortune) { gather(); }
  clock = 0; seen = performance.now(); state = "run";
  main.dataset.state = "run"; $("#result").hidden = true; $("#play").hidden = false;
  act.textContent = "発動"; act.classList.remove("spent");
  loop = requestAnimationFrame(tick);
}

function fire(now) {
  const f = Math.floor(time(now) * FPS / 1000);
  if (f < GUARD) { return; }
  verdict = judge(flock, f); state = "burn"; main.dataset.state = "burn"; act.textContent = "発動中"; act.classList.add("spent");
}

function press(now) { if (state === "ready") { begin(); } else if (state === "run") { fire(now); } }

function reveal() {
  state = "done"; main.dataset.state = "done"; fortune = draw(verdict.loss);
  $("#lane").style.display = ""; $("#ruler").style.display = ""; $("#marks").innerHTML = marks(verdict.best - verdict.press);
  if (verdict.loss >= 0) { best = Math.min(best ?? Infinity, verdict.loss); }
  played = STAGES[step]; if (verdict.loss === 0) { step = Math.min(step + 1, STAGES.length - 1); }
  $("#play").hidden = true; $("#result").hidden = false;
  const title = $("#result h2");
  title.textContent = fortune.grade; title.style.setProperty("--n", fortune.grade.length);
  $("#record").textContent = record(verdict);
  $("#best").textContent = best === null ? "" : `ここまでの最高 +${best}F`;
  $("#result .omen").innerHTML = fortune.omen; $("#result .about").textContent = fortune.about;
  $("#lots").replaceChildren(...fortune.lots.flatMap(([name, line]) => {
    const dt = document.createElement("dt"), dd = document.createElement("dd");
    dt.textContent = name; dd.textContent = line; return [dt, dd];
  }));
  $("#again").textContent = played === STAGES[step] ? "もう一度" : "次の面へ"; $("#copied").textContent = "";
  title.focus({ preventScroll: true });
}

// 押した瞬間のフレームで決めるので、離したときに届く click は使わない（読み上げの操作だけは click で届く）
act.addEventListener("pointerdown", (e) => { if (e.button === 0) { press(performance.now()); } });
act.addEventListener("click", (e) => { if (e.detail === 0) { press(performance.now()); } });
addEventListener("keydown", (e) => {
  if (e.key !== " " && !(e.key === "Enter" && e.target === act)) { return; }
  if (state === "done" || (e.target !== act && e.target.closest?.("a,button"))) { return; }
  e.preventDefault(); if (!e.repeat) { press(performance.now()); }
});
addEventListener("keyup", (e) => { if (e.key === " " && e.target === act) { e.preventDefault(); } });   // Firefox は離したときに click を出す

$("#again").addEventListener("click", () => { begin(); act.focus({ preventScroll: true }); });
$("#copy").addEventListener("click", async () => {
  const text = shareText(fortune, verdict, played, $("link[rel=canonical]")?.href);
  try { await navigator.clipboard.writeText(text); $("#copied").textContent = "写しました"; } catch { $("#copied").textContent = "写せませんでした"; }
});

// ---- 空 ----
const sky = $("#sky canvas");
let data = [null, null];
function night() {
  const w = document.documentElement.clientWidth, h = innerHeight, cx = w * .5, cy = h * 1.05, R = Math.hypot(w / 2, h * 1.05) * 1.01;
  $("#sky").style.cssText = `left:${cx - R}px;top:${cy - R}px`;
  drawSky(sky, R, Math.min(2, devicePixelRatio || 1, 2600 / (2 * R)), ...data);
}
addEventListener("resize", night); night();
Promise.all(["/static/stars.json", "/static/zodiac_lines.json"].map((u) => fetch(u).then((x) => x.json()))).then((d) => { data = d; night(); }, () => {});
gather(); put("269フレームは、九秒より1フレーム短い"); act.disabled = false; paint(0);
