// フレームキル計算機 — ステージの検索と、選んだ敵の値の扱い。補正の計算はサーバー側で済んでいる。

/** 全角・大文字・空白の違いを無視して比べるための形。 */
function normalize(s) {
  return s.normalize("NFKC").toLowerCase().trim();
}

/** 「5-10 長夜の黎明」。番号か名前が無いステージもある。 */
export function stageLabel(stage) {
  return [stage.code, stage.name].filter(Boolean).join(" ");
}

// 小さいほど先。番号の一致を名前の一致より優先する。
function rankOf(code, name, word) {
  if (code === word) return 0;
  if (name === word) return 1;
  if (code.startsWith(word)) return 2;
  if (name.startsWith(word)) return 3;
  return 4;
}

/**
 * 空白で区切った語をすべて番号か名前に含むステージを、近い順に`limit`件返す。
 * 日本版に無いステージは、番号がどれだけ近くても後ろに置く。
 * @returns {{total:number, items:Array<object>}} totalは`limit`で切る前の数
 */
export function searchStages(index, query, limit) {
  const words = normalize(query).split(/\s+/).filter(Boolean);
  if (words.length === 0) return { total: 0, items: [] };
  const hits = [];
  for (const stage of index) {
    const code = normalize(stage.code);
    const name = normalize(stage.name);
    if (!words.every((w) => code.includes(w) || name.includes(w))) continue;
    hits.push({ stage, rank: rankOf(code, name, words[0]) + (stage.mainland ? 10 : 0) });
  }
  // sortは安定なので、同じ順位の中は一覧の並びのまま。
  hits.sort((a, b) => a.rank - b.rank);
  return { total: hits.length, items: hits.slice(0, limit).map((h) => h.stage) };
}

export function findStageEnemy(stage, enemyId) {
  return stage?.enemies.find((e) => e.id === enemyId) ?? null;
}

/** 敵欄の値が、選んだ敵の値から変わっているか(デバフ欄は見ない)。 */
export function isEnemyEdited(enemy, picked) {
  return ["hp", "def", "res", "weight"].some(k => enemy[k] !== picked[k]) || !!enemy.flying !== !!picked.flying;
}

const STAT_LABELS = { max_hp: "HP", def: "防御", magic_resistance: "術耐性", mass_level: "重量" };

/** 「HP×1.5×3・防御×2.5」。サーバーが計算した順に並ぶ。 */
export function describeModifiers(modifiers) {
  const byStat = new Map();
  for (const m of modifiers) {
    const sign = m.op === "mul" ? "×" : m.value < 0 ? "-" : "+";
    byStat.set(m.stat, `${byStat.get(m.stat) ?? ""}${sign}${Math.abs(m.value)}`);
  }
  return Object.entries(STAT_LABELS)
    .filter(([stat]) => byStat.has(stat))
    .map(([stat, label]) => label + byStat.get(stat))
    .join("・");
}
