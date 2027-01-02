// フレームキル計算機 — 1行と全体のダメージ計算。

import { activeRows, computeBuffBreakdown } from "./buffs.js";
import {
  attackEntries,
  expandRowParts,
  findEntry,
  findOperator,
  makeDefaultRow,
  resolveSpecialAddPct,
  resolveSpecialMultiplierFactor,
  valueAtLevel,
} from "./entry.js";
import { computeInspireForRow, computeInspireSource, defaultInspireSourceCfg } from "./inspire.js";
import { aggregatePassives } from "./passives.js";
import { hitGroups } from "./hit_groups.js";
import { isSummon } from "./summons.js";
import { reducedRes, resolveAtk, resolveDefEff, resolveResEff } from "./stats.js";
import { resolveEnemy, targetAttack } from "./enemy.js";
import { expandStoneBoardParts } from "./stone_board.js";

/**
 * 1行分のダメージを計算する。`inspireFlat`は鼓舞合計(flat種バフのΣ)を足すための
 * 差し込み口、`extraPct`は個別/条件付きバフ(pct種)+特殊強化(加算系)のΣ差し込み口、
 * `multiplierFactor`は特殊強化(乗算系)の係数差し込み口
 * (既定値は inspireFlat=0/extraPct=0/multiplierFactor=1で、バフ無しの計算になる)。
 * @returns {{atk:number, pct:number, attack:number, final:number, defEff:number, resEff:number,
 *            perHit:number, atFloor:boolean, rowDamage:number}}
 */
export function computeRowDamage(op, row, enemy, inspireFlat = 0, extraPct = 0, multiplierFactor = 1, passive) {
  // 1行だけを直接試算する場合も編成全体と同じ敵条件を通す。
  if (!passive) {
    enemy = resolveEnemy({ operators: [op] }, [row], enemy);
    passive = aggregatePassives(op, row, [], enemy);
    const condition = targetAttack(findEntry(op, row.entryIdx), row, enemy);
    if (condition) row = { ...row, multiplier:condition.multiplier, hits:condition.inactive ? 0 : row.hits };
  }
  const atk = passive.ownerAttack ?? resolveAtk(op, row);
  const pct = passive.ownerAttack != null ? 0 : row.selfPct + row.buffPct + extraPct + passive.atkPct;
  const buffFlat = (Number.isFinite(row.buffFlat) ? row.buffFlat : 0) + passive.atkFlat;
  const attack = passive.ownerAttack ?? ((atk + buffFlat) * (1 + pct) + inspireFlat);
  const hits = row.hits * (1 + passive.extraHit);
  const multiplier = row.multiplier * multiplierFactor * passive.attackScale;
  return { atk, pct, attack, multiplier, ...resolveDamage(attack * multiplier, { ...row, hits }, enemy, passive) };
}

function resolveDamage(final, row, enemy, passive = null) {
  const defEff = passive
    ? Math.max(0, (resolveDefEff(enemy, 0) * (1 - passive.defDownPct) - passive.defDownFlat) *
        (1 - Math.min(1, passive.defIgnorePct)) - passive.defIgnoreFlat - row.ignoreDef)
    : resolveDefEff(enemy, row.ignoreDef);
  const resEff = passive
    ? Math.min(100, Math.max(0, (reducedRes(enemy) - passive.resDownFlat) * (1 - passive.resDownPct) *
        (1 - Math.min(1, passive.resIgnorePct)) - passive.resIgnoreFlat))
    : resolveResEff(enemy);

  let perHit, atFloor;
  const floorRate = passive?.floor ?? 0.05;
  const floor = final * floorRate;
  if (row.dmgType === "physical") {
    const reduced = final - defEff;
    atFloor = reduced <= floor;
    perHit = Math.max(reduced, floor);
  } else if (row.dmgType === "arts") {
    const reduced = final * (1 - resEff / 100);
    atFloor = reduced <= floor;
    perHit = Math.max(reduced, floor);
  } else {
    // 確定・元素ダメージは防御力と術耐性の軽減なし。元素脆弱は下で適用。
    perHit = final;
    atFloor = false;
  }

  const typeScale = row.dmgType === "physical" ? passive?.physicalScale :
    row.dmgType === "arts" ? (passive?.artsScale ?? 1) * (1 + (passive?.artsAmp ?? 0)) :
    row.dmgType === "elemental" ? passive?.elementalScale : 1;
  const vuln = Math.max(1 + enemy.vulnPct, passive?.vulnerable ?? 1);
  const damageFactor = row.dmgMult * (passive?.damageScale ?? 1) * (typeScale ?? 1) * vuln;
  const artsTaken = row.dmgType === "arts" ? passive?.artsTakenFlat ?? 0 : 0;
  const rowDamage = (perHit + artsTaken) * damageFactor * row.hits;
  return { final, defEff, resEff, perHit, atFloor, floorRate, artsTaken, damageFactor, hits: row.hits, rowDamage };
}

