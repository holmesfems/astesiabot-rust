// トップの星図の物語を実ブラウザで確かめる。serve_web は自分で起動して、最後に止める。
// & "C:\Program Files\nodejs\node.exe" src/api/home/e2e.mjs [スクリーンショットの置き場]
import assert from "node:assert/strict";
import { execSync, spawn } from "node:child_process";
import net from "node:net";
import { fileURLToPath } from "node:url";
import { resolvePlaywright } from "../e2e_playwright.mjs";
import { FPS, GRADES, LOTS, plan, SHOWS } from "./static/story/omikuji_rules.js";
import { SCENES } from "./static/story/scenes.js";

const found = resolvePlaywright(), { chromium } = found.pw ?? found;
const port = await new Promise((ok) => { const s = net.createServer().listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => ok(p)); }); });
const server = spawn("cargo", ["run", "--quiet", "--bin", "serve_web"], {
  cwd: fileURLToPath(new URL("../../../", import.meta.url)), env: { ...process.env, WEB_UI_PORT: String(port) }, stdio: "inherit",
});
process.on("exit", () => { try { execSync(`taskkill /pid ${server.pid} /T /F`, { stdio: "ignore" }); } catch { /* もう止まっている */ } });
for (let k = 0; ; k++) {
  try { if ((await fetch(`http://127.0.0.1:${port}/health`)).ok) { break; } } catch { /* まだ起動中 */ }
  assert.ok(k < 480, "serve_web が240秒で起動しない");
  await new Promise((ok) => setTimeout(ok, 500));
}

const IDS = SCENES.map((s) => s.id);
const out = process.argv[2], URL_ = `http://127.0.0.1:${port}/`;
const browser = await chromium.launch(), errors = [];

async function open(opts, hash = "") {
  const ctx = await browser.newContext(opts), page = await ctx.newPage();
  // ReadPixels の警告はスクリーンショットの読み戻しで出る（ページは readPixels を使わない）
  page.on("console", (m) => { if (["error", "warning"].includes(m.type()) && !m.text().includes("GPU stall due to ReadPixels")) { errors.push(m.text()); } });
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(URL_ + hash);
  if (opts.reducedMotion !== "reduce") { await page.waitForSelector("html.gl", { state: "attached", timeout: 8000 }); }
  await page.waitForTimeout(700); return page;
}
const now = (p) => p.evaluate(() => ({ on: [...document.querySelectorAll(".scene.on")].map((s) => s.id), rot: parseFloat(document.querySelector("#dial svg").style.rotate), hash: location.hash }));
// 並列で重いと切り替えが遅れるので、環が止まるまで（最大6秒）待ってから比べる
const still = async (p) => { let s = await now(p); for (let k = 0; k < 30; k++) { await p.waitForTimeout(200); const n = await now(p); if (n.rot === s.rot && n.on.length === 1) { return n; } s = n; } return s; };
const at = async (p, id, base) => { const s = await still(p); assert.deepEqual(s.on, [id]); assert.equal((((s.rot - base + 30 * IDS.indexOf(id)) % 360) + 360) % 360, 0); };   // 何周していても、印は目印の所
const next = IDS[IDS.indexOf("bearer") + 1];
const tocHits = (p, id) => p.evaluate(([i, stars]) => {
  // WebGL で描いている間 .plate は隠れていて大きさが取れないので、指定値を読む
  const s = document.querySelector(`#${i} .plate`).style, art = { left: parseFloat(s.left), top: parseFloat(s.top) }, k = parseFloat(s.width) / 1024, near = 12;
  if (!(k > 0)) { return ["挿絵の位置が読めない"]; }
  const star = (b) => stars.some(([x, y]) => { const X = art.left + x * k, Y = art.top + y * k; return X > b.left - near && X < b.right + near && Y > b.top - near && Y < b.bottom + near; });
  const w = document.querySelector(`#${i} .words`).getBoundingClientRect();
  const all = [...document.querySelectorAll("#toc a")], ink = (a) => { const b = a.getBoundingClientRect(); return { l: b.left + 4, r: b.right - 6, t: b.top + 7, b: b.bottom - 7 }; };
  const pile = all.filter((a, n) => a.offsetWidth && all.slice(0, n).some((o) => { const p = ink(o), q = ink(a); return p.r > q.l && p.l < q.r && p.b > q.t && p.t < q.b; }));
  return [...pile, ...all].filter((a) => pile.includes(a) || hit(a)).map((a) => a.textContent);
  function hit(a) { const b = a.getBoundingClientRect(); return b.width && (star(b) || (b.right > w.left && b.left < w.right && b.bottom > w.top && b.top < w.bottom)); }
}, [id, SCENES[IDS.indexOf(id)].stars]);
const shot = (p, n) => out ? p.screenshot({ path: `${out}/${n}.png` }) : null;

