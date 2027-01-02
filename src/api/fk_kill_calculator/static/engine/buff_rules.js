// 全体バフの受け手側の条件と、発生元の状態を別々に扱う。
import { resolveTalentTableValue } from "./entry.js";
import { deploymentCost } from "./stats.js";
import { isSummon } from "./summons.js";

// 召喚物に直接付与できる個別バフだけを収録。オペレーター指定・治療条件などの
// 判定根拠は data/fk_kill_calc/SHARED_BUFFS.md。カードにも同じ成立条件を表示する。
const summonConditions = new Map([
  ["plasma", { label:"範囲内で抽選", note:"攻撃範囲内の味方から、この召喚物が選ばれた場合に適用します。" }],
  ["durian", { label:"15発を耐えた後", note:"この召喚物が対象に選ばれ、15発を耐えた場合に適用します。生存判定は含みません。" }],
  ["hoederer", { label:"後方1マス", note:"ヘドリーの真後ろ1マスにいる召喚物の物理ダメージに適用します（X Lv2以上）。" }],
]);

export function summonBuffCondition(id) {
  return summonConditions.get(id);
}

export function buffEligible(b, row, entry) {
  if (b.scope.type === "individual" && isSummon(row)) {
    // 罠は設置者を強化する。罠自身に付与できる個別バフはない。
    if (!entry?.tags?.includes("召喚物") || !summonBuffCondition(b.id)) return false;
  }
  if (b.rules?.onlyAllies && row.opId === b.source?.operatorId) return false;
  // S3の追加確定だけを単独表示する行には、同じ追撃を重ねない。
  if (b.id === "mlynar_s3" && entry?.skill?.id === "skchr_mlynar_3" && entry.variantLabel === "追加確定ダメージ") return false;
  const tags = b.scope.targetTags ?? b.rules?.recipientTags;
  return !tags?.length || tags.some((t) => t === "全員" || entry?.tags?.includes(t));
}

// 「離陸できる」だけでは飛行中とは限らない。離陸・降下を伴う技の初期値を設定し、
// その攻撃のタイミングが違う場合は各行の選択を優先する。
export function airborne(row, entry) {
  if (!entry?.tags?.includes("離陸可能")) return false;
  if (row.opId === "char_4165_ctrail" && row.elite !== 0) {
    const chosen = row.passiveSettings?.["talent1:attackScale"];
    if (chosen != null) return chosen === 1;
  }
  if (typeof row.receiving?.angelina_alter === "boolean") return row.receiving.angelina_alter;
  if (entry.skill?.id === "skchr_orchd2_2") return entry.variantLabel !== "着地時";
  if (row.opId === "char_1052_kalts2") return true;
  if (["char_4213_skybx", "char_4218_aigis", "char_1043_leizi2"].includes(row.opId)) return !entry.skill;
  return !!entry.skill;
}

// 「風雪の眼」の左側にいるかの初期値。実際の並びは配置時点の状況が優先。
export const WIND_EYE_COST = 19;

export function receivesBuff(b, row, entry, op) {
  if (b.id === "angelina_alter") return airborne(row, entry);
  if (["halo_arts", "silverash_alter"].includes(b.id) && row.opId === b.source.operatorId) return true;
  if (b.rules?.recipient && typeof row.receiving?.[b.id] === "boolean") return row.receiving[b.id];
  if (b.id === "silverash_alter") {
    const cost = deploymentCost(op, row);
    return cost != null && cost <= WIND_EYE_COST;
  }
  return b.id !== "yukari_s2";
}

export function buffStackLimit(b, levels) {
  if (!b.rules?.stackLimit) return 0;
  return resolveTalentTableValue(b.rules.stackLimit, { ...b.source.defaults, ...levels });
}

export function buffModuleBonus(b, levels) {
  const extra = b.rules?.moduleBonus;
  if (!extra || levels.elite < 2 || extra.module !== levels.moduleId) return 0;
  return extra.values[levels.moduleLevel - 1] ?? 0;
}

export function buffStackCount(b, levels) {
  const count = levels.linkedKills ?? levels.stacks ?? 0;
  return Math.max(0, Math.min(count, buffStackLimit(b, levels)));
}

export function buffSecondary(b, levels) {
  if (!b.rules?.secondary) return 0;
  return resolveTalentTableValue(b.rules.secondary, { ...b.source.defaults, ...levels });
}

export function buffBase(b, levels, primary) {
  const rules = b.rules;
  if (!rules) return primary;
  if (rules.stacks) {
    // Seedの単精度誤差（ウルピアヌスの22.799999等）を積み重ねない。
    if (rules.effect === "atkFlat") primary = Math.round(primary * 10000) / 10000;
    primary *= buffStackCount(b, levels);
  }
  if (rules.secondary && b.toggle && levels.toggleOn) primary += buffSecondary(b, levels);
  const bonus = buffModuleBonus(b, levels);
  if (bonus) {
    if (b.id === "shu" && levels.baseOff) primary = 0;
    primary += bonus * Math.min(rules.moduleBonus.limit, Math.max(0, levels.bonusCount || 0));
  }
  return primary;
}

// 攻撃力加算と別に処理する効果。術・物理の倍率や貫通は付与斬撃に継承させない。
export function sharedEffects() {
  return {
    atkFlat: 0, attackScale: 1, physicalScale: 1, damageScale: 1, vigor: 0,
    defIgnorePct: 0, defIgnoreFlat: 0, resIgnorePct: 0, resIgnoreFlat: 0, additional: [], artsAmp: 0,
    enemyVulnerable: 1, enemyArtsWeak: 1, enemyPhysicalWeak: 1, enemyElementalWeak: 1,
    enemyArtsTaken: 1, enemyPhysicalTaken: 1,
  };
}

export function addSharedEffect(effects, b, value, levels) {
  const stat = b.rules?.effect;
  if (!stat) return false;
  if (!value) return true;
  switch (stat) {
    case "artsAmp": effects.artsAmp = Math.max(effects.artsAmp, value); break;
    case "enemyArtsElementalWeak":
      effects.enemyArtsWeak = Math.max(effects.enemyArtsWeak, value);
      effects.enemyElementalWeak = Math.max(effects.enemyElementalWeak, value);
      break;
    case "enemyVulnerable":
    case "enemyArtsWeak":
    case "enemyPhysicalWeak":
    case "enemyElementalWeak": effects[stat] = Math.max(effects[stat], value); break;
    case "enemyPhysicalTaken":
    case "enemyArtsTaken": effects[stat] *= value; break;
    case "vigor": effects.vigor = Math.max(effects.vigor, value); break;
    case "attackScale":
    case "damageScale":
    case "physicalScale": effects[stat] *= value; break;
    case "defIgnoreFlat":
    case "resIgnoreFlat":
    case "atkFlat": effects[stat] += value; break;
    case "penetration":
      effects.defIgnorePct += value;
      effects.resIgnorePct += buffSecondary(b, levels) * buffStackCount(b, levels);
      break;
    case "extraArts":
    case "extraTrue":
      effects.additional.push({ label: b.name, stat, value, operatorId: b.source.operatorId, levels });
      break;
  }
  return true;
}