// 独立した攻撃は1つずつ軽減する。混合攻撃の成分数だけ素質を重ねない。
function passiveParts(parts, row, enemy, p, attackHits = parts[0].hits) {
  const head = parts[0];
  const own = p.standalone || p.droneOnly ? [] : parts;
  if (p.charge && attackHits > 0) {
    const multiplier = head.multiplier * p.chargeScale;
    own.push({
      ...head, group: undefined, label: "チャージ攻撃", multiplier,
      ...resolveDamage(head.attack * multiplier, { ...row, hits: attackHits * p.charge }, enemy, p),
    });
  }
  for (const extra of p.extras) {
    const { label, stat, key, dmgType, value, count, standalone, referenceAtk } = extra;
    const once = ["tick", "tickHigh", "deploy", "counter", "once"].includes(key);
    const hits = standalone ? row.hits : once ? count : attackHits * count;
    if (attackHits <= 0 && !(once && !standalone)) continue;
    const source = stat === "artsFromDef" ? resolveDefEff(enemy, 0) : referenceAtk ?? head.attack;
    const fixed = stat.startsWith("flat");
    const followup = stat === "followup";
    const multiplier = followup ? head.multiplier : value * (standalone || stat === "drone" ? row.multiplier : 1);
    const final = fixed ? multiplier : source * multiplier;
    own.push({
      atk: head.atk, attack: head.attack, pct: head.pct, dmgType, label, multiplier, fixed, referenceAtk,
      sourceDef: stat === "artsFromDef" ? source : null,
      ...resolveDamage(final, {
        ...row, dmgType, hits, dmgMult: standalone || followup || stat === "drone" ? row.dmgMult : 1,
        ignoreDef: row.ignoreDef + (followup ? value : 0),
      }, enemy, p),
    });
  }
  // 解放前の単独素質行は本体攻撃にフォールバックしない。
  if (!own.length) {
    const inactive = p.droneOnly ? "浮遊ユニット命中なし" : "素質未解放（昇進・モジュールの種類と段階を確認）";
    own.push({ ...head, inactive, hits: 0, final: 0, perHit: 0, rowDamage: 0 });
  }
  return own;
}

// 味方から得た効果は自分の素質と同じ段階で使う。勇猛だけは最大値を取る。
function withSharedPassives(op, row, ids, shared, enemy) {
  const p = aggregatePassives(op, row, ids, enemy);
  p.atkPct += Math.max(0, shared.vigor - p.vigor);
  p.artsAmp = Math.max(p.artsAmp, shared.artsAmp);
  p.vulnerable = Math.max(p.vulnerable, shared.enemyVulnerable);
  p.artsScale *= shared.enemyArtsWeak * shared.enemyArtsTaken;
  p.physicalScale *= shared.enemyPhysicalWeak * shared.enemyPhysicalTaken;
  p.elementalScale = shared.enemyElementalWeak;
  for (const stat of ["atkFlat", "defIgnorePct", "defIgnoreFlat", "resIgnorePct", "resIgnoreFlat"]) p[stat] += shared[stat];
  for (const stat of ["attackScale", "damageScale", "physicalScale"]) p[stat] *= shared[stat];
  return p;
}

