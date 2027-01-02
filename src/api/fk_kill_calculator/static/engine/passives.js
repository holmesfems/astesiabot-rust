// 特性・素質の候補選択と条件。画面・計算・保存データの検証で同じキーを使う。
import { BASIC_ATTACK, findEntry, valueAtLevel } from "./entry.js";
import { effectiveElite, effectiveModuleId, maxEliteFor, maxLevelForElite } from "./stats.js";
import { airborne } from "./buff_rules.js";
import { targetCondition } from "./enemy.js";
import { resolveStoneBoardValues, STONE_BOARD_SIZE } from "./stone_board.js";

// FK表で単独の攻撃として掲載されている素質。発動自体が選択されているため
// 同じ効果を通常攻撃に追加するスイッチとは別扱いにする。
const SINGLE = {
  char_003_kalts: { 素質2: "once", モジュールX: "once" },
  token_10002_kalts_mon3tr: { 素質2: "once", モジュールX: "once" },
  char_1014_nearl2: { 素質1: "deploy", モジュールY: "deploy" },
  char_1023_ghost2: { 素質1: "tick" },
  char_1035_wisdel: { 素質1: "once" },
  char_1043_leizi2: { 素質1: "once", 素質2: "once" },
  char_376_therex: { 素質1: "deploy" },
  char_4016_kazema: { 素質1: "once" },
  char_4046_ebnhlz: { 素質2: "extraArts", モジュールY: "splash" },
  char_4080_lin: { 素質1: "once" },
};

const EXCLUSIVE = [
  ["vigor", "vigorHigh"], ["ally", "abyssal"], ["cold", "freeze"], ["tick", "tickHigh"],
  ["extraArts", "both"], ["extraHit", "defIgnorePct"],
  ["typewriter", "typewriterNear"],
];

// 説明文だけで条件や数値を特定できない場合、解放中の特性・素質ごとに1項目を補う。
// 値は入力単位で保存。共有URLから任意の内部フィールドを指定できないよう限定する。
const CUSTOM_LIMITS = {
  atkPct: [0, 10000], atkFlat: [0, 100000], attackScale: [0, 10000], damageScale: [0, 10000],
  defIgnoreFlat: [0, 100000], defIgnorePct: [0, 100], resIgnoreFlat: [0, 100], resIgnorePct: [0, 100],
  floor: [0, 100], extraHit: [0, 100], extraPhysical: [0, 10000], extraArts: [0, 10000],
  extraTrue: [0, 10000], extraElemental: [0, 10000], flatArts: [0, 100000], flatTrue: [0, 100000],
};

export function cleanPassiveCustom(op, raw) {
  const valid = {};
  for (const { id } of op.passives ?? []) {
    const item = raw?.[id];
    if (!item || typeof item.stat !== "string" || !Object.hasOwn(CUSTOM_LIMITS, item.stat)) continue;
    const [min, max] = CUSTOM_LIMITS[item.stat];
    if (!Number.isFinite(item.value) || item.value <= min || item.value > max) continue;
    if (item.stat === "extraHit" && !Number.isInteger(item.value)) continue;
    valid[id] = { stat: item.stat, value: item.value };
  }
  return valid;
}

function customEffect(item) {
  const { stat, value } = item;
  const fixed = ["atkFlat", "defIgnoreFlat", "resIgnoreFlat", "flatArts", "flatTrue", "extraHit"].includes(stat);
  return { stat, value: fixed ? value : value / 100, key: "custom", condition: "手動補正" };
}

function clampCount(value, limit) {
  return Number.isInteger(value) ? Math.max(0, Math.min(limit, value)) : 0;
}

