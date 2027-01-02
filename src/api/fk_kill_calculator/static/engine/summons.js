import { attackEntries, attackKey, BASIC_ATTACK, findEntry, findOperator, makeDefaultRow, resolveEntryValues } from "./entry.js";
import { ownerCommands, summonFor, tokensFor } from "./summon_catalog.js";
import { hitGroups } from "./hit_groups.js";

// ペアは常に [本人, 召喚物] の順。編成に同じ本人が複数いても、名前や先頭の一致でリンクしない。
export function isSummon(row) {
  return typeof row?.opId === "string" && row.opId.startsWith("token_");
}

export function memberRange(rows, idx) {
  const start = isSummon(rows[idx]) ? idx - 1 : idx;
  return { start, end: start + (isSummon(rows[start + 1]) ? 2 : 1) };
}

const growth = ["elite", "level", "potential", "moduleId", "moduleLv", "skillLevel"];

// 通常攻撃に戻した場合、最後に選択していた召喚物を保つ。
export function linkedUnit(owner, parent, previousId) {
  const id = findEntry(owner,parent?.entryIdx)?.skill?.id;
  const tokens = tokensFor(owner);
  const token = id ? tokens.find(t => t.skillAtkByLevel[id]) : tokens.find(t => t.id === previousId);
  return summonFor(owner,token?.id);
}

function skillIndex(owner, row, unit) {
  const id = findEntry(owner, row.entryIdx)?.skill?.id;
  return id ? attackEntries(unit).findIndex(e => e.skill?.id === id) : BASIC_ATTACK;
}

function syncUnit(owner, parent, unit, child) {
  const levelChanged = child.skillLevel !== parent.skillLevel;
  const skill = skillIndex(owner, parent, unit);
  const changedUnit = unit.id !== child.opId;
  const orderChanged = changedUnit || (child.linkedSkill != null && child.linkedSkill !== skill);
  const linked = !changedUnit && findEntry(unit, child.entryIdx)?.skill;
  const wrongSkill = linked && linked.id !== findEntry(unit,skill)?.skill?.id;
  if (changedUnit) {
    child.opId = unit.id;
    child.passiveSettings = {};
    delete child.passiveCustom;
  }
  for (const key of growth) child[key] = parent[key];
  child.linkedSkill = skill;
  if (orderChanged || wrongSkill || (linked && levelChanged)) {
    if (orderChanged || wrongSkill) child.entryIdx = skill;
    const entry = findEntry(unit,child.entryIdx);
    child.entryKey = child.entryIdx === BASIC_ATTACK ? null : attackKey(entry);
    Object.assign(child, resolveEntryValues(entry, child.skillLevel));
  }
}

// 本人がOFF、または召喚物だけがSoloでも、育成と指令は参照する。
export function syncSummons(catalog, rows) {
  rows.forEach((child, idx) => {
    if (!isSummon(child)) return;
    const parent = rows[idx - 1];
    const owner = findOperator(catalog, parent?.opId);
    if (!tokensFor(owner).some(t => t.id === child.opId)) return;
    syncUnit(owner, parent, linkedUnit(owner,parent,child.opId), child);
  });
}

// 旧版の単独行を明示的に「＋ 罠」「＋ 召喚」したときだけ分割する。
// 攻撃力の補正は本人に残し、起爆時の倍率・Hit数と盤面はダメージの発生元へ移す。
function splitAttack(owner,parent,unit,child,original,command) {
  const skill = command.skill.id;
  const entries = attackEntries(unit);
  const idx = entries.findIndex(e => e.skill?.id === skill && e.referenceOwner);
  parent.entryIdx = attackEntries(owner).indexOf(command);
  parent.entryKey = attackKey(command);
  if (unit.trap) child.passiveSettings = { ...parent.passiveSettings };
  const shots = skill === "skchr_rfrost_2";
  const groups = hitGroups(original,parent);
  // Frostの旧「追加射撃」単体は本人の攻撃。罠は別途1回分を新規追加する。
  if (shots && !groups.length) return;
  if (idx >= 0) {
    const {multiplier,dmgType,dmgMult,ignoreDef,hits} = parent;
    Object.assign(child,{entryIdx:idx,entryKey:attackKey(entries[idx]),multiplier,dmgType,dmgMult,ignoreDef,hits});
    if (shots) {
      const [trap,shot] = groups;
      child.hits = trap.count;
      if (!trap.on || parent.enabled === false || parent.slashMode === "only") child.enabled = false;
      Object.assign(parent,parent.extraParts[0],{hits:shot.count,extraParts:[]});
      delete parent.hitGroups;
      if (shot.on) return;
    } else {
      const selfPct = parent.selfPct;
      Object.assign(parent,resolveEntryValues(command,parent.skillLevel),{selfPct,extraParts:[]});
      if (parent.enabled === false || parent.slashMode === "only") child.enabled = false;
    }
    if (parent.slashMode === "only") return;
    if (parent.solo) {
      child.solo = true;
      delete parent.solo;
      if (parent.slashMode === "add") child.soloWithOwner = true;
    }
    if (parent.slashMode === "add") parent.slashMode = "only";
    else parent.enabled = false;
  } else {
    Object.assign(parent,resolveEntryValues(command,parent.skillLevel),{ extraParts:[] });
    delete parent.hitGroups;
  }
}