// 他者の攻撃に付く追加ダメージは発生元の攻撃力を参照する。追加攻撃まで再帰計算しない。
function allyAttack(effect, catalog, rows, enemy, ids, states, levels) {
  const op = findOperator(catalog, effect.operatorId);
  const match = (r) => r.opId === effect.operatorId &&
    (effect.stat !== "extraTrue" || findEntry(op, r.entryIdx)?.skillNum === "3");
  let row = effect.levels.referenceRow ?? rows.find(match);
  if (!row && op && effect.stat === "extraTrue") {
    const idx = attackEntries(op).findIndex((e) => e.skillNum === "3");
    if (idx >= 0) row = makeDefaultRow(op, idx);
  }
  if (row) {
    const entry = findEntry(op, row.entryIdx);
    const b = computeBuffBreakdown(row, entry, catalog, ids, levels, enemy);
    const inspire = computeInspireForRow(catalog, row, states, ids, levels);
    return computeRowDamage(op, row, enemy, b.extraFlat + (inspire?.amount ?? 0),
      b.extraPct + resolveSpecialAddPct(op, entry, row), 1, withSharedPassives(op, row, ids, b.shared, enemy)).attack;
  }
  const source = catalog.inspireSources?.find((s) => s.operatorId === effect.operatorId);
  if (!source) return 0;
  const cfg = defaultInspireSourceCfg(source);
  if (states[source.id]?.on) Object.assign(cfg, states[source.id]);
  else {
    const { elite, potential, moduleId, moduleLevel } = effect.levels;
    cfg.elite = elite ?? cfg.elite;
    cfg.potential = potential ?? cfg.potential;
    cfg.moduleId = moduleId ?? null;
    cfg.moduleLv = moduleLevel ?? cfg.moduleLv;
  }
  return computeInspireSource(source, cfg, catalog, ids, levels).attack;
}

// 付与斬撃は配置された側の攻撃力を参照する。本人の倍率・防御無視・Hit数は持ち込まない。
// 同フレームの攻撃力上昇は未反映。自動値と異なる時は各撃の直前の攻撃力で置き換える。
export function computeSlashes(catalog, row, enemy, attack, shared) {
  if (isSummon(row) || (row.slashMode !== "add" && row.slashMode !== "only")) return [];
  const level = valueAtLevel(catalog.silverashSlash, row.slashLevel ?? 10);
  if (!level) return [];
  const count = Math.min(row.slashCount ?? 1, level.maxStacks);
  // 敵の状態は付与斬撃にも共通。受け手の攻撃倍率・防御無視は引き継がない。
  const target = { ...enemy, vulnPct: Math.max(enemy.vulnPct, shared.enemyVulnerable - 1) };
  const slash = { dmgType: "physical", dmgMult: shared.enemyPhysicalWeak * shared.enemyPhysicalTaken, hits: 1, ignoreDef: 0 };
  return [33, 48].slice(0, count).map((frame, i) => {
    const override = i === 0 ? row.slashAtk1 : row.slashAtk2;
    const refAtk = override ?? attack;
    return {
      frame, refAtk, manual: override != null, multiplier: level.multiplier,
      ...resolveDamage(refAtk * level.multiplier, slash, target),
    };
  });
}