// モジュールを外したり昇進を下げても、再装備で設定を復元できるよう全候補で検証する。
export function normalizePassiveSettings(op, settings) {
  if (!settings || typeof settings !== "object") return {};
  const valid = new Map();
  if (op.ownerId === "char_2027_wang") valid.set("talent2:stoneLine", STONE_BOARD_SIZE);
  for (const group of op.passives ?? []) {
    valid.set(group.id + ":custom", 1);
    for (const choice of group.choices) {
      for (const effect of choice.effects) {
        if (effect.stat === "global" || targetCondition(effect.target) != null) continue;
        const key = group.id + ":" + (effect.key ?? effect.stat);
        valid.set(key, Math.max(valid.get(key) ?? 0, effect.limit ?? 1));
        if (["crit", "front"].includes(effect.gate)) valid.set(group.id + ":guaranteed", 1);
        if (effect.key === "wait" && op.id === "char_4064_mlynar") valid.set("trait:kills", 20);
        if (effect.stat === "drone") {
          const leader = op.id === "char_1038_whitw2";
          valid.set("trait:units", leader ? 5 : 4);
          if (leader) valid.set(key, Math.max(valid.get(key), effect.limit + 1));
        }
        if (effect.key === "aftershock" && op.id === "char_391_rosmon") valid.set(key, 3);
        if (effect.stat === "charge" && op.id === "char_4226_veen") valid.set(key, 9);
      }
    }
  }
  const clean = {};
  for (const [key, limit] of valid) {
    if (Object.hasOwn(settings, key) && Number.isInteger(settings[key])) clean[key] = clampCount(settings[key], limit);
    const previous = settings[key + ".count"];
    if (limit > 1 && !clean[key] && Number.isInteger(previous) && previous > 0) {
      clean[key + ".count"] = clampCount(previous, limit);
    }
  }
  return clean;
}

export function selectPassive(group, op, row) {
  const elite = effectiveElite(op, row);
  const level = row.level ?? maxLevelForElite(op, elite);
  const moduleId = effectiveModuleId(op, row);
  // カタログ順は通常候補 → モジュール段階 → 潜在。後ろから有効な1つだけ採用。
  return group.choices.findLast((c) =>
    (elite > c.phase || (elite === c.phase && level >= c.level)) &&
    (row.potential ?? 5) >= c.potential &&
    (!c.moduleId || (moduleId === c.moduleId && row.moduleLv >= c.moduleLv))
  );
}

// 素質ごとに説明または効果が切り替わる境目を求める。潜在そのものは行と同じ0始まり。
// 同じ説明・効果の繰り返しは除外する。碁石のように計算を別で行う素質も説明から判別できる。
function differs(a, b) {
  return a !== b && (a?.name !== b?.name || a?.description !== b?.description ||
    JSON.stringify(a?.effects) !== JSON.stringify(b?.effects));
}

export function passiveGrowth(op, row, groupId) {
  const group = op.passives?.find(g => g.id === groupId);
  const potentialRanks = [];
  const modules = [];
  if (!group || !selectPassive(group, op, row)) return { potentialRanks, modules };
  if (group.choices.some(c => c.potential > 0)) {
    let previous = selectPassive(group, op, { ...row, potential: 0 });
    for (let potential = 1; potential <= 5; potential++) {
      const current = selectPassive(group, op, { ...row, potential });
      if (differs(previous, current)) potentialRanks.push(potential);
      previous = current;
    }
  }
  // 未解放のモジュールでも装備条件と変化するLvは示す。実際の育成は変えない。
  const elite = maxEliteFor(op);
  const trained = { elite, level: maxLevelForElite(op, elite), potential: row.potential };
  for (const mod of op.modules ?? []) {
    if (!group.choices.some(c => c.moduleId === mod.id)) continue;
    const levels = [];
    let previous = selectPassive(group, op, trained);
    for (let moduleLv = 1; moduleLv <= 3; moduleLv++) {
      const current = selectPassive(group, op, { ...trained, moduleId: mod.id, moduleLv });
      if (differs(previous, current)) levels.push(moduleLv);
      previous = current;
    }
    if (levels.length) modules.push({ id: mod.id, typeName: mod.typeName, levels });
  }
  return { potentialRanks, modules };
}

function applies(e, entry, row) {
  const basic = row.entryIdx === BASIC_ATTACK;
  const skill = !!entry?.skill;
  switch (e.gate) {
    case "normal": return basic;
    case "skill": return skill;
    case "s1": return skill && entry.skillNum === "1";
    case "s2": return skill && entry.skillNum === "2";
    case "exceptS2": return !skill || entry.skillNum !== "2";
    case "noSpecial": return !entry?.special;
    case "direct": return !["余震", "追加確定ダメージ"].includes(entry?.variantLabel) && (basic || skill);
    case "ranged": return !/遠距離攻撃時の攻撃力低下が無効|近接攻撃と見なす/.test(entry?.skill?.description);
    default: return true;
  }
}