const jobs = [];
// オープニング: 再生のあと最初の星座が組み上がり、同じタブの2回目には出ない
for (const [name, opts] of [["pc", { viewport: { width: 1440, height: 810 } }], ["sp", { viewport: { width: 390, height: 780 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true }]]) {
  jobs.push((async () => {
    const p = await open(opts), has = (c) => p.evaluate((x) => document.documentElement.classList.contains(x), c);
    assert.ok(await has("opening")); await shot(p, `${name}_open0`);
    await p.waitForSelector("html.opening-done", { state: "attached", timeout: 8000 });
    for (let k = 1; k <= 5; k++) { await shot(p, `${name}_open${k}`); await p.waitForTimeout(200); }
    await p.waitForFunction(() => document.querySelector(".scene.on .words").style.opacity === "1", null, { timeout: 8000 });
    assert.equal(await has("opening"), false); assert.equal(await p.locator("#opening").count(), 0);
    await at(p, IDS[0], name === "pc" ? 90 : 0); await shot(p, `${name}_open9`);
    await p.reload(); assert.equal(await has("opening"), false);
    await p.context().close();
  })());
}
jobs.push((async () => { // 飛ばすと、その場で本来の姿になる。飛ばしたキーで場面は動かない
  const p = await open({ viewport: { width: 1440, height: 810 } });
  await p.keyboard.press("ArrowDown"); await p.waitForTimeout(300);
  assert.equal(await p.evaluate(() => document.documentElement.className.includes("opening")), false);
  assert.equal(await p.evaluate(() => document.querySelector(".scene.on .words").style.opacity), "1");
  await at(p, IDS[0], 90); await p.context().close();
})());
// ここまでは再生中の数秒を狙って測るので、ほかの画面と同時に動かして遅らせない
await Promise.all(jobs.splice(0));

for (const [name, opts, base] of [["pc", { viewport: { width: 1440, height: 810 } }, 90], ["sp", { viewport: { width: 390, height: 780 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true }, 0]]) {
  jobs.push((async () => {
  const p = await open(opts, "#bearer");
  await at(p, "bearer", base);
  if (name === "pc") {
    await p.mouse.move(700, 400); await p.mouse.wheel(0, 100); await p.waitForTimeout(1400); await at(p, next, base);
    // 決めた時刻に測ると重いときに終わっているので、間の角度を通ったところで返す
    const lo = base - 30 * IDS.indexOf(next), mid = p.waitForFunction(([a, b]) => { const r = parseFloat(document.querySelector("#dial svg").style.rotate); return r > a && r < b; }, [lo, lo + 30], { timeout: 5000 });
    await p.mouse.wheel(0, -100); await mid;
    await p.mouse.wheel(0, 120); await p.waitForTimeout(1400); await at(p, next, base);   // 途中で引き返す
    await p.keyboard.press("ArrowUp"); await p.waitForTimeout(1200); await at(p, "bearer", base);
    await p.keyboard.press("End"); await p.waitForTimeout(1600); await at(p, IDS.at(-1), base);
    // 最後の次は最初、最初の前は最後。環は逆戻りせず30°だけ回る
    const spin = async (go, id, by) => { const a = (await still(p)).rot; await go(); await p.waitForTimeout(1200); await at(p, id, base); assert.equal((await now(p)).rot - a, by); };
    await spin(() => p.mouse.wheel(0, 100), IDS[0], -30); await spin(() => p.mouse.wheel(0, 100), IDS[1], -30);
    await spin(() => p.keyboard.press("ArrowUp"), IDS[0], 30); await spin(() => p.mouse.wheel(0, -100), IDS.at(-1), 30);
    await spin(() => p.keyboard.press("ArrowDown"), IDS[0], -30); await spin(() => p.click(`#toc a[href="#${IDS.at(-1)}"]`), IDS.at(-1), 30);
    // 環の印を押すとその場面へ
    const slot = async (i) => { const b = await p.locator("#dial .slot .up").nth(i).boundingBox(); await p.mouse.click(b.x + b.width / 2, b.y + b.height / 2); };
    await spin(() => slot(1), IDS[1], -60); await spin(() => slot(IDS.length - 1), IDS.at(-1), 60);
    assert.equal(await p.locator("#dial .slot title").nth(3).textContent(), await p.locator("#toc a").nth(3).textContent());
    await p.keyboard.down("ArrowDown"); for (let k = 0; k < 29; k++) { await p.keyboard.down("ArrowDown"); } await p.keyboard.up("ArrowDown");   // 押しっぱなしで2周以上
    await p.waitForTimeout(1500); await still(p); assert.equal((await now(p)).on.length, 1);
    await p.keyboard.press("End"); await p.waitForTimeout(1600); await at(p, IDS.at(-1), base);
    await p.click("#scribe .label"); await p.waitForTimeout(200); await shot(p, "pc_credits"); assert.ok(await p.isVisible("#credits"));
    await p.keyboard.press("ArrowUp"); await p.mouse.wheel(0, -100); await p.waitForTimeout(1200); await at(p, IDS.at(-1), base);   // 開いている間は動かない
    await p.keyboard.press("Escape"); assert.equal(await p.isVisible("#credits"), false);
    await p.click(`#toc a[href="#${IDS.at(-3)}"]`); await p.waitForTimeout(1400); await at(p, IDS.at(-3), base);
    assert.equal((await now(p)).hash, `#${IDS.at(-3)}`);
    assert.equal(await p.evaluate(() => document.activeElement.closest(".scene")?.id), IDS.at(-3));   // 読み上げの位置も移る
    for (let k = 0; k < 3; k++) { await p.keyboard.press("ArrowUp"); }   // 続けて押すと3つ戻る
    await p.waitForTimeout(3000); await at(p, IDS.at(-6), base);
  } else {
    await p.click("#toc-open"); await p.waitForTimeout(200); await shot(p, "sp_list");
    await p.click(`#toc-dialog a[href="#${IDS[0]}"]`); await p.waitForTimeout(1600); await at(p, IDS[0], base);
    const cdp = await p.context().newCDPSession(p), T = (type, y) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: y === null ? [] : [{ x: 195, y }] });
    const swipe = async (a, b) => { await T("touchStart", a); for (let k = 1; k <= 8; k++) { await T("touchMove", a + (b - a) * k / 8); await p.waitForTimeout(16); } await T("touchEnd", null); await p.waitForTimeout(1900); };
    await swipe(480, 300); await at(p, IDS[1], base); await swipe(300, 480); await at(p, IDS[0], base);
    // 強く払っても1場面だけ。指の動きでページをスクロールさせない（慣性とアドレスバーの出入りを起こさない）
    await p.evaluate(() => { window.free = 0; addEventListener("touchmove", (e) => { free += !e.defaultPrevented; }); });
    const flick = async (a, b) => { await T("touchStart", a); for (let k = 1; k <= 3; k++) { await T("touchMove", a + (b - a) * k / 3); } await T("touchEnd", null); };
    await flick(700, 60); await at(p, IDS[1], base); await flick(700, 60); await at(p, IDS[2], base); await flick(60, 700); await at(p, IDS[1], base);
    await flick(700, 60); await flick(700, 60); await flick(700, 60); await at(p, IDS[4], base);   // 続けて払ったぶんだけ進む
    assert.equal(await p.evaluate(() => free), 0);
    // 左へ払うと次、右へ払うと前（上下に少しずれても）。環も指と同じ向きに動く。最後と最初もつながる
    const side = async (dx, dy = 0) => { const t = (type, k) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: k === null ? [] : [{ x: 195 + dx * (k - .5), y: 500 + dy * k }] }); await t("touchStart", 0); for (let k = 1; k <= 3; k++) { await t("touchMove", k / 3); } await t("touchEnd", null); };
    const jump = async (i) => { await p.evaluate((h) => { location.hash = h; }, IDS[i]); await at(p, IDS[i], base); };
    const mark = (i) => p.evaluate((n) => { const r = document.querySelectorAll("#dial .slot")[n].getBoundingClientRect(); return r.left + r.width / 2; }, i);
    for (const dy of [0, -50, 50]) {
      const x = await mark(4); await side(-260, dy); await at(p, IDS[5], base); assert.ok(await mark(4) < x);
      const y = await mark(5); await side(260, dy); await at(p, IDS[4], base); assert.ok(await mark(5) > y);
    }
    await jump(0); await side(260); await at(p, IDS.at(-1), base); await side(-260); await at(p, IDS[0], base); await flick(60, 700); await at(p, IDS.at(-1), base);
    await side(-260); await side(-260); await at(p, IDS[1], base);
    await p.locator("#dial .slot .up").nth(2).tap(); await at(p, IDS[2], base);   // 環の印
    await jump(4); assert.equal(await p.evaluate(() => free), 0);
    await p.click("#toc-open"); await flick(500, 300); assert.ok(await p.evaluate(() => free) > 0); await p.click("#toc-dialog form button"); await at(p, IDS[4], base);   // 一覧の中は普通にスクロールできる
    await p.evaluate(() => { location.hash = "scribe"; }); await p.waitForTimeout(1900); await p.click("#scribe .label"); await p.waitForTimeout(200); await shot(p, "sp_credits");
    await p.click("#credits > button"); assert.equal(await p.isVisible("#credits"), false);
  }
  assert.equal(await p.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
  await p.context().close(); })());

  // 切り替えの途中のコマ（時計を止めて撮る）
  if (out) { jobs.push((async () => {
    const ctx = await browser.newContext(opts), q = await ctx.newPage(); await q.clock.install(); await q.goto(`${URL_}#bearer`);
    await q.waitForSelector("html.gl", { state: "attached", timeout: 8000 }); await q.clock.runFor(1000);
    await q.clock.pauseAt(new Date(Date.now() + 60000));
    await q.keyboard.press("ArrowDown");
    for (let k = 1; k <= 6; k++) { await q.clock.runFor(135); await shot(q, `${name}_mid${k}`); }
    await ctx.close(); })());
  }
}
// 全場面の見た目。文字が挿絵の範囲や画面からはみ出していないかも見る
for (const [name, opts] of [["pc", { viewport: { width: 1440, height: 810 } }], ["mid", { viewport: { width: 1055, height: 735 } }], ["sp", { viewport: { width: 390, height: 780 }, deviceScaleFactor: 2 }]]) {
  for (const half of [0, 1]) {
    jobs.push((async () => {
      const mine = IDS.filter((_, i) => i % 2 === half), p = await open(opts, `#${mine[0]}`);
      for (const id of mine) {
        await p.evaluate((h) => { location.hash = h; }, id); await p.waitForTimeout(1900);
        assert.deepEqual((await still(p)).on, [id]); await shot(p, `all_${name}_${id}`);
        const r = await p.evaluate((i) => { const b = document.querySelector(`#${i} .words`).getBoundingClientRect(); return b.left >= 0 && b.right <= innerWidth && b.top >= 0 && b.bottom <= innerHeight; }, id);
        assert.ok(r, `${name} ${id}: 文字が画面からはみ出している`);
        assert.deepEqual(await tocHits(p, id), [], `${name} ${id}: 目次がほかの名前・文字・星に重なっている`);
      }
      await p.context().close();
    })());
  }
}
for (const [w, h] of [[320, 568], [1024, 700], [1920, 1080], [844, 390], [768, 1024]]) {
  jobs.push((async () => { const p = await open({ viewport: { width: w, height: h } }, `#${IDS[5]}`); await at(p, IDS[5], w >= 900 || w > h * 1.3 ? 90 : 0); assert.deepEqual(await tocHits(p, IDS[5]), [], `幅${w}: 目次が文字に重なっている`); await shot(p, `size_${w}`); await p.context().close(); })());
}
jobs.push((async () => { // JS が動かなくても、全部の場面とリンクが見える
  const ctx = await browser.newContext({ viewport: { width: 1200, height: 800 }, javaScriptEnabled: false }), p = await ctx.newPage(); await p.goto(URL_);
  for (const id of IDS) { assert.ok(await p.isVisible(`#${id} .label`), id); assert.ok(await p.isVisible(`#${id} .about`), id); }
  await ctx.close();
})());
jobs.push((async () => { const p = await open({ viewport: { width: 1200, height: 800 }, reducedMotion: "reduce" });
  assert.equal(await p.evaluate(() => document.documentElement.classList.contains("story")), false);
  assert.ok(await p.isVisible(`#${IDS[0]} h2`) && await p.isVisible(`#${IDS.at(-1)} h2`)); 
  if (out) { await p.screenshot({ path: `${out}/reduced.png`, fullPage: true }); } })());