/**
 * 全行の合計ダメージと撃破可否。opId解決に失敗した行(カタログとズレた古いURL等)は
 * `results`に`null`を置き、合計には含めない。呼び出し側は事前に`dropStaleRows`で
 * 弾いておくのが基本だが、ここでも二重に安全策を取る。
 * `globalBuffIds`(省略時は`[]`)は条件付きバフの判定に使う。
 * `inspireSourceStates`(省略時は`{}`)は`state.inspire.sources`
 * (id→設定)をそのまま渡す想定で、`computeInspireForRow`が各行の鼓舞(最大1件)を決める。
 * `globalBuffLevels`(省略時は`{}`)は`state.globalBuffLevels`
 * (buffId→昇進/潜在/モジュール/スキルLv/トグルの選択)をそのまま渡す想定で、
 * `source`付き条件付きバフの値解決(`resolveConditionalValue`)に使う。
 * 混合スキル: `results[i]`はパーツ0(=`entry.parts`が無い通常行はその行自身)の
 * 値を従来通りトップレベルに持ちつつ、`parts`(各パーツの`computeRowDamage`結果+`dmgType`)
 * と、本人の攻撃と付与斬撃の合計である`rowDamage`を追加で持つ。
 * 斬撃のみの場合は`parts`が空で`ownDamage`は0。斬撃は`slashes`に1撃ずつ格納する。
 * @returns {{results:(Array<null|{row:RowState, op:object, excluded:boolean, breakdown:object, inspireApplied:object,
 *            parts:Array<{dmgType:string}&ReturnType<typeof computeRowDamage>>, ownDamage:number,
 *            slashes:ReturnType<typeof computeSlashes>, slashDamage:number}&ReturnType<typeof computeRowDamage>>),
 *            total:number, killed:boolean}}
 */
