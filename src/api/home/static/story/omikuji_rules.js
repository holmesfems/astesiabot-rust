// 未座おみくじの盤面・判定・運勢（DOM に触らない。verify.mjs で確かめる）。
// ここに書いた文字は、omikuji.rs がページの Web フォントに入れる
export const FPS = 30;
const pick = (list, rand) => list[Math.min(list.length - 1, Math.floor(rand() * list.length))];
/** 発動から爆発のダメージまで（フレーム） */
export const LEAD = 269;
export const COLS = 5, ROWS = 3;
/** 人は右を向いて立ち、羊は赤い門から左へ歩いてくる */
export const PIECE = [2, 1], GATE = [4, 1], GOAL = [0, 1];
/** 爆発の範囲。前向きの 3×3 マスで、人のいる列から前へ 3 列ぶん */
export const inRange = ([x, y]) => x >= PIECE[0] - .5 && x <= PIECE[0] + 2.5 && Math.abs(y - PIECE[1]) <= 1.5;

/** 予告の帯に映る長さ（フレーム） */
export const HORIZON = 12 * FPS;
/** 大吉を引くと次の面へ進む。lane: 出現の予告が出る。ruler: 予告に秒の目盛りが付く */
export const STAGES = [
  { name: "一の面", lane: true, ruler: true, note: "予告の目盛りは一秒おき" },
  { name: "二の面", lane: true, ruler: false, note: "目盛りが消えた。帯の長さは十二秒" },
  { name: "三の面", lane: false, ruler: false },
];
/** 予告のない面で、羊が出てくる間隔（フレーム） */
const BEATS = [90, 67, 54];
const PACE = 40;             // 羊が1マス歩くフレーム数

/** 1回ぶんの羊の群れ。spawns: 門を出るフレーム。beat: 等間隔の面での間隔 */
export function herd(stage, rand = Math.random) {
  if (!stage.lane) {
    const beat = pick(BEATS, rand), count = Math.ceil((LEAD + 60) / beat) + 1;
    return { beat, spawns: Array.from({ length: count }, (_, i) => 60 + beat * i) };
  }
  const spawns = [390 + Math.floor(90 * rand())];
  while (spawns.length < 4) { spawns.unshift(spawns[0] - 45 - Math.floor(55 * rand())); }
  return { beat: null, spawns };
}
/** フレーム f に羊 i がいる横の位置。まだ門を出ていなければ null。前の羊から順に、人の手前で詰まる */
export function place({ spawns }, i, f) {
  if (f < spawns[i]) { return null; }
  const stop = PIECE[0] + .95 + i * Math.min(.3, .95 / (spawns.length - 1));
  return Math.max(stop, GATE[0] - (f - spawns[i]) / PACE);
}

/** フレーム press に発動した結果。best: 最後の羊が出るフレーム。loss: そこからの遅れ（負なら、まだ出ていない） */
export function judge(flock, press) {
  const hit = press + LEAD, best = flock.spawns.at(-1);
  const caught = flock.spawns.map((_, i) => { const x = place(flock, i, hit); return x !== null && inRange([x, GATE[1]]); });
  return { press, hit, best, loss: hit - best, caught };
}

/** within: 最速から何フレーム遅れまでか。level: 下の LOTS をどこから引くか（0 が良いほう） */
export const GRADES = [
  { name: "大吉", within: 0, level: 0, omens: [
    ["一フレームの狂いもない。<br>狂っているのは、<wbr>あなたのほうだ", "狙ったものが、狙ったとおりに当たる年"],
    ["星は羊を選んだ。<br>あなたは、<wbr>その前に押していた", "先を読んだぶんだけ報われる年"] ] },
  { name: "吉", within: 3, level: 0, omens: [
    ["まばたき一つぶん、<br>星が遅れた", "ほぼ思いどおりに進む年。あとは寝不足に注意"],
    ["惜しいと言えるのは、<br>近い者だけである", "あと一歩が、ちゃんと届く年"] ] },
  { name: "中吉", within: 10, level: 1, omens: [
    ["半分まで満ちた星を、<br>人は満天と呼ぶ", "ほどほどが、いちばん長続きする年"],
    ["毛は飛んだ。<br>時計だけが、<wbr>少し進んでいた", "結果はついてくる年。細かいことは気にしない"] ] },
  { name: "小吉", within: 30, level: 1, omens: [
    ["小さな星ほど、<br>近くで見ると熱い", "地味な積み重ねが効く年"],
    ["一秒を笑う者は、<br>三十フレームに泣く", "早めの準備が効いてくる年"] ] },
  { name: "末吉", within: Infinity, level: 2, omens: [
    ["遅れて届く光ほど、<br>遠くから来ている", "年の後半に向けてよくなる年"],
    ["羊は急がない。<br>あなたも、<wbr>急がなかった", "のんびり進めて、のんびり届く年"] ] },
];
/** 最後の羊を逃したとき */
export const MISS = { name: "凶", level: 2, omens: [
  ["一匹、残った。<br>羊は、<wbr>あなたより長く起きている", "あせりは禁物。ひと呼吸おくと間に合う年"],
  ["星は落ちた。<br>羊は、<wbr>そのあとに来た", "空振りしても元が取れる年。次はもう少し待つ"] ] };

/** おみくじの各項目。良いほうから並べ、level から 3 つのどれかを引く */
export const LOTS = [
  ["理性", ["満ちる瞬間に、ちょうど目が覚める", "使い切った夜は、よく眠れる", "寝ている間に満ち、あふれる", "理性剤の期限を見よ", "周回を忘れ、朝を迎える"]],
  ["求人", ["上級エリートの気配あり", "九時間を信じよ", "タグは五つ。見たいものは四つめ", "消えたタグを追うな", "ロボットも仲間である"]],
  ["待ち人", ["来る。しかも最初の十連", "来る。別の人を連れて", "来るが、天井で待ち合わせ", "すり抜けて、別の人が来る", "来ない。石は残る"]],
];
const LEVELS = 3;

export const gradeOf = (loss) => loss < 0 ? MISS : GRADES.find((g) => loss <= g.within);
/** 運勢。等級は腕で決まり、文章だけを引く。rand は 0 以上 1 未満を返す関数 */
export function draw(loss, rand = Math.random) {
  const grade = gradeOf(loss), [omen, about] = pick(grade.omens, rand);
  return { grade: grade.name, omen, about, lots: LOTS.map(([name, lines]) => [name, pick(lines.slice(grade.level, grade.level + LEVELS), rand)]) };
}

/** 記録の一行 */
export const record = ({ hit, loss }) => loss < 0 ? `${-loss}F早く、最後の羊が残った` : `${hit}Fで撃破（最速${loss ? `から+${loss}F` : ""}）`;

/** 貼り付け用の文章 */
export function shareText({ grade, omen, lots }, verdict, stage, url) {
  return [`【未座おみくじ】${grade}`, `${stage.name} ${record(verdict)}`, omen.replace(/<[^>]*>/g, ""), ...lots.map(([name, line]) => `${name}: ${line}`), ...(url ? [url] : [])].join("\n");
}
