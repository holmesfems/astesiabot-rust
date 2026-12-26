import { SCENES, ART } from "./scenes.js";
import { Journey, mod, nearest, ScrollIntent, smooth, Swipe } from "./motion.js";
import { Morph } from "./morph.js";
import { drawSky, ringSvg, constellationSvg } from "./chart.js";

const $ = (q) => document.querySelector(q);
const sections = SCENES.map((s) => document.getElementById(s.id));
const words = sections.map((s) => s.querySelector(".words"));
const plates = sections.map((s) => s.querySelector(".plate"));
plates.forEach((p, i) => { p.insertAdjacentHTML("beforeend", constellationSvg(SCENES[i], ART)); });
const root = document.documentElement, toc = $("#toc");
// 絵を文字の幅のどこまでかぶせてよいか。横長の絵は線が細かい文字を横切るので控えめにする
const overlap = (w, h) => w > h ? .1 : .25;
const narrow = matchMedia("(max-width:899px) and (max-aspect-ratio:13/10)");   // story.css と同じ条件

const reduce = matchMedia("(prefers-reduced-motion: reduce)");
reduce.addEventListener("change", () => location.reload());
if (!reduce.matches) { startStory(); }

function startStory() {
  root.classList.add("story"); root.classList.remove("waiting");
  const sky = $("#sky"), dial = $("#dial"), pointer = $("#pointer");
  dial.innerHTML = ringSvg(SCENES);
  const ring = dial.firstElementChild;
  const slots = [...ring.querySelectorAll(".slot")], tocLinks = [...toc.children];
  const beats = $("#beats"), dialog = $("#toc-dialog"), list = dialog.querySelector("ul");
  const N = SCENES.length, sceneOf = (i) => mod(i, N);
  // 両端に1つずつ余分に置く。最後の次（最初）と最初の前（最後）へもスクロールで行け、止まったら本来の位置へ移す
  beats.innerHTML = '<div class="beat"></div>'.repeat(N + 2);
  const listLinks = [...list.querySelectorAll("a")];

  sections.forEach((s, i) => { s.style.setProperty("--i", i + 1); });

  const fromHash = () => SCENES.findIndex((s) => `#${s.id}` === location.hash);
  const first = Math.max(0, fromHash());
  const trip = new Journey(first), intent = new ScrollIntent(N + 2, first + 1);
  let stars = null, zodiac = null, G = null, morph = null, last = 0, frame = 0, shown = -1;
  // オープニングのあと、最初の星座が星くずから組み上がる度合い（1 で完成）
  let birth = root.classList.contains("opening") ? 0 : 1;
  let landing = -1;   // 着いたら見出しへ読み上げの位置を移す場面

  function layout() {
    const vw = document.documentElement.clientWidth, vh = innerHeight, wide = !narrow.matches;
    let cx, cy, r, zone, textL = 0, textW = 0;
    if (wide) {
      r = Math.min(.52 * vh, .3 * vw); cx = .265 * vw - r; cy = vh / 2;
      const edge = cx + r;
      zone = { l: edge + Math.max(56, .05 * vw), r: vw - Math.max(20, .025 * vw), t: .06 * vh, b: .95 * vh };
      // 目次の一番長い名前と文字が重ならない所まで離す
      textL = edge + Math.max(24 + Math.max(...tocLinks.map((a) => a.offsetWidth)) + 14, .115 * vw); textW = .245 * vw;
      root.style.setProperty("--text-l", `${textL}px`);
      words.forEach((w) => {
        w.style.cssText = `left:${textL}px;width:max-content;max-width:${textW}px`;
        w.style.top = `${Math.min(.44 * vh, vh - w.offsetHeight - 14)}px`;
      });
      pointer.style.cssText = `left:${edge - r * .02}px;top:${cy - 9}px`;
    } else {
      const top = .82 * vh; r = Math.max(.62 * vw, .28 * vh); cx = vw / 2; cy = top + r;
      words.forEach((w) => { w.style.cssText = `left:20px;right:20px;top:${Math.max(18, .035 * vh)}px`; });
      const bottom = Math.max(...words.map((w) => w.offsetTop + w.offsetHeight));
      zone = { l: 14, r: vw - 14, t: bottom + 14, b: top - 16 };
      pointer.style.cssText = `left:${cx - 9}px;top:${top - 10}px`;
    }
    ring.querySelectorAll(".up").forEach((g) => { g.setAttribute("transform", `rotate(${wide ? -90 : 0})`); });
    dial.style.cssText = `left:${cx - r}px;top:${cy - r}px;width:${2 * r}px;height:${2 * r}px`;
    const boxes = SCENES.map(({ box: [x0, y0, x1, y1], inside }, i) => {
      let l = !wide ? zone.l : inside ? textL - 24 : textL + words[i].offsetWidth + 20;
      const tall = (zone.b - zone.t) / (y1 - y0);
      // 縦に余裕がある画面では、文字の右端に少しかぶる所まで絵を大きくする
      if (wide && !inside) { l = Math.max(l - 20 - overlap(x1 - x0, y1 - y0) * words[i].offsetWidth, Math.min(l, zone.r - tall * (x1 - x0))); }
      const k = Math.min((zone.r - l) / (x1 - x0), tall);
      const spare = zone.r - l - k * (x1 - x0);
      return { k, x: l + spare * (wide ? .6 : .5) - k * x0, y: (zone.t + zone.b) / 2 - k * (y0 + y1) / 2 };
    });
    plates.forEach((p, i) => { p.style.cssText = `left:${boxes[i].x}px;top:${boxes[i].y}px;width:${ART * boxes[i].k}px`; });
    // オープニングの間は、環と空をエンブレムに重ねて置く（story.css が下の差のぶんだけ動かす）
    const stage = root.classList.contains("opening") && $("#opening .opening-stage")?.getBoundingClientRect();
    const hubs = [[cx, cy]];
    if (stage) {
      const ex = stage.left + stage.width / 2, ey = stage.top + stage.height / 2;
      hubs.push([ex, ey]);
      root.style.setProperty("--open-tx", `${ex - cx}px`); root.style.setProperty("--open-ty", `${ey - cy}px`);
      // 外側の円の半径は、512 の枠の中でエンブレムが 242、環が 250
      root.style.setProperty("--open-s", stage.width * (242 / 250) / (2 * r));
    }
    const R = 1.01 * Math.max(...hubs.flatMap(([hx, hy]) => [[0, 0], [vw, 0], [0, vh], [vw, vh]].map(([x, y]) => Math.hypot(x - hx, y - hy))));
    sky.style.cssText = `left:${cx - R}px;top:${cy - R}px`;
    // 回す画像が大きいとスマホで重いので、縦の画面では小さく描いて引き伸ばす
    drawSky(sky.firstElementChild, R, Math.min(2, devicePixelRatio || 1, (wide ? 4096 : 2048) / (2 * R)), stars, zodiac);
    G = { vw, vh, wide, cx, cy, r, boxes };
    morph?.resize(vw, vh, Math.min(2, devicePixelRatio || 1), boxes, [cx, cy]);
    align(); render();
  }

  function render() {
    const pos = trip.pos, f = trip.f, lo = sceneOf(trip.lo), hi = sceneOf(trip.hi);
    // 反時計回り: 次の場面の印は、横では下から、縦では右から目印に来る
    const rot = `${(G.wide ? 90 : 0) - 30 * pos}deg`;
    ring.style.rotate = rot; sky.style.rotate = rot;
    sections.forEach((s, i) => {
      const o = !trip.moving ? Number(i === lo) : i === lo ? 1 - smooth(.02, .3, f) : i === hi ? smooth(.68, .98, f) : 0;
      s.classList.toggle("on", o > 0);
      words[i].style.opacity = o * smooth(.6, .95, birth); if (!morph) { plates[i].style.opacity = o; }
    });
    tocLinks.forEach((a, i) => {
      // 角度で等分すると端の名前どうしが重なるので、縦の間隔をそろえて環の縁に沿わせる
      // 名前も輪にして、今の場面の上に5つ、下に6つ並べる。回る途中で反対の端へ移る名前は、その間だけ消す
      const at = mod(i - pos + 5.5, N) - 5.5;
      const d = G.r + 24, y = at * Math.max(24, Math.min(.085 * d, (G.vh / 2 - 14) / 6));
      a.style.opacity = Math.min(1, 2 * Math.min(at + 5.5, 6.5 - at));
      a.style.transform = `translate(${G.cx + Math.sqrt(Math.max(0, d * d - y * y))}px,${G.cy + y}px) translateY(-50%)`;
    });
    if (shown !== trip.target) {
      shown = trip.target;
      const now = sceneOf(shown);
      slots.forEach((g, i) => { g.classList.toggle("on", i === now); });
      for (const links of [tocLinks, listLinks]) {
        links.forEach((a, i) => { if (i === now) { a.setAttribute("aria-current", "true"); } else { a.removeAttribute("aria-current"); } });
      }
    }
    morph?.draw(lo, hi, trip.moving ? f : birth < 1 ? birth : 0);
    if (landing === lo && !trip.moving) { landing = -1; sections[lo].querySelector("h2").focus({ preventScroll: true }); }
  }

  function tick(now) {
    // 裏のタブから戻ったときなどに一気に飛ばないよう、1コマの進みを抑える
    const dt = Math.min(.05, last ? (now - last) / 1000 : 1 / 60);
    last = now; trip.step(dt); render();
    frame = trip.moving ? requestAnimationFrame(tick) : 0;
  }
  // 挿絵は近い場面だけ持つ。1枚の GPU メモリが約 5MB あるため
  const loading = new Map();
  function load(i) {
    if (!morph) { return Promise.resolve(); }
    if (!loading.has(i)) {
      const img = new Image(); img.src = new URL(`figures/${SCENES[i].id}.webp`, import.meta.url);
      loading.set(i, img.decode().then(() => { morph?.add(i, img); if (G) { render(); } }, () => { loading.delete(i); }));
    }
    return loading.get(i);
  }
  function arrange(i) {
    if (!morph) { return; }
    for (const k of [i, i + 1, i - 1]) { load(sceneOf(k)); }
    const keep = new Set([i - 2, i - 1, i, i + 1, i + 2, trip.lo, trip.hi].map(sceneOf));
    for (const k of loading.keys()) { if (!keep.has(k)) { loading.delete(k); morph.drop(k); } }
  }

  let wanted = first;
  async function travel(i) {
    if (i === wanted) { return; }
    // キーを押しっぱなしにすると環が追いつく前に1周以上先を頼まれるので、回り残しを1周未満にする
    const from = trip.goal ? trip.hi : trip.lo;
    i = from + (i - from) % N;
    wanted = i;
    // 遠い場面へ飛ぶときは挿絵を待ってから動き出す。遅い回線では待たずに星だけで進む
    await Promise.race([load(sceneOf(i)), new Promise((ok) => setTimeout(ok, 600))]);
    if (i !== wanted || i === trip.target) { return; }
    birth = 1; trip.go(i); arrange(i); history.replaceState(null, "", `#${SCENES[sceneOf(i)].id}`);
    if (!frame && trip.moving) { last = 0; frame = requestAnimationFrame(tick); }
  }

  // スクロール: 画面は固定なので、止まったあとに位置を合わせ直しても見た目は動かない
  const beat = () => beats.firstElementChild.offsetHeight;
  let idle = 0;
  const home = () => sceneOf(wanted) + 1;
  function align() { intent.settle(home()); scrollTo({ top: home() * beat(), behavior: "instant" }); }
  const goto = (i) => { travel(i); align(); };
  const visit = (i) => goto(nearest(wanted, i, N));
  const settle = () => { if (Math.abs(scrollY - home() * beat()) > 1) { align(); } };
  addEventListener("scroll", () => {
    if (root.classList.contains("opening")) { return; }
    if (Math.abs(scrollY - intent.anchor * beat()) > 1) { const was = intent.at; travel(wanted + intent.read(scrollY / beat(), Math.min(48 / beat(), .08)) - was); }
    // 動いている途中で合わせるとスクロールと取り合いになるので、止まるまで待つ
    clearTimeout(idle); idle = setTimeout(settle, 180);
  }, { passive: true });
  // 指の操作はブラウザにスクロールさせない。慣性で何場面も流れるうえ、アドレスバーの出入りで画面の高さが変わるため
  const swipe = new Swipe();
  let mine = false;
  const covered = () => root.classList.contains("opening") || dialog.open || $("#credits").matches(":popover-open");
  addEventListener("touchstart", (e) => {
    mine = e.touches.length === 1 && !covered() && (visualViewport?.scale ?? 1) < 1.01;   // 2本指の拡大と、拡大中の移動は任せる
    if (mine) { swipe.start(e.touches[0].clientX, e.touches[0].clientY); } else { swipe.cancel(); }
  }, { passive: true });
  addEventListener("touchmove", (e) => {
    if (!mine) { return; }
    const { clientX: x, clientY: y } = e.touches[0];
    if (e.cancelable) { e.preventDefault(); }
    const way = swipe.move(x, y);
    if (way) { goto(wanted + way); }
  }, { passive: false });
  // capture: オープニングを飛ばすキー（opening.js）より先に見て、同じキーで場面まで動かないようにする
  addEventListener("keydown", (e) => {
    if (root.classList.contains("opening")) { return; }
    if (dialog.open || $("#credits").matches(":popover-open") || e.ctrlKey || e.altKey || e.metaKey) { return; }
    if (e.key === " " && e.target.closest("a,button")) { return; }
    const to = { ArrowDown: wanted + 1, PageDown: wanted + 1, " ": wanted + (e.shiftKey ? -1 : 1), ArrowUp: wanted - 1, PageUp: wanted - 1, Home: nearest(wanted, 0, N), End: nearest(wanted, N - 1, N) }[e.key];
    if (to !== undefined) { e.preventDefault(); goto(to); }
  }, true);

  // 目次
  for (const links of [tocLinks, listLinks]) {
    links.forEach((a, i) => {
      a.addEventListener("click", (e) => { e.preventDefault(); if (dialog.open) { dialog.close(); } landing = i; visit(i); render(); });
    });
  }
  // 環の印。キーボードと読み上げでは同じことが目次と一覧でできるので、マウスと指だけの近道にする
  slots.forEach((g, i) => {
    const name = document.createElementNS("http://www.w3.org/2000/svg", "title");
    name.textContent = tocLinks[i].textContent; g.prepend(name);
    g.addEventListener("click", () => { if (!root.classList.contains("opening")) { visit(i); } });
  });
  $("#toc-open").addEventListener("click", () => dialog.showModal());
  if (!("closedBy" in HTMLDialogElement.prototype)) { dialog.addEventListener("click", (e) => { if (e.target === dialog) { dialog.close(); } }); }
  addEventListener("hashchange", () => { const i = fromHash(); if (i >= 0) { visit(i); } });
  history.scrollRestoration = "manual";

  async function startMorph() {
    const canvas = $("#figures");
    try { morph = new Morph(canvas, SCENES); } catch (e) { console.warn("星に崩れる動きなしで表示する:", e.message); return; }
    await load(first);
    if (!morph) { return; }
    root.classList.add("gl");
    canvas.addEventListener("webglcontextlost", () => { morph = null; root.classList.remove("gl"); render(); });
    layout(); arrange(first);
  }

  addEventListener("resize", layout);
  document.fonts?.ready.then(layout);
  Promise.all(["/static/stars.json", "/static/zodiac_lines.json"].map((u) => fetch(u).then((x) => x.json())))
    .then(([a, b]) => { stars = a; zodiac = b; layout(); }, () => {});
  layout();
  const ready = startMorph();

  async function beBorn(skipped) {
    if (birth > 0) { return; }
    if (!skipped) { await Promise.race([Promise.all([ready, new Promise((ok) => setTimeout(ok, 350))]), new Promise((ok) => setTimeout(ok, 1500))]); }
    if (skipped || !morph) { birth = 1; render(); return; }
    let t0 = 0;
    const grow = (now) => {
      t0 ||= now;
      if (birth >= 1) { return; }   // 途中で次の場面へ動き出した
      birth = Math.min(1, Math.max(.001, (now - t0) / 1200)); render();
      if (birth < 1) { requestAnimationFrame(grow); }
    };
    requestAnimationFrame(grow);
  }
  addEventListener("home-opening-end", (e) => beBorn(e.detail.skipped));
  // opening.js が読めなかったとき、文字を隠したままにしない（<head> の保険と同じ頃）
  setTimeout(() => beBorn(true), 6100);
}