// 既に派生行で扱う余震、特性が常時有効になるスキル、スキルLv別の素質強化など。
function forAttack(effect, op, entry, row) {
  if (!applies(effect, entry, row)) return null;
  // 撃破時とHP低下時は通常の一撃に混ぜない。旧FKの単独行も引き続き計算できる。
  if ((op.ownerId ?? op.id) === "char_003_kalts" && effect.key === "once" && !SINGLE[op.id]?.[entry?.skillNum]) return null;
  const e = { ...effect };
  const id = entry?.skill?.id;
  const factor = valueAtLevel(entry?.skill?.passiveScaleByLevel, row.skillLevel);
  // 持続ダメージの1回分には通常攻撃に付くユニットや追加攻撃を乗せない。
  if (entry?.skill?.scope === "tick" &&
      (["drone", "droneUnit", "droneCap", "charge", "chargeScale", "extraHit", "followup"].includes(e.stat) ||
        e.key === "aftershock")) return null;
  if (e.key === "aftershock") {
    if (id === "skchr_wisdel_1") return null;
    if (id === "skchr_rosmon_2") e.limit += 2;
  }
  if (e.gate === "ranged" && id === "skchr_svrash_3") return null;
  if (e.stat === "jump" && id === "skchr_leizi_2") return null;
  if (e.stat === "charge" && op.id === "char_4226_veen") e.limit = 9;
  if ((e.gate === "front" && ["skchr_chen2_1", "skchr_chen2_3", "skchr_excu_1"].includes(id)) ||
      (e.gate === "crit" && ["skchr_blkkgt_2", "skchr_blkkgt_3", "skchr_shwaz_3"].includes(id))) {
    e.condition = "";
    e.key = "guaranteed";
  }
  if (e.stat === "atkPct" && op.id === "char_1013_chen2" && id && e.base != null) {
    e.condition = "";
    delete e.base;
  }
  if (factor) {
    if ((e.stat === "extraArts" && ["skchr_yato2_2", "skchr_mizuki_1", "skchr_titi_2", "skchr_qiubai_3"].includes(id)) ||
        (e.stat === "chargeScale" && id === "skchr_ebnhlz_3") ||
        (e.stat === "attackScale" && id === "skchr_blitz_2") ||
        (e.stat === "extraPhysical" && id === "skchr_headb2_3")) e.value *= factor;
    if (e.stat === "vulnerable") e.value = 1 + (e.value - 1) * factor;
    if (e.stat === "extraElemental" && id === "skchr_nymph_2") e.value = factor;
    if (e.key === "wait" && id === "skchr_mlynar_3") {
      const kills = clampCount(row.passiveSettings?.["trait:kills"], 20);
      e.value *= Math.max(0, factor - kills * 0.1);
    }
  }
  return e;
}

function controlFor(effect, group, row, linkedIds, standalone, enemy) {
  const key = effect.key ?? effect.stat;
  const id = group.id + ":" + key;
  const linked = effect.stat === "global" ? key : null;
  const limit = effect.limit ?? 1;
  const initial = standalone || !effect.condition || effect.defaultOn || key === "custom" || key === "units" ? 1 : 0;
  const target = targetCondition(effect.target, enemy);
  const value = target != null ? Number(target) : linked ? Number(linkedIds.includes(linked)) :
    standalone ? 1 : row.passiveSettings?.[id] ?? initial;
  const minimum = effect.minimum ?? 1;
  const n = clampCount(value,limit);
  const count = n ? Math.max(minimum,n) : 0;
  return { id, key, linked, initial, count, limit, minimum, standalone, target: effect.target, condition: effect.condition, effects: [] };
}

