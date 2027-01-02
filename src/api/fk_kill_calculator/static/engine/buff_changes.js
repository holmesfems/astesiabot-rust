// 選択時とダメージ比較時で、排他グループ・自動ON・鼓舞の連動を同じ扱いにする。
// 元の編成や保存用の設定は書き換えず、変更するフィールドだけを返す。
import { activeFormation, computeEffectiveGlobalBuffLevels, syncSkillBuffs } from "./buffs.js";
import { computeTotal } from "./damage.js";
import { defaultInspireSourceCfg } from "./inspire.js";

export function toggledBuffIds(ids, id) {
  const selected = new Set(ids);
  if (!selected.delete(id)) selected.add(id);
  return [...selected];
}

export function toggledGlobalBuff(catalog, state, buffId, activeIds = state.globalBuffIds || []) {
  const enabled = new Set(state.globalBuffIds);
  // OFF・Solo のため自動発動していないバフも、手動で選び直せる。
  if (activeIds.includes(buffId)) {
    enabled.delete(buffId);
  } else {
    const group = catalog.buffers.find(b => b.id === buffId)?.exclusiveGroup;
    if (group) for (const b of catalog.buffers) {
      if (b.id !== buffId && b.exclusiveGroup === group) enabled.delete(b.id);
    }
    enabled.add(buffId);
  }
  return {
    globalBuffIds: [...enabled],
    autoSkillBuffIds: (state.autoSkillBuffIds || []).filter(id => id !== buffId && enabled.has(id)),
  };
}

export function toggledInspireSource(catalog, state, source) {
  const sources = state.inspire?.sources || {};
  const cfg = sources[source.id] || defaultInspireSourceCfg(source);
  const inspire = { ...state.inspire, sources: { ...sources, [source.id]: { ...cfg, on: !cfg.on } } };
  return { inspire, ...syncSkillBuffs(catalog, { ...state, inspire }, null, source.id) };
}

export function damageChanged(before, after) {
  return Math.abs(before - after) > 1e-6;
}

// 合計が同じでも、排他の切替で増える人と減る人がいる。試算の全データは保持しない。
function comparison(base, trial, slots, edited) {
  const changes = [];
  trial.results.forEach((r,i) => {
    if (!r) return;
    const idx = slots ? slots.get(r.row) : i;
    const before = base.results[idx];
    if (!before || (before.excluded && idx !== edited)) return;
    if (damageChanged(before.rowDamage,r.rowDamage)) {
      changes.push({ idx, before:before.rowDamage, after:r.rowDamage, excluded:before.excluded,
        ...(before.slashes.length ? { ownAfter:r.ownDamage, slashAfter:r.slashDamage } : {}) });
    }
  });
  return { total:trial.total, changes };
}

// 個別バフや鼓舞の付与元を試すときは、変更した行以外に乗る追撃・斬撃も再計算する。
export function previewBuffChange(catalog, state, base, patch, edited) {
  const next = { ...state, ...patch };
  const active = activeFormation(catalog,next);
  const trial = computeTotal(catalog,next.rows,next.enemy,active.globalBuffIds,
    next.inspire?.sources,computeEffectiveGlobalBuffLevels(catalog,active));
  // 設置者をOFFにして罠だけを試す場合、本人の仮の通常攻撃でバフ候補を増やさない。
  const child = base.results[edited + 1];
  const linked = child && !child.excluded && child.passive?.ownerAttack != null;
  return comparison(base,trial,null,linked ? undefined : edited);
}

// 表示判定とプレビューで同じ試算を使う。重複オペレーターの区別には行そのものを使う。
export function globalBuffImpact(catalog, state, base, formation = activeFormation(catalog, state)) {
  const slots = new Map();
  base.results.forEach((r,i) => { if (r && !r.excluded) slots.set(r.row,i); });
  const buffs = new Map();
  const sources = new Map();
  if (!slots.size) return { buffs, sources };

  function compare(group, id, next, levels) {
    const trial = computeTotal(catalog, state.rows, state.enemy, next.globalBuffIds, next.inspire?.sources, levels);
    const preview = comparison(base,trial,slots);
    if (preview.changes.length) group.set(id,preview);
  }

  // 通常の全体バフだけなら発動元の育成条件を再利用できる。
  const levels = computeEffectiveGlobalBuffLevels(catalog, formation);
  for (const b of catalog.buffers) {
    if (b.scope.type !== "conditional") continue;
    const patch = toggledGlobalBuff(catalog, state, b.id, formation.globalBuffIds);
    compare(buffs,b.id,activeFormation(catalog,{ ...state, ...patch }),levels);
  }
  // 鼓舞の切り替えでは、連動するスキルや素質の自動ONと育成リンクも変わる。
  for (const source of catalog.inspireSources || []) {
    const trial = activeFormation(catalog, { ...state, ...toggledInspireSource(catalog, state, source) });
    compare(sources,source.id,trial,computeEffectiveGlobalBuffLevels(catalog, trial));
  }
  return { buffs, sources };
}
