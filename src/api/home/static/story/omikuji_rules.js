// 未座おみくじ（居合毛刈り）の間合い・判定・運勢（DOM に触らない。verify.mjs で確かめる）。時間は秒。
// ここに書いた文字は、omikuji.rs がページの Web フォントに入れる
export const FPS = 30;
const pick = (list, rand) => list[Math.min(list.length - 1, Math.floor(rand() * list.length))];
/** フェイント。sec: 見せる長さ。line: 釣られたときのひとこと */
export const FEINTS = {
  sneeze: { sec: .75, line: "くしゃみに、釣られた" },
  mikan: { sec: .9, line: "みかんは、落ちなかった" },
  comet: { sec: .6, line: "それは、ただの流れ星" },
  hatena: { sec: .6, line: "「？」と「！」は、違う" },
};
/** 合図からこれだけ放っておくと、毛が固まって弾かれる */
export const PATIENCE = 1.2;
/** 1回ぶんの間合い。feints: [{ at, kind }]、signal: 本物の合図 */
export function plan(rand = Math.random) {
  const kinds = Object.keys(FEINTS), roll = rand(), n = roll < .15 ? 0 : roll < .5 ? 1 : roll < .85 ? 2 : 3, feints = [];
  let t = 1.2 + rand();
  for (let i = 0; i < n; i++) {
    const kind = pick(kinds, rand); kinds.splice(kinds.indexOf(kind), 1);   // 同じものは続けて出さない
    feints.push({ at: t, kind }); t += FEINTS[kind].sec + .2 + .8 * rand();
  }
  return { feints, signal: t + .8 * rand() };
}
/** within: 合図から何フレーム（30fps）以内か。画面とタッチの遅れ（2F ほど）も込み */
export const GRADES = [
  { name: "大吉", within: 8, level: 0, line: "羊は、まだ気づいていない" },
  { name: "吉", within: 10, level: 0, line: "見事。羊だけが、少し寒い" },
  { name: "中吉", within: 13, level: 1, line: "刈れた。羊と目が合った" },
  { name: "小吉", within: 18, level: 1, line: "羊が、待ってくれた" },
  { name: "末吉", within: Infinity, level: 2, line: "羊が、刈りやすい向きに直ってくれた" },
];
/** 弾かれたとき */
export const MISS = { name: "凶", level: 2, late: "毛が、もう固まっていた", early: "まだ、何も起きていなかった" };
export const frames = (sec) => Math.floor(sec * FPS);
export const gradeOf = (sec) => GRADES.find((g) => frames(sec) <= g.within);
/** 合図の前に刈った時刻から、釣られたフェイント（なければ null） */
export const luredBy = ({ feints }, t) => feints.findLast(({ at, kind }) => t >= at && t < at + FEINTS[kind].sec + .35)?.kind ?? null;
/** 運勢ごとの演出（刈ってからの秒数）。良いほど長く豪華になる。
 * first: 一の太刀。many: 遅れて走る斬撃の数（from〜to の間）。turn・second: 振り向いて、二の太刀。chin: 納刀して毛が落ちる。tell: 運勢を出す */
export const SHOWS = {
  大吉: { cutin: .85, first: .9, many: 28, from: 1.2, to: 1.9, turn: 2.15, second: 2.5, chin: 3.1, tell: 3.5 },
  吉: { first: 0, many: 10, from: .35, to: .7, chin: 1.1, tell: 1.45 },
  中吉: { first: 0, many: 3, from: .3, to: .48, chin: .85, tell: 1.2 },
  小吉: { first: 0, many: 0, chin: .65, tell: 1.05 },
  末吉: { first: .5, many: 0, chin: 1.1, tell: 1.6 },
  凶: { first: 0, many: 0, tell: 1.25 },
};

/** おみくじの各項目。良いほうから並べ、level から 3 つのどれかを引く */
export const LOTS = [
  ["理性", ["満ちる瞬間に、ちょうど目が覚める", "使い切った夜は、よく眠れる", "寝ている間に満ち、あふれる", "理性剤の期限を見よ", "周回を忘れ、朝を迎える"]],
  ["求人", ["上級エリートの気配あり", "九時間を信じよ", "タグは五つ。見たいものは四つめ", "消えたタグを追うな", "ロボットも仲間である"]],
  ["待ち人", ["来る。しかも最初の十連", "来る。別の人を連れて", "来るが、天井で待ち合わせ", "すり抜けて、別の人が来る", "来ない。石は残る"]],
];
const LEVELS = 3;

/** 結果。kind: cut（刈れた。sec は合図からの秒数）か early（お手つき。lure は釣られたフェイント）か late（時間切れ） */
export function judge({ kind, sec, lure }) {
  if (kind === "cut") { const { name, line } = gradeOf(sec); return { grade: name, line, record: `${frames(sec)}F（${sec.toFixed(2)}秒）` }; }
  return { grade: MISS.name, line: kind === "late" ? MISS.late : FEINTS[lure]?.line ?? MISS.early, record: kind === "late" ? "時間切れ" : "お手つき" };
}
/** 各項目の文章。等級は腕で決まり、ここだけを引く。rand は 0 以上 1 未満を返す関数 */
export function draw(grade, rand = Math.random) {
  const { level } = [...GRADES, MISS].find((g) => g.name === grade);
  return LOTS.map(([name, lines]) => [name, pick(lines.slice(level, level + LEVELS), rand)]);
}
/** 貼り付け用の文章 */
export const shareText = ({ grade, line, record }, lots, url) => [`【未座おみくじ】${grade}`, `居合毛刈り ${record}`, line, ...lots.map(([name, text]) => `${name}: ${text}`), ...(url ? [url] : [])].join("\n");