export function addSummon(owner, rows, idx) {
  const parent = rows[idx];
  const unit = linkedUnit(owner,parent);
  if (!unit || isSummon(rows[idx + 1])) return;
  const child = makeDefaultRow(unit, skillIndex(owner, parent, unit));
  syncUnit(owner, parent, unit, child);
  const original = findEntry(owner,parent.entryIdx);
  const command = !original.ownerAttack && ownerCommands(owner).find(e => e.skill.id === original.skill?.id);
  if (command) splitAttack(owner,parent,unit,child,original,command);
  if (parent.stones?.length) {
    child.stones = parent.stones;
    parent.stones = [];
  }
  rows.splice(idx + 1, 0, child);
}

export function isSummonAttack(owner, entry) {
  return owner?.id === "char_003_kalts" && tokensFor(owner).length > 0 && (entry?.skillNum === "素質2" || entry?.skillNum === "モジュールX");
}

// 本人側の素質カード・検索からも、召喚物自身の攻撃方法と同じ状態に切り替える。
export function selectSummonAttack(owner, rows, idx, skillNum) {
  const unit = summonFor(owner);
  const index = unit?.fkEntries.findIndex(e => e.skillNum === skillNum);
  if (index == null || index < 0) return;
  addSummon(owner,rows,idx);
  const child = rows[idx+1];
  if (child.entryIdx === index) return;
  const entry = unit.fkEntries[index];
  child.entryIdx = index;
  child.entryKey = attackKey(entry);
  Object.assign(child,resolveEntryValues(entry,child.skillLevel));
}

// 素質2・Xの旧FK行は設定とHit数を子へ移す。親には育成と、本人の攻撃力を使う旧追撃だけ残す。
function migrateBurst(owner, original) {
  const unit = summonFor(owner);
  const parent = makeDefaultRow(owner, BASIC_ATTACK);
  for (const key of growth) parent[key] = original[key];
  parent.trust = original.trust;
  const index = unit.fkEntries.findIndex(e => e.skillNum === findEntry(owner, original.entryIdx).skillNum);
  const child = { ...original, opId: unit.id, entryIdx: index, entryKey: attackKey(unit.fkEntries[index]),
    dmgType:"true", trust:100 };
  delete child.linkedSkill;
  if (original.slashMode === "add" || original.slashMode === "only") {
    Object.assign(parent, original, { entryIdx: BASIC_ATTACK, entryKey: null, hits: 0, slashMode: "only" });
    child.slashMode = "off";
    delete child.slashDisabled;
    if (original.slashMode === "only") {
      child.enabled = false;
      delete child.solo;
    } else if (original.solo === true) {
      // 旧URLのSoloは素質と本人の斬撃を一緒に指定していた。解除後は別々に選べる。
      delete parent.solo;
      child.soloWithOwner = true;
    }
  } else parent.enabled = false;
  syncUnit(owner, parent, unit, child);
  return [parent, child];
}

// 旧来の手入力・意図的に子を外した編成は復元だけで新たなダメージを足さない。
export function restoreSummons(rows, opById) {
  const restored = [];
  let dropped = 0;
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const owner = opById.get(row.opId);
    if (owner.ownerId) {
      dropped++;
      continue;
    }
    if (isSummonAttack(owner, findEntry(owner, row.entryIdx))) {
      restored.push(...migrateBurst(owner, row));
      continue;
    }
    restored.push(row);
    if (tokensFor(owner).some(t => t.id === rows[i+1]?.opId)) {
      const child = rows[++i];
      // 保存したFK配列の添字は並び替わりうる。復元先のスキルIDから算出し直す。
      delete child.linkedSkill;
      syncUnit(owner,row,linkedUnit(owner,row,child.opId),child);
      restored.push(child);
    }
  }
  return { rows:restored, dropped };
}

// 検索からの追加・本人の入れ替え。戻り値は最初に編集する攻撃主体の位置。
export function replaceMember(rows, idx, owner, row) {
  const { start, end } = memberRange(rows, idx);
  const active = isSummon(rows[start + 1]) ? rows[start + 1] : rows[idx];
  if (active?.solo || rows[start]?.solo) row.solo = true;
  if (active?.enabled === false) row.enabled = false;
  else delete row.enabled;
  if (isSummonAttack(owner, findEntry(owner, row.entryIdx))) {
    rows.splice(start, end - start, ...migrateBurst(owner, row));
    return start + 1;
  }
  rows.splice(start, end - start, row);
  return addInitialSummon(owner,rows,start);
}

// スキルを直接検索したときも、通常攻撃から初めて指令を選んだときも同じ初期状態にする。
// 以降のスキル変更では既存カードのON/OFF・Soloを上書きしない。
export function addInitialSummon(owner,rows,start) {
  if (!tokensFor(owner).length || isSummon(rows[start+1])) return start;
  const row = rows[start];
  const entry = findEntry(owner,row.entryIdx);
  if (owner.id !== "char_003_kalts" && !entry?.ownerAttack) return start;
  addSummon(owner, rows, start);
  const child = rows[start + 1];
  const unit = linkedUnit(owner,row);
  const skill = entry.skill?.id;
  const childOnly = owner.id === "char_003_kalts" || (unit.trap && skill !== "skchr_rfrost_2") || skill === "skchr_otter_2";
  if (row.enabled === false) child.enabled = false;
  if (!child.hits && !unit.trap) return start;
  if (row.solo) {
    child.solo = true;
    delete row.solo;
  }
  if (childOnly) {
    if (row.slashMode === "add") row.slashMode = "only";
    else if (row.slashMode !== "only") row.enabled = false;
  }
  return start + 1;
}