export function computeTotal(catalog, rows, rawEnemy, globalBuffIds = [], inspireSourceStates = {}, globalBuffLevels = {}) {
  const active = activeRows(rows);
  const enemy = resolveEnemy(catalog, active, rawEnemy);
  // OFFの本人も先に計算する。親が重複しても直前の行だけを参照する。
  function calculate(row, previous) {
    const op = findOperator(catalog, row.opId);
    if (!op) return null;
    const entry = findEntry(op, row.entryIdx);
    const owner = op.ownerId && previous?.op.id === op.ownerId ? previous : null;
    const reference = entry?.referenceOwner === true;
    const breakdown = reference && owner ? owner.breakdown :
      computeBuffBreakdown(row, entry, catalog, globalBuffIds, globalBuffLevels, enemy);
    const specialAddPct = resolveSpecialAddPct(op, entry, row);
    const specialMulFactor = resolveSpecialMultiplierFactor(op, entry, row);
    const passive = withSharedPassives(op, row, globalBuffIds, breakdown.shared, enemy);
    if (reference) passive.ownerAttack = owner?.attack ?? 0;
    if (!passive.standalone && !reference) for (const effect of breakdown.shared.additional) {
      const referenceAtk = allyAttack(effect, catalog, active, enemy, globalBuffIds, inspireSourceStates, globalBuffLevels);
      const dmgType = effect.stat === "extraTrue" ? "true" : "arts";
      passive.extras.push({ label: effect.label, stat: effect.stat, dmgType, count: 1, value: effect.value, referenceAtk });
    }
    let inspireApplied = reference ? null : computeInspireForRow(catalog, row, inspireSourceStates, globalBuffIds, globalBuffLevels);
    // レイディアンの第二素質も他の鼓舞と競合する。受け取った鼓舞を再配布しない。
    const ratio = row.elite === 2 && op.inspireByPotential?.[row.potential];
    const ownerInspire = owner && op.inspireByPotential ? {
      sourceId:owner.op.id, sourceName:owner.op.name + " 素質2",
      amount:ratio ? (owner.attack - (owner.inspireApplied?.amount ?? 0)) * ratio : 0,
    } : null;
    if (ownerInspire && row.inspireOn !== false && (!row.inspireSourceId || row.inspireSourceId === ownerInspire.sourceId)
        && ownerInspire.amount > (inspireApplied?.amount ?? 0)) inspireApplied = ownerInspire;
    const inspireFlat = breakdown.extraFlat + (inspireApplied ? inspireApplied.amount : 0);
    const extraPct = breakdown.extraPct + specialAddPct;
    // 混合スキル: 行をパーツ(`entry.parts`が無ければ`[row]`自身のみ)に展開し、
    // バフ内訳/鼓舞/特殊強化(上で1回だけ計算した値)を全パーツ共通に適用してから合算する。
    // 碁石盤の行は、同じスタック数の碁石を1パーツにまとめる(`stacks`/`count`を持つ)。
    const groups = hitGroups(entry,row);
    const condition = targetAttack(entry,row,enemy);
    const attackRow = condition ? { ...row, multiplier:condition.multiplier, hits:condition.inactive ? 0 : row.hits } : row;
    const parts = entry && entry.stoneBoard
      ? expandStoneBoardParts(op, entry, row, enemy).map(({ partRow, partEnemy, stacks, count }) => ({
          dmgType: partRow.dmgType,
          stacks,
          count,
          ...computeRowDamage(op, partRow, partEnemy, inspireFlat, extraPct, specialMulFactor, passive),
        }))
      : expandRowParts(attackRow,entry).map((partRow,i) => {
          const group = groups[i];
          const input = group ? { ...partRow, hits: group.hits, ignoreDef: partRow.ignoreDef + group.ignoreDef } : partRow;
          const modifiers = group?.extra ? { ...passive, extraHit:0 } : passive;
          // 例：焔狐竜オーキッドS2。着地時は空中の矢に付く攻撃力上昇を受けない。
          const flightPct = group?.grounded
            ? breakdown.appliedConditional.find(b => b.id === "angelina_alter")?.value ?? 0 : 0;
          return {
            dmgType: input.dmgType,
            ...(condition ? { baseMultiplier: condition.multiplier, inactive: condition.inactive } : {}),
            ...(group ? { group, label:group.label, baseMultiplier: input.multiplier, flightPct } : {}),
            ...computeRowDamage(op,input,enemy,inspireFlat,extraPct - flightPct,specialMulFactor,modifiers),
          };
        });
    const head = parts[0];
    const soloPart = row.solo && row.slashMode !== "off" ? row.soloPart : null;
    const slashes = soloPart === "own" || (row.slashDisabled && soloPart !== "slash") ? [] :
      computeSlashes(catalog, row, enemy, head.attack, breakdown.shared);
    // 同時に出る混合攻撃は1回、独立した連撃は命中した本体の回数だけ追撃を計算。
    const attackHits = groups.length ? parts.reduce((n,d) => n + (d.group.extra ? 0 : d.hits),0) : head.hits;
    const groupHits = groups.length ? parts.reduce((n,d) => n + d.hits,0) : null;
    const onlySlash = (soloPart === "slash" || (row.slashMode === "only" && soloPart !== "own")) && !isSummon(row);
    const ownParts = onlySlash ? [] : entry?.stoneBoard || groupHits === 0 ? parts
      : passiveParts(parts, row, enemy, passive, attackHits);
    const ownDamage = ownParts.reduce((sum, d) => sum + d.rowDamage, 0);
    const slashDamage = slashes.reduce((sum, d) => sum + d.rowDamage, 0);
    return {
      row, op, enemy, condition, breakdown, specialAddPct, specialMulFactor, ownerInspire, inspireApplied, passive, ...(ownParts[0] ?? head),
      parts: ownParts, ownDamage, slashes, slashDamage, rowDamage: ownDamage + slashDamage,
      // OFF の行もそのまま編集・試算できる。合計と内訳には入れない。
      excluded: active !== rows && !active.includes(row),
      ...(groups.length ? { groupHits: onlySlash ? 0 : groupHits } : {}),
    };
  }
  const results = [];
  for (const row of rows) results.push(calculate(row,results.at(-1)));
  const total = results.reduce((sum, r) => sum + (r && !r.excluded ? r.rowDamage : 0), 0);
  return { results, enemy, total, killed: total >= enemy.hp };
}
