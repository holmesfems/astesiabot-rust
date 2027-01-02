import { attackEntries, valueAtLevel } from "./entry.js";

// 段ごとの選択。単純な連撃や、1撃に物理と術が同時に付く混合攻撃には使わない。
export function hasHitGroups(entry) {
  return !!entry?.parts?.[0]?.hitGroup;
}

// 旧URLの派生ラベルとFKの添字はそのまま。新規選択は段別を先に見せる。
export function attackOptions(op, selectedIdx) {
  const entries = attackEntries(op);
  // 旧URLの単独計算中はその攻撃方法を維持。新規検索と親子カードでは本人の指令を出す。
  const commands = entries.some(e => e.ownerAttack);
  const legacy = commands && selectedIdx >= 0 && !entries[selectedIdx]?.ownerAttack;
  const grouped = new Set(entries.filter(hasHitGroups).map(e => e.skillNum));
  // 対地・対空は敵欄に従う。保存済みの派生IDは変更しない。
  const cutter = "skchr_cutter_2";
  const auto = entries[selectedIdx]?.skill?.id === cutter ? selectedIdx : entries.findIndex(e => e.skill?.id === cutter);
  return entries.map((e, i) => ({ e, i, order: Number(e.skillNum) || 99 }))
    .filter(({e}) => !commands || (legacy ? !e.ownerAttack : e.ownerAttack))
    .filter(({e,i}) => e.skill?.id !== cutter || i === auto)
    .filter(({e,i}) => e.ownerAttack || i === selectedIdx || !grouped.has(e.skillNum) || e.variantLabel || i < (op.fkEntries?.length ?? 0))
    .sort((a,b) => a.order - b.order || Number(hasHitGroups(b.e)) - Number(hasHitGroups(a.e)));
}

// 保存値は明示した変更だけ。未指定の命中数はスキルLvの上限に追従する。
// 解放前にOFF扱いになっても上のLvで選んでいた状態は失わない。
export function hitGroups(entry, row) {
  if (!hasHitGroups(entry)) return [];
  let exclusiveOn = false;
  return entry.parts.map(({label,hitGroup:g},i) => {
    const level = Number.isInteger(row.skillLevel) ? row.skillLevel : g.maxByLevel.length;
    const max = valueAtLevel(g.maxByLevel,level);
    const ignoreDef = valueAtLevel(g.ignoreDefByLevel,level);
    const locked = level < g.unlock;
    const cfg = row.hitGroups?.[label];
    const enabled = typeof cfg?.on === "boolean" ? cfg.on : !g.off;
    const on = !locked && enabled && !(g.exclusive && exclusiveOn);
    if (g.exclusive && on) exclusiveOn = true;
    const count = Math.min(max,Number.isInteger(cfg?.count) && cfg.count > 0 ? cfg.count : g.initial ?? max);
    return { ...g, label, i, max, count, ignoreDef, locked, on, hits: on ? count : 0 };
  });
}

export function cleanHitGroups(entry, raw) {
  if (!hasHitGroups(entry) || !raw || typeof raw !== "object") return undefined;
  const settings = {};
  for (const {label,hitGroup:g} of entry.parts) {
    const cfg = raw[label];
    const item = {};
    if (typeof cfg?.on === "boolean") item.on = cfg.on;
    if (Number.isInteger(cfg?.count) && cfg.count > 0) item.count = Math.min(cfg.count,Math.max(...g.maxByLevel));
    if (Object.keys(item).length) settings[label] = item;
  }
  return settings;
}

export function setHitGroup(entry, row, i, value) {
  const groups = hitGroups(entry,row);
  const group = groups[i];
  if (!group || group.locked) return;
  row.hitGroups ??= {};
  const cfg = row.hitGroups;
  cfg[group.label] ??= {};
  const item = cfg[group.label];
  if (typeof value === "boolean") {
    item.on = value;
    if (value && group.exclusive) {
      for (const g of groups) if (g.exclusive && i !== g.i) cfg[g.label] = { ...cfg[g.label], on:false };
    }
  } else if (Number.isInteger(value) && value >= 1 && value <= group.max) {
    if (value === (group.initial ?? group.max)) delete item.count;
    else item.count = value;
  }
}