// 未座おみくじ: 入口が文字や目次に重ならず、マウスでも指でも、押したフレームどおりの運勢が出て、くじが読める所に開く
for (const [name, opts] of [["pc", { viewport: { width: 1440, height: 810 } }], ["sp", { viewport: { width: 390, height: 780 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true }], ["se", { viewport: { width: 320, height: 568 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true }], ["land", { viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true }], ["tab", { viewport: { width: 768, height: 1024 }, hasTouch: true }], ["note", { viewport: { width: 1024, height: 768 } }]]) {
  jobs.push((async () => {
    const p = await open(opts, `?omikuji#${IDS[1]}`); await still(p); await shot(p, `omikuji_${name}_door`);
    assert.deepEqual(await p.evaluate(() => {
      const box = (q) => [...document.querySelectorAll(q)].map((e) => e.getBoundingClientRect()).filter((b) => b.width), [a] = box("#omikuji");
      const over = box(".scene.on .words, #toc a, #toc-open").filter((b) => a.right > b.left && a.left < b.right && a.bottom > b.top && a.top < b.bottom);
      return [a.left >= 0 && a.right <= innerWidth && a.bottom <= innerHeight, over.length];
    }), [true, 0], `${name}: 入口が重なるか、はみ出している`);
    // 間合いを決めて、時計を手で進める
    await p.addInitScript(() => { Math.random = () => .5; }); await p.clock.install();
    await p.click("#omikuji"); await p.waitForSelector("#act:not([disabled])");
    await p.clock.pauseAt(await p.evaluate(() => Date.now() + 1000));
    const fits = () => p.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
    const tap = (q) => opts.hasTouch ? p.tap(q) : p.click(q), ms = (sec) => Math.round(sec * 1000);
    assert.ok(await fits()); await shot(p, `omikuji_${name}_ready`);
    const { feints, signal } = plan(() => .5), quick = 4.5 / FPS;
    for (const [grade, when, line] of [["凶", feints[0].at + .2, "それは、ただの流れ星"], ["凶", null, "毛が、もう固まっていた"], ["小吉", signal + 15.5 / FPS, GRADES[3].line], ["大吉", signal + quick, GRADES[0].line]]) {
      await tap("#act"); assert.equal(await p.locator("#act").textContent(), "刈る"); assert.equal(await p.locator("#result").isVisible(), false);
      if (when) { await p.clock.runFor(ms(when)); await tap("#stage"); await p.clock.runFor(ms(SHOWS[grade].tell) - 100); assert.equal(await p.locator("#result").isVisible(), false); await p.clock.runFor(1200); } else { await p.clock.runFor(ms(signal + 4)); }
      assert.equal(await p.locator("#slip h2").textContent(), grade); assert.equal(await p.locator("#slip .line").textContent(), line);
    }
    await p.waitForTimeout(700); if (out) { await p.screenshot({ path: `${out}/omikuji_${name}_done.png`, fullPage: true }); }
    // 結果を読んでいる間に触っても、次は始まらない
    await tap("#slip"); await p.clock.runFor(200); assert.equal(await p.locator("#result").isVisible(), true);
    // 一番長い文章でも、くじは紙と画面に収まり、ボタンに重ならない
    await p.waitForTimeout(700);
    assert.deepEqual(await p.evaluate((longest) => {
      document.querySelectorAll("#lots p").forEach((el, i) => { el.lastChild.textContent = longest[i]; });
      const slip = document.querySelector("#slip"), r = slip.getBoundingClientRect(), hits = (q) => { const b = document.querySelector(q).getBoundingClientRect(); return b.right > r.left && b.left < r.right && b.bottom > r.top && b.top < r.bottom; };
      return { inside: slip.scrollHeight <= slip.clientHeight && slip.scrollWidth <= slip.clientWidth, across: r.left >= 0 && r.right <= innerWidth, hits: ["#act", "#say", "#back", "#copy"].filter(hits) };
    }, LOTS.map(([, lines]) => lines.reduce((a, b) => b.length > a.length ? b : a))), { inside: true, across: true, hits: [] }, `${name}: くじがはみ出すか、重なっている`);
    assert.ok(await fits());
    await p.context().close();
  })());
}
await Promise.all(jobs);
await browser.close();
assert.deepEqual([...new Set(errors)], []);
console.log("ok"); process.exit(0);
