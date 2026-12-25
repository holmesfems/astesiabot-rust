// 星図の物語（/HomeStory）の、DOM に触らない計算と挿絵のデータを確かめる。
// & "C:\Program Files\nodejs\node.exe" src/api/home/verify.mjs
import assert from "node:assert/strict";
import { DURATION, Journey, mod, nearest, ScrollIntent, Swipe } from "./static/story/motion.js";
import { SCENES } from "./static/story/scenes.js";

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
console.log("ok");
