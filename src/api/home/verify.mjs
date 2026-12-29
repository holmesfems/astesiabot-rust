// トップの星図の物語の、DOM に触らない計算と挿絵のデータを確かめる。
// & "C:\Program Files\nodejs\node.exe" src/api/home/verify.mjs
import assert from "node:assert/strict";
import { DURATION, Journey, mod, nearest, ScrollIntent, Swipe } from "./static/story/motion.js";
import { SCENES } from "./static/story/scenes.js";
import { ARCS } from "./static/story/omikuji_art.js";
import { draw, FEINTS, FPS, GRADES, gradeOf, judge, LOTS, luredBy, MISS, PATIENCE, plan, shareText, SHOWS } from "./static/story/omikuji_rules.js";

const run = (j, sec) => { const seen = []; for (let t = 0; t < sec - 1e-9; t += 1 / 60) { j.step(1 / 60); seen.push(j.pos); } return seen; };
const maxJump = (a) => Math.max(...a.slice(1).map((x, i) => Math.abs(x - a[i])));

{ const j = new Journey(0); j.go(1); run(j, DURATION + .05); assert.equal(j.pos, 1); assert.equal(j.moving, false); assert.ok(DURATION < 1); }
{ // 途中で引き返すと、同じ道を途切れずに戻る
  const j = new Journey(0); j.go(1); const a = run(j, .4); j.go(0); const b = run(j, .5);
  assert.ok(maxJump([...a, ...b]) < .06); assert.equal(j.pos, 0); assert.equal(j.moving, false);
}
{ // 何度も往復させても、最後に頼んだ場面で止まる
  const j = new Journey(0), all = [];
  for (let k = 0; k < 9; k++) { j.go((k + 1) % 2); all.push(...run(j, .13 + .05 * k)); }
  all.push(...run(j, 2)); assert.equal(j.pos, 1); assert.ok(maxJump(all) < .06);
}
{ // 切り替えの途中で3つ目の場面を頼む
  const j = new Journey(0); j.go(1); const a = run(j, .3); j.go(5); a.push(...run(j, 3)); assert.equal(j.pos, 5);
  j.go(2); run(j, .2); j.go(0); run(j, 3); assert.equal(j.pos, 0);
}
{ const s = new ScrollIntent(12); assert.equal(s.read(.03, .06), 0); assert.equal(s.read(.08, .06), 1); assert.equal(s.read(.3, .06), 1);
  assert.equal(s.read(.2, .06), 1); assert.equal(s.read(.0, .06), 0); }
{ // 輪: 近いほうへ回る。真向かいは次の向きへ。何周していても同じ
  assert.equal(nearest(11, 0, 12), 12); assert.equal(nearest(0, 11, 12), -1); assert.equal(nearest(3, 3, 12), 3); assert.equal(nearest(0, 6, 12), 6);
  for (const from of [-25, -1, 0, 7, 30]) { for (let i = 0; i < 12; i++) { const to = nearest(from, i, 12); assert.equal(mod(to, 12), i); assert.ok(Math.abs(to - from) <= 6); } }
  const j = new Journey(11); j.go(12); const a = run(j, 1); assert.equal(j.pos, 12); assert.ok(a.every((x) => x >= 11 && x <= 12));
}
{ const s = new ScrollIntent(2, 1); assert.equal(s.read(1.4, .06), 1); assert.equal(s.read(1.2, .06), 0); }
{ const s = new ScrollIntent(12); assert.equal(s.read(7.2, .06), 7); s.settle(7); assert.equal(s.read(6.9, .06), 6); }
{ // どれだけ長く払っても1回の指で1場面。指を置き直せば次へ行ける
  const s = new Swipe(24), pull = (dx, dy) => { s.start(200, 400); let n = 0; for (let k = 1; k <= 20; k++) { n += s.move(200 + dx * k / 20, 400 + dy * k / 20); } return n; }, drag = (from, to) => pull(0, to - from);
  assert.equal(drag(700, 20), 1); assert.equal(drag(20, 700), -1); assert.equal(drag(700, 690), 0); assert.equal(drag(700, 600), 1);
  s.start(0, 700); s.cancel(); assert.equal(s.move(0, 100), 0);
  // 左へ払うと次、右へ払うと前。親指の弧で上下にずれても、横の向きで決まる
  for (const dy of [-60, 0, 60]) { assert.equal(pull(-180, dy), 1); assert.equal(pull(180, dy), -1); }
  for (const dx of [-60, 60]) { assert.equal(pull(dx, -180), 1); assert.equal(pull(dx, 180), -1); }
}
for (const s of SCENES) {
  for (const [a, b] of s.lines) { assert.ok(s.stars[a] && s.stars[b], `${s.id}: 線 ${a}-${b}`); }
  assert.equal(new Set(s.lines.flat()).size, s.stars.length, `${s.id}: どの線にもつながらない星がある`);
}
// 未座おみくじ
const dice = (seed) => () => { seed = seed * 48271 % 2147483647; return seed / 2147483647; };
{ // フェイントは重ならず、同じものは二度出ず、終わってから合図が来る。数は 0〜3
  const rand = dice(1), counts = new Set(), kinds = new Set();
  for (const r of [...Array(2000).fill(rand), () => 0, () => .999999]) {
    const { feints, signal } = plan(r), ends = feints.map(({ at, kind }) => at + FEINTS[kind].sec);
    counts.add(feints.length); for (const { kind } of feints) { kinds.add(kind); }
    assert.equal(new Set(feints.map((f) => f.kind)).size, feints.length);
    assert.ok((feints[0]?.at ?? signal) >= 1.2); [...feints.slice(1).map((f) => f.at), signal].forEach((at, i) => { if (ends.length) { assert.ok(at >= ends[i] + .2 - 1e-9); } });
    assert.ok(signal < 8.3);
    for (const { at, kind } of feints) { assert.equal(luredBy({ feints }, at + .1), kind); }
    if (feints.length) { assert.equal(luredBy({ feints }, feints[0].at - .1), null); }
  }
  assert.deepEqual([...counts].sort(), [0, 1, 2, 3]); assert.equal(kinds.size, Object.keys(FEINTS).length);
}
{ // 運勢は反応の速さだけで決まる
  const at = (f) => judge({ kind: "cut", sec: (f + .5) / FPS });
  assert.deepEqual([0, 8, 9, 10, 11, 13, 14, 18, 19, 35].map((f) => at(f).grade), ["大吉", "大吉", "吉", "吉", "中吉", "中吉", "小吉", "小吉", "末吉", "末吉"]);
  assert.equal(gradeOf(PATIENCE).name, "末吉"); assert.equal(at(7).record, "7F（0.25秒）");
  for (const kind of [...Object.keys(FEINTS), null]) { const v = judge({ kind: "early", lure: kind }); assert.equal(v.grade, MISS.name); assert.equal(v.record, "お手つき"); assert.equal(v.line, FEINTS[kind]?.line ?? MISS.early); }
  assert.deepEqual(judge({ kind: "late" }), { grade: MISS.name, line: MISS.late, record: "時間切れ" });
}
{ // 演出は良い運勢ほど斬撃が多く、結果は毛が落ちてから出る
  const shows = GRADES.map((g) => SHOWS[g.name]); assert.deepEqual(Object.keys(SHOWS), [...GRADES, MISS].map((g) => g.name));
  shows.slice(1).forEach((s, i) => { assert.ok(s.many <= shows[i].many); });
  for (const s of shows) { assert.ok(s.first < s.chin && s.chin < s.tell && s.many <= ARCS.length); if (s.many) { assert.ok(s.first < s.from && s.from < s.to && s.to < (s.turn ?? s.chin)); } }
}
{ // 遅れてくる斬撃は、続く8本のうち5本以上が同じ所を通らない（花のように見えるため）
  const cells = ARCS.map(({ arc }) => { const s = new Set(); for (let u = 0; u <= 1; u += .01) { const [x, y] = arc(u); for (const dx of [0, 1]) { for (const dy of [0, 1]) { s.add(`${Math.floor(x / 24) + dx},${Math.floor(y / 24) + dy}`); } } } return s; });
  for (let i = 0; i + 8 <= cells.length; i++) { const c = {}; for (const k of cells.slice(i, i + 8).flatMap((s) => [...s])) { c[k] = (c[k] ?? 0) + 1; } assert.ok(Math.max(...Object.values(c)) <= 4, `斬撃 ${i} から先が一点に集まる`); }
}
{ // どの文章も、どれかの運勢で出る
  const rand = dice(7), seen = new Set(), names = [...GRADES, MISS].map((g) => g.name);
  for (let k = 0; k < 3000; k++) { const lots = draw(names[k % names.length], rand); assert.equal(lots.length, LOTS.length); for (const [, text] of lots) { assert.ok(text); seen.add(text); } }
  assert.equal(seen.size, LOTS.flatMap(([, lines]) => lines).length);
  const url = "https://example.com/HitsujiOmikuji", text = shareText(judge({ kind: "cut", sec: .2 }), draw("大吉", () => 0), url).split("\n");
  assert.equal(text[0], "【未座おみくじ】大吉"); assert.equal(text.at(-1), url); assert.equal(text.length, 4 + LOTS.length);
}
console.log("ok");