export function passiveGroups(op, row, globalBuffIds = [], enemy) {
  if (!op.passives?.length) return [];
  const entry = findEntry(op, row.entryIdx);
  const single = SINGLE[op.id]?.[entry?.skillNum];
  const leader = op.id === "char_1038_whitw2" && op.passives.find((g) => g.id === "talent1");
  const droneBonus = leader && selectPassive(leader, op, row)?.effects;
  return (op.passives ?? []).map((g) => {
    const choice = selectPassive(g, op, row);
    const group = { id: g.id, choice, unlock: g.choices[0], controls: [] };
    if (!choice) return group;
    const trapOwner = entry?.ownerAttack && op.summons?.[0].trap && g.id === "trait";
    const effects = trapOwner ? [] : choice.effects.map((effect) => forAttack(effect, op, entry, row)).filter(Boolean);
    if (entry?.stoneLine && g.id === "talent2") {
      const {damagePerStack, resPenPerStack, maxStacks} = resolveStoneBoardValues(op,entry,row);
      if (maxStacks >= 2) {
        // 自分を含む直線は2個以上で成立。S3の盤面計算とは排他。
        const line = { key:"stoneLine", condition:"起動時の直線上の碁石数", minimum:2, limit:maxStacks };
        effects.push({ ...line, stat:"damageScale", value:damagePerStack },
          { ...line, stat:"resIgnoreFlat", value:resPenPerStack });
      }
    }
    if (op.id === "char_4165_ctrail" && g.id === "talent1") {
      for (const e of effects) if (e.stat === "attackScale") {
        e.defaultOn = airborne({ ...row, passiveSettings: null }, entry);
      }
    }
    const bonus = effects.find((e) => e.key === "criticalBonus");
    if (bonus) {
      const critical = effects.find((e) => e.stat === "attackScale" && !e.key);
      if (critical) critical.value += bonus.value * clampCount(row.passiveSettings?.[g.id + ":criticalBonus"], bonus.limit);
    }
    if (row.passiveCustom?.[g.id] && !single && !entry?.stoneBoard) {
      effects.push(customEffect(row.passiveCustom[g.id]));
    }
    if (entry?.skill?.id === "skchr_mlynar_3" && effects.some((e) => e.key === "wait")) {
      effects.push({ key: "kills", stat: "kills", value: 0.1, limit: 20, condition: "発動後の撃破数" });
    }
    const drone = effects.find((e) => e.stat === "drone");
    if (drone) {
      const bonus = entry?.skill?.id === "skchr_whitw2_1" ? 1 : valueAtLevel(entry?.skill?.passiveScaleByLevel, row.skillLevel);
      // 荒蕪ラップランドの素質は上限を増やす。命中数自体は指定値のままにする。
      let maxUnits = 1 + bonus;
      for (const effect of droneBonus || []) {
        if (row.passiveSettings?.["talent1:" + effect.stat] !== 1) continue;
        if (effect.stat === "droneUnit") maxUnits += effect.value;
        if (effect.stat === "droneCap") {
          drone.cap += effect.value;
          drone.limit = Math.ceil((drone.cap - drone.base) / drone.value);
        }
      }
      effects.unshift({ key: "units", stat: "units", value: 1, limit: maxUnits, condition: "浮遊ユニットの命中数" });
    }
    const controls = new Map();
    for (const effect of effects) {
      const key = effect.key ?? effect.stat;
      const moduleAttack = entry?.skillNum?.startsWith("モジュール") && choice.moduleLv >= 2 &&
        op.modules.some((m) => m.id === choice.moduleId && entry.skillNum === "モジュール" + m.typeName);
      const standalone = single === key && (entry.skillNum === "素質" + g.id.slice(6) || moduleAttack);
      if (single && !standalone && !["atkPct", "atkFlat", "global"].includes(effect.stat)) continue;
      if (!controls.has(key)) controls.set(key, controlFor(effect, group, row, globalBuffIds, standalone, enemy));
      controls.get(key).effects.push(effect);
    }
    for (const keys of EXCLUSIVE) {
      const pair = keys.map((key) => controls.get(key)).filter(Boolean);
      if (pair.length < 2) continue;
      for (const control of pair) control.excludes = pair.filter((other) => other !== control).map((other) => other.id);
      if (pair.every((c) => c.count)) pair[0].count = 0;
    }
    group.controls = [...controls.values()];
    return group;
  });
}

export function setPassiveCount(op, row, id, count) {
  const control = passiveGroups(op, row).flatMap((g) => g.controls).find((c) => c.id === id);
  if (!control || control.linked || control.standalone || targetCondition(control.target) != null) return;
  row.passiveSettings ??= {};
  const settings = row.passiveSettings;
  // 複数重複したまま一時的にOFFにしたら、次のONで同じ個数を復元する。
  const stored = id + ".count";
  const requested = count === true ? settings[stored] ?? control.minimum : Number(count);
  const next = clampCount(requested, control.limit);
  if (!next && control.count > 1) settings[stored] = control.count;
  if (next) delete settings[stored];
  if (next === control.initial) delete settings[id];
  else settings[id] = next;
  if (next) for (const other of control.excludes ?? []) {
    delete settings[other];
    delete settings[other + ".count"];
  }
}

const EXTRA_TYPES = {
  extraPhysical: "physical", extraArts: "arts", extraTrue: "true", extraElemental: "elemental",
  flatArts: "arts", flatTrue: "true", flatElemental: "elemental", artsFromDef: "arts", followup: "physical",
};

// モジュールYなどは最後の段階だけ上昇幅が小さい。UIと計算で同じ上限を使う。
export function droneScale(effect, count) {
  return Math.min(effect.cap ?? Infinity, effect.base + effect.value * count);
}

export function aggregatePassives(op, row, globalBuffIds, enemy) {
  const groups = passiveGroups(op, row, globalBuffIds, enemy);
  const single = op.passives?.length && SINGLE[op.id]?.[findEntry(op, row.entryIdx)?.skillNum];
  const p = {
    groups, extras: [], standalone: !!single, units: 0,
    droneOnly: op.passives?.length && findEntry(op, row.entryIdx)?.skill?.id === "skchr_gdglow_3",
    atkFlat: 0, atkPct: 0, vigor: 0, attackScale: 1, damageScale: 1,
    physicalScale: 1, artsScale: 1, artsAmp: 0, vulnerable: 1, floor: 0.05, extraHit: 0, charge: 0, chargeScale: 1,
    defIgnoreFlat: 0, defIgnorePct: 0, defDownPct: 0, defDownFlat: 0,
    resIgnoreFlat: 0, resIgnorePct: 0, resDownFlat: 0, resDownPct: 0, artsTakenFlat: 0,
  };
  for (const g of groups) for (const c of g.controls) for (const effect of c.effects) {
    const { stat, base, value } = effect;
    const n = c.count;
    if (stat === "global" || stat === "kills" || c.key === "criticalBonus" || (!n && base == null)) continue;
    const amount = n ? value : base;
    if (c.key === "artsAmp") {
      p.artsAmp = Math.max(p.artsAmp, amount * n);
    } else if (stat === "atkPct" && ["vigor", "vigorHigh"].includes(c.key)) {
      p.vigor = Math.max(p.vigor, amount);
    } else if (stat === "artsFromDef" && base != null) {
      p.extras.push({ label: g.choice.name, stat, key: c.key, dmgType: "arts", value: base + value * n, count: 1 });
    } else if (EXTRA_TYPES[stat]) {
      p.extras.push({
        label: g.choice.name, stat, key: c.key, dmgType: EXTRA_TYPES[stat], value: amount, count: n || 1,
        standalone: c.standalone,
      });
    } else if (stat === "drone") {
      if (p.units) p.extras.push({ label: "浮遊ユニット", stat, key: "drone", dmgType: "arts", value: droneScale(effect, n), count: p.units });
    } else if (stat === "jump") {
      p.damageScale *= value ** n;
    } else if (stat === "vulnerable" || stat === "floor") {
      p[stat] = Math.max(p[stat], amount);
    } else if (stat.endsWith("Scale")) {
      p[stat] *= effect.limit ? 1 + n * value : amount;
    } else if (Object.hasOwn(p, stat)) {
      p[stat] += amount * (n || 1);
    }
  }
  p.atkPct += p.vigor;
  return p;
}
