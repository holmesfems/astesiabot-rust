// フレームキル計算機の計算層(engine.js)の検証スクリプト。DOM非依存の純粋関数を
// 直接importして検証する（lod_chest_solver/verify.mjsと同じ手法。実サーバー起動不要）。
//
// 実行方法:
//   & "C:\Program Files\nodejs\node.exe" src/api/fk_kill_calculator/verify.mjs

import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { minimalIntegerSatisfying } from "./static/engine/suggest.js";
import {
  BASIC_ATTACK,
  attackOptions,
  hitGroups,
  setHitGroup,
  computeRowDamage,
  computeTotal,
  analyzeStoneBoard,
  normalizeStones,
  resolveStoneBoardValues,
  dropStaleRows,
  searchStages,
  stageLabel,
  findStageEnemy,
  isEnemyEdited,
  describeModifiers,
  suggest,
  describeSuggestion,
  findSingleTargetConflicts,
  computeInspireSource,
  computeInspireSelfParts,
  computeInspireForRow,
  defaultInspireSourceCfg,
  computeBuffBreakdown,
  resolveConditionalValue,
  talentPotentialGroups,
  atkPotentialGroups,
  inspirePotentialGroups,
  computeBaseAtk,
  deploymentCost,
  receivesBuff,
  resolveAtk,
  moduleUsable,
  effectiveModuleId,
  maxEliteFor,
  maxLevelForElite,
  makeDefaultRow,
  defaultModuleId,
  skillUnlockWarning,
  valueAtLevel,
  resolveMultiplierAtLevel,
  resolveSelfAtkPctAtLevel,
  resolveEntryValues,
  maxSkillLevelForElite,
  skillLevelWarning,
  resolveInspireRatioAtLevel,
  specialUiState,
  specialMulCanApply,
  resolveSpecialCurrentValue,
  findLinkedRow,
  effectiveBuffLevels,
  computeEffectiveGlobalBuffLevels,
  autoEnableSourcedBuffs,
  syncSkillBuffs,
  globalBuffImpact,
  previewBuffChange,
  toggledBuffIds,
  toggledGlobalBuff,
  expandRowParts,
  makeDefaultExtraParts,
  findOperator,
  findEntry,
  resolveDefEff,
  resolveResEff,
  setPassiveCount,
  passiveGroups,
  passiveGrowth,
  resolveEnemy,
  cleanPassiveCustom,
} from "./static/engine.js";

let allOk = true;
function check(label, cond, extra) {
  console.log(`  [${cond ? "OK" : "NG"}] ${label}${extra !== undefined ? "  -> " + JSON.stringify(extra) : ""}`);
  if (!cond) allOk = false;
}
function approxEqual(actual, expected, tolerance, label) {
  const cond = Math.abs(actual - expected) <= tolerance;
  check(`${label}: ${actual} ≈ ${expected} (±${tolerance})`, cond);
}

const enemyNeutral = { hp: 1_000_000, def: 0, res: 0, defFlat: 0, defPct: 0, resFlat: 0, vulnPct: 0 };

function op(atkBase, atkPotential, moduleLv3Atk) {
  return {
    id: "op",
    name: "op",
    tags: [],
    atkBase,
    atkPotential,
    modules: moduleLv3Atk === null ? [] : [{ id: "m", typeName: "X", name: "m", atkByLevel: [0, 0, moduleLv3Atk] }],
    fkEntries: [],
  };
}
// デフォルトは op() が作る唯一のモジュール"m"を使う想定。モジュール無しのopで
// 使うときは呼び出し側で明示的に `moduleId: null` を渡す(spreadで上書きされる)。
function row(overrides) {
  return {
    opId: "op",
    entryIdx: 0,
    dmgType: "true",
    // 潜在ランク(0始まり)。op()はatkPotentialByRankを持たないため、
    // resolveAtkPotentialのフォールバック(rank>0で全額)が効くようにrank5(潜在6)にする。
    potential: 5,
    moduleId: "m",
    moduleLv: 3,
    multiplier: 1,
    selfPct: 0,
    hits: 1,
    buffPct: 0,
    dmgMult: 1,
    ignoreDef: 0,
    ...overrides,
  };
}

console.log("=== 全体バフの表示判定 ===");
{
  const operator = op(1000, 0, 0);
  operator.fkEntries = [{ tags: ["前衛"] }, { tags: ["術師"] }];
  const buff = (id, tag, exclusiveGroup) => ({
    id, name: id, scope: { type: "conditional", targetTags: [tag] }, exclusiveGroup, value: 0.2, kind: "pct",
  });
  const catalog = { operators: [operator], buffers: [
    buff("a", "前衛", "group"), buff("b", "術師", "group"), buff("c", "術師"), buff("d", "医療"),
  ] };
  const state = { rows: [row(), row({ entryIdx: 1 })], globalBuffIds: ["a"], autoSkillBuffIds: ["a"], enemy: enemyNeutral };
  const calc = (ids = state.globalBuffIds) => computeTotal(catalog, state.rows, state.enemy, ids);
  const before = JSON.stringify(state);
  const changed = () => globalBuffImpact(catalog, state, calc()).buffs;
  const next = toggledGlobalBuff(catalog, state, "b");
  check("排他バフの切替で自動選択も解除する", next.globalBuffIds.join() === "b" && !next.autoSkillBuffIds.length);
  check("排他バフの切替で合計が同じでも各行の変化を判定", calc().total === calc(next.globalBuffIds).total &&
    calc().results[0].rowDamage !== calc(next.globalBuffIds).results[0].rowDamage && changed().has("b"));
  check("重複オペレーターでも別の行を参照し、対象のいないバフを除く", changed().has("c") && !changed().has("d"));
  const trial = changed().get("b");
  check("合計が同じときも元の編成順で各人の増減を保持", trial.total === calc().total &&
    trial.changes.length === 2 && trial.changes.every(({idx,before,after},i) =>
      idx === i && before === calc().results[i].rowDamage && after === calc(next.globalBuffIds).results[i].rowDamage));
  const ids = ["first","second"];
  check("プレビュー用のON/OFFは元の配列を共有しない", toggledBuffIds(ids,"first").join() === "second" &&
    toggledBuffIds(ids,"third").join() === "first,second,third" && ids.join() === "first,second");
  check("試算では編成・選択・自動発動を変更しない", JSON.stringify(state) === before);
  state.autoSkillBuffIds = [];
  state.rows[1].enabled = false;
  check("OFFの行だけを強化するバフは対象外", !changed().has("c"));
  const base = calc();
  const rows = [state.rows[0],{ ...state.rows[1], buffPct:20 }];
  const off = previewBuffChange(catalog,state,base,{rows},1);
  check("編集中のOFFの人の試算は合計に加えない", off.total === base.total && off.changes.length === 1 &&
    off.changes[0].idx === 1 && off.changes[0].excluded && off.changes[0].after > base.results[1].rowDamage);
  state.rows[1].solo = true;
  check("OFFからSoloにした行だけを参照", changed().has("c") && !changed().has("a"));
  check("Soloの試算も元の編成番号を使用", changed().get("c").changes[0].idx === 1);
  delete state.rows[1].solo;
  state.rows[0].enabled = false;
  check("全員OFFなら差分なし", changed().size === 0);
}

console.log("=== 段別命中と保存データ ===");
{
  const part = (label, multiplier, maxByLevel, unlock) => ({
    label, damageType: { value: "physical" }, multiplier: { value: multiplier },
    multiplierByLevel: [multiplier, multiplier], hitGroup: { maxByLevel, unlock },
  });
  const entry = {
    skillNum: "1", variantLabel: "段別", skill: { id: "skill_1" }, tags: [],
    multiplier: { value: 1.6 }, multiplierByLevel: [1.6, 1.6],
    selfAtkPct: { value: 0 }, selfAtkPctByLevel: [0, 0],
    hits: { value: 1 }, damageType: { value: "physical" },
    parts: [part("剛射", 1.6, [3,4], 1), part("剛連射", 2, [5,5], 2)],
  };
  const legacy = { ...entry, variantLabel: null, parts: [] };
  const operator = { ...op(1000, 0, null), skillEntries: [legacy, entry] };
  const catalog = { operators: [operator], buffers: [], silverashSlash: [{ multiplier: 3.8, maxStacks: 2 }] };
  const r = makeDefaultRow(operator,1);
  const enemy = { ...enemyNeutral, def: 500 };
  const damage = (patch = {}, target = enemy) => computeTotal(catalog, [{ ...r, ...patch }], target).results[0];
  check("新規選択は段別、旧リンクは元の攻撃", attackOptions(operator)[0].i === 1 &&
    attackOptions(operator,0).some(a => a.i === 0) && computeTotal(catalog,[makeDefaultRow(operator,0)],enemy).total === 1100);
  check("全弾に防御を個別適用。行の共通Hit数は乗らない", damage({hits:50}).rowDamage === 11900);
  check("倍率ごとに最低保証を判定", damage({}, { ...enemy, def:1599 }).rowDamage === 4*80 + 5*401);
  check("不正なパーツ数はカタログの構成に戻す", damage({extraParts:[]}).rowDamage === 11900 &&
    damage({extraParts:[...r.extraParts, ...r.extraParts]}).rowDamage === 11900);
  setHitGroup(entry,r,0,false);
  setHitGroup(entry,r,1,3);
  check("2段目だけ3本命中", damage().rowDamage === 4500 && damage().groupHits === 3);
  const tips = suggest({rows:[r],enemy:{...enemy,hp:5900}},catalog);
  check("撃破案で有効な段の上限を超えない", tips.some(t => t.kind === "groupHits" &&
    describeSuggestion(t,catalog,[r]).includes("「剛連射」を5回中4回")) && !tips.some(t => t.kind === "rowHits"));
  check("段別の命中数を復元", damage(dropStaleRows({rows:[r]},catalog).state.rows[0]).rowDamage === 4500);
  check("解放前の段は停止、低Lvの上限に追従", damage({skillLevel:1}).rowDamage === 0 &&
    hitGroups(entry,{skillLevel:1})[0].count === 3 && damage().rowDamage === 4500);
  setHitGroup(entry,r,1,false);
  check("全段OFFでも付与斬撃だけは残る", damage().rowDamage === 0 && damage({slashMode:"add"}).rowDamage === 3300);
  setHitGroup(entry,r,1,true);
  check("再度ONで命中数を維持", damage().groupHits === 3);
  const invalid = { ...r, hitGroups: { 剛射:{on:"off",count:-1}, 剛連射:{count:20}, 不明:{on:true} } };
  const clean = dropStaleRows({ rows:[invalid] },catalog).state.rows[0];
  check("壊れた段の値・無関係の段を復元しない", damage(clean).groupHits === 9 && !clean.hitGroups.不明);
}

console.log("=== FK未掲載スキルと保存データ ===");
{
  const skill = {
    skillNum: "2", variantLabel: "連撃",
    skill: { id: "skill_2", hitsByLevel: [2, 3], ignoreDefByLevel: [100, 200] },
    tags: [], multiplier: { value: 2 }, multiplierByLevel: [1.5, 2],
    selfAtkPct: { value: 0.5 }, selfAtkPctByLevel: [0.2, 0.5],
    hits: { value: 3 }, damageType: { value: "physical" },
  };
  const first = { ...skill, skillNum: "1", skill: { id: "skill_1" } };
  const operator = { ...op(1000, 0, null), skillEntries: [first, skill] };
  const catalog = { operators: [operator], buffers: [], silverashSlash: [{ multiplier: 3.8, maxStacks: 2 }] };
  const chosen = makeDefaultRow(operator, 1);
  const values = resolveEntryValues(skill, 1);
  check("上限までのスキルLvとHit数・防御無視", chosen.skillLevel === 2 && chosen.hits === 3 && chosen.ignoreDef === 200);
  check("Lv1の各数値", values.multiplier === 1.5 && values.selfPct === 0.2 && values.hits === 2 && values.ignoreDef === 100);
  check("手動補正Hit数を優先", resolveEntryValues({ ...skill, hits: { source: "manual", value: 1 } }, 1).hits === 1);
  const damage = computeTotal(catalog, [{ ...chosen, slashMode: "add" }], { ...enemyNeutral, def: 500 });
  check("付与斬撃にセルフだけが乗り、本人の倍率・連撃・固定防御無視は乗らない",
    damage.total === 3 * (1500 * 2 - 300) + (1500 * 3.8 - 500), damage.total);
  const changed = { ...catalog, operators: [{ ...operator, fkEntries: [skill], skillEntries: [first] }] };
  const restored = dropStaleRows({ rows: [{ ...chosen, hits: 4 }, { ...chosen, entryKey: "missing" }] }, changed);
  check("FKに追加されても派生と上書き値を復元し、削除済みの派生は破棄", restored.dropped === 1
    && restored.state.rows[0].entryIdx === 0 && restored.state.rows[0].hits === 4, restored.state.rows);
  check("旧URLで範囲外だった番号を別のスキルに割り当てない",
    dropStaleRows({ rows: [{ ...chosen, entryKey: undefined }] }, changed).dropped === 1);
  const buff = { id: "s2", scope: { type: "conditional" }, source: { operatorId: operator.id, skill: { skillNum: "2" } } };
  const withSkillBuff = { ...catalog, buffers: [buff] };
  const one = makeDefaultRow(operator, 0);
  const state = { rows: [one], globalBuffIds: autoEnableSourcedBuffs(withSkillBuff, [], operator.id) };
  const sync = (r) => Object.assign(state, syncSkillBuffs(withSkillBuff, state, r));
  sync(one);
  check("同じオペレーターのS1ではS2バフが発動しない", !state.globalBuffIds.length && !findLinkedRow(buff, state, withSkillBuff));
  state.rows.push(chosen);
  sync(chosen);
  check("S2の行を探してLvをリンクし、一度だけ有効にする", state.globalBuffIds.length === 1
    && findLinkedRow(buff, state, withSkillBuff) === chosen);
  state.rows.pop();
  sync();
  check("発動元がなくなれば自動で付けた分は解除", !state.globalBuffIds.length);
  state.globalBuffIds = ["s2"];
  sync(one);
  check("手動で選んだバフは解除しない", state.globalBuffIds.includes("s2"));
}

console.log("=== 通常攻撃・凛御シルバーアッシュS2の付与斬撃 ===");
{
  const recipient = { ...op(1900, 40, 60), basicDamageType: "arts", tags: ["術師"] };
  const basic = makeDefaultRow(recipient);
  const catalog = {
    operators: [recipient],
    silverashSlash: [{ multiplier: 2, maxStacks: 2 }, { multiplier: 3.8, maxStacks: 2 }],
    buffers: [
      { id: "bonus", scope: { type: "conditional", targetTags: ["術師"] }, kind: "pct", value: 0.1 },
      { id: "flat", scope: { type: "individual" }, kind: "flat", value: 50 },
    ],
  };
  const enemy = { ...enemyNeutral, hp: 13200, def: 1000, res: 50 };
  const slash = { ...basic, slashMode: "only", slashCount: 2 };
  check("FK未掲載でも術の1Hitを初期化", basic.entryIdx === BASIC_ATTACK && basic.dmgType === "arts" && basic.hits === 1);
  check("斬撃は既定でOFF", computeTotal(catalog, [basic], enemy).total === 1000);
  const support = { ...recipient, basicDamageType: null };
  const supportRow = { ...makeDefaultRow(support), slashMode: "add" };
  const supportCatalog = { ...catalog, operators: [support] };
  check("非攻撃の職分でも斬撃は発生", supportRow.hits === 0 && computeTotal(supportCatalog, [supportRow], enemy).total === 6600);
  const skillBuff = { id: "skill", source: { operatorId: recipient.id, skill: {} } };
  const linkedState = { rows: [basic], globalBuffLevels: { skill: { skillLevel: 4 } } };
  check("通常攻撃ではバフのスキルLvを固定しない", !findLinkedRow(skillBuff, linkedState)
    && effectiveBuffLevels(skillBuff, linkedState, catalog).skillLevel === 4);
  const talentBuff = { id: "skill", source: { operatorId: recipient.id, talent: {}, scale: {} } };
  const linked = effectiveBuffLevels(talentBuff, linkedState, catalog);
  check("素質の育成とバフのスキルLvを分離", linked.moduleId === "m" && linked.skillLevel === 4);
  const bard = { ...op(500, 0, null), id: "bard", operatorId: "bard", skills: [{ skillNum: "2", ratio: 0.6 }], selfParts: [] };
  const withInspire = computeTotal({ ...catalog, inspireSources: [bard] }, [slash], enemy, [], {
    bard: { ...defaultInspireSourceCfg(bard), on: true },
  });
  check("鼓舞を加えてから斬撃倍率を適用", withInspire.total === (2300 * 3.8 - 1000) * 2);
  const both = computeTotal(catalog, [slash], enemy);
  check("物理2回、潜在・モジュールを反映し、防御を毎回引く", both.total === 13200 && both.killed);
  const [first, second] = both.results[0].slashes;
  check("33Fと48Fで各6600", first.frame === 33 && second.frame === 48 && first.rowDamage === 6600 && second.rowDamage === 6600);
  const changed = { ...slash, slashAtk1: 1500, slashAtk2: 3000, slashLevel: 1, skillLevel: 10 };
  check("付与元Lvと各撃の攻撃力は独立", computeTotal(catalog, [changed], enemy).total === 7000);
  const mixed = {
    ...slash, slashMode: "add", multiplier: 3, dmgMult: 2, hits: 4, ignoreDef: 800,
    extraParts: [{ dmgType: "physical", multiplier: 2, dmgMult: 1 }],
  };
  const r = computeTotal(catalog, [mixed], enemy).results[0];
  check("本人の混合攻撃だけにHit数、倍率、防御無視を適用", r.ownDamage === (6000 + 3800) * 4 && r.slashDamage === 13200);
  check("混合攻撃でも斬撃は1組", r.rowDamage === 52400 && r.slashes.length === 2);
  const buffed = { ...slash, slashCount: 1, selfPct: 0.2, buffPct: 0.2, buffFlat: 100, buffIds: ["flat"] };
  const bonus = computeTotal(catalog, [buffed], enemy, ["bonus"]).results[0];
  check("本人の職業タグ・セルフ・個別・固定値を反映", bonus.slashes[0].refAtk === 3200 && bonus.rowDamage === 11160);
  const fixed = { ...buffed, slashAtk1: 1000 };
  const floor = computeTotal(catalog, [fixed], { ...enemy, def: 9999, vulnPct: 0.5 }).results[0];
  check("手入力にバフを二重適用せず、最低保証と脆弱を適用", floor.slashes[0].atFloor && floor.rowDamage === 285);
  const debuff = computeTotal(catalog, [fixed], { ...enemy, defPct: 0.25, defFlat: 50 }).results[0];
  check("敵の防御デバフを適用", debuff.rowDamage === 3100);
  const advice = suggest({ rows: [fixed], enemy: { ...enemy, hp: 2810 } }, catalog);
  check("斬撃のみの撃破提案は物理防御を参照", advice.some((s) => s.kind === "enemyDefFlat" && s.amount === 10)
    && !advice.some((s) => s.kind === "rowHits" || s.kind === "enemyResFlat"), advice);
  const withFk = { ...catalog, operators: [{ ...recipient, fkEntries: [findEntry(recipient, BASIC_ATTACK)] }] };
  const restored = dropStaleRows({ rows: [
    changed, { ...basic, entryIdx: 0 }, { ...slash, slashMode: "bad", slashLevel: 999, slashCount: 99, slashAtk1: "<bad>", slashAtk2: -1 },
  ] }, withFk).state.rows;
  check("後からFKが追加されても通常攻撃・旧FKの選択を維持", restored[0].entryIdx === BASIC_ATTACK
    && restored[1].entryIdx === 0 && restored[1].slashMode === "off" && computeTotal(withFk, [restored[0]], enemy).total === 7000);
  check("共有状態の不正値を補正", restored[2].slashMode === "off" && restored[2].slashCount === 2
    && restored[2].slashLevel === 10 && restored[2].slashAtk1 === null && restored[2].slashAtk2 === null);
}

console.log("=== オーナー参照スプレッドシートの実測値(最終ATK) ===\n");
{
  const o = op(418, 27, 35);
  const r = row({ multiplier: 0.6, selfPct: 0.09 });
  const { final } = computeRowDamage(o, r, enemyNeutral);
  approxEqual(final, 314, 1, "濁心スカジ S2");
}
{
  const o = op(825, 28, 86);
  const r = row({ multiplier: 4, selfPct: 0.772 });
  const { final } = computeRowDamage(o, r, enemyNeutral);
  approxEqual(final, 6656, 1, "ブレイズ S3");
}
{
  const o = op(624, 27, 40);
  const r = row({ multiplier: 4, buffPct: 1.5 });
  const { final } = computeRowDamage(o, r, enemyNeutral);
  approxEqual(final, 6910, 1, "Ash S3 400%");
}
{
  const o = op(1175, 35, 87);
  const r = row({ multiplier: 4.65, buffPct: 1.86 });
  const { final } = computeRowDamage(o, r, enemyNeutral);
  approxEqual(final, 17249, 1, "FW S2");
}

console.log("\n=== #29 手入力 基礎攻撃力+(buffFlat) ===\n");
{
  // 基礎攻撃力+は%バフの前に足す: ((atk+buffFlat)×(1+pct)+inspireFlat)×multiplier
  const o = op(1000, 0, null);
  const r = row({ moduleId: null, multiplier: 2, selfPct: 0.5, buffPct: 0.5, buffFlat: 150 });
  const { final } = computeRowDamage(o, r, enemyNeutral, 100);
  approxEqual(final, ((1000 + 150) * (1 + 1.0) + 100) * 2, 0.001, "buffFlat=150は%の前に加算");
  const { final: finalNoFlat } = computeRowDamage(o, { ...r, buffFlat: 0 }, enemyNeutral, 100);
  check("buffFlat=0なら従来式と一致", finalNoFlat === (1000 * 2 + 100) * 2, finalNoFlat);
  const { final: finalMissing } = computeRowDamage(o, { ...r, buffFlat: undefined }, enemyNeutral, 100);
  check("buffFlat未定義でも0扱いで計算できる", finalMissing === finalNoFlat, finalMissing);
  const oldRow = { ...row({ moduleId: null }) };
  delete oldRow.buffFlat;
  const catalog = { operators: [{ ...op(1000, 0, null), id: "op", fkEntries: [{ tags: [] }] }], buffers: [] };
  const { state: cleaned } = dropStaleRows({ v: 1, enemy: enemyNeutral, rows: [oldRow, { ...oldRow, buffFlat: "x" }, { ...oldRow, buffFlat: 150 }] }, catalog);
  check("buffFlat無し/非数の行はdropStaleRowsで0が補われる", cleaned.rows[0].buffFlat === 0 && cleaned.rows[1].buffFlat === 0, cleaned.rows);
  check("buffFlatが有限数ならそのまま保たれる", cleaned.rows[2].buffFlat === 150, cleaned.rows[2]);
}

console.log("\n=== 手計算のダメージケース ===\n");
{
  // 物理: final=1000, 防御300 -> 700 (floorの5%=50より大きいのでfloor未発動)
  const o = op(1000, 0, null);
  const r = row({ dmgType: "physical", moduleId: null });
  const enemy = { ...enemyNeutral, def: 300 };
  const { perHit, atFloor } = computeRowDamage(o, r, enemy);
  approxEqual(perHit, 700, 0.001, "物理 vs 防御300");
  check("物理 vs 防御300: floor未発動", atFloor === false);
}
{
  // 術: final=1000, 術耐性30 -> 700
  const o = op(1000, 0, null);
  const r = row({ dmgType: "arts", moduleId: null });
  const enemy = { ...enemyNeutral, res: 30 };
  const { perHit, atFloor } = computeRowDamage(o, r, enemy);
  approxEqual(perHit, 700, 0.001, "術 vs 術耐性30");
  check("術 vs 術耐性30: floor未発動", atFloor === false);
}
{
  // 5%floor: final=1000, 防御を極端に大きくすると 1000-defEff < 0 なので floor(=50)が効く
  const o = op(1000, 0, null);
  const r = row({ dmgType: "physical", moduleId: null });
  const enemy = { ...enemyNeutral, def: 100000 };
  const { perHit, atFloor } = computeRowDamage(o, r, enemy);
  approxEqual(perHit, 50, 0.001, "5%floor発動時のperHit");
  check("5%floor発動時: atFloor=true", atFloor === true);
}
{
  // 真ダメージ: 防御/術耐性を無視してfinalそのまま
  const o = op(1000, 0, null);
  const r = row({ dmgType: "true", moduleId: null });
  const enemy = { ...enemyNeutral, def: 100000, res: 100 };
  const { perHit, atFloor } = computeRowDamage(o, r, enemy);
  approxEqual(perHit, 1000, 0.001, "真ダメージは防御/術耐性を無視する");
  check("真ダメージ: atFloorは常にfalse", atFloor === false);
}

console.log("\n=== 合計・撃破判定の境界値 ===\n");
{
  const catalog = { operators: [op(1000, 0, null)], buffers: [] };
  catalog.operators[0].id = "a";
  const rows = [
    row({ opId: "a", moduleId: null, dmgType: "true", hits: 5 }), // 1000*5=5000
    row({ opId: "a", moduleId: null, dmgType: "true", hits: 5 }), // 1000*5=5000
  ];
  const enemy = { ...enemyNeutral, hp: 10000 };
  const { total, killed } = computeTotal(catalog, rows, enemy);
  check("multi-row合計が期待通り(10000)", total === 10000, total);
  check("total === hp のとき killed=true(境界値)", killed === true);

  const enemyJustOver = { ...enemyNeutral, hp: 10001 };
  const { killed: killed2 } = computeTotal(catalog, rows, enemyJustOver);
  check("total < hp のとき killed=false", killed2 === false);
}

console.log("\n=== stale row の除去 ===\n");
{
  const catalog = { operators: [{ ...op(1000, 0, null), id: "real", fkEntries: [{}] }], buffers: [] };
  const state = {
    v: 1,
    enemy: enemyNeutral,
    rows: [
      row({ opId: "real", entryIdx: 0, moduleId: null }),
      row({ opId: "ghost", entryIdx: 0, moduleId: null }), // カタログに無いid
      row({ opId: "real", entryIdx: 5, moduleId: null }), // entryIdxが範囲外
    ],
  };
  const { state: cleaned, dropped } = dropStaleRows(state, catalog);
  check("stale rowが2件検出される", dropped === 2, dropped);
  check("残るのは1行だけ", cleaned.rows.length === 1, cleaned.rows.length);
}
{
  // 共有URL/localStorageの状態は信頼できない入力。ui.jsが属性値へそのまま埋め込む
  // 数値フィールドに文字列(HTML)が入っていても、dropStaleRows後は有限の数値/真偽値になること。
  const evil = '"><img src=x onerror=alert(1)>';
  const source = { id: "src", operatorId: "other", skills: [{ skillNum: "1" }], selfParts: [], modules: [] };
  const catalog = { operators: [{ ...op(1000, 0, null), id: "real", fkEntries: [{}] }], buffers: [], inspireSources: [source] };
  const state = {
    v: 1,
    enemy: { hp: evil, def: 300, res: "20", defFlat: evil, defPct: 0.1, resFlat: evil, vulnPct: 0 },
    rows: [{ ...row({ opId: "real", entryIdx: 0, moduleId: null }), level: evil, trust: evil, hits: evil, ignoreDef: evil }],
    inspire: { sources: { src: { on: evil, level: evil, trust: evil } } },
  };
  const { state: cleaned } = dropStaleRows(state, catalog);
  check("敵の非数フィールドは0、数値/数値文字列はそのまま数値になる",
    JSON.stringify(cleaned.enemy) === JSON.stringify({ hp: 0, def: 300, res: 20, defFlat: 0, defPct: 0.1, resFlat: 0, vulnPct: 0 }), cleaned.enemy);
  const r = cleaned.rows[0];
  check("行のlevel/trust/hits/ignoreDefは有限の数値になる",
    [r.level, r.trust, r.hits, r.ignoreDef].every(Number.isFinite) && r.trust === 100 && r.hits === 1 && r.ignoreDef === 0, r);
  const cfg = cleaned.inspire.sources.src;
  check("鼓舞ソースのon/level/trustは真偽値/有限の数値になる", cfg.on === false && Number.isFinite(cfg.level) && cfg.trust === 100, cfg);
  check("dropStaleRows後の状態に注入文字列が残らない", !JSON.stringify(cleaned).includes("onerror"), cleaned);
}

console.log("\n=== 撃破提案(suggest) ===\n");
{
  // 撃破できていない状態を作り、提案の1件を適用したら実際に撃破できることを確認する。
  // 上限(バフ+300%/Hit+3)内で解決できる程度の不足にする（現実的なキャップ導入後の前提）。
  const catalog = { operators: [{ ...op(1000, 0, null), id: "a", fkEntries: [{}] }], buffers: [] };
  const rows = [row({ opId: "a", moduleId: null, dmgType: "true", hits: 1 })]; // final=1000
  const enemy = { ...enemyNeutral, hp: 1300 };
  const before = computeTotal(catalog, rows, enemy);
  check("前提: 現状は撃破できていない", before.killed === false, before.total);

  const suggestions = suggest({ v: 1, enemy, rows }, catalog);
  check("提案が1件以上ある", suggestions.length > 0, suggestions.length);
  check("提案は4件以内", suggestions.length <= 4, suggestions.length);

  for (const sug of suggestions) {
    const label = describeSuggestion(sug, catalog, rows);
    check(`提案に説明文がある: ${sug.kind}`, typeof label === "string" && label.length > 0, label);
  }

  // 先頭(最もeffortが小さい)提案を実際に適用してみて、本当に撃破できるかを再計算する。
  const top = suggestions[0];
  let testRows = rows,
    testEnemy = enemy;
  if (top.kind === "rowBuffPct") {
    testRows = rows.map((r2, i) => (i === top.rowIndex ? { ...r2, buffPct: r2.buffPct + top.amount / 100 } : r2));
  } else if (top.kind === "rowHits") {
    testRows = rows.map((r2, i) => (i === top.rowIndex ? { ...r2, hits: r2.hits + top.amount } : r2));
  } else if (top.kind === "enemyDefFlat") {
    testEnemy = { ...enemy, defFlat: enemy.defFlat + top.amount };
  } else if (top.kind === "enemyResFlat") {
    testEnemy = { ...enemy, resFlat: enemy.resFlat + top.amount };
  }
  const after = computeTotal(catalog, testRows, testEnemy);
  check(`提案(${top.kind} +${top.amount})を適用すると撃破できる`, after.killed === true, after.total);

  // effortの昇順に並んでいること。
  const efforts = suggestions.map((s) => s.effort);
  const sorted = [...efforts].sort((a, b) => a - b);
  check("提案はeffort昇順(安い順)", JSON.stringify(efforts) === JSON.stringify(sorted), efforts);
}
console.log("\n=== 提案の現実性キャップ（UIラウンド2: 「Hit数+29」「バフ+4806%」対策） ===\n");
{
  // Hit数キャップ(+3まで): ちょうど+3で足りるケースは提案に出る。
  const catalog = { operators: [{ ...op(1000, 0, null), id: "a", fkEntries: [{}] }], buffers: [] };
  const rows = [row({ opId: "a", moduleId: null, dmgType: "true", hits: 1 })]; // final=1000
  const enemyExact = { ...enemyNeutral, hp: 4000 }; // 1000×(1+3)=4000 ちょうど
  const sugExact = suggest({ v: 1, enemy: enemyExact, rows }, catalog);
  const hitsSugExact = sugExact.find((s) => s.kind === "rowHits");
  check("Hit数+3ちょうどで足りるなら提案に出る(上限=+3)", !!hitsSugExact && hitsSugExact.amount === 3, hitsSugExact);
}
{
  // バフ%キャップ(+300%まで): ちょうど+300%で足りるケースは提案に出る。
  const catalog = { operators: [{ ...op(1000, 0, null), id: "a", fkEntries: [{}] }], buffers: [] };
  const rows = [row({ opId: "a", moduleId: null, dmgType: "true", hits: 1 })]; // final=1000
  const enemyExact = { ...enemyNeutral, hp: 4000 }; // 1000×(1+300%)=4000 ちょうど
  const sugExact = suggest({ v: 1, enemy: enemyExact, rows }, catalog);
  const buffSugExact = sugExact.find((s) => s.kind === "rowBuffPct");
  check("バフ+300%ちょうどで足りるなら提案に出る(上限=+300%)", !!buffSugExact && buffSugExact.amount === 300, buffSugExact);
}
{
  // 上限を超えないと撃破できない場合、suggestは空配列になる
  // （ui.js側の「現実的な補正では届きません（あと N）」表示のトリガー条件）。
  // dmgType=trueの単独行はdef/res系の提案対象にもならないため、Hit/バフの上限超えだけで
  // 空配列になることを確認できる。
  const catalog = { operators: [{ ...op(1000, 0, null), id: "a", fkEntries: [{}] }], buffers: [] };
  const rows = [row({ opId: "a", moduleId: null, dmgType: "true", hits: 1 })]; // final=1000
  const enemy = { ...enemyNeutral, hp: 5000 }; // Hit+4(1000×5=5000)/バフ+400%が必要=どちらも上限超え
  const { total, killed } = computeTotal(catalog, rows, enemy);
  check("前提: 撃破できていない", killed === false, total);
  const suggestions = suggest({ v: 1, enemy, rows }, catalog);
  check("上限内に収まる提案が無い場合はsuggestが空配列", suggestions.length === 0, suggestions);
  // ui.js の「現実的な補正では届きません（あと N）」のNはhp-totalで計算する。そのデータ自体を検証する。
  const deficit = enemy.hp - total;
  check("空配列のときのdeficit(hp-total)データが期待通り", deficit === 4000, deficit);
}
{
  // 防御/術耐性-固定は「敵の現在値を超えて下げる提案をしない」上限を持つ。
  const catalog = { operators: [{ ...op(2000, 0, null), id: "a", fkEntries: [{}] }], buffers: [] };
  const rows = [row({ opId: "a", moduleId: null, dmgType: "physical", hits: 1 })];
  // 防御50をちょうど50下げ(=0)まで許容すれば2000ダメージ、hp=2000ちょうどに届く。
  const enemyExact = { ...enemyNeutral, hp: 2000, def: 50 };
  const sugExact = suggest({ v: 1, enemy: enemyExact, rows }, catalog);
  const defSugExact = sugExact.find((s) => s.kind === "enemyDefFlat");
  check(
    "防御を現在値(50)まで下げればちょうど届く場合、提案の量は現在値以内",
    !!defSugExact && defSugExact.amount <= 50,
    defSugExact,
  );

  // 防御を全部無効化(現在値=50が上限)しても届かないほどの不足では、enemyDefFlat提案は出ない。
  const enemyImpossible = { ...enemyNeutral, hp: 100000, def: 50 };
  const sugImpossible = suggest({ v: 1, enemy: enemyImpossible, rows }, catalog);
  const defSugImpossible = sugImpossible.find((s) => s.kind === "enemyDefFlat");
  check("防御を現在値まで下げても届かない場合はenemyDefFlat提案が出ない", defSugImpossible === undefined, sugImpossible);
}

{
  // 既に撃破できているときは提案が空であること。
  const catalog = { operators: [{ ...op(100000, 0, null), id: "a", fkEntries: [{}] }], buffers: [] };
  const rows = [row({ opId: "a", moduleId: null, dmgType: "true", hits: 1 })];
  const enemy = { ...enemyNeutral, hp: 100 };
  const suggestions = suggest({ v: 1, enemy, rows }, catalog);
  check("撃破済みのときsuggestは空配列", Array.isArray(suggestions) && suggestions.length === 0, suggestions);
}

console.log("\n=== 個別バフ/条件付きバフ/特殊強化 ===\n");
{
  // Ash S3 400%: buffIds([plasma, nasty_s3]=0.9+0.6=1.5)経由でも、手入力buffPctを
  // 使った既存ケースと同じ最終値(6910)に届くこと。
  const catalog = {
    operators: [{ ...op(624, 27, 40), id: "ash", fkEntries: [{ tags: [] }] }],
    buffers: [
      { id: "plasma", name: "血漿", kind: "pct", value: 0.9, scope: { type: "individual" }, singleTarget: false, bonus: null },
      { id: "nasty_s3", name: "ナスティS3", kind: "pct", value: 0.6, scope: { type: "individual" }, singleTarget: false, bonus: null },
    ],
  };
  const r = row({ opId: "ash", entryIdx: 0, multiplier: 4, buffIds: ["plasma", "nasty_s3"] });
  const { results } = computeTotal(catalog, [r], enemyNeutral, []);
  approxEqual(results[0].final, 6910, 1, "Ash S3 400%(buffIds経由)");
}
{
  // FW S2: buffIds([plasma, stainless_2]=0.9+0.96=1.86)経由でも17249に届くこと。
  const catalog = {
    operators: [{ ...op(1175, 35, 87), id: "fw", fkEntries: [{ tags: [] }] }],
    buffers: [
      { id: "plasma", name: "血漿", kind: "pct", value: 0.9, scope: { type: "individual" }, singleTarget: false, bonus: null },
      { id: "stainless_2", name: "ステインレス(2)", kind: "pct", value: 0.96, scope: { type: "individual" }, singleTarget: false, bonus: null },
    ],
  };
  const r = row({ opId: "fw", entryIdx: 0, multiplier: 4.65, buffIds: ["plasma", "stainless_2"] });
  const { results } = computeTotal(catalog, [r], enemyNeutral, []);
  approxEqual(results[0].final, 17249, 1, "FW S2(buffIds経由)");
}
{
  // Horn(X) S2 物理: atk=1136(=1006+30+100)、multiplier=2.4。固定selfPct(0.31)ではなく
  // 値をリンク経由で解決するので selfPct=0(Auto) になり、代わりにconditionalバフ「horn」(素質「軍事要塞」。
  // ホルン自身も重装なので自分の行に適用される。E2・潜在6・モジュールXLv3で.31)をONにする。
  // 異格エクシア(条件付き。弾薬スキル+13%)も併せてON。
  // final = 1136×(1+0.31+0.13)×2.4 = 3926.016 ≈ 3926 (selfPctを固定値で持った場合と同じ結果になること
  // = 値の解決をリンク経由にしても数値が変わらないことの回帰テスト)。
  // 弾薬スキルタグを持たないエントリには適用されない(conditionalPct=0)ことも確認する。
  const exusiaiAlter = {
    id: "exusiai_alter",
    name: "異格エクシア",
    kind: "pct",
    value: 0.13,
    scope: { type: "conditional", targetTags: ["弾薬スキル"] },
    singleTarget: false,
    bonus: { targetTags: ["ラテラーノ"], value: 0.26, note: null },
  };
  // ホルン素質「軍事要塞」相当の簡易source(実データはE1=.10/潜在3+.13、E2=.20/潜在3+.23、
  // モジュールXLv2=.25/潜在3+.28、Lv3=.28/潜在3+.31。cargo testの
  // conditional_source_default_values_match_verified_gamedataと同じ値)。
  const hornBuff = {
    id: "horn",
    name: "ホルン",
    kind: "pct",
    value: 0.31,
    scope: { type: "conditional", targetTags: ["重装"] },
    singleTarget: false,
    bonus: null,
    exclusiveGroup: null,
    toggle: null,
    source: {
      operatorId: "horn",
      operatorName: "ホルン",
      talent: {
        valuesByEliteAndPotential: [
          [0, 0, 0, 0, 0, 0],
          [0.1, 0.1, 0.13, 0.13, 0.13, 0.13],
          [0.2, 0.2, 0.23, 0.23, 0.23, 0.23],
        ],
        eliteVaries: true,
        potentialVaries: true,
        modules: [
          {
            moduleId: "m",
            typeName: "X",
            name: "「模範たる人」",
            valuesByLevelAndPotential: [
              [0.2, 0.2, 0.23, 0.23, 0.23, 0.23],
              [0.25, 0.25, 0.28, 0.28, 0.28, 0.28],
              [0.28, 0.28, 0.31, 0.31, 0.31, 0.31],
            ],
          },
        ],
      },
      skill: null,
      scale: null,
      basePct: null,
      stage: null,
      maxTargetsByModule: null,
      defaults: { elite: 2, potential: 5, moduleId: "m", moduleLevel: 3, skillLevel: 1, stageIndex: 1 },
    },
  };
  const catalogAmmo = {
    operators: [{ ...op(1006, 30, 100), id: "horn", fkEntries: [{ tags: ["弾薬スキル", "重装"] }] }],
    buffers: [exusiaiAlter, hornBuff],
  };
  const rAmmo = row({ opId: "horn", entryIdx: 0, dmgType: "physical", multiplier: 2.4, selfPct: 0, elite: 2, potential: 5, moduleId: "m", moduleLv: 3, skillLevel: 10 });
  const stateAmmo = { v: 1, enemy: enemyNeutral, rows: [rAmmo], globalBuffIds: ["exusiai_alter", "horn"] };
  const globalBuffLevelsAmmo = computeEffectiveGlobalBuffLevels(catalogAmmo, stateAmmo);
  const { results: resultsAmmo } = computeTotal(catalogAmmo, [rAmmo], enemyNeutral, ["exusiai_alter", "horn"], {}, globalBuffLevelsAmmo);
  approxEqual(resultsAmmo[0].final, 3926, 1, "Horn(X) S2 物理(異格エクシア+ホルン自身の重装バフ込み)");
  check(
    "Hornのconditional内訳は異格エクシア(.13)+ホルンの重装バフ(.31)=.44で二重計上していない",
    Math.abs(resultsAmmo[0].breakdown.conditionalPct - 0.44) < 1e-9,
    resultsAmmo[0].breakdown.conditionalPct,
  );

  const catalogNonAmmo = {
    operators: [{ ...op(1006, 30, 100), id: "horn_nonammo", fkEntries: [{ tags: [] }] }],
    buffers: [exusiaiAlter],
  };
  const rNonAmmo = row({ opId: "horn_nonammo", entryIdx: 0, dmgType: "physical", multiplier: 2.4, selfPct: 0.31, moduleId: "m" });
  const { results: resultsNonAmmo } = computeTotal(catalogNonAmmo, [rNonAmmo], enemyNeutral, ["exusiai_alter"]);
  check(
    "異格エクシアは弾薬スキルタグの無いエントリには適用されない",
    resultsNonAmmo[0].breakdown.conditionalPct === 0,
    resultsNonAmmo[0].breakdown.conditionalPct,
  );

  // ラテラーノ勢は効果2倍(0.26)。弾薬スキル無しでラテラーノだけの場合は0(基本targetsが
  // 一致しないと適用されない=bonusだけでは発動しない)。
  const mkCatalog = (tags) => ({
    operators: [{ ...op(1000, 0, null), id: "x", fkEntries: [{ tags }] }],
    buffers: [exusiaiAlter],
  });
  const pctFor = (tags) => {
    const r2 = row({ opId: "x", entryIdx: 0, moduleId: null });
    return computeTotal(mkCatalog(tags), [r2], enemyNeutral, ["exusiai_alter"]).results[0].breakdown.conditionalPct;
  };
  check("弾薬スキルのみ: 異格エクシアは13%", Math.abs(pctFor(["弾薬スキル"]) - 0.13) < 1e-9, pctFor(["弾薬スキル"]));
  check("弾薬スキル+ラテラーノ: 異格エクシアは26%(2倍)", Math.abs(pctFor(["弾薬スキル", "ラテラーノ"]) - 0.26) < 1e-9, pctFor(["弾薬スキル", "ラテラーノ"]));
  check("ラテラーノのみ(弾薬スキル無し): 適用されない(0)", pctFor(["ラテラーノ"]) === 0, pctFor(["ラテラーノ"]));
}
{
  // Castle(条件付き、近距離+20%)ONは近距離タグを持つ行にだけ適用される。
  const castle = { id: "castle3", name: "Castle", kind: "pct", value: 0.2, scope: { type: "conditional", targetTags: ["近距離"] }, singleTarget: false, bonus: null };
  const catalog = {
    operators: [
      { ...op(1000, 0, null), id: "melee", fkEntries: [{ tags: ["近距離"] }] },
      { ...op(1000, 0, null), id: "ranged", fkEntries: [{ tags: ["狙撃"] }] },
    ],
    buffers: [castle],
  };
  const rows = [row({ opId: "melee", entryIdx: 0, moduleId: null }), row({ opId: "ranged", entryIdx: 0, moduleId: null })];
  const { results } = computeTotal(catalog, rows, enemyNeutral, ["castle3"]);
  check("CastleONは近距離タグを持つ行に適用される", Math.abs(results[0].breakdown.conditionalPct - 0.2) < 1e-9, results[0].breakdown.conditionalPct);
  check("CastleONは近距離タグを持たない行には適用されない", results[1].breakdown.conditionalPct === 0, results[1].breakdown.conditionalPct);
}
{
  // flat種バフ(個別/条件付きどちらも)はinspireFlat枠に合算される。
  const flatBuffer = { id: "flatbuff", name: "テスト鼓舞", kind: "flat", value: 100, scope: { type: "individual" }, singleTarget: false, bonus: null };
  const catalog = { operators: [{ ...op(1000, 0, null), id: "y", fkEntries: [{ tags: [] }] }], buffers: [flatBuffer] };
  const r = row({ opId: "y", entryIdx: 0, moduleId: null, buffIds: ["flatbuff"] });
  const { results } = computeTotal(catalog, [r], enemyNeutral, []);
  check("flat種バフはinspireFlat(final=(atk×(1+pct)+flat)×multiplier)として加算される", results[0].final === 1100, results[0].final);
}
{
  // single_targetバフを2行で選ぶと検出される(UIの⚠警告用データ)。
  const solo = { id: "solo", name: "ソロバフ", kind: "pct", value: 0.1, scope: { type: "individual" }, singleTarget: true, bonus: null };
  const catalog = { operators: [{ ...op(1000, 0, null), id: "p", fkEntries: [{ tags: [] }] }], buffers: [solo] };
  const conflictRows = [row({ opId: "p", entryIdx: 0, moduleId: null, buffIds: ["solo"] }), row({ opId: "p", entryIdx: 0, moduleId: null, buffIds: ["solo"] })];
  check("single_targetバフが2行で選ばれると検出される", findSingleTargetConflicts(catalog, conflictRows).has("solo"));
  const okRows = [row({ opId: "p", entryIdx: 0, moduleId: null, buffIds: ["solo"] }), row({ opId: "p", entryIdx: 0, moduleId: null, buffIds: [] })];
  check("1行だけならsingle_target警告は出ない", !findSingleTargetConflicts(catalog, okRows).has("solo"));
}
{
  // 撃破提案: 個別バフを1件追加するだけで撃破できる場合、その提案が出て実際に撃破できる。
  const buf = { id: "boost", name: "テストバフ", kind: "pct", value: 0.5, scope: { type: "individual" }, singleTarget: false, bonus: null };
  const catalog = { operators: [{ ...op(1000, 0, null), id: "z", fkEntries: [{ tags: [] }] }], buffers: [buf] };
  const rows = [row({ opId: "z", entryIdx: 0, moduleId: null, dmgType: "true", hits: 1 })]; // final=1000
  const enemy = { ...enemyNeutral, hp: 1400 }; // +50%(=buf)なら1500で撃破、+0%では届かない
  const suggestions = suggest({ v: 1, enemy, rows, globalBuffIds: [] }, catalog);
  const buffSug = suggestions.find((s) => s.kind === "addIndividualBuff" && s.buffId === "boost");
  check("個別バフ追加の提案が出る", !!buffSug, buffSug);
  if (buffSug) {
    const label = describeSuggestion(buffSug, catalog, rows);
    check("提案に説明文がある(addIndividualBuff)", typeof label === "string" && label.length > 0, label);
    const testRows = rows.map((r2, j) => (j === buffSug.rowIndex ? { ...r2, buffIds: [...(r2.buffIds || []), buf.id] } : r2));
    const after = computeTotal(catalog, testRows, enemy, []);
    check("提案の個別バフを適用すると撃破できる", after.killed === true, after.total);
  }
}
{
  // 撃破提案: 条件付きバフを1件ONにするだけで撃破できる場合も同様。
  const buf = { id: "gboost", name: "テスト条件付き", kind: "pct", value: 0.5, scope: { type: "conditional", targetTags: ["近距離"] }, singleTarget: false, bonus: null };
  const catalog = { operators: [{ ...op(1000, 0, null), id: "w", fkEntries: [{ tags: ["近距離"] }] }], buffers: [buf] };
  const rows = [row({ opId: "w", entryIdx: 0, moduleId: null, dmgType: "true", hits: 1 })];
  const enemy = { ...enemyNeutral, hp: 1400 };
  const suggestions = suggest({ v: 1, enemy, rows, globalBuffIds: [] }, catalog);
  const gSug = suggestions.find((s) => s.kind === "toggleGlobalBuff" && s.buffId === "gboost");
  check("条件付きバフONの提案が出る", !!gSug, gSug);
  if (gSug) {
    const label = describeSuggestion(gSug, catalog, rows);
    check("提案に説明文がある(toggleGlobalBuff)", typeof label === "string" && label.length > 0, label);
    const after = computeTotal(catalog, rows, enemy, [gSug.buffId]);
    check("提案の条件付きバフをONにすると撃破できる", after.killed === true, after.total);
  }
}
{
  // buffIds/specialOn/globalBuffIds を持たない古い形のstateもdropStaleRows経由で
  // 補われて計算できること(後方互換)。
  const catalog = { operators: [{ ...op(1000, 0, null), id: "old", fkEntries: [{ tags: [] }] }], buffers: [] };
  const oldRow = {
    opId: "old", entryIdx: 0, dmgType: "true", potential: true, moduleId: null, moduleLv: 3,
    multiplier: 1, selfPct: 0, hits: 1, buffPct: 0, dmgMult: 1, ignoreDef: 0,
  }; // buffIds/specialOnフィールドが無い
  const oldState = { v: 1, enemy: { ...enemyNeutral, hp: 500 }, rows: [oldRow] }; // globalBuffIdsも無い
  const { state: cleaned } = dropStaleRows(oldState, catalog);
  check(
    "旧形のstateもdropStaleRows後にbuffIds/specialOn/globalBuffIdsが補われる",
    Array.isArray(cleaned.rows[0].buffIds) && cleaned.rows[0].specialOn === true && Array.isArray(cleaned.globalBuffIds),
    cleaned,
  );
  // boolean の`potential`は移行せず既定値(5=潜在6)へリセットする。
  check("旧形のboolean potentialは既定値5へリセットされる", cleaned.rows[0].potential === 5, cleaned.rows[0].potential);
  const { total, killed } = computeTotal(catalog, cleaned.rows, cleaned.enemy, cleaned.globalBuffIds);
  check("旧形のstateでも計算できる(撃破)", killed === true, total);
}

console.log("\n=== 特殊強化(モジュール依存の加算系/乗算系) ===\n");
{
  // ファイヤーウォッチS2「遠距離特効」: 乗算系(mul_multiplier)。固定値
  // (base/module/byModuleLevel)ではなく素質「暗殺者」の値テーブルを参照する。実データ
  // (character_table.json talents + battle_equip_table.json uniequip_002_milu。
  // ここではダミーモジュールid"m")を写した値: E0=素質未解放(0)、E1=1.2(潜在1〜4)/
  // 1.25(潜在5〜6)、E2=1.4/1.45、モジュールY Lv1=E2基礎値のまま(素質強化が付かない)/
  // Lv2=1.45,1.5/Lv3=1.5,1.55。
  const fwMulTable = {
    valuesByEliteAndPotential: [
      [0, 0, 0, 0, 0, 0],
      [1.2, 1.2, 1.2, 1.2, 1.25, 1.25],
      [1.4, 1.4, 1.4, 1.4, 1.45, 1.45],
    ],
    eliteVaries: true,
    potentialVaries: true,
    modules: [
      {
        moduleId: "m",
        typeName: "Y",
        name: "モジュールY",
        valuesByLevelAndPotential: [
          [1.4, 1.4, 1.4, 1.4, 1.45, 1.45],
          [1.45, 1.45, 1.45, 1.45, 1.5, 1.5],
          [1.5, 1.5, 1.5, 1.5, 1.55, 1.55],
        ],
      },
    ],
  };
  const fwSpecial = {
    label: "遠距離特効",
    description: "条件を満たした敵に攻撃した時、攻撃力が上昇する",
    requiresModule: null,
    addSelfAtkPctByModuleLevel: null,
    mulMultiplier: fwMulTable,
  };
  const fwEntry = { tags: [], special: fwSpecial };
  // atkPotentialByRank([0,0,0,35,35,35]。実データと同じ「潜在4で+35」の境目)を明示的に
  // 持たせ、素質境目(潜在1-4/5-6)との合成(atkPotentialGroups)を検証できるようにする。
  const fwOp = { ...op(1175, 35, 87), atkPotentialByRank: [0, 0, 0, 35, 35, 35], id: "fw", fkEntries: [fwEntry] };
  const catalog = {
    operators: [fwOp],
    buffers: [
      { id: "plasma", name: "血漿", kind: "pct", value: 0.9, scope: { type: "individual" }, singleTarget: false, bonus: null },
      { id: "stainless_2", name: "ステインレス(2)", kind: "pct", value: 0.96, scope: { type: "individual" }, singleTarget: false, bonus: null },
    ],
  };
  const rLv3On = row({
    opId: "fw", entryIdx: 0, multiplier: 3.0, buffIds: ["plasma", "stainless_2"],
    moduleId: "m", moduleLv: 3, specialOn: true, elite: 2, potential: 5,
  });
  const lv3On = computeTotal(catalog, [rLv3On], enemyNeutral, []).results[0];
  check("FW S2 E2・潜在6・モジュールYのLv3+特殊強化ONでmul係数1.55", lv3On.specialMulFactor === 1.55, lv3On.specialMulFactor);
  approxEqual(lv3On.final, 17249, 1, "FW S2 モジュールYのLv3+特殊強化ON (3.0×1.55=4.65)");

  const off = computeTotal(catalog, [{ ...rLv3On, specialOn: false, buffIds: [] }], enemyNeutral, []).results[0];
  check("FW S2 特殊強化OFFはmul係数1(=素のmultiplier 3.0のまま)", off.specialMulFactor === 1, off.specialMulFactor);
  approxEqual(off.final, 1297 * 3.0, 1, "FW S2 特殊強化OFF final(atk1297×multiplier3.0)");

  const noModule = computeTotal(catalog, [{ ...rLv3On, moduleId: null, buffIds: [] }], enemyNeutral, []).results[0];
  check("FW S2 E2・潜在6・モジュール未装備は素質値そのまま(1.45)", noModule.specialMulFactor === 1.45, noModule.specialMulFactor);

  const lv1 = computeTotal(catalog, [{ ...rLv3On, moduleLv: 1, buffIds: [] }], enemyNeutral, []).results[0];
  check("FW S2 モジュールYのLv1は素質値と同値1.45(Lv1では素質強化が付かない)", lv1.specialMulFactor === 1.45, lv1.specialMulFactor);

  const lv2 = computeTotal(catalog, [{ ...rLv3On, moduleLv: 2, buffIds: [] }], enemyNeutral, []).results[0];
  check("FW S2 モジュールYのLv2は1.5", lv2.specialMulFactor === 1.5, lv2.specialMulFactor);

  // --- 固定値ではなく行自身の昇進/潜在に素直に追従する ---
  const pot4 = computeTotal(catalog, [{ ...rLv3On, potential: 3, buffIds: [] }], enemyNeutral, []).results[0];
  check("FW S2 潜在4・モジュールYLv3は1.5(潜在5境目未満)", pot4.specialMulFactor === 1.5, pot4.specialMulFactor);

  const e1 = computeTotal(catalog, [{ ...rLv3On, elite: 1, buffIds: [] }], enemyNeutral, []).results[0];
  check("FW S2 E1・潜在6は1.25(モジュールは昇進2未満なので無視される)", e1.specialMulFactor === 1.25, e1.specialMulFactor);

  const e0 = computeTotal(catalog, [{ ...rLv3On, elite: 0, buffIds: [] }], enemyNeutral, []).results[0];
  check("FW S2 E0は素質未解放なのでmul係数1(影響なし)", e0.specialMulFactor === 1, e0.specialMulFactor);

  // --- E0では特殊強化がヒント状態になり、ⓘ現在値は×1のプレビューになる ---
  const e0Row = { ...rLv3On, elite: 0 };
  check("FW S2 E0はspecialMulCanApply=false(素質未解放)", specialMulCanApply(fwOp, fwEntry, e0Row) === false);
  check("FW S2 E0はspecialUiStateがhint", specialUiState(fwOp, fwEntry, e0Row) === "hint", specialUiState(fwOp, fwEntry, e0Row));
  check(
    "FW S2 E0のresolveSpecialCurrentValueは×1のプレビュー",
    JSON.stringify(resolveSpecialCurrentValue(fwOp, fwEntry, e0Row)) === JSON.stringify({ kind: "mul", value: 1 }),
    JSON.stringify(resolveSpecialCurrentValue(fwOp, fwEntry, e0Row)),
  );
  check("FW S2 E2はspecialUiStateがcheckbox(素質解放済み)", specialUiState(fwOp, fwEntry, rLv3On) === "checkbox", specialUiState(fwOp, fwEntry, rLv3On));
  check(
    "FW S2 E2・潜在6・モジュールYLv3のresolveSpecialCurrentValueは×1.55",
    JSON.stringify(resolveSpecialCurrentValue(fwOp, fwEntry, rLv3On)) === JSON.stringify({ kind: "mul", value: 1.55 }),
    JSON.stringify(resolveSpecialCurrentValue(fwOp, fwEntry, rLv3On)),
  );

  // --- 行の潜在セレクトの境目はATK潜在(潜在1-3/4-6)と素質境目
  //     (潜在1-4/5-6)の和になり、「潜在1-3/潜在4/潜在5-6」の3択になる ---
  check(
    "atkPotentialGroups(FW,entry,row) = 潜在1-3/潜在4/潜在5-6の3グループ",
    JSON.stringify(atkPotentialGroups(fwOp, fwEntry, rLv3On)) === JSON.stringify([{ from: 0, to: 2 }, { from: 3, to: 3 }, { from: 4, to: 5 }]),
    JSON.stringify(atkPotentialGroups(fwOp, fwEntry, rLv3On)),
  );
}
{
  // ウィーディS3「蓄水砲配置バフ」: 加算系(requires_module)。実データでは
  // uniequip_002_weedy、Lv1=0/Lv2=0.15/Lv3=0.20(ここではダミーid"m")。
  const weedySpecial = {
    label: "蓄水砲配置バフ",
    description: "蓄水砲(召喚物)が周囲4マス以内にある時、攻撃力が追加upする",
    requiresModule: "m",
    addSelfAtkPctByModuleLevel: [0, 0.15, 0.2],
    mulMultiplier: null,
  };
  const catalog = { operators: [{ ...op(1000, 0, 50), id: "weedy", fkEntries: [{ tags: [], special: weedySpecial }] }], buffers: [] };
  const mk = (moduleId, moduleLv, specialOn) => row({ opId: "weedy", entryIdx: 0, moduleId, moduleLv, specialOn });

  const lv3 = computeTotal(catalog, [mk("m", 3, true)], enemyNeutral, []).results[0];
  check("ウィーディ モジュールX Lv3+ONで+20%", Math.abs(lv3.specialAddPct - 0.2) < 1e-9, lv3.specialAddPct);

  const lv2 = computeTotal(catalog, [mk("m", 2, true)], enemyNeutral, []).results[0];
  check("ウィーディ モジュールX Lv2+ONで+15%", Math.abs(lv2.specialAddPct - 0.15) < 1e-9, lv2.specialAddPct);

  const lv1 = computeTotal(catalog, [mk("m", 1, true)], enemyNeutral, []).results[0];
  check("ウィーディ モジュールX Lv1+ONは+0%(素質強化が付かない)", lv1.specialAddPct === 0, lv1.specialAddPct);

  const noModule = computeTotal(catalog, [mk(null, 3, true)], enemyNeutral, []).results[0];
  check("ウィーディ モジュールX未装備では+0%(適用されない)", noModule.specialAddPct === 0, noModule.specialAddPct);

  const off = computeTotal(catalog, [mk("m", 3, false)], enemyNeutral, []).results[0];
  check("ウィーディ 特殊強化OFFでは+0%", off.specialAddPct === 0, off.specialAddPct);
}
{
  // ブレイズS3「待機ボーナス」: 加算系。実データではuniequip_002_huang、
  // Lv1=0/Lv2=0.04/Lv3=0.06。self_atk_pct基礎値0.712に加算され、Lv3+ONで0.772
  // (939×1.772×4=6656、参照シート実測値と一致)。
  const blazeSpecial = {
    label: "待機ボーナス",
    description: "モジュールXを装備し配置から30秒経過すると、攻撃力が追加upする",
    requiresModule: "m",
    addSelfAtkPctByModuleLevel: [0, 0.04, 0.06],
    mulMultiplier: null,
  };
  const catalog = { operators: [{ ...op(825, 28, 86), id: "blaze", fkEntries: [{ tags: [], special: blazeSpecial }] }], buffers: [] };
  const mk = (moduleLv) => row({ opId: "blaze", entryIdx: 0, multiplier: 4, selfPct: 0.712, moduleId: "m", moduleLv, specialOn: true });

  const lv1 = computeTotal(catalog, [mk(1)], enemyNeutral, []).results[0];
  check("ブレイズ モジュールX Lv1+ONは+0%(素質強化が付かない)", lv1.specialAddPct === 0, lv1.specialAddPct);

  const lv2 = computeTotal(catalog, [mk(2)], enemyNeutral, []).results[0];
  check("ブレイズ モジュールX Lv2+ONは+4%", Math.abs(lv2.specialAddPct - 0.04) < 1e-9, lv2.specialAddPct);

  const lv3 = computeTotal(catalog, [mk(3)], enemyNeutral, []).results[0];
  check("ブレイズ モジュールX Lv3+ONは+6%", Math.abs(lv3.specialAddPct - 0.06) < 1e-9, lv3.specialAddPct);
  approxEqual(lv3.final, 6656, 1, "ブレイズ S3 モジュールX Lv3+ON (self=0.712+0.06=0.772)");
}

console.log("\n=== 鼓舞(インスパイア)ソース(濁心スカジ) ===\n");
// 実データ(character_table.json talents + battle_equip_table.json)の値をそのまま使う。
// 出典・導出の詳細はdata/fk_kill_calc/buffers.yaml末尾のコメント参照。
function skadi2Source(overrides) {
  return {
    id: "skadi2",
    operatorId: "char_1012_skadi2",
    name: "濁心スカジ",
    tags: ["補助"], // profession=SUPPORT, position=RANGED (近距離タグは無い)
    atkBase: 418,
    atkPotential: 27,
    // 潜在4(rank3)で+27(実データに即した単純な all-or-nothing テーブル。
    // シー/夜刀のような複数段階のケースは別途専用フィクスチャで検証する)。
    atkPotentialByRank: [0, 0, 0, 27, 27, 27],
    modules: [
      { id: "uniequip_002_skadi2", typeName: "X", name: "蜕化的残迹", atkByLevel: [26, 32, 35] },
      { id: "uniequip_003_skadi2", typeName: "Y", name: "新生代", atkByLevel: [22, 27, 30] },
    ],
    skills: [
      { skillNum: "2", ratio: 0.6 },
      { skillNum: "3", ratio: 1.1 },
    ],
    // 素質「捕食本能」のrequiredPotentialRank(0始まり)=4(潜在5)。
    // cfg.potential>=4で素質凸ボーナスが乗る。
    talentPotentialRank: 4,
    selfParts: [
      {
        id: "talent",
        label: "素質「捕食本能」(範囲内に他オペがいる)",
        shortLabel: "素質",
        description: null,
        pct: 0.06,
        pctPotentialBonus: 0.03,
        moduleOverride: {
          module: "uniequip_003_skadi2",
          pctByLevel: [0.06, 0.08, 0.09],
          potentialBonusByLevel: [0.03, 0.03, 0.03],
        },
        requiresModule: null,
        pctByModuleLevel: null,
        replaces: null,
        alwaysOn: true,
        defaultOn: false,
      },
      {
        id: "talent_abyssal",
        label: "攻撃範囲内に【アビサルハンター】がいる",
        shortLabel: "素質",
        description: null,
        pct: 0.15,
        pctPotentialBonus: 0.03,
        moduleOverride: {
          module: "uniequip_003_skadi2",
          pctByLevel: [0.15, 0.15, 0.2],
          potentialBonusByLevel: [0.03, 0.03, 0.03],
        },
        requiresModule: null,
        pctByModuleLevel: null,
        replaces: "talent",
        alwaysOn: false,
        defaultOn: false,
      },
      {
        id: "module_x_two_ops",
        label: "攻撃範囲内に他オペ2名以上(モジュールX)",
        shortLabel: "X",
        description: null,
        pct: 0,
        pctPotentialBonus: 0,
        moduleOverride: null,
        requiresModule: "uniequip_002_skadi2",
        pctByModuleLevel: [0.08, 0.08, 0.08],
        replaces: null,
        alwaysOn: false,
        defaultOn: true,
      },
    ],
    ...overrides,
  };
}
function skadi2Cfg(overrides) {
  return {
    on: true,
    skillNum: "2",
    // 潜在ランク(0始まり)。既定はrank3(潜在4=ATK潜在は含むが素質凸[rank4]未満)。
    potential: 3,
    moduleId: null,
    moduleLv: 3,
    buffPct: 0,
    buffIds: [],
    parts: {},
    ...overrides,
  };
}
const podencoBuffer = { id: "podenco", name: "ポデンコ", kind: "pct", value: 0.11, scope: { type: "conditional", targetTags: ["補助"] }, singleTarget: false, bonus: null };
const plasmaBuffer = { id: "plasma", name: "血漿", kind: "pct", value: 0.9, scope: { type: "individual" }, singleTarget: false, bonus: null };
const exusiaiBuffer = { id: "exusiai", name: "エクシア", kind: "pct", value: 0.1, scope: { type: "individual" }, singleTarget: true, bonus: null };

{
  // 参照シート実測値: S2(Xの2名条件OFF, 素質凸ON[潜在5=rank4]) → 480×1.09×0.6=313.9≈314
  const source = skadi2Source();
  const cfg = skadi2Cfg({ skillNum: "2", potential: 4, moduleId: "uniequip_002_skadi2", moduleLv: 3, parts: { module_x_two_ops: false } });
  const result = computeInspireSource(source, cfg, { buffers: [] }, []);
  approxEqual(result.amount, 314, 1, "濁心スカジ S2 鼓舞(Xの2名条件OFF)");
}
{
  // 参照シート実測値: S3(Xの2名条件ON, 素質凸ON[潜在5=rank4]) → 480×1.17×1.1=617.8≈618
  const source = skadi2Source();
  const cfg = skadi2Cfg({ skillNum: "3", potential: 4, moduleId: "uniequip_002_skadi2", moduleLv: 3 }); // module_x_two_opsはdefaultOn=trueのまま
  const result = computeInspireSource(source, cfg, { buffers: [] }, []);
  approxEqual(result.amount, 618, 1, "濁心スカジ S3 鼓舞(Xの2名条件ON)");
}
{
  // ポデンコ(条件付き。対象=補助)ONで鼓舞量が増える(スカジ自身のtagsが補助のため適用される)。
  const source = skadi2Source();
  const cfg = skadi2Cfg({ skillNum: "2", moduleId: null });
  const catalog = { buffers: [podencoBuffer] };
  const without = computeInspireSource(source, cfg, catalog, []);
  const withPodenco = computeInspireSource(source, cfg, catalog, ["podenco"]);
  check("ポデンコONで鼓舞量が増える", withPodenco.amount > without.amount, `${without.amount} -> ${withPodenco.amount}`);
  approxEqual(withPodenco.selfPct - without.selfPct, 0.11, 1e-9, "ポデンコ分の差分は+11%");
}
{
  // 個別バフ(血漿+90%)をソースのbuffIdsに追加すると鼓舞量が増える(スペック変更で追加)。
  // 480×(1+0.09+0.9)×0.6 = 573.12 (素質凸ON[潜在5=rank4], Xの2名条件OFF)。
  const source = skadi2Source();
  const cfg = skadi2Cfg({ skillNum: "2", potential: 4, moduleId: "uniequip_002_skadi2", moduleLv: 3, parts: { module_x_two_ops: false }, buffIds: ["plasma"] });
  const result = computeInspireSource(source, cfg, { buffers: [plasmaBuffer] }, []);
  approxEqual(result.amount, 573.12, 1, "濁心スカジに血漿(個別バフ)を追加すると鼓舞量が増える");
}
{
  // アビサルハンターONは「素質」の値を置き換える(加算ではない)。moduleId=null(Yなし)。
  const source = skadi2Source();
  const withoutAbyssal = computeInspireSelfParts(source, skadi2Cfg({ moduleId: null }));
  check("通常時はtalentパーツのみ適用される", withoutAbyssal.applied.length === 1 && withoutAbyssal.applied[0].id === "talent", withoutAbyssal.applied);
  check("通常時のpctは0.06", Math.abs(withoutAbyssal.pct - 0.06) < 1e-9, withoutAbyssal.pct);

  const withAbyssal = computeInspireSelfParts(source, skadi2Cfg({ moduleId: null, parts: { talent_abyssal: true } }));
  check("アビサルハンターON時はtalent_abyssalのみ適用される(talentは無効化)", withAbyssal.applied.length === 1 && withAbyssal.applied[0].id === "talent_abyssal", withAbyssal.applied);
  check("アビサルハンターON時のpctは0.15(0.06+0.15の加算ではない)", Math.abs(withAbyssal.pct - 0.15) < 1e-9, withAbyssal.pct);
}
{
  // モジュールY(新生代)装備時のLvごとの素質値(素質凸なし[潜在4=rank3]/あり[潜在5=rank4]の両方)。
  const source = skadi2Source();
  const cases = [
    [1, 3, 0.06], [1, 4, 0.09],
    [2, 3, 0.08], [2, 4, 0.11],
    [3, 3, 0.09], [3, 4, 0.12],
  ];
  for (const [lv, potential, expected] of cases) {
    const { pct } = computeInspireSelfParts(source, skadi2Cfg({ moduleId: "uniequip_003_skadi2", moduleLv: lv, potential }));
    check(`モジュールY Lv${lv} 素質凸${potential >= 4 ? "ON" : "OFF"}(潜在${potential + 1}): talent=${expected}`, Math.abs(pct - expected) < 1e-9, pct);
  }
  // アビサルハンター込みのモジュールYレベル別の値も確認する。
  const abyssalCases = [
    [1, 3, 0.15], [1, 4, 0.18],
    [2, 3, 0.15], [2, 4, 0.18],
    [3, 3, 0.2], [3, 4, 0.23],
  ];
  for (const [lv, potential, expected] of abyssalCases) {
    const { pct } = computeInspireSelfParts(source, skadi2Cfg({ moduleId: "uniequip_003_skadi2", moduleLv: lv, potential, parts: { talent_abyssal: true } }));
    check(`モジュールY Lv${lv}+アビサルハンター 素質凸${potential >= 4 ? "ON" : "OFF"}(潜在${potential + 1}): talent_abyssal=${expected}`, Math.abs(pct - expected) < 1e-9, pct);
  }
}
{
  // モジュールXの「2名以上」パーツはXを装備している間だけ有効(実データ確認済み: Lv1〜3で同値+8%)。
  const source = skadi2Source();
  for (const lv of [1, 2, 3]) {
    const { pct } = computeInspireSelfParts(source, skadi2Cfg({ moduleId: "uniequip_002_skadi2", moduleLv: lv }));
    // talent(0.06、素質凸OFF) + module_x_two_ops(0.08) = 0.14
    check(`モジュールX Lv${lv}: talent(0.06)+X(0.08)=0.14`, Math.abs(pct - 0.14) < 1e-9, pct);
  }
  const { pct: withoutX } = computeInspireSelfParts(source, skadi2Cfg({ moduleId: null }));
  check("モジュールX未装備ではXパーツは適用されない(talentのみ0.06)", Math.abs(withoutX - 0.06) < 1e-9, withoutX);
  const { pct: yInstead } = computeInspireSelfParts(source, skadi2Cfg({ moduleId: "uniequip_003_skadi2", moduleLv: 3 }));
  check("モジュールY装備時もXパーツは適用されない(talentのみ0.09)", Math.abs(yInstead - 0.09) < 1e-9, yInstead);
}
{
  // 鼓舞ソースの潜在セレクトの境目はATK加算の変化点(潜在4)∪素質凸の解放境目(潜在5)。
  // 濁心スカジは潜在1-3/潜在4/潜在5-6の3グループになるはず。
  const source = skadi2Source();
  const groups = inspirePotentialGroups(source);
  check(
    "濁心スカジのinspirePotentialGroupsは潜在1-3/潜在4/潜在5-6の3グループ",
    JSON.stringify(groups) === JSON.stringify([{ from: 0, to: 2 }, { from: 3, to: 3 }, { from: 4, to: 5 }]),
    JSON.stringify(groups),
  );
  // 潜在4(rank3)はATK潜在(+27)は乗るが素質凸(rank4未満)は乗らないので、S2のセルフは
  // 6%のまま(9%にならない)。
  const cfgP4 = skadi2Cfg({ skillNum: "2", potential: 3, moduleId: null });
  const { pct } = computeInspireSelfParts(source, cfgP4);
  check("濁心スカジ 潜在4(rank3): 素質凸未解放なのでセルフ6%のまま(9%にならない)", Math.abs(pct - 0.06) < 1e-9, pct);
  const resultP4 = computeInspireSource(source, cfgP4, { buffers: [] }, []);
  approxEqual(resultP4.selfPct, 0.06, 1e-9, "濁心スカジ 潜在4のS2 selfPct");
}
{
  // max-not-sum: 2つの鼓舞ソースがONでも、行が受け取るのは最大の1件だけ(合算しない)。
  const bigSource = { ...skadi2Source(), id: "big", operatorId: "char_big", atkBase: 1000, atkPotential: 0, atkPotentialByRank: [0, 0, 0, 0, 0, 0], skills: [{ skillNum: "2", ratio: 1 }], selfParts: [] };
  const smallSource = { ...skadi2Source(), id: "small", operatorId: "char_small", atkBase: 100, atkPotential: 0, atkPotentialByRank: [0, 0, 0, 0, 0, 0], skills: [{ skillNum: "2", ratio: 1 }], selfParts: [] };
  const catalog = { operators: [], buffers: [], inspireSources: [bigSource, smallSource] };
  const sourceStates = {
    big: skadi2Cfg({ skillNum: "2", moduleId: null }),
    small: skadi2Cfg({ skillNum: "2", moduleId: null }),
  };
  const testRow = { opId: "someone_else", entryIdx: 0, inspireOn: true };
  const applied = computeInspireForRow(catalog, testRow, sourceStates, []);
  check("2ソースON時は最大(big=1000)だけが適用される(合算しない)", !!applied && Math.abs(applied.amount - 1000) < 1e-9, applied);
  check("適用されたソースはbig", applied && applied.sourceId === "big", applied);
  const fixed = { ...testRow, inspireSourceId: "small" };
  const chosen = computeInspireForRow(catalog, fixed, sourceStates);
  check("個別指定は範囲内の1人からだけ受ける", chosen?.sourceId === "small" && chosen.amount === 100, chosen);
  check("受取OFFは固定先を残して停止", !computeInspireForRow(catalog, { ...fixed, inspireOn: false }, sourceStates));
  check("固定先が自分なら受けない", !computeInspireForRow(catalog, { ...fixed, opId: "char_small" }, sourceStates));
  check("固定先がOFFでも最大の人に切り替えない", !computeInspireForRow(catalog, fixed, { big: sourceStates.big }));
  check("他の行は自動で最大のまま", computeInspireForRow(catalog, testRow, sourceStates)?.sourceId === "big");
}
{
  const data = {
    phases: [{ maxLevel: 50 }, { maxLevel: 80 }, { maxLevel: 90 }], costByElite: [16, 18, 20],
    costPotentialByRank: [0, -1, -1, -1, -1, -2],
    modules: [{ id: "X", unlockPhase: 2, unlockLevel: 60, costByLevel: [-1, -2, -3] }],
  };
  const eye = { id: "silverash_alter", source: { operatorId: "caster" }, rules: { recipient: "風雪の眼の左側" } };
  const row = { opId: "ally", elite: 2, potential: 0, level: 59, moduleId: "X", moduleLv: 2 };
  const receives = (updates) => receivesBuff(eye, { ...row, ...updates }, {}, data);
  check("風雪の眼はコスト20で自動OFF。未解放のモジュールは無効", deploymentCost(data, row) === 20 && !receives());
  check("風雪の眼は潜在でコスト19になると自動ON", receives({ potential: 1 }));
  check("配置コストに昇進と装備可能モジュールの段階を反映", receives({ elite: 1 }) &&
    deploymentCost(data, { ...row, level: 60 }) === 18 && receives({ level: 60 }));
  check("風雪の眼は配置コスト不明なら自動で適用しない", !receivesBuff(eye, row, {}, {}));
  check("風雪の眼の手動ON/OFFをコストより優先", receives({ receiving: { silverash_alter: true } }) &&
    !receives({ potential: 1, receiving: { silverash_alter: false } }));
  check("風雪の眼は本人には必ず適用", receives({ opId: "caster", receiving: { silverash_alter: false } }));
}
{
  // row.inspireOn=falseの行には鼓舞が適用されない。
  const source = { ...skadi2Source(), selfParts: [] };
  const catalog = { operators: [], buffers: [], inspireSources: [source] };
  const sourceStates = { skadi2: skadi2Cfg({ skillNum: "2", moduleId: null }) };
  const rowOff = { opId: "someone_else", entryIdx: 0, inspireOn: false };
  check("row.inspireOn=falseなら鼓舞は適用されない", computeInspireForRow(catalog, rowOff, sourceStates, []) === null);
  const rowOn = { opId: "someone_else", entryIdx: 0, inspireOn: true };
  check("row.inspireOn=trueなら鼓舞が適用される", computeInspireForRow(catalog, rowOn, sourceStates, []) !== null);
}
{
  // 鼓舞ソース自身の行にはそのソース自身の鼓舞は乗らない。
  const source = { ...skadi2Source(), selfParts: [] };
  const catalog = { operators: [], buffers: [], inspireSources: [source] };
  const sourceStates = { skadi2: skadi2Cfg({ skillNum: "2", moduleId: null }) };
  const selfRow = { opId: source.operatorId, entryIdx: 0, inspireOn: true };
  check("鼓舞ソース自身の行には自分の鼓舞が乗らない", computeInspireForRow(catalog, selfRow, sourceStates, []) === null);
}
{
  // ソース自身のATKは鼓舞(inspireFlat)の影響を受けない(computeInspireSourceはinspireFlatを
  // 一切足さない=呼び出し元がどんなsourceStatesを渡してもソースの計算結果は変わらない)。
  const source = skadi2Source();
  const cfg = skadi2Cfg({ skillNum: "2", moduleId: null });
  const withoutOtherSources = computeInspireSource(source, cfg, { buffers: [] }, []);
  const withOtherSourcesIgnored = computeInspireSource(source, cfg, { buffers: [] }, []); // 呼び出し方法自体がinspireFlatを持たない
  check("鼓舞ソース自身のATK計算はinspireFlatの影響を受けない(関数自体がその引数を取らない)", withoutOtherSources.amount === withOtherSourcesIgnored.amount);
}
{
  // computeTotalに鼓舞ソース込みで通した時、対象行にinspireFlatとして加算されること。
  const op1000 = { id: "target", name: "target", tags: [], atkBase: 1000, atkPotential: 0, modules: [], fkEntries: [{ tags: [] }] };
  const source = { ...skadi2Source(), selfParts: [] };
  const catalog = { operators: [op1000], buffers: [], inspireSources: [source] };
  const targetRow = { opId: "target", entryIdx: 0, dmgType: "true", potential: 5, moduleId: null, moduleLv: 3, multiplier: 1, selfPct: 0, hits: 1, buffPct: 0, dmgMult: 1, ignoreDef: 0, buffIds: [], specialOn: true, inspireOn: true };
  const sourceStates = { skadi2: skadi2Cfg({ skillNum: "2", moduleId: null }) }; // atk=418+27=445, ratio0.6, self=0 -> amount=267
  const { results } = computeTotal(catalog, [targetRow], enemyNeutral, [], sourceStates);
  const inspireAmount = 445 * 0.6;
  approxEqual(results[0].final, 1000 + inspireAmount, 0.01, "computeTotal経由でも鼓舞がinspireFlatとして加算される");
  check("results[0].inspireAppliedにソースidが入る", results[0].inspireApplied && results[0].inspireApplied.sourceId === "skadi2", results[0].inspireApplied);
}
{
  // state.inspire を持たない古い形のstateもcomputeTotal/suggestにそのまま通せる(後方互換)。
  const catalog = { operators: [{ id: "old2", name: "old2", tags: [], atkBase: 1000, atkPotential: 0, modules: [], fkEntries: [{ tags: [] }] }], buffers: [], inspireSources: [] };
  const oldRow = row({ opId: "old2", entryIdx: 0, dmgType: "true", moduleId: null, hits: 1 });
  const oldState = { v: 1, enemy: { ...enemyNeutral, hp: 500 }, rows: [oldRow], globalBuffIds: [] }; // state.inspire無し
  const { total, killed } = computeTotal(catalog, oldState.rows, oldState.enemy, oldState.globalBuffIds);
  check("state.inspire無しでもcomputeTotalが計算できる(撃破)", killed === true, total);
  const suggestions = suggest(oldState, catalog);
  check("state.inspire無しでもsuggestが空配列を返す(撃破済みのため)", Array.isArray(suggestions) && suggestions.length === 0, suggestions);
}
{
  // 撃破提案: 鼓舞ソースをONにするだけで撃破できる場合、その提案が出て実際に撃破できる。
  const op1000 = { id: "target2", name: "target2", tags: [], atkBase: 1000, atkPotential: 0, modules: [], fkEntries: [{ tags: [] }] };
  const source = { ...skadi2Source(), selfParts: [] };
  const catalog = { operators: [op1000], buffers: [], inspireSources: [source] };
  const targetRow = row({ opId: "target2", entryIdx: 0, dmgType: "true", moduleId: null, hits: 1 }); // final=1000
  const enemy = { ...enemyNeutral, hp: 1200 }; // 鼓舞(スカジ既定cfg、skillNum省略=S2、445×0.6=267)で1267届く
  const state = { v: 1, enemy, rows: [targetRow], globalBuffIds: [], inspire: { sources: {} } };
  const suggestions = suggest(state, catalog);
  const sug = suggestions.find((s) => s.kind === "toggleInspireSource" && s.sourceId === "skadi2");
  check("鼓舞ソースONの提案が出る", !!sug, sug);
  if (sug) {
    const label = describeSuggestion(sug, catalog, state.rows);
    check("提案に説明文がある(toggleInspireSource)", typeof label === "string" && label.length > 0, label);
    const testStates = { [sug.sourceId]: { ...defaultInspireSourceCfg(source), on: true } };
    const after = computeTotal(catalog, state.rows, enemy, [], testStates);
    check("提案の鼓舞ソースをONにすると撃破できる", after.killed === true, after.total);
  }
}
{
  // 撃破提案: 行の鼓舞トグルをONにするだけで撃破できる場合。
  const op1000 = { id: "target3", name: "target3", tags: [], atkBase: 1000, atkPotential: 0, modules: [], fkEntries: [{ tags: [] }] };
  const source = { ...skadi2Source(), selfParts: [] };
  const catalog = { operators: [op1000], buffers: [], inspireSources: [source] };
  const targetRow = row({ opId: "target3", entryIdx: 0, dmgType: "true", moduleId: null, hits: 1, inspireOn: false });
  const enemy = { ...enemyNeutral, hp: 1200 };
  const state = { v: 1, enemy, rows: [targetRow], globalBuffIds: [], inspire: { sources: { skadi2: { ...defaultInspireSourceCfg(source), on: true } } } };
  const suggestions = suggest(state, catalog);
  const sug = suggestions.find((s) => s.kind === "toggleRowInspire");
  check("行の鼓舞トグルONの提案が出る", !!sug, sug);
  if (sug) {
    const label = describeSuggestion(sug, catalog, state.rows);
    check("提案に説明文がある(toggleRowInspire)", typeof label === "string" && label.length > 0, label);
    const testRows = state.rows.map((r2, j) => (j === sug.rowIndex ? { ...r2, inspireOn: true } : r2));
    const after = computeTotal(catalog, testRows, enemy, state.globalBuffIds, state.inspire.sources);
    check("提案の行の鼓舞トグルをONにすると撃破できる", after.killed === true, after.total);
  }
}
{
  // 撃破提案: ONの鼓舞ソースへ個別バフを1件追加するだけで撃破できる場合。
  const op1000 = { id: "target4", name: "target4", tags: [], atkBase: 1000, atkPotential: 0, modules: [], fkEntries: [{ tags: [] }] };
  const source = { ...skadi2Source(), selfParts: [] };
  const catalog = { operators: [op1000], buffers: [plasmaBuffer], inspireSources: [source] };
  const targetRow = row({ opId: "target4", entryIdx: 0, dmgType: "true", moduleId: null, hits: 1 });
  const enemy = { ...enemyNeutral, hp: 1300 }; // 鼓舞267では届かないが+血漿90%(445×1.9×0.6=507)で届く
  const state = {
    v: 1, enemy, rows: [targetRow], globalBuffIds: [],
    inspire: { sources: { skadi2: { ...defaultInspireSourceCfg(source), on: true } } },
  };
  const suggestions = suggest(state, catalog);
  const sug = suggestions.find((s) => s.kind === "addSourceIndividualBuff" && s.sourceId === "skadi2");
  check("鼓舞ソースへの個別バフ追加提案が出る", !!sug, sug);
  if (sug) {
    const label = describeSuggestion(sug, catalog, state.rows);
    check("提案に説明文がある(addSourceIndividualBuff)", typeof label === "string" && label.length > 0, label);
    const testStates = { skadi2: { ...state.inspire.sources.skadi2, buffIds: [...state.inspire.sources.skadi2.buffIds, sug.buffId] } };
    const after = computeTotal(catalog, state.rows, enemy, [], testStates);
    check("提案の個別バフを鼓舞ソースへ追加すると撃破できる", after.killed === true, after.total);
  }
}
{
  // single_target(エクシア)の⚠は行と鼓舞ソースを跨いで検出される(スペック変更)。
  const source = { ...skadi2Source(), selfParts: [] };
  const catalog = { operators: [{ ...op(1000, 0, null), id: "p2", fkEntries: [{ tags: [] }] }], buffers: [exusiaiBuffer], inspireSources: [source] };
  const rows1 = [row({ opId: "p2", entryIdx: 0, moduleId: null, buffIds: ["exusiai"] })];
  const sourceStates = { skadi2: { ...defaultInspireSourceCfg(source), on: true, buffIds: ["exusiai"] } };
  const conflicts = findSingleTargetConflicts(catalog, rows1, sourceStates);
  check("エクシアを行とソース両方で選ぶと⚠が両方で検出される", conflicts.has("exusiai"), conflicts);

  const sourceStatesOff = { skadi2: { ...defaultInspireSourceCfg(source), on: false, buffIds: ["exusiai"] } };
  const conflictsSourceOff = findSingleTargetConflicts(catalog, rows1, sourceStatesOff);
  check("ソースがOFFの間はソース側の選択を数えない(⚠出ない)", !conflictsSourceOff.has("exusiai"), conflictsSourceOff);
}

console.log("\n=== バフ調整: 「全員」タグ・exclusiveGroup（前衛アーミヤ） ===\n");
{
  const amiyaNormal = { id: "amiya_guard_normal", name: "前衛アーミヤ(通常)", kind: "pct", value: 0.07, scope: { type: "conditional", targetTags: ["全員"] }, singleTarget: false, bonus: null, exclusiveGroup: "amiya_guard" };
  const amiyaSkill = { id: "amiya_guard_skill", name: "前衛アーミヤ(スキル中)", kind: "pct", value: 0.14, scope: { type: "conditional", targetTags: ["全員"] }, singleTarget: false, bonus: null, exclusiveGroup: "amiya_guard" };
  const catalog = { operators: [], buffers: [amiyaNormal, amiyaSkill], inspireSources: [] };
  const sniperEntry = { tags: ["狙撃"] };
  const noTagEntry = { tags: [] };
  const r = row({ buffIds: [] });

  const b1 = computeBuffBreakdown(r, sniperEntry, catalog, ["amiya_guard_normal"]);
  approxEqual(b1.conditionalPct, 0.07, 1e-9, "「全員」の条件付きバフは狙撃の行にも効く(+7%)");
  const b2 = computeBuffBreakdown(r, noTagEntry, catalog, ["amiya_guard_skill"]);
  approxEqual(b2.conditionalPct, 0.14, 1e-9, "「全員」の条件付きバフはタグの無い行にも効く(+14%)");
  const b3 = computeBuffBreakdown(r, sniperEntry, catalog, ["amiya_guard_normal", "amiya_guard_skill"]);
  approxEqual(b3.conditionalPct, 0.14, 1e-9, "同じexclusiveGroupが両方ONでも合算せず最大値(14%)だけ効く");
  check("exclusiveGroupで外れた方は適用一覧に出ない",
    b3.appliedConditional.length === 1 && b3.appliedConditional[0].id === "amiya_guard_skill", b3.appliedConditional);
}

console.log("\n=== 条件付きバフの動的値解決(resolveConditionalValue) ===\n");
// 実データ(character_table.json talents + battle_equip_table.json)の値をそのまま
// 使う。出典・導出の詳細はdata/fk_kill_calc/buffers.yamlのconditional各行のnote参照。
{
  // エイヤ(talent0.atk): E1(.07/潜在6で.09)/E2(.14/潜在6で.16)、
  // モジュールX Lv2(.18/潜在6で.20)/Lv3(.22/潜在6で.24)。両軸(elite/potential)が変化し、
  // モジュールも値を変えるので3軸とも見せる想定。
  const aya = {
    id: "aya",
    name: "エイヤ",
    kind: "pct",
    value: 0.24,
    scope: { type: "conditional", targetTags: ["術師"] },
    singleTarget: false,
    bonus: null,
    source: {
      operatorId: "char_180_amgoat",
      operatorName: "エイヤ",
      talent: {
        valuesByEliteAndPotential: [
          [0, 0, 0, 0, 0, 0],
          [0.07, 0.07, 0.07, 0.07, 0.07, 0.09],
          [0.14, 0.14, 0.14, 0.14, 0.14, 0.16],
        ],
        eliteVaries: true,
        potentialVaries: true,
        modules: [
          {
            moduleId: "uniequip_002_amgoat",
            typeName: "X",
            name: "エイヤ用X",
            valuesByLevelAndPotential: [
              [0.14, 0.14, 0.14, 0.14, 0.14, 0.16],
              [0.18, 0.18, 0.18, 0.18, 0.18, 0.2],
              [0.22, 0.22, 0.22, 0.22, 0.22, 0.24],
            ],
          },
        ],
      },
      skill: null,
      defaults: { elite: 2, potential: 5, moduleId: "uniequip_002_amgoat", moduleLevel: 3, skillLevel: 1 },
    },
  };
  check("エイヤ: デフォルト設定(E2/潜在6/モジュールXLv3)で+24%", Math.abs(resolveConditionalValue(aya, {}) - 0.24) < 1e-9, resolveConditionalValue(aya, {}));
  check("エイヤ: E1/潜在6/モジュール無しで+9%", Math.abs(resolveConditionalValue(aya, { elite: 1, potential: 5, moduleId: null }) - 0.09) < 1e-9);
  check("エイヤ: E2/潜在1(0-indexed)/モジュール無しで+14%", Math.abs(resolveConditionalValue(aya, { elite: 2, potential: 0, moduleId: null }) - 0.14) < 1e-9);
  check("エイヤ: モジュールXのLv2/潜在1で+18%", Math.abs(resolveConditionalValue(aya, { moduleId: "uniequip_002_amgoat", moduleLevel: 2, potential: 0 }) - 0.18) < 1e-9);
  check("エイヤ: 潜在の選択肢は潜在1-5/潜在6の2つ", JSON.stringify(talentPotentialGroups(aya.source.talent)) === JSON.stringify([{ from: 0, to: 4 }, { from: 5, to: 5 }]), JSON.stringify(talentPotentialGroups(aya.source.talent)));
  check("エイヤ: E1ではモジュールX Lv3を選んでいても無視される(+9%)", Math.abs(resolveConditionalValue(aya, { elite: 1, potential: 5, moduleId: "uniequip_002_amgoat", moduleLevel: 3 }) - 0.09) < 1e-9, resolveConditionalValue(aya, { elite: 1, potential: 5, moduleId: "uniequip_002_amgoat", moduleLevel: 3 }));
  check("エイヤ: モジュールXのLv1は素質未強化(E2/潜在6で+16%)", Math.abs(resolveConditionalValue(aya, { moduleId: "uniequip_002_amgoat", moduleLevel: 1, potential: 5 }) - 0.16) < 1e-9, resolveConditionalValue(aya, { moduleId: "uniequip_002_amgoat", moduleLevel: 1, potential: 5 }));
}
{
  // ポデンコ: モジュールXの上書きが値を変えない(dedupe)ので、Rust側はmodulesを空Vecで
  // 返す想定。JS側はmodulesが空ならmoduleId未選択のまま扱う(ベース値を使う)。
  const podenco = {
    id: "podenco",
    name: "ポデンコ",
    kind: "pct",
    value: 0.11,
    scope: { type: "conditional", targetTags: ["補助"] },
    singleTarget: false,
    bonus: null,
    source: {
      operatorId: "char_258_podego",
      operatorName: "ポデンコ",
      talent: {
        valuesByEliteAndPotential: [
          [0, 0, 0, 0, 0, 0],
          [0.05, 0.05, 0.05, 0.05, 0.07, 0.07],
          [0.09, 0.09, 0.09, 0.09, 0.11, 0.11],
        ],
        eliteVaries: true,
        potentialVaries: true,
        modules: [],
      },
      skill: null,
      defaults: { elite: 2, potential: 5, moduleId: null, moduleLevel: 3, skillLevel: 1 },
    },
  };
  check("ポデンコ: 潜在の選択肢は潜在1-4/潜在5-6の2つ", JSON.stringify(talentPotentialGroups(podenco.source.talent)) === JSON.stringify([{ from: 0, to: 3 }, { from: 4, to: 5 }]), JSON.stringify(talentPotentialGroups(podenco.source.talent)));
  check("潜在グループ: 全潜在で値が違えば6つ(Castle型)", talentPotentialGroups({ valuesByEliteAndPotential: [[0.1, 0.12, 0.14, 0.16, 0.18, 0.2]], modules: [] }).length === 6);
  check("ポデンコ: modules軸が空(dedupeで隠れる)", podenco.source.talent.modules.length === 0);
  check("ポデンコ: デフォルトで+11%", Math.abs(resolveConditionalValue(podenco, {}) - 0.11) < 1e-9, resolveConditionalValue(podenco, {}));
}
{
  // ズィマー: スキルLv別blackboard由来(素質ではない)。L1..L10 = .25,.30,.35,.35,.40,.45,.45,.50,.55,.60。
  const zima = {
    id: "zima",
    name: "ズィマー",
    kind: "pct",
    value: 0.6,
    scope: { type: "conditional", targetTags: ["先鋒"] },
    singleTarget: false,
    bonus: null,
    source: {
      operatorId: "char_115_headbr",
      operatorName: "ズィマー",
      talent: null,
      skill: { skillNum: "2", skillLabel: "乌萨斯战吼", valuesByLevel: [0.25, 0.3, 0.35, 0.35, 0.4, 0.45, 0.45, 0.5, 0.55, 0.6] },
      defaults: { elite: 2, potential: 5, moduleId: null, moduleLevel: 3, skillLevel: 10 },
    },
  };
  check("ズィマー: デフォルト(特化3=Lv10)で+60%", Math.abs(resolveConditionalValue(zima, {}) - 0.6) < 1e-9, resolveConditionalValue(zima, {}));
  check("ズィマー: Lv1で+25%", Math.abs(resolveConditionalValue(zima, { skillLevel: 1 }) - 0.25) < 1e-9);
  check("ズィマー: Lv8(特化1)で+50%", Math.abs(resolveConditionalValue(zima, { skillLevel: 8 }) - 0.5) < 1e-9);
}
{
  // スズラン: ベースにatkキーが無い(常に0)。モジュールXを装備して初めて効果が出る。
  const suzuran = {
    id: "suzuran",
    name: "スズラン",
    kind: "pct",
    value: 0.09,
    scope: { type: "conditional", targetTags: ["補助"] },
    singleTarget: false,
    bonus: null,
    source: {
      operatorId: "char_358_lisa",
      operatorName: "スズラン",
      talent: {
        valuesByEliteAndPotential: [[0, 0, 0, 0, 0, 0], [0, 0, 0, 0, 0, 0], [0, 0, 0, 0, 0, 0]],
        eliteVaries: false,
        potentialVaries: false,
        modules: [
          { moduleId: "uniequip_002_lisa", typeName: "X", name: "スズラン用X", valuesByLevelAndPotential: [[0, 0, 0, 0, 0, 0], [0.06, 0.06, 0.06, 0.06, 0.06, 0.06], [0.09, 0.09, 0.09, 0.09, 0.09, 0.09]] },
        ],
      },
      skill: null,
      defaults: { elite: 2, potential: 5, moduleId: "uniequip_002_lisa", moduleLevel: 3, skillLevel: 1 },
    },
  };
  check("スズラン: デフォルト(モジュールXLv3)で+9%", Math.abs(resolveConditionalValue(suzuran, {}) - 0.09) < 1e-9, resolveConditionalValue(suzuran, {}));
  check("スズラン: モジュール未装備では0%(ヒント表示のトリガー)", resolveConditionalValue(suzuran, { moduleId: null }) === 0);
  check("スズラン: eliteVaries/potentialVariesはどちらもfalse", !suzuran.source.talent.eliteVaries && !suzuran.source.talent.potentialVaries);
}
{
  // 前衛アーミヤ: toggle(スキル中は効果2倍)。E1(.04)/E2(.07)、モジュールX Lv2(.08)/Lv3(.09)。
  const amiya = {
    id: "amiya_guard",
    name: "前衛アーミヤ",
    kind: "pct",
    value: 0.09,
    scope: { type: "conditional", targetTags: ["全員"] },
    singleTarget: false,
    bonus: null,
    toggle: { label: "スキル中(効果2倍)", mult: 2 },
    source: {
      operatorId: "char_1001_amiya2",
      operatorName: "前衛アーミヤ",
      talent: {
        valuesByEliteAndPotential: [[0, 0, 0, 0, 0, 0], [0.04, 0.04, 0.04, 0.04, 0.04, 0.04], [0.07, 0.07, 0.07, 0.07, 0.07, 0.07]],
        eliteVaries: true,
        potentialVaries: false,
        modules: [
          { moduleId: "uniequip_002_amiya2", typeName: "X", name: "アーミヤ用X", valuesByLevelAndPotential: [[0.07, 0.07, 0.07, 0.07, 0.07, 0.07], [0.08, 0.08, 0.08, 0.08, 0.08, 0.08], [0.09, 0.09, 0.09, 0.09, 0.09, 0.09]] },
        ],
      },
      skill: null,
      defaults: { elite: 2, potential: 5, moduleId: "uniequip_002_amiya2", moduleLevel: 3, skillLevel: 1 },
    },
  };
  check("前衛アーミヤ: デフォルト(トグルOFF)で+9%", Math.abs(resolveConditionalValue(amiya, {}) - 0.09) < 1e-9, resolveConditionalValue(amiya, {}));
  check("前衛アーミヤ: トグルONで2倍(+18%)", Math.abs(resolveConditionalValue(amiya, { toggleOn: true }) - 0.18) < 1e-9, resolveConditionalValue(amiya, { toggleOn: true }));
}
{
  // 異格エクシア: bonus.multで基本値の2倍(置き換え)。computeBuffBreakdown経由で確認する
  // (bonusの適用はresolveConditionalValueではなくcomputeBuffBreakdown側の責務のため)。
  const exusiaiAlterSourced = {
    id: "exusiai_alter",
    name: "異格エクシア",
    kind: "pct",
    value: 0.13,
    scope: { type: "conditional", targetTags: ["弾薬スキル"] },
    singleTarget: false,
    bonus: { targetTags: ["ラテラーノ"], value: null, mult: 2, note: null },
    source: {
      operatorId: "char_1041_angel2",
      operatorName: "異格エクシア",
      talent: {
        valuesByEliteAndPotential: [[0, 0, 0, 0, 0, 0], [0, 0, 0, 0, 0, 0], [0.09, 0.09, 0.13, 0.13, 0.13, 0.13]],
        eliteVaries: true,
        potentialVaries: true,
        modules: [],
      },
      skill: null,
      defaults: { elite: 2, potential: 5, moduleId: null, moduleLevel: 3, skillLevel: 1 },
    },
  };
  const catalog = { buffers: [exusiaiAlterSourced] };
  const b1 = computeBuffBreakdown(row({ buffIds: [] }), { tags: ["弾薬スキル"] }, catalog, ["exusiai_alter"]);
  approxEqual(b1.conditionalPct, 0.13, 1e-9, "異格エクシア(source化後): 弾薬スキルのみは基本値13%");
  const b2 = computeBuffBreakdown(row({ buffIds: [] }), { tags: ["弾薬スキル", "ラテラーノ"] }, catalog, ["exusiai_alter"]);
  approxEqual(b2.conditionalPct, 0.26, 1e-9, "異格エクシア(source化後): ラテラーノ勢はbonus.multで基本値の2倍(26%)");
}

console.log("\n=== state移行(前衛アーミヤの2エントリ→1エントリ+toggle、globalBuffLevelsのデフォルト補完) ===\n");
{
  const amiyaGuard = {
    id: "amiya_guard",
    name: "前衛アーミヤ",
    kind: "pct",
    value: 0.09,
    scope: { type: "conditional", targetTags: ["全員"] },
    singleTarget: false,
    bonus: null,
    toggle: { label: "スキル中(効果2倍)", mult: 2 },
    source: {
      operatorId: "char_1001_amiya2",
      operatorName: "前衛アーミヤ",
      talent: { valuesByEliteAndPotential: [[0,0,0,0,0,0],[0.04,0.04,0.04,0.04,0.04,0.04],[0.07,0.07,0.07,0.07,0.07,0.07]], eliteVaries: true, potentialVaries: false, modules: [] },
      skill: null,
      defaults: { elite: 2, potential: 5, moduleId: null, moduleLevel: 3, skillLevel: 1 },
    },
  };
  const catalog = { operators: [], buffers: [amiyaGuard], inspireSources: [] };

  // amiya_guard_skillがONだったstate → amiya_guard + toggleOn=trueに移行する。
  const oldSkillState = { v: 1, enemy: { hp: 0, def: 0, res: 0, defFlat: 0, defPct: 0, resFlat: 0, vulnPct: 0 }, rows: [], globalBuffIds: ["amiya_guard_skill"] };
  const { state: migratedSkill } = dropStaleRows(oldSkillState, catalog);
  check("amiya_guard_skillはamiya_guardへ移行される", migratedSkill.globalBuffIds.includes("amiya_guard") && !migratedSkill.globalBuffIds.includes("amiya_guard_skill"), migratedSkill.globalBuffIds);
  check("amiya_guard_skillだった場合、toggleOn=trueへ移行される", migratedSkill.globalBuffLevels.amiya_guard.toggleOn === true, migratedSkill.globalBuffLevels);

  // amiya_guard_normalがONだったstate → amiya_guard(toggleOn=falseのまま)に移行する。
  const oldNormalState = { v: 1, enemy: { hp: 0, def: 0, res: 0, defFlat: 0, defPct: 0, resFlat: 0, vulnPct: 0 }, rows: [], globalBuffIds: ["amiya_guard_normal"] };
  const { state: migratedNormal } = dropStaleRows(oldNormalState, catalog);
  check("amiya_guard_normalはamiya_guardへ移行される", migratedNormal.globalBuffIds.includes("amiya_guard"), migratedNormal.globalBuffIds);
  check("amiya_guard_normalだった場合、toggleOnはfalseのまま", migratedNormal.globalBuffLevels.amiya_guard.toggleOn === false);

  // globalBuffLevelsが無い/欠損しているstateでも、source付きバフのデフォルトが補われる。
  const bareState = { v: 1, enemy: { hp: 0, def: 0, res: 0, defFlat: 0, defPct: 0, resFlat: 0, vulnPct: 0 }, rows: [], globalBuffIds: [] };
  const { state: cleanedBare } = dropStaleRows(bareState, catalog);
  check(
    "globalBuffLevels無しのstateにもamiya_guardのデフォルトが補われる",
    cleanedBare.globalBuffLevels.amiya_guard && cleanedBare.globalBuffLevels.amiya_guard.elite === 2 && cleanedBare.globalBuffLevels.amiya_guard.toggleOn === false,
    cleanedBare.globalBuffLevels,
  );
}

console.log("\n=== 個別バフの動的値解決(talent×scale/base_pct×scale/stage/max_targets_by_module) ===\n");
// 実データ(character_table.json talents + skill_table.json blackboard_by_level)の
// 値をそのまま使う。出典・導出の詳細はdata/fk_kill_calc/buffers.yamlのindividual各行のnote参照。
{
  // ワルファリンS2(skill_num=2のblackboard"atk"そのもの。スキルLvで解決する)。
  const plasma = {
    id: "plasma",
    name: "ワルファリンS2",
    kind: "pct",
    value: 0.9,
    scope: { type: "individual" },
    singleTarget: true,
    bonus: null,
    source: {
      operatorId: "char_171_bldsk",
      operatorName: "ワルファリン",
      talent: null,
      skill: { skillNum: "2", skillLabel: "不安定血漿", valuesByLevel: [0.3, 0.35, 0.4, 0.45, 0.5, 0.55, 0.6, 0.7, 0.8, 0.9], varies: true },
      scale: null,
      basePct: null,
      stage: null,
      maxTargetsByModule: null,
      defaults: { elite: 2, potential: 5, moduleId: null, moduleLevel: 3, skillLevel: 10, stageIndex: 1 },
    },
  };
  check("ワルファリンS2: デフォルト(特化3=Lv10)で+90%", Math.abs(resolveConditionalValue(plasma, {}) - 0.9) < 1e-9, resolveConditionalValue(plasma, {}));
  check("ワルファリンS2: Lv1で+30%", Math.abs(resolveConditionalValue(plasma, { skillLevel: 1 }) - 0.3) < 1e-9);
  check("ワルファリンS2はsingleTarget=true", plasma.singleTarget === true);
}
{
  // アS3(skill_num=3のblackboard"atk"そのもの。スキルLvで解決する)。
  const durian = {
    id: "durian",
    name: "アS3",
    kind: "pct",
    value: 0.5,
    scope: { type: "individual" },
    singleTarget: true,
    bonus: null,
    source: {
      operatorId: "char_225_haak",
      operatorName: "ア",
      talent: null,
      skill: { skillNum: "3", skillLabel: "劇性増強剤・ドリアン", valuesByLevel: [0.25, 0.25, 0.25, 0.3, 0.3, 0.3, 0.35, 0.4, 0.45, 0.5], varies: true },
      scale: null,
      basePct: null,
      stage: null,
      maxTargetsByModule: null,
      defaults: { elite: 2, potential: 5, moduleId: null, moduleLevel: 3, skillLevel: 10, stageIndex: 1 },
    },
  };
  check("アS3: デフォルト(特化3=Lv10)で+50%", Math.abs(resolveConditionalValue(durian, {}) - 0.5) < 1e-9, resolveConditionalValue(durian, {}));
  check("アS3: Lv1で+25%", Math.abs(resolveConditionalValue(durian, { skillLevel: 1 }) - 0.25) < 1e-9);
  check("アS3はsingleTarget=true", durian.singleTarget === true);
}
{
  // スプリアS2(スキルLvで解決する。single_targetでもある)。
  const sprria = {
    id: "sprria_s2",
    name: "スプリアS2",
    kind: "pct",
    value: 0.3,
    scope: { type: "individual" },
    singleTarget: true,
    bonus: null,
    source: {
      operatorId: "char_4015_spuria",
      operatorName: "スプリア",
      talent: null,
      skill: { skillNum: "2", skillLabel: "インスタントカスタム", valuesByLevel: [0.1, 0.1, 0.1, 0.15, 0.15, 0.15, 0.2, 0.2, 0.25, 0.3], varies: true },
      scale: null,
      basePct: null,
      stage: null,
      maxTargetsByModule: null,
      defaults: { elite: 2, potential: 5, moduleId: null, moduleLevel: 3, skillLevel: 10, stageIndex: 1 },
    },
  };
  check("スプリアS2: デフォルト(特化3=Lv10)で+30%(旧固定20%から変更)", Math.abs(resolveConditionalValue(sprria, {}) - 0.3) < 1e-9, resolveConditionalValue(sprria, {}));
}
{
  // スワイヤーS1: talent0.atk(E0.03/E1.06/E2.10、潜在1〜5と潜在6の2段)×スキル1の
  // talent_scale(全レベル2.0固定。varies=falseなのでスキル軸は非表示)。
  const swireTalent = {
    valuesByEliteAndPotential: [
      [0.03, 0.03, 0.03, 0.03, 0.03, 0.05],
      [0.06, 0.06, 0.06, 0.06, 0.06, 0.08],
      [0.1, 0.1, 0.1, 0.1, 0.1, 0.12],
    ],
    eliteVaries: true,
    potentialVaries: true,
    modules: [],
  };
  const swireS1 = {
    id: "swire_s1",
    name: "スワイヤーS1",
    kind: "pct",
    value: 0.24,
    scope: { type: "individual" },
    singleTarget: false,
    bonus: null,
    source: {
      operatorId: "char_308_swire",
      operatorName: "スワイヤー",
      talent: swireTalent,
      skill: null,
      scale: { skillNum: "1", skillLabel: "統括指揮", valuesByLevel: [2, 2, 2, 2, 2, 2, 2, 2, 2, 2], varies: false },
      basePct: null,
      stage: null,
      maxTargetsByModule: null,
      defaults: { elite: 2, potential: 5, moduleId: null, moduleLevel: 3, skillLevel: 1, stageIndex: 1 },
    },
  };
  check("スワイヤーS1: デフォルト(E2/潜在6)で0.12×2=+24%", Math.abs(resolveConditionalValue(swireS1, {}) - 0.24) < 1e-9, resolveConditionalValue(swireS1, {}));
  check("スワイヤーS1: E2/潜在1(0-indexed)で0.10×2=+20%", Math.abs(resolveConditionalValue(swireS1, { elite: 2, potential: 0 }) - 0.2) < 1e-9, resolveConditionalValue(swireS1, { elite: 2, potential: 0 }));
  check("スワイヤーS1: scaleのvaries=falseなのでスキル軸は非表示想定", swireS1.source.scale.varies === false);

  // スワイヤーS2: 同じtalentにスキル2のtalent_scale(2.1〜3.0、varies=true)を掛ける。
  const swireS2 = {
    ...swireS1,
    id: "swire_s2",
    name: "スワイヤーS2",
    value: 0.36,
    source: {
      ...swireS1.source,
      scale: { skillNum: "2", skillLabel: "協同作戦", valuesByLevel: [2.1, 2.2, 2.3, 2.4, 2.5, 2.6, 2.7, 2.8, 2.9, 3.0], varies: true },
      defaults: { elite: 2, potential: 5, moduleId: null, moduleLevel: 3, skillLevel: 10, stageIndex: 1 },
    },
  };
  check("スワイヤーS2: デフォルト(E2/潜在6/Lv10)で0.12×3.0=+36%", Math.abs(resolveConditionalValue(swireS2, {}) - 0.36) < 1e-9, resolveConditionalValue(swireS2, {}));
  check("スワイヤーS2: Lv1で0.12×2.1=+25.2%", Math.abs(resolveConditionalValue(swireS2, { skillLevel: 1 }) - 0.252) < 1e-9, resolveConditionalValue(swireS2, { skillLevel: 1 }));
  check("スワイヤーS2: scaleのvaries=trueなのでスキル軸は表示想定", swireS2.source.scale.varies === true);
}
{
  // ステインレスS1: base_pct(0.12。トークンのため素質値ではない)×スキル1のfake_scale
  // (2〜4)。トグル「装置2台」でON時は解決値に×2。
  const stainless = {
    id: "stainless_s1",
    name: "ステインレスS1",
    kind: "pct",
    value: 0.48,
    scope: { type: "individual" },
    singleTarget: false,
    bonus: null,
    toggle: { label: "装置2台（×2）", mult: 2 },
    source: {
      operatorId: "char_4072_ironmn",
      operatorName: "ステインレス",
      talent: null,
      skill: null,
      scale: { skillNum: "1", skillLabel: "ハイパーブースト", valuesByLevel: [2, 2, 2, 2.5, 2.5, 2.5, 3, 3.5, 3.5, 4], varies: true },
      basePct: 0.12,
      stage: null,
      maxTargetsByModule: null,
      defaults: { elite: 2, potential: 5, moduleId: null, moduleLevel: 3, skillLevel: 10, stageIndex: 1 },
    },
  };
  check("ステインレスS1: デフォルト(Lv10)で0.12×4=+48%", Math.abs(resolveConditionalValue(stainless, {}) - 0.48) < 1e-9, resolveConditionalValue(stainless, {}));
  check("ステインレスS1: SLv7(0-indexed6)で0.12×3=+36%", Math.abs(resolveConditionalValue(stainless, { skillLevel: 7 }) - 0.36) < 1e-9, resolveConditionalValue(stainless, { skillLevel: 7 }));
  check("ステインレスS1: トグルON(装置2台)で0.48×2=+96%", Math.abs(resolveConditionalValue(stainless, { toggleOn: true }) - 0.96) < 1e-9, resolveConditionalValue(stainless, { toggleOn: true }));
}
{
  // ナスティS3: スキルLvではなく段階(1〜3段階)で値が変わる(.20/.40/.60)。
  const nasty = {
    id: "nasty_s3",
    name: "ナスティS3",
    kind: "pct",
    value: 0.6,
    scope: { type: "individual" },
    singleTarget: false,
    bonus: null,
    source: {
      operatorId: "char_4212_nasti",
      operatorName: "ナスティ",
      talent: null,
      skill: null,
      scale: null,
      basePct: null,
      stage: { skillId: "sktok_nasti_nstbld", skillLabel: "止まり木", values: [0.2, 0.4, 0.6], labels: ["1段階", "2段階", "3段階"] },
      maxTargetsByModule: null,
      defaults: { elite: 2, potential: 5, moduleId: null, moduleLevel: 3, skillLevel: 1, stageIndex: 3 },
    },
  };
  check("ナスティS3: デフォルト(3段階)で+60%", Math.abs(resolveConditionalValue(nasty, {}) - 0.6) < 1e-9, resolveConditionalValue(nasty, {}));
  check("ナスティS3: 1段階目で+20%", Math.abs(resolveConditionalValue(nasty, { stageIndex: 1 }) - 0.2) < 1e-9, resolveConditionalValue(nasty, { stageIndex: 1 }));
  check("ナスティS3: 2段階目で+40%", Math.abs(resolveConditionalValue(nasty, { stageIndex: 2 }) - 0.4) < 1e-9);
}
{
  // エクシア: 素質talent1.atk(E2のみ。潜在1=.06/潜在6=.08)。モジュールX Lv2は素質未強化と
  // 同値(.06/.08)、Lv3で.08/.10。モジュールX Lv2以上装備で対象2名(max_targets_by_module)。
  const exusiai = {
    id: "exusiai",
    name: "エクシア",
    kind: "pct",
    value: 0.1,
    scope: { type: "individual" },
    singleTarget: true,
    bonus: null,
    source: {
      operatorId: "char_103_angel",
      operatorName: "エクシア",
      talent: {
        valuesByEliteAndPotential: [
          [0, 0, 0, 0, 0, 0],
          [0, 0, 0, 0, 0, 0],
          [0.06, 0.06, 0.06, 0.06, 0.06, 0.08],
        ],
        eliteVaries: true,
        potentialVaries: true,
        modules: [
          {
            moduleId: "uniequip_002_angel",
            typeName: "X",
            name: "エクシアの傑作",
            valuesByLevelAndPotential: [
              [0.06, 0.06, 0.06, 0.06, 0.06, 0.08],
              [0.06, 0.06, 0.06, 0.06, 0.06, 0.08],
              [0.08, 0.08, 0.08, 0.08, 0.08, 0.1],
            ],
          },
        ],
      },
      skill: null,
      scale: null,
      basePct: null,
      stage: null,
      maxTargetsByModule: { moduleId: "uniequip_002_angel", minLevel: 2, count: 2 },
      defaults: { elite: 2, potential: 5, moduleId: "uniequip_002_angel", moduleLevel: 3, skillLevel: 1, stageIndex: 1 },
    },
  };
  check("エクシア: デフォルト(E2/潜在6/モジュールXLv3)で+10%", Math.abs(resolveConditionalValue(exusiai, {}) - 0.1) < 1e-9, resolveConditionalValue(exusiai, {}));
  check("エクシア: E0/E1は0(素質未解放)", resolveConditionalValue(exusiai, { elite: 0 }) === 0 && resolveConditionalValue(exusiai, { elite: 1 }) === 0);
  check("エクシア: モジュールXLv3/潜在1(0-indexed)で+8%", Math.abs(resolveConditionalValue(exusiai, { potential: 0 }) - 0.08) < 1e-9, resolveConditionalValue(exusiai, { potential: 0 }));

  // findSingleTargetConflicts: モジュールXLv2以上装備時は2行まで警告なし、3行目からは警告。
  const catalog = { buffers: [exusiai] };
  const levelsDefault = { exusiai: { elite: 2, potential: 5, moduleId: "uniequip_002_angel", moduleLevel: 3, skillLevel: 1, stageIndex: 1, toggleOn: false } };
  const rows2 = [row({ opId: "a", buffIds: ["exusiai"] }), row({ opId: "b", buffIds: ["exusiai"] })];
  check("エクシア: モジュールXLv2以上装備(デフォルト)で2行選んでも警告なし", !findSingleTargetConflicts(catalog, rows2, {}, levelsDefault).has("exusiai"));
  const rows3 = [...rows2, row({ opId: "c", buffIds: ["exusiai"] })];
  check("エクシア: モジュールXLv2以上装備でも3行選ぶと警告", findSingleTargetConflicts(catalog, rows3, {}, levelsDefault).has("exusiai"));
  const levelsNoModule = { exusiai: { elite: 2, potential: 5, moduleId: null, moduleLevel: 3, skillLevel: 1, stageIndex: 1, toggleOn: false } };
  check("エクシア: モジュール未装備なら2行でも警告(上限1のまま)", findSingleTargetConflicts(catalog, rows2, {}, levelsNoModule).has("exusiai"));
  const levelsLv1 = { exusiai: { elite: 2, potential: 5, moduleId: "uniequip_002_angel", moduleLevel: 1, skillLevel: 1, stageIndex: 1, toggleOn: false } };
  check("エクシア: モジュールXLv1(min_level未満)なら2行でも警告", findSingleTargetConflicts(catalog, rows2, {}, levelsLv1).has("exusiai"));
}
{
  // ワルファリンS2/アS3もsingle_targetなので、2行で選ぶと警告が出ること。
  const plasmaBuf = { id: "plasma", name: "ワルファリンS2", kind: "pct", scope: { type: "individual" }, singleTarget: true, source: null, value: 0.9 };
  const durianBuf = { id: "durian", name: "アS3", kind: "pct", scope: { type: "individual" }, singleTarget: true, source: null, value: 0.5 };
  const catalog = { buffers: [plasmaBuf, durianBuf] };
  const plasmaRows2 = [row({ opId: "a", buffIds: ["plasma"] }), row({ opId: "b", buffIds: ["plasma"] })];
  check("ワルファリンS2: 2行で選ぶと⚠が出る", findSingleTargetConflicts(catalog, plasmaRows2, {}, {}).has("plasma"));
  const plasmaRows1 = [row({ opId: "a", buffIds: ["plasma"] })];
  check("ワルファリンS2: 1行だけなら⚠は出ない", !findSingleTargetConflicts(catalog, plasmaRows1, {}, {}).has("plasma"));
  const durianRows2 = [row({ opId: "a", buffIds: ["durian"] }), row({ opId: "b", buffIds: ["durian"] })];
  check("アS3: 2行で選ぶと⚠が出る", findSingleTargetConflicts(catalog, durianRows2, {}, {}).has("durian"));
}
{
  // computeBuffBreakdown経由でも育成設定(globalBuffLevels)が反映されること。
  const plasma = {
    id: "plasma",
    name: "ワルファリンS2",
    kind: "pct",
    value: 0.9,
    scope: { type: "individual" },
    singleTarget: true,
    bonus: null,
    source: {
      operatorId: "char_171_bldsk",
      operatorName: "ワルファリン",
      talent: null,
      skill: { skillNum: "2", skillLabel: "不安定血漿", valuesByLevel: [0.3, 0.35, 0.4, 0.45, 0.5, 0.55, 0.6, 0.7, 0.8, 0.9], varies: true },
      scale: null,
      basePct: null,
      stage: null,
      maxTargetsByModule: null,
      defaults: { elite: 2, potential: 5, moduleId: null, moduleLevel: 3, skillLevel: 10, stageIndex: 1 },
    },
  };
  const catalog = { buffers: [plasma] };
  const b1 = computeBuffBreakdown(row({ buffIds: ["plasma"] }), { tags: [] }, catalog, [], { plasma: { skillLevel: 1 } });
  approxEqual(b1.individualPct, 0.3, 1e-9, "個別バフ(source付き): globalBuffLevelsのskillLevel=1で+30%");
  const b2 = computeBuffBreakdown(row({ buffIds: ["plasma"] }), { tags: [] }, catalog, [], {});
  approxEqual(b2.individualPct, 0.9, 1e-9, "個別バフ(source付き): globalBuffLevels省略時はデフォルト(Lv10)で+90%");
}

console.log("\n=== state移行(stainless_1/stainless_2の2エントリ→stainless_s1+toggle) ===\n");
{
  const stainlessS1 = {
    id: "stainless_s1",
    name: "ステインレスS1",
    kind: "pct",
    value: 0.48,
    scope: { type: "individual" },
    singleTarget: false,
    bonus: null,
    toggle: { label: "装置2台（×2）", mult: 2 },
    source: {
      operatorId: "char_4072_ironmn",
      operatorName: "ステインレス",
      talent: null,
      skill: null,
      scale: { skillNum: "1", skillLabel: "ハイパーブースト", valuesByLevel: [2, 2, 2, 2.5, 2.5, 2.5, 3, 3.5, 3.5, 4], varies: true },
      basePct: 0.12,
      stage: null,
      maxTargetsByModule: null,
      defaults: { elite: 2, potential: 5, moduleId: null, moduleLevel: 3, skillLevel: 10, stageIndex: 1 },
    },
  };
  const catalog = { operators: [{ ...op(1000, 0, null), id: "op", fkEntries: [{ tags: [] }] }], buffers: [stainlessS1], inspireSources: [] };
  const enemy = { hp: 0, def: 0, res: 0, defFlat: 0, defPct: 0, resFlat: 0, vulnPct: 0 };

  // stainless_1(トグル無し相当)だった行 → stainless_s1(toggleOnはfalseのまま)へ移行。
  const oldRow1State = { v: 1, enemy, rows: [row({ opId: "op", entryIdx: 0, buffIds: ["stainless_1"] })], globalBuffIds: [] };
  const { state: migrated1 } = dropStaleRows(oldRow1State, catalog);
  check("stainless_1はstainless_s1へ移行される", migrated1.rows[0].buffIds.includes("stainless_s1") && !migrated1.rows[0].buffIds.includes("stainless_1"), migrated1.rows[0].buffIds);
  check("stainless_1だった場合、toggleOnはfalseのまま", migrated1.globalBuffLevels.stainless_s1.toggleOn === false, migrated1.globalBuffLevels.stainless_s1);

  // stainless_2(装置2台相当)だった行 → stainless_s1 + toggleOn=trueへ移行。
  const oldRow2State = { v: 1, enemy, rows: [row({ opId: "op", entryIdx: 0, buffIds: ["stainless_2"] })], globalBuffIds: [] };
  const { state: migrated2 } = dropStaleRows(oldRow2State, catalog);
  check("stainless_2はstainless_s1へ移行される", migrated2.rows[0].buffIds.includes("stainless_s1") && !migrated2.rows[0].buffIds.includes("stainless_2"), migrated2.rows[0].buffIds);
  check("stainless_2だった場合、共有toggleOn=trueへ移行される", migrated2.globalBuffLevels.stainless_s1.toggleOn === true, migrated2.globalBuffLevels.stainless_s1);

  // 鼓舞ソース側のbuffIdsでも同じ移行が起きること。
  const sourceForMigration = {
    id: "src",
    operatorId: "op2",
    name: "ソース",
    tags: [],
    atkBase: 100,
    atkPotential: 0,
    modules: [],
    skills: [{ skillNum: "1", ratio: 1 }],
    selfParts: [],
  };
  const catalogWithSource = { ...catalog, inspireSources: [sourceForMigration] };
  const oldSourceState = {
    v: 1,
    enemy,
    rows: [],
    globalBuffIds: [],
    inspire: { sources: { src: { on: true, buffIds: ["stainless_2"] } } },
  };
  const { state: migratedSource } = dropStaleRows(oldSourceState, catalogWithSource);
  check(
    "鼓舞ソースのstainless_2もstainless_s1へ移行され、共有toggleOnがtrueになる",
    migratedSource.inspire.sources.src.buffIds.includes("stainless_s1") && migratedSource.globalBuffLevels.stainless_s1.toggleOn === true,
    migratedSource.inspire.sources.src,
  );
}

console.log("\n=== 昇進/レベル/信頼度からのベースATK計算(computeBaseAtk/resolveAtk) ===\n");
{
  // エーベンホルツ(char_4046_ebnhlz)。オーナー確認済みの実データ。
  const ebenholz = {
    id: "op",
    name: "エーベンホルツ",
    tags: [],
    atkBase: 1550,
    atkPotential: 0,
    modules: [],
    fkEntries: [],
    phases: [
      { maxLevel: 50, atkMin: 611, atkMax: 873 },
      { maxLevel: 80, atkMin: 873, atkMax: 1134 },
      { maxLevel: 90, atkMin: 1134, atkMax: 1400 },
    ],
    atkTrustMax: 150,
    skillUnlockPhase: [
      ["1", 0],
      ["2", 1],
      ["3", 2],
    ],
  };
  check("E2 Lv60(信頼度0で補間だけ抜き出す) = 1310(1134+59×266/89=1310.34…の四捨五入)", computeBaseAtk(ebenholz, 2, 60, 0) === 1310, computeBaseAtk(ebenholz, 2, 60, 0));
  check("E2 Lv90(最大)・信頼度100% = atkBase(1400+150=1550)と一致", computeBaseAtk(ebenholz, 2, 90, 100) === 1550, computeBaseAtk(ebenholz, 2, 90, 100));
  check("E0 Lv1(信頼度0) = 611(補間の端)", computeBaseAtk(ebenholz, 0, 1, 0) === 611, computeBaseAtk(ebenholz, 0, 1, 0));
  check("E1 Lv1(=E0 Lv50の値と同じ871→873。信頼度0)", computeBaseAtk(ebenholz, 1, 1, 0) === 873, computeBaseAtk(ebenholz, 1, 1, 0));
  check("信頼度50%は四捨五入して個別に加算される(150×0.5=75)", computeBaseAtk(ebenholz, 2, 90, 50) === 1400 + 75, computeBaseAtk(ebenholz, 2, 90, 50));
  check("levelは1未満にクランプされる", computeBaseAtk(ebenholz, 2, -5, 0) === computeBaseAtk(ebenholz, 2, 1, 0));
  check("levelはmaxLevelにクランプされる", computeBaseAtk(ebenholz, 2, 9999, 0) === computeBaseAtk(ebenholz, 2, 90, 0));
  check("maxEliteFor=2(3段階)", maxEliteFor(ebenholz) === 2);
  check("maxLevelForElite(E1)=80", maxLevelForElite(ebenholz, 1) === 80);

  // シー(char_2015_dusk)。オーナー実機検証: E2 Lv71・信頼度100%・無モジュール・
  // 潜在+34 → ATK1031(886.618→887 + 110 + 34)。切り捨てだと1030になり実測と食い違う。
  const dusk = {
    id: "op2",
    name: "シー",
    tags: [],
    atkBase: 1028,
    atkPotential: 34,
    // 実データ(seed_has_expected_atk_potential_by_rankで検証済み)。潜在4(rank3)で+34、
    // 潜在1〜3(rank0〜2)は+0。
    atkPotentialByRank: [0, 0, 0, 34, 34, 34],
    modules: [],
    fkEntries: [],
    phases: [
      { maxLevel: 50, atkMin: 426, atkMax: 601 },
      { maxLevel: 80, atkMin: 601, atkMax: 771 },
      { maxLevel: 90, atkMin: 771, atkMax: 918 },
    ],
    atkTrustMax: 110,
  };
  const duskRow = { elite: 2, level: 71, trust: 100, potential: 5, moduleId: null, moduleLv: 3 };
  check(
    "シー E2 Lv71・信頼度100%・潜在6・モジュール無し → resolveAtk=1031(オーナー実機確認値)",
    resolveAtk(dusk, duskRow) === 1031,
    resolveAtk(dusk, duskRow),
  );
  check(
    "上と同じ内訳: 補間部分だけ抜き出すと887(切り捨てなら886。信頼度0で分離して確認)",
    computeBaseAtk(dusk, 2, 71, 0) === 887,
    computeBaseAtk(dusk, 2, 71, 0),
  );
  // 潜在4(rank3)でも同じ+34が乗る(実機確認値「潜在4 +34」の元)ので1031のまま。
  // 潜在3(rank2)以下は+0になるので997(1031-34)まで下がる。
  check(
    "シー 潜在4(rank3)でも1031のまま(ATK潜在は潜在4で解放済み)",
    resolveAtk(dusk, { ...duskRow, potential: 3 }) === 1031,
    resolveAtk(dusk, { ...duskRow, potential: 3 }),
  );
  check(
    "シー 潜在3(rank2)は997(潜在4未満でATK潜在+34が乗らない)",
    resolveAtk(dusk, { ...duskRow, potential: 2 }) === 997,
    resolveAtk(dusk, { ...duskRow, potential: 2 }),
  );
  check(
    "atkPotentialGroups(シー) = 潜在1-3/潜在4-6の2グループ",
    JSON.stringify(atkPotentialGroups(dusk)) === JSON.stringify([{ from: 0, to: 2 }, { from: 3, to: 5 }]),
    JSON.stringify(atkPotentialGroups(dusk)),
  );
  check(
    "atkPotentialGroups: ATK潜在を持たないopは1グループ(潜在1-6)のみ→UIは非表示にする",
    atkPotentialGroups({ atkPotentialByRank: [0, 0, 0, 0, 0, 0] }).length === 1,
  );

  // phasesが無い簡易opオブジェクトの場合はatkBaseへフォールバックする(後方互換)。
  const legacyOp = { atkBase: 500, atkPotential: 0, modules: [] };
  check("phases無しのopはelite/levelを無視してatkBaseを返す", computeBaseAtk(legacyOp, 2, 1, 0) === 500);
  check("phases無しのopのmaxEliteForは0", maxEliteFor(legacyOp) === 0);
}

console.log("\n=== モジュール装備可否(moduleUsable/effectiveModuleId) ===\n");
{
  const moduleE2Lv60 = { id: "m", typeName: "X", name: "m", atkByLevel: [10, 20, 30], unlockPhase: 2, unlockLevel: 60 };
  check("E2 Lv60ちょうどは装備可能", moduleUsable(moduleE2Lv60, 2, 60) === true);
  check("E2 Lv59は装備不可(境界)", moduleUsable(moduleE2Lv60, 2, 59) === false);
  check("E1(昇進不足)は装備不可", moduleUsable(moduleE2Lv60, 1, 90) === false);
  check("nullモジュールは常にfalse", moduleUsable(null, 2, 90) === false);

  const opWithModule = { id: "op3", name: "op3", tags: [], atkBase: 1000, atkPotential: 0, modules: [moduleE2Lv60], fkEntries: [], phases: [], atkTrustMax: 0 };
  check(
    "装備可能な組み合わせではeffectiveModuleIdがそのまま返る",
    effectiveModuleId(opWithModule, { moduleId: "m", elite: 2, level: 60 }) === "m",
  );
  check(
    "装備不可の組み合わせ(Lv59)ではeffectiveModuleIdがnullになる",
    effectiveModuleId(opWithModule, { moduleId: "m", elite: 2, level: 59 }) === null,
  );
  const atkUsable = resolveAtk(opWithModule, { elite: 2, level: 60, trust: 100, potential: 0, moduleId: "m", moduleLv: 3 });
  const atkUnusable = resolveAtk(opWithModule, { elite: 2, level: 59, trust: 100, potential: 0, moduleId: "m", moduleLv: 3 });
  check("装備不可の間はモジュールATKがresolveAtkに加算されない", atkUnusable < atkUsable, { atkUsable, atkUnusable });

  // モジュールにunlockPhase/unlockLevelが無い(既存の簡易テストオブジェクト)場合は常に装備可能
  // (後方互換。verify.mjsの他のop()ヘルパーがこの形を使い続けられるようにするため)。
  const legacyModule = { id: "m2", typeName: "Y", name: "m2", atkByLevel: [1, 2, 3] };
  check("unlockPhase/unlockLevel無しのモジュールは常に装備可能(後方互換)", moduleUsable(legacyModule, 0, 1) === true);
}

console.log("\n=== makeDefaultRowの昇進/レベル/信頼度の既定値 ===\n");
{
  const opFullPhases = {
    id: "op4",
    name: "op4",
    tags: [],
    atkBase: 1000,
    atkPotential: 0,
    modules: [],
    fkEntries: [{ skillNum: "1", skillLabel: "s1", variantLabel: null, multiplier: { value: 1, source: "auto" }, multiplierCandidates: [], selfAtkPct: { value: 0, source: "auto" }, hits: { value: 1, source: "auto" }, damageType: { value: "physical", source: "auto" }, tags: [] }],
    phases: [
      { maxLevel: 50, atkMin: 100, atkMax: 200 },
      { maxLevel: 80, atkMin: 200, atkMax: 300 },
      { maxLevel: 90, atkMin: 300, atkMax: 400 },
    ],
    atkTrustMax: 50,
    skillUnlockPhase: [["1", 0]],
  };
  const rowFull = makeDefaultRow(opFullPhases, 0);
  check("3段階あるopの既定昇進はE2", rowFull.elite === 2, rowFull.elite);
  check("既定レベルはE2の最大(90)", rowFull.level === 90, rowFull.level);
  check("既定信頼度は100", rowFull.trust === 100, rowFull.trust);

  // フェーズが2つしか無いオペレーター(6凸できない低レアリティ想定)は既定昇進もE1止まり。
  const opTwoPhases = { ...opFullPhases, phases: opFullPhases.phases.slice(0, 2) };
  const rowTwo = makeDefaultRow(opTwoPhases, 0);
  check("フェーズが2つのopの既定昇進はE1", rowTwo.elite === 1, rowTwo.elite);
  check("既定レベルはE1の最大(80)", rowTwo.level === 80, rowTwo.level);
}

console.log("\n=== スキル解放昇進の警告(skillUnlockWarning) ===\n");
{
  const opS3E2 = {
    id: "op5",
    name: "op5",
    skillUnlockPhase: [
      ["1", 0],
      ["2", 1],
      ["3", 2],
    ],
    phases: [{ maxLevel: 1 }, { maxLevel: 1 }, { maxLevel: 1 }],
  };
  const entryS3 = { skillNum: "3" };
  check("E1でS3(昇進2解放)を選ぶと警告が出る", skillUnlockWarning(opS3E2, entryS3, { elite: 1 }) === "S3は昇進2で解放");
  check("E2でS3を選ぶと警告は出ない", skillUnlockWarning(opS3E2, entryS3, { elite: 2 }) === null);
  const entryS1 = { skillNum: "1" };
  check("E0でS1(昇進0解放)を選んでも警告は出ない", skillUnlockWarning(opS3E2, entryS1, { elite: 0 }) === null);
  const entryTalent = { skillNum: "素質1" };
  check("素質行(skillUnlockPhaseに無いskillNum)は警告対象外", skillUnlockWarning(opS3E2, entryTalent, { elite: 0 }) === null);
}

console.log("\n=== スキルLv別の倍率/セルフ%解決(valueAtLevel/resolveEntryValues) ===\n");
{
  // ブレイズS3を模したエントリ(multiplier_key相当のAuto倍率+self_atk_pct_factor相当のManualセルフ%)。
  const entryLv = {
    skillNum: "3",
    skillLabel: "s3",
    variantLabel: null,
    multiplier: { value: 3.0, source: "auto" },
    multiplierByLevel: [2.0, 2.1, 2.2, 2.3, 2.4, 2.5, 2.6, 2.7, 2.8, 3.0],
    multiplierFixed: false,
    multiplierCandidates: [],
    selfAtkPct: { value: 0.712, source: "manual" },
    selfAtkPctByLevel: [0.267, 0.3115, 0.356, 0.4005, 0.445, 0.4895, 0.534, 0.5785, 0.623, 0.712],
    selfAtkPctFixed: false,
    hits: { value: 1, source: "auto" },
    damageType: { value: "physical", source: "auto" },
    tags: [],
  };
  check("valueAtLevel: SLv1(index0)", valueAtLevel(entryLv.multiplierByLevel, 1) === 2.0);
  check("valueAtLevel: 特化3(index9)", valueAtLevel(entryLv.multiplierByLevel, 10) === 3.0);
  check("valueAtLevel: 配列長を超える値は末尾にクランプされる", valueAtLevel(entryLv.multiplierByLevel, 999) === 3.0);
  check("valueAtLevel: 0以下は先頭にクランプされる", valueAtLevel(entryLv.multiplierByLevel, 0) === 2.0);
  check("valueAtLevel: 空配列は0を返す", valueAtLevel([], 5) === 0);

  check("resolveMultiplierAtLevel: SLv7", resolveMultiplierAtLevel(entryLv, 7) === 2.6);
  check("resolveSelfAtkPctAtLevel: SLv7(0.534)", resolveSelfAtkPctAtLevel(entryLv, 7) === 0.534);

  const valuesAtLv1 = resolveEntryValues(entryLv, 1);
  check("resolveEntryValues(SLv1): multiplier=2.0", valuesAtLv1.multiplier === 2.0);
  check("resolveEntryValues(SLv1): selfPct=0.267", valuesAtLv1.selfPct === 0.267);
  const valuesDefault = resolveEntryValues(entryLv); // skillLevel省略時は既定10(特化3)
  check("resolveEntryValues(省略時=特化3): multiplier=3.0", valuesDefault.multiplier === 3.0);
  check("resolveEntryValues(省略時=特化3): selfPct=0.712", valuesDefault.selfPct === 0.712);

  // multiplierByLevel/selfAtkPctByLevelが無い(未解決)エントリは固定値(.value)にフォールバックする。
  const entryNoByLevel = { multiplier: { value: 1.5, source: "auto" }, selfAtkPct: { value: 0.1, source: "auto" } };
  check("multiplierByLevelが無ければ.valueにフォールバック", resolveMultiplierAtLevel(entryNoByLevel, 3) === 1.5);
  check("selfAtkPctByLevelが無ければ.valueにフォールバック", resolveSelfAtkPctAtLevel(entryNoByLevel, 3) === 0.1);
}

console.log("\n=== 昇進によるスキルLv上限の警告(maxSkillLevelForElite/skillLevelWarning) ===\n");
{
  check("E0の上限はSLv4", maxSkillLevelForElite(0) === 4);
  check("E1の上限はSLv7", maxSkillLevelForElite(1) === 7);
  check("E2の上限は特化3(10)", maxSkillLevelForElite(2) === 10);

  check("E0でSLv4は警告無し", skillLevelWarning(0, 4) === null);
  check("E0でSLv5は警告あり", skillLevelWarning(0, 5) === "SLv5以上は昇進1で解放");
  check("E1でSLv7は警告無し", skillLevelWarning(1, 7) === null);
  check("E1で特化1(8)は警告あり", skillLevelWarning(1, 8) === "特化は昇進2で解放");
  check("E0で特化1(8)も同じ警告文言", skillLevelWarning(0, 8) === "特化は昇進2で解放");
  check("E2で特化3(10)は警告無し", skillLevelWarning(2, 10) === null);
}

console.log("\n=== dropStaleRowsが古い形にskillLevel既定値(10)を補完する ===\n");
{
  const opForMigration = {
    id: "opMig",
    name: "opMig",
    tags: [],
    atkBase: 1000,
    atkPotential: 0,
    modules: [],
    fkEntries: [{ skillNum: "1", skillLabel: "s1", variantLabel: null, multiplier: { value: 1, source: "auto" }, multiplierCandidates: [], selfAtkPct: { value: 0, source: "auto" }, hits: { value: 1, source: "auto" }, damageType: { value: "physical", source: "auto" }, tags: [] }],
    phases: [{ maxLevel: 90, atkMin: 900, atkMax: 1000 }],
    atkTrustMax: 0,
    skillUnlockPhase: [],
  };
  const sourceForMigration = { id: "srcMig", operatorId: "opMig", name: "srcMig", tags: [], atkBase: 1000, atkPotential: 0, modules: [], skills: [{ skillNum: "1", ratio: 1, ratioByLevel: [1], ratioFixed: true }], selfParts: [] };
  const catalogForMigration = { operators: [opForMigration], buffers: [], inspireSources: [sourceForMigration] };
  const oldState = {
    v: 1,
    enemy: enemyNeutral,
    // potential: true(boolean)は数値でないので、dropStaleRows後は既定値5へリセットされるはず。
    rows: [{ opId: "opMig", entryIdx: 0, dmgType: "physical", potential: true, moduleId: null, moduleLv: 3, multiplier: 1, selfPct: 0, hits: 1, buffPct: 0, dmgMult: 1, ignoreDef: 0 }],
    // 鼓舞ソースcfg側もpotential未設定なので同じく既定値5へ。
    inspire: { sources: { srcMig: { on: true, skillNum: "1" } } },
  };
  const { state: cleaned } = dropStaleRows(oldState, catalogForMigration);
  check("旧形の行にskillLevel=10(特化3)が補完される", cleaned.rows[0].skillLevel === 10, cleaned.rows[0].skillLevel);
  check("旧形の鼓舞ソースcfgにもskillLevel=10が補完される", cleaned.inspire.sources.srcMig.skillLevel === 10, cleaned.inspire.sources.srcMig.skillLevel);
  check("旧形(boolean/欠損)のpotentialは行・鼓舞ソースcfgともに既定値5へリセットされる", cleaned.rows[0].potential === 5 && cleaned.inspire.sources.srcMig.potential === 5, [cleaned.rows[0].potential, cleaned.inspire.sources.srcMig.potential]);

  // 共有URL/localStorage由来の鼓舞ソースcfgに数値でない値(マークアップ文字列等)が入っていても、
  // dropStaleRows後は既定値の数値/booleanになる(UIのinnerHTMLへ文字列のまま渡らない)。
  const payload = '"><img src=x onerror=alert(1)>';
  const hostileState = {
    v: 1,
    enemy: enemyNeutral,
    rows: [],
    inspire: { sources: { srcMig: { on: payload, skillNum: "1", elite: payload, level: payload, trust: payload, skillLevel: payload, moduleLv: payload, buffPct: payload } } },
  };
  const hostileCfg = dropStaleRows(hostileState, catalogForMigration).state.inspire.sources.srcMig;
  check(
    "鼓舞ソースcfgの非数値なelite/level/trust/skillLevel/moduleLv/buffPctは既定値の数値に、onはbooleanになる",
    hostileCfg.on === false &&
      hostileCfg.elite === maxEliteFor(sourceForMigration) &&
      hostileCfg.level === maxLevelForElite(sourceForMigration, hostileCfg.elite) &&
      hostileCfg.trust === 100 &&
      hostileCfg.skillLevel === 10 &&
      hostileCfg.moduleLv === 3 &&
      hostileCfg.buffPct === 0,
    hostileCfg,
  );
  const validState = {
    ...hostileState,
    inspire: { sources: { srcMig: { on: true, skillNum: "1", elite: 1, level: 40, trust: 50, skillLevel: 7, moduleLv: 2, buffPct: 0.1 } } },
  };
  const validCfg = dropStaleRows(validState, catalogForMigration).state.inspire.sources.srcMig;
  check(
    "鼓舞ソースcfgの正しい数値/booleanはそのまま保持される",
    validCfg.on === true && validCfg.elite === 1 && validCfg.level === 40 && validCfg.trust === 50 && validCfg.skillLevel === 7 && validCfg.moduleLv === 2 && validCfg.buffPct === 0.1,
    validCfg,
  );
}

console.log("\n=== 鼓舞ソースのratioByLevel解決(resolveInspireRatioAtLevel/computeInspireSource) ===\n");
{
  const skillEntryLv = { skillNum: "3", ratio: 1.1, ratioByLevel: [0.5, 0.55, 0.6, 0.65, 0.7, 0.75, 0.8, 0.9, 1.0, 1.1] };
  check("resolveInspireRatioAtLevel: SLv1", resolveInspireRatioAtLevel(skillEntryLv, 1) === 0.5);
  check("resolveInspireRatioAtLevel: 特化3(既定)", resolveInspireRatioAtLevel(skillEntryLv, 10) === 1.1);
  const skillEntryFixed = { skillNum: "2", ratio: 0.6, ratioByLevel: [0.6], ratioFixed: true };
  check("resolveInspireRatioAtLevel: ratioByLevelが1件だけならその値に固定", resolveInspireRatioAtLevel(skillEntryFixed, 1) === 0.6);
  check("resolveInspireRatioAtLevel: ratioByLevel無しは.ratioにフォールバック", resolveInspireRatioAtLevel({ ratio: 0.42 }, 5) === 0.42);

  const sourceLv = {
    id: "srcLv",
    operatorId: "opLv",
    name: "srcLv",
    tags: [],
    atkBase: 1000,
    atkPotential: 0,
    modules: [],
    skills: [skillEntryLv],
    selfParts: [],
  };
  const cfgLv1 = { on: true, skillNum: "3", skillLevel: 1, potential: 0, moduleId: null, moduleLv: 3, buffPct: 0, buffIds: [], parts: {} };
  const cfgLv10 = { ...cfgLv1, skillLevel: 10 };
  const catalogEmpty = { buffers: [] };
  const resultLv1 = computeInspireSource(sourceLv, cfgLv1, catalogEmpty);
  const resultLv10 = computeInspireSource(sourceLv, cfgLv10, catalogEmpty);
  approxEqual(resultLv1.amount, 1000 * 0.5, 1e-9, "鼓舞ソースSLv1(ratio=0.5)のamount");
  approxEqual(resultLv10.amount, 1000 * 1.1, 1e-9, "鼓舞ソース特化3(ratio=1.1)のamount");
}

console.log("\n=== バフの育成設定をFK行にリンクする(effectiveBuffLevels/findLinkedRow) ===\n");
{
  // ホルン素質「軍事要塞」相当の簡易source(実データの値。上の個別バフ/条件付きバフ/特殊強化セクションのhornBuffと同じ形)。
  const hornOp = {
    id: "horn_op",
    name: "ホルン",
    modules: [{ id: "uniequip_002_horn", typeName: "X", name: "「模範たる人」", atkByLevel: [65, 85, 100], unlockPhase: 2, unlockLevel: 60 }],
  };
  const hornBuff = {
    id: "horn",
    name: "ホルン",
    kind: "pct",
    value: 0.31,
    scope: { type: "conditional", targetTags: ["重装"] },
    singleTarget: false,
    bonus: null,
    exclusiveGroup: null,
    toggle: null,
    source: {
      operatorId: "horn_op",
      operatorName: "ホルン",
      talent: {
        valuesByEliteAndPotential: [
          [0, 0, 0, 0, 0, 0],
          [0.1, 0.1, 0.13, 0.13, 0.13, 0.13],
          [0.2, 0.2, 0.23, 0.23, 0.23, 0.23],
        ],
        eliteVaries: true,
        potentialVaries: true,
        modules: [
          {
            moduleId: "uniequip_002_horn",
            typeName: "X",
            name: "「模範たる人」",
            valuesByLevelAndPotential: [
              [0.2, 0.2, 0.23, 0.23, 0.23, 0.23],
              [0.25, 0.25, 0.28, 0.28, 0.28, 0.28],
              [0.28, 0.28, 0.31, 0.31, 0.31, 0.31],
            ],
          },
        ],
      },
      skill: null,
      scale: null,
      basePct: null,
      stage: null,
      maxTargetsByModule: null,
      defaults: { elite: 2, potential: 5, moduleId: "uniequip_002_horn", moduleLevel: 3, skillLevel: 1, stageIndex: 1 },
    },
  };
  const catalog = { operators: [hornOp], buffers: [hornBuff] };
  const baseState = { v: 1, enemy: enemyNeutral, globalBuffIds: ["horn"] };

  // E1・潜在1(潜在3未満) → .10
  const rowE1 = { opId: "horn_op", entryIdx: 0, elite: 1, level: 1, trust: 100, potential: 0, moduleId: null, moduleLv: 3, skillLevel: 10 };
  const levelsE1 = effectiveBuffLevels(hornBuff, { ...baseState, rows: [rowE1] }, catalog);
  approxEqual(resolveConditionalValue(hornBuff, levelsE1), 0.1, 1e-9, "リンク: E1・潜在1 → .10");

  // E1・潜在3 → .13
  const rowE1p3 = { ...rowE1, potential: 2 };
  const levelsE1p3 = effectiveBuffLevels(hornBuff, { ...baseState, rows: [rowE1p3] }, catalog);
  approxEqual(resolveConditionalValue(hornBuff, levelsE1p3), 0.13, 1e-9, "リンク: E1・潜在3 → .13");

  // E2・モジュールXLv2・潜在1 → .25
  const rowE2X2 = { opId: "horn_op", entryIdx: 0, elite: 2, level: 90, trust: 100, potential: 0, moduleId: "uniequip_002_horn", moduleLv: 2, skillLevel: 10 };
  const levelsE2X2 = effectiveBuffLevels(hornBuff, { ...baseState, rows: [rowE2X2] }, catalog);
  approxEqual(resolveConditionalValue(hornBuff, levelsE2X2), 0.25, 1e-9, "リンク: E2・モジュールXLv2・潜在1 → .25");

  // モジュールを選んでいても、そのelite/levelでは未装備(unlockLevel=60未満)ならベースE2の値
  // にフォールバックする(effectiveModuleId経由)。
  const rowModuleUnusable = {
    opId: "horn_op",
    entryIdx: 0,
    elite: 2,
    level: 1,
    trust: 100,
    potential: 5,
    moduleId: "uniequip_002_horn",
    moduleLv: 3,
    skillLevel: 10,
  };
  const levelsUnusable = effectiveBuffLevels(hornBuff, { ...baseState, rows: [rowModuleUnusable] }, catalog);
  approxEqual(resolveConditionalValue(hornBuff, levelsUnusable), 0.23, 1e-9, "リンク: モジュール未装備(Lv不足)ならベースE2・潜在6の値(.23)");

  // 最大成長(E2・潜在6・モジュールXLv3) → .31(overrides.yamlの固定値と一致)
  const rowMax = { opId: "horn_op", entryIdx: 0, elite: 2, level: 90, trust: 100, potential: 5, moduleId: "uniequip_002_horn", moduleLv: 3, skillLevel: 10 };
  const levelsMax = effectiveBuffLevels(hornBuff, { ...baseState, rows: [rowMax] }, catalog);
  approxEqual(resolveConditionalValue(hornBuff, levelsMax), 0.31, 1e-9, "リンク: 最大成長(E2・潜在6・モジュールXLv3) → .31");

  // リンクする行が無ければ従来どおりdefaults(=最大成長)のまま。
  const levelsNoLink = effectiveBuffLevels(hornBuff, { ...baseState, rows: [] }, catalog);
  approxEqual(resolveConditionalValue(hornBuff, levelsNoLink), 0.31, 1e-9, "リンク無し: defaults(最大成長)のまま");

  // findLinkedRowは最初に見つかった行を返す。
  const rowOther = { opId: "other_op", entryIdx: 0 };
  const linked = findLinkedRow(hornBuff, { rows: [rowOther, rowMax] });
  check("findLinkedRowは一致する最初の行を返す", linked === rowMax);
  check("一致する行が無ければnull", findLinkedRow(hornBuff, { rows: [rowOther] }) === null);

  // computeEffectiveGlobalBuffLevels経由でも同じ値が引ける(computeTotal等が使う経路)。
  const allLevels = computeEffectiveGlobalBuffLevels(catalog, { ...baseState, rows: [rowMax] });
  approxEqual(resolveConditionalValue(hornBuff, allLevels.horn), 0.31, 1e-9, "computeEffectiveGlobalBuffLevels経由でも最大成長.31");
}

console.log("\n=== 行のオペレーター確定でsource付き条件付きバフを自動ON(autoEnableSourcedBuffs) ===\n");
{
  const catalog = {
    buffers: [
      { id: "horn", name: "ホルン", kind: "pct", value: 0.31, scope: { type: "conditional", targetTags: ["重装"] }, source: { operatorId: "horn_op" } },
      { id: "other", name: "other", kind: "pct", value: 0.1, scope: { type: "conditional", targetTags: ["前衛"] }, source: { operatorId: "other_op" } },
      { id: "fixed", name: "fixed", kind: "pct", value: 0.1, scope: { type: "conditional", targetTags: ["前衛"] } }, // sourceなし
      { id: "indiv", name: "indiv", kind: "pct", value: 0.1, scope: { type: "individual" }, source: { operatorId: "horn_op" } }, // conditionalではない
    ],
  };
  const ids1 = autoEnableSourcedBuffs(catalog, [], "horn_op");
  check("該当オペレーターのconditionalバフだけ自動ONになる(individual/source無しは対象外)", JSON.stringify(ids1) === JSON.stringify(["horn"]), ids1);

  const ids2 = autoEnableSourcedBuffs(catalog, ["horn"], "horn_op");
  check("既にONなら重複しない(冪等)", JSON.stringify(ids2) === JSON.stringify(["horn"]), ids2);

  const ids3 = autoEnableSourcedBuffs(catalog, ["foo"], "horn_op");
  check("既存のON状態(無関係なid)は保持したまま追加する", JSON.stringify(ids3) === JSON.stringify(["foo", "horn"]), ids3);

  const ids4 = autoEnableSourcedBuffs(catalog, [], "unrelated_op");
  check("該当バフが無ければ何も追加しない", ids4.length === 0, ids4);
  // 「turning the buff off manually sticks(行の他フィールド変更では再ONにならない)」は
  // この関数の呼び出しタイミング(ui.jsのonOperatorNameChange。行のopId確定時にだけ呼ぶ)側の
  // 責務であり、この関数自体は冪等な集合演算でしかないことをids2で確認済み。
}

console.log("\n=== 初期モジュール(overrideのdefault_module) ===\n");
{
  const hornLike = {
    id: "char_4039_horn",
    modules: [
      { id: "uniequip_002_horn", atkByLevel: [65, 85, 100] },
      { id: "uniequip_003_horn", atkByLevel: [92, 108, 120] },
    ],
  };
  check("default_module無しならLv3のATK加算が最大のモジュール(Y)", defaultModuleId(hornLike, {}) === "uniequip_003_horn");
  check("entry.defaultModuleがあればそれを優先(ホルンはX)", defaultModuleId(hornLike, { defaultModule: "uniequip_002_horn" }) === "uniequip_002_horn");
  check("存在しないdefaultModuleは無視して既定に戻る", defaultModuleId(hornLike, { defaultModule: "uniequip_999_x" }) === "uniequip_003_horn");
  const hornWithEntries = { ...hornLike, fkEntries: [{ skillNum: "1" }, { skillNum: "2", defaultModule: "uniequip_002_horn" }] };
  check("選んだエントリに指定が無くても、同じオペの他エントリのdefaultModuleを使う", defaultModuleId(hornWithEntries, hornWithEntries.fkEntries[0]) === "uniequip_002_horn");
}

console.log("\n=== 混合スキル(物理+術。例: ホルンS2)の複数ダメージパーツ ===\n");
{
  // atkBase=1000・潜在/モジュール無しの単純なop。物理パーツ(倍率2)+術パーツ(倍率1)を
  // combined:trueで1エントリにまとめた想定(Rust側のFkEntry.partsをそのまま模した最小形)。
  const comboOp = {
    id: "combo",
    name: "combo",
    tags: [],
    atkBase: 1000,
    atkPotential: 0,
    modules: [],
    fkEntries: [
      {
        skillNum: "2",
        skillLabel: "テンペストオーダー",
        variantLabel: "物理+術",
        fkNum: "",
        fkErr: "",
        detail: "",
        lastEdited: "",
        multiplier: { value: 2, source: "manual" },
        multiplierByLevel: [2],
        multiplierFixed: true,
        multiplierCandidates: [],
        selfAtkPct: { value: 0, source: "auto" },
        selfAtkPctByLevel: [0],
        selfAtkPctFixed: false,
        hits: { value: 1, source: "manual" },
        damageType: { value: "physical", source: "manual" },
        tags: [],
        special: null,
        defaultModule: null,
        note: null,
        parts: [
          {
            label: "物理",
            multiplier: { value: 2, source: "manual" },
            multiplierByLevel: [2],
            multiplierFixed: true,
            hits: { value: 1, source: "manual" },
            damageType: { value: "physical", source: "manual" },
          },
          {
            label: "術",
            multiplier: { value: 1, source: "manual" },
            multiplierByLevel: [1],
            multiplierFixed: true,
            hits: { value: 1, source: "manual" },
            damageType: { value: "arts", source: "manual" },
          },
        ],
      },
    ],
  };
  const comboCatalog = { operators: [comboOp], buffers: [], inspireSources: [] };
  const comboRow = row({
    opId: "combo",
    entryIdx: 0,
    dmgType: "physical",
    multiplier: 2,
    hits: 1,
    moduleId: null,
    extraParts: [{ multiplier: 1, dmgType: "arts", dmgMult: 1 }],
  });

  // --- expandRowParts: パーツ0=row自身、パーツ1=extraParts[0]で上書きした疑似行 ---
  {
    const expanded = expandRowParts(comboRow);
    check("expandRowParts: パーツ0はrow自身", expanded[0] === comboRow);
    check("expandRowParts: パーツ1はdmgType/multiplier/dmgMultだけ上書き", expanded[1].dmgType === "arts" && expanded[1].multiplier === 1 && expanded[1].opId === "combo");
    check("expandRowParts: Hit数は全パーツ共通(row.hits)", expanded[1].hits === comboRow.hits);
    const staleHits = expandRowParts({ ...comboRow, hits: 3, extraParts: [{ multiplier: 1, hits: 99, dmgType: "arts", dmgMult: 1 }] });
    check("expandRowParts: extraPartsに旧形のhitsが残っていても無視して行のhitsを使う", staleHits[1].hits === 3, staleHits[1].hits);
    check("makeDefaultExtraPartsはhitsを持たない", !("hits" in makeDefaultExtraParts(comboOp.fkEntries[0], 10)[0]));
    check("expandRowParts: パーツを持たない行は[row]のみ", expandRowParts(row({ opId: "combo" })).length === 1);
  }

  // --- 合計=各パーツの和。防御は物理だけ・術耐性は術だけに効く ---
  {
    const enemy = { ...enemyNeutral, def: 300, res: 30 };
    const { results } = computeTotal(comboCatalog, [comboRow], enemy);
    const r = results[0];
    check("パーツは2件", r.parts.length === 2);
    approxEqual(r.parts[0].rowDamage + r.parts[1].rowDamage, r.rowDamage, 1e-9, "rowDamageは各パーツの和");
    // 物理パーツ: final=1000×2=2000、防御300で1700。術パーツ: final=1000×1=1000、
    // 術耐性30%で700。防御は物理にだけ、術耐性は術にだけ効くことを確認する。
    approxEqual(r.parts[0].perHit, 1700, 1e-6, "物理パーツは防御300の影響を受ける");
    approxEqual(r.parts[1].perHit, 700, 1e-6, "術パーツは術耐性30の影響を受ける");
    const enemyNoDef = { ...enemyNeutral, res: 30 };
    const noDef = computeTotal(comboCatalog, [comboRow], enemyNoDef).results[0];
    check("術パーツは防御の影響を受けない(defを0にしても値が変わらない)", noDef.parts[1].perHit === r.parts[1].perHit);
    const enemyNoRes = { ...enemyNeutral, def: 300 };
    const noRes = computeTotal(comboCatalog, [comboRow], enemyNoRes).results[0];
    check("物理パーツは術耐性の影響を受けない(resを0にしても値が変わらない)", noRes.parts[0].perHit === r.parts[0].perHit);
  }

  // --- ignoreDef(共有)は物理パーツにだけ効く ---
  {
    const enemy = { ...enemyNeutral, def: 300 };
    const withoutIgnore = computeTotal(comboCatalog, [comboRow], enemy).results[0];
    const rowWithIgnore = { ...comboRow, ignoreDef: 100 };
    const withIgnore = computeTotal(comboCatalog, [rowWithIgnore], enemy).results[0];
    check("ignoreDefは物理パーツのperHitを増やす", withIgnore.parts[0].perHit > withoutIgnore.parts[0].perHit);
    check("ignoreDefは術パーツに影響しない", withIgnore.parts[1].perHit === withoutIgnore.parts[1].perHit);
  }

  // --- 共有バフ%(selfPct)が両パーツに効く ---
  {
    const rowNoBuff = computeTotal(comboCatalog, [comboRow], enemyNeutral).results[0];
    const rowWithBuff = { ...comboRow, selfPct: 0.5 };
    const withBuff = computeTotal(comboCatalog, [rowWithBuff], enemyNeutral).results[0];
    approxEqual(withBuff.parts[0].final, rowNoBuff.parts[0].final * 1.5, 1e-6, "共有selfPctは物理パーツにも効く");
    approxEqual(withBuff.parts[1].final, rowNoBuff.parts[1].final * 1.5, 1e-6, "共有selfPctは術パーツにも効く");
  }

  // --- suggest: Hit数は全パーツ共通なので、rowHitsの提案は行単位で1件だけ ---
  {
    // 物理2000+術1000=3000/Hit。HPを5000にすると共通Hit+1(→6000)で撃破できる。
    const state = { v: 1, enemy: { ...enemyNeutral, hp: 5000 }, rows: [comboRow], globalBuffIds: [] };
    const suggestions = suggest(state, comboCatalog);
    const hitsSugs = suggestions.filter((s) => s.kind === "rowHits");
    check("混合スキル行のHit数提案は1件だけ", hitsSugs.length === 1, suggestions);
    if (hitsSugs[0]) {
      check("Hit数提案は両パーツ合計で撃破できる最小値(+1)", hitsSugs[0].amount === 1, hitsSugs[0]);
      const desc = describeSuggestion(hitsSugs[0], comboCatalog, [comboRow]);
      check(`describeSuggestionはパーツラベルを付けない: "${desc}"`, desc === "comboのHit数を+1増やす", desc);
    }
  }

  // --- dropStaleRows: extraPartsの長さ不一致を補修する ---
  {
    const badState = {
      v: 1,
      enemy: { ...enemyNeutral, hp: 0 },
      rows: [{ ...comboRow, extraParts: [] }], // 本来2パーツ(=extraParts1件)必要なのに0件
      globalBuffIds: [],
      globalBuffLevels: {},
      inspire: { sources: {} },
    };
    const { state: cleaned } = dropStaleRows(badState, comboCatalog);
    const fixedRow = cleaned.rows[0];
    check("extraPartsの長さ不一致がmakeDefaultExtraPartsの既定値で補修される", fixedRow.extraParts.length === 1);
    const expectedDefaults = makeDefaultExtraParts(comboOp.fkEntries[0], fixedRow.skillLevel);
    check("補修後の値がentry.parts[1]のカタログ既定値と一致する", JSON.stringify(fixedRow.extraParts) === JSON.stringify(expectedDefaults), fixedRow.extraParts);

    const shapeBadState = { ...badState, rows: [{ ...comboRow, extraParts: [{ multiplier: "not-a-number", dmgType: "arts", dmgMult: 1 }] }] };
    const { state: cleanedShape } = dropStaleRows(shapeBadState, comboCatalog);
    check(
      "extraPartsの形が壊れていても(multiplierが数値でない)補修される",
      JSON.stringify(cleanedShape.rows[0].extraParts) === JSON.stringify(expectedDefaults),
      cleanedShape.rows[0].extraParts,
    );

    const okState = { ...badState, rows: [{ ...comboRow, extraParts: [{ multiplier: 1.5, dmgType: "arts", dmgMult: 1.2 }] }] };
    const { state: cleanedOk } = dropStaleRows(okState, comboCatalog);
    check(
      "正しい形のextraPartsはそのまま保持される",
      cleanedOk.rows[0].extraParts[0].multiplier === 1.5 && cleanedOk.rows[0].extraParts[0].dmgMult === 1.2,
      cleanedOk.rows[0].extraParts,
    );
  }

  // --- findEntry(op, entryIdx).parts / findOperatorが正しく解決できること(素通し確認) ---
  {
    const foundOp = findOperator(comboCatalog, "combo");
    const foundEntry = findEntry(foundOp, 0);
    check("findOperator/findEntry経由でもentry.partsが2件見える", !!foundEntry && foundEntry.parts.length === 2);
  }
}

console.log("\n=== 碁石盤(ウァン S3) ===\n");
{
  const talentTable = (e1, e2, x) => ({
    valuesByEliteAndPotential: [[0, 0, 0, 0, 0, 0], e1, e2],
    modules: [{ moduleId: "m", valuesByLevelAndPotential: x }],
  });
  const fill = (a, b) => [a, a, a, a, b, b];
  const stoneBoard = {
    damagePerStack: talentTable(fill(0, 0), fill(0.1, 0.12), [fill(0.1, 0.12), fill(0.12, 0.14), fill(0.13, 0.15)]),
    resPenPerStack: talentTable(fill(0, 0), fill(9, 10), [fill(9, 10), fill(11, 12), fill(12, 13)]),
    maxStacks: talentTable(fill(0, 0), fill(3, 3), [fill(3, 3), fill(3, 3), fill(3, 3)]),
  };
  const wan = {
    id: "wan",
    name: "ウァン",
    tags: [],
    atkBase: 669,
    atkPotential: 27,
    modules: [{ id: "m", typeName: "X", name: "m", atkByLevel: [36, 50, 60] }],
    fkEntries: [{ tags: [], stoneBoard }],
  };
  const wanCatalog = { operators: [wan], buffers: [], inspireSources: [] };
  const stonesRow = (stones, overrides = {}) =>
    row({ opId: "wan", elite: 2, dmgType: "arts", multiplier: 3.8, stones, ...overrides });
  const enemy = { ...enemyNeutral, res: 50 };
  const byCell = (stones, maxStacks = 3) => new Map(analyzeStoneBoard(stones, maxStacks).map((s) => [s.cell, s]));

  // 横2個: 自分も数えるので2スタック
  {
    const m = byCell([11, 10]);
    check("横2個はどちらも2スタックで発動", m.get(10).stacks === 2 && m.get(11).stacks === 2 && m.get(10).fires && m.get(11).fires);
  }
  // 縦横の両方に線がある碁石は多い方だけを数える(オーナーの実測)
  {
    const m = byCell([6, 7, 11]);
    check("L字の角(6)は縦2・横2で2スタック(合算しない)", m.get(6).stacks === 2);
    const { total } = computeTotal(wanCatalog, [stonesRow([6, 7, 11])], enemyNeutral);
    approxEqual(total, 11203.8, 0.5, "L字3個の総ダメージ(多い方だけ)");
    const m2 = byCell([6, 7, 8, 11]);
    check("縦2・横3の角(6)は3スタック", m2.get(6).stacks === 3);
  }
  // 横3個+縦3個の交点も多い方で3、線の端は3
  {
    const m = byCell([6, 7, 8, 11, 16]);
    check("縦横の交点(6)は縦3・横3で3スタック", m.get(6).stacks === 3);
    check("横だけの碁石(7)は3スタック", m.get(7).stacks === 3);
    check("上限0(素質未解放)なら起動していても0スタック", byCell([6, 7], 0).get(6).stacks === 0);
  }
  // 孤立・範囲外
  {
    const m = byCell([0, 7, 22]);
    check("孤立した碁石は未起動で発動しない", !m.get(7).active && !m.get(7).fires);
    const out = byCell([0, 1, 2]);
    check("角(距離4)は起動しても発動しない", out.get(0).active && !out.get(0).fires);
    check("範囲外の碁石も線の数に入る(2は3スタックで発動)", out.get(2).stacks === 3 && out.get(2).fires);
  }
  // 赤マスは線を切り、置けない
  {
    const m = byCell([11, 13]);
    check("赤マスを挟んだ2個は線にならない", !m.get(11).active && !m.get(13).active);
    check("normalizeStonesは赤マス・範囲外・非整数・重複を落とす", normalizeStones([12, -1, 25, 1.5, "3", 3, 3]).join() === "3");
    check("normalizeStonesは配列以外を空にする", normalizeStones("x").length === 0);
  }
  // オーナー確認の盤面(ATK756・モジュールX Lv3・潜在6・術耐性50)で 41,012
  const ownerBoard = [2, 6, 7, 8, 10, 11, 13, 14, 16, 17, 18, 22];
  {
    const { results, total } = computeTotal(wanCatalog, [stonesRow(ownerBoard)], enemy);
    approxEqual(total, 41012, 1, "オーナー確認の盤面の総ダメージ");
    const parts = results[0].parts;
    check("スタック数ごとにまとまる(2×4個 / 3×8個)", parts.length === 2 && parts[0].stacks === 2 && parts[0].count === 4 && parts[1].stacks === 3 && parts[1].count === 8);
    check("実効術耐性は貫通後の値(24 / 11)", parts[0].resEff === 24 && parts[1].resEff === 11);
  }
  // 貫通は耐性を0未満にしない
  {
    const { results } = computeTotal(wanCatalog, [stonesRow([7, 6, 8])], { ...enemy, res: 10 });
    check("貫通で実効術耐性は0で止まる", results[0].parts[0].resEff === 0);
  }
  // 盤面が空ならダメージ0で、row.hitsは使わない
  {
    const { results, total } = computeTotal(wanCatalog, [stonesRow([], { hits: 5 })], enemy);
    check("発動する碁石が無ければ0(row.hitsは使わない)", total === 0 && results[0].parts[0].count === 0);
  }
  // 素質の値は育成設定に追従する
  {
    const values = (overrides) => resolveStoneBoardValues(wan, wan.fkEntries[0], stonesRow([], overrides));
    check("モジュールX Lv3・潜在6は15% / 13", values({}).damagePerStack === 0.15 && values({}).resPenPerStack === 13);
    check("潜在1は13% / 12", values({ potential: 0 }).damagePerStack === 0.13);
    check("モジュールなしは12% / 10", values({ moduleId: null }).resPenPerStack === 10);
  }
  // オーナーの実測値(TW-EX-2 / TW-EX-6。無凸・昇進2 Lv90・信頼度100・S3特化III)。1個あたりのダメージ。
  {
    const perStone = (stones, enemyOverrides, rowOverrides) => {
      const { results } = computeTotal(wanCatalog, [stonesRow(stones, { potential: 0, ...rowOverrides })], { ...enemyNeutral, ...enemyOverrides });
      return results[0].parts.map((d) => ({ stacks: d.stacks, perHit: d.perHit, vuln: d.perHit * (1 + (enemyOverrides.vulnPct || 0)) }));
    };
    const twoLine = [10, 11];
    const threeLine = [6, 7, 8];
    // モジュールX Lv3(ATK 729、1スタック+13%・術耐性12無視)
    const measuredX = [
      { res: 0, two: 3490, three: 3851 },
      { res: 20, two: 3490, three: 3851 },
      { res: 30, two: 3281, three: 3851 },
      { res: 40, two: 2932, three: 3697 },
      { res: 50, two: 2583, three: 3311 },
    ];
    for (const { res, two, three } of measuredX) {
      const [d2] = perStone(twoLine, { res });
      const [d3] = perStone(threeLine, { res });
      check(`実測 モジュールX 術耐性${res} 2スタック ${two}`, d2.stacks === 2 && Math.round(d2.perHit) === two, d2.perHit);
      check(`実測 モジュールX 術耐性${res} 3スタック ${three}`, d3.stacks === 3 && Math.round(d3.perHit) === three, d3.perHit);
    }
    // 被ダメージ増加1.55倍のデバフ
    const [vuln] = perStone(threeLine, { res: 40, vulnPct: 0.55 });
    check("実測 3スタック×1.55 術耐性40 5730", Math.round(vuln.vuln) === 5730, vuln.vuln);
    const [vuln0] = perStone(threeLine, { res: 0, vulnPct: 0.55 });
    check("実測 3スタック×1.55 術耐性0 5968", Math.round(vuln0.vuln) === 5968, vuln0.vuln);
    // L字の角も2スタック(術耐性40の敵に1.55倍で4545。2スタックの2,932×1.55)
    const lShape = perStone([6, 7, 11], { res: 40, vulnPct: 0.55 });
    check("実測 L字の角も2スタック(1.55倍で4545)", lShape.length === 1 && lShape[0].stacks === 2 && Math.round(lShape[0].vuln) === 4545, lShape);
    // モジュールなし(ATK 669、1スタック+10%・術耐性9無視)
    const [noMod0] = perStone(threeLine, { res: 0 }, { moduleId: null });
    const [noMod40] = perStone(threeLine, { res: 40 }, { moduleId: null });
    check("実測 モジュールなし 3スタック 術耐性0 3305", Math.round(noMod0.perHit) === 3305, noMod0.perHit);
    check("実測 モジュールなし 3スタック 術耐性40 2875", Math.round(noMod40.perHit) === 2875, noMod40.perHit);
  }
  // 共有URL等の状態の掃除
  {
    const { state: cleaned } = dropStaleRows(
      { rows: [{ ...stonesRow([12, 7, 7, 99]), entryIdx: 0 }], enemy, globalBuffIds: [], inspire: { sources: {} } },
      wanCatalog,
    );
    check("dropStaleRowsがstonesを掃除する", cleaned.rows[0].stones.join() === "7", cleaned.rows[0].stones);
  }
}

console.log("\n=== 信頼できない状態の検証(extraParts・型の強制・巨大値) ===\n");
{
  const o = { ...op(1000, 0, null), id: "op", fkEntries: [{ tags: [] }] };
  const cat = { operators: [o], buffers: [] };
  const base = row({ moduleId: null });
  const run = (patch, enemy = enemyNeutral) =>
    dropStaleRows({ v: 1, enemy, rows: [{ ...base, opId: "op", entryIdx: 0, ...patch }] }, cat).state;

  // extraParts: 配列もどきは捨てて配列で作り直す
  const s1 = run({ extraParts: { length: 0 } });
  check("extraParts {length:0} は配列に直される", Array.isArray(s1.rows[0].extraParts) && s1.rows[0].extraParts.length === 0, s1.rows[0].extraParts);
  check("expandRowParts が配列もどきでも落ちない", expandRowParts({ ...base, extraParts: { length: 0 } }).length === 1);
  check("extraParts 文字列も配列に直される", Array.isArray(run({ extraParts: "ab" }).rows[0].extraParts));

  // 混合スキル: 形が合えば既知フィールドだけ・型を揃えて作り直す
  const mixedOp = {
    ...o,
    fkEntries: [{ tags: [], parts: [{ damageType: { value: "physical" }, multiplier: { value: 1 } }, { damageType: { value: "arts" }, multiplier: { value: 2 } }] }],
  };
  const s2 = dropStaleRows(
    { v: 1, enemy: enemyNeutral, rows: [{ ...base, opId: "op", entryIdx: 0, extraParts: [{ multiplier: 3, dmgType: "<x>", dmgMult: 2, junk: 1 }] }] },
    { operators: [mixedOp], buffers: [] },
  ).state;
  const p2 = s2.rows[0].extraParts;
  check(
    "extraPartsの要素は既知フィールドだけ・既知のdmgTypeへ",
    p2.length === 1 && JSON.stringify(Object.keys(p2[0])) === JSON.stringify(["multiplier", "dmgType", "dmgMult"]) && p2[0].dmgType === "physical" && p2[0].junk === undefined,
    p2,
  );

  // 各フィールドの強制
  const r3 = run({ skillLevel: "<b>", dmgType: "<img>", moduleId: { a: 1 }, moduleLv: 99, multiplier: "x", selfPct: {}, buffPct: "<i>", dmgMult: [] }).rows[0];
  check("skillLevel は 1〜10 の整数", Number.isInteger(r3.skillLevel) && r3.skillLevel >= 1 && r3.skillLevel <= 10, r3.skillLevel);
  check("dmgType は既知の値へ", r3.dmgType === "physical", r3.dmgType);
  check("moduleId は文字列かnull", r3.moduleId === null, r3.moduleId);
  check("moduleLv は 1〜3", r3.moduleLv === 3, r3.moduleLv);
  check("multiplier/selfPct/buffPct/dmgMult は有限数へ", [r3.multiplier, r3.selfPct, r3.buffPct, r3.dmgMult].every(Number.isFinite), [r3.multiplier, r3.selfPct, r3.buffPct, r3.dmgMult]);

  // globalBuffLevels
  const srcBuff = { id: "b1", name: "b", kind: "pct", value: 0.1, scope: { type: "individual" }, source: { defaults: {} } };
  const l4 = dropStaleRows(
    { v: 1, enemy: enemyNeutral, rows: [], globalBuffLevels: { b1: { elite: "<s>", potential: {}, moduleId: 5, moduleLevel: 77, skillLevel: "z", stageIndex: 1e30, toggleOn: "yes", evil: 1 } } },
    { operators: [], buffers: [srcBuff] },
  ).state.globalBuffLevels.b1;
  check(
    "globalBuffLevels は既知キーだけ・型を揃える",
    l4.evil === undefined && l4.toggleOn === false && l4.moduleId === null && l4.moduleLevel === 3 && l4.skillLevel === 1 && l4.elite === 2 && l4.potential === 5 && l4.stageIndex <= 99,
    l4,
  );

  // 巨大値は頭打ち
  const s5 = run({ buffFlat: 1e18, hits: 1e300, multiplier: 1e200 }, { ...enemyNeutral, hp: 5e17, def: 9e17 });
  check("敵の巨大値は 1e9 以下へ", s5.enemy.def <= 1e9 && s5.enemy.hp <= 1e9, s5.enemy);
  check("行の巨大値は 1e9 以下へ", s5.rows[0].buffFlat <= 1e9 && s5.rows[0].hits <= 1e9 && s5.rows[0].multiplier <= 1e9, s5.rows[0]);

  // 悪用例: 巨大なdef・buffFlatでもsuggestが戻ってくる(クランプ後・クランプ前どちらでも)
  const exploitState = {
    v: 1,
    rows: [{ ...base, opId: "op", entryIdx: 0, buffFlat: 1e18, multiplier: 1, hits: 1 }],
    enemy: { ...enemyNeutral, hp: 5e17, def: 9e17 },
  };
  const t0 = Date.now();
  suggest(dropStaleRows(exploitState, cat).state, cat);
  check("巨大値の状態でもsuggestが終わる(クランプ後)", Date.now() - t0 < 2000);
  const t1 = Date.now();
  suggest(exploitState, cat);
  check("巨大値の状態でもsuggestが終わる(クランプ無し)", Date.now() - t1 < 2000);

  // 二分探索そのもの
  check("minimalIntegerSatisfying は通常の区間で最小値を返す", minimalIntegerSatisfying(1, 100, (x) => x >= 37) === 37);
  check("minimalIntegerSatisfying は安全整数を超える区間でも終了する(null)", minimalIntegerSatisfying(1, 1e18, (x) => x >= 5e17) === null);
  check("minimalIntegerSatisfying は非有限の区間でも終了する(null)", minimalIntegerSatisfying(1, Infinity, () => true) === null);
}

console.log("\n=== 敵の防御/術耐性の有効値(resolveDefEff/resolveResEff) ===\n");
{
  // 防御: 割合(defPct)で減らしてから、固定(defFlat)と防御無視(ignoreDef)を引く。
  const enemy = { ...enemyNeutral, def: 1000, defPct: 0.3, defFlat: 100, resFlat: 0 };
  check("防御有効値 = def×(1-defPct) - defFlat - ignoreDef", resolveDefEff(enemy, 50) === 1000 * 0.7 - 100 - 50, resolveDefEff(enemy, 50));
  check("防御有効値は0未満にならない(巨大なdefFlat)", resolveDefEff({ ...enemy, defFlat: 1e9 }, 0) === 0);
  check("防御有効値は0未満にならない(巨大なignoreDef)", resolveDefEff(enemy, 1e9) === 0);
  check("術耐性有効値は100を超えない(res150→100)", resolveResEff({ ...enemyNeutral, res: 150, resFlat: 0 }) === 100);
  check("術耐性有効値は0未満にならない(res10, resFlat50→0)", resolveResEff({ ...enemyNeutral, res: 10, resFlat: 50 }) === 0);
  check("術耐性有効値 = res - resFlat", resolveResEff({ ...enemyNeutral, res: 40, resFlat: 15 }) === 25);
  const raw = { ...enemyNeutral, weight: 4, weightless: true, frozen: true, levitate: true, res: 65, resFlat: 10 };
  const calc = changes => resolveEnemy({}, [], { ...raw, ...changes });
  check("状態異常は生の値を書き換えない", calc().effectiveWeight === 3 && calc().inAir && resolveResEff(calc()) === 40 &&
    raw.weight === 4 && raw.res === 65 && raw.resFlat === 10);
  check("反重力は重量0を−1にする。未設定はそのまま", calc({weight:0}).effectiveWeight === -1 &&
    calc({weight:null}).effectiveWeight === null && calc({weight:"3"}).effectiveWeight === null);
  check("重量に下限はなく反重力OFFでは入力値を使う", calc({weight:-1}).effectiveWeight === -2 &&
    calc({weight:-2,weightless:false}).effectiveWeight === -2 && calc({weight:0,weightless:false}).effectiveWeight === 0);
  const negative = dropStaleRows({rows:[],enemy:{weight:-1,weightless:true}}, {operators:[],buffers:[]}).state.enemy;
  check("保存・共有した負の元重量を維持し、反重力は復元後に1回だけ適用", negative.weight === -1 &&
    calc(negative).effectiveWeight === -2 && !Object.hasOwn(negative,"effectiveWeight"));
  const immune = calc({ frozenImmune:true, levitateImmune:true });
  check("無効な状態は術耐性・飛行判定に影響しない", !immune.inAir && !immune.frozen && resolveResEff(immune) === 55);
  check("飛行中の敵に浮遊は重ならない", calc({flying:true}).inAir && !calc({flying:true}).levitate);
  const stored = dropStaleRows({ rows:[], enemy:{...raw, weightless:false, frozen:"false", effectiveWeight:-1, flying:1} },
    {operators:[],buffers:[]}).state.enemy;
  check("敵の手動OFFを維持し不正な型と計算済みの重量を破棄", stored.weightless === false && stored.levitate &&
    stored.weight === 4 && !stored.frozen && !stored.flying && !("effectiveWeight" in stored));
}

console.log("\n=== 個別バフ提案の+300%キャップ ===\n");
{
  const catalogWith = (buffer) => ({
    operators: [{ ...op(1000, 0, null), id: "a", fkEntries: [{}] }],
    buffers: [{ id: "ib", name: "個別", singleTarget: false, bonus: null, scope: { type: "individual" }, ...buffer }],
  });
  const rows = [row({ opId: "a", moduleId: null, dmgType: "true", hits: 1 })]; // final=1000
  const addSug = (buffer, hp) =>
    suggest({ v: 1, enemy: { ...enemyNeutral, hp }, rows }, catalogWith(buffer)).find((s) => s.kind === "addIndividualBuff");
  // 通常の+%提案(上限+300%)では届かないhp=4500でも、+400%の個別バフなら撃破できる。
  check("前提: +400%の個別バフを足せば撃破できる", computeTotal({ ...catalogWith({ kind: "pct", value: 4 }) }, [{ ...rows[0], buffIds: ["ib"] }], { ...enemyNeutral, hp: 4500 }).killed === true);
  check("上限(+300%)を超える個別%バフは撃破できても提案しない", addSug({ kind: "pct", value: 4 }, 4500) === undefined);
  const atCap = addSug({ kind: "pct", value: 3 }, 4000);
  check("上限ちょうど(+300%)の個別%バフは提案される", !!atCap && atCap.buffId === "ib" && atCap.effort === 300, atCap);
  const flat = addSug({ kind: "flat", value: 5000 }, 5500);
  check("固定値の個別バフはキャップの対象外で提案される", !!flat && flat.buffId === "ib" && flat.effort === 5000, flat);
}

console.log("\n=== dropStaleRows: 鼓舞ソースcfgと行のトグルの正規化 ===\n");
{
  const source = { id: "src", operatorId: "other", name: "src", tags: [], atkBase: 1000, atkPotential: 0, modules: [], skills: [{ skillNum: "1", ratio: 1, ratioByLevel: [1], ratioFixed: true }], selfParts: [{ id: "p1" }, { id: "p2" }] };
  const buf = (id) => ({ id, name: id, kind: "pct", value: 0.1, scope: { type: "conditional", targetTags: ["全員"] }, singleTarget: false, bonus: null, source: { defaults: {} } });
  const catalog = { operators: [{ ...op(1000, 0, null), id: "real", fkEntries: [{}] }], buffers: [buf("known")], inspireSources: [source] };
  const mk = (extra) => ({
    v: 1,
    enemy: enemyNeutral,
    rows: [],
    inspire: { sources: { src: { on: true, skillNum: "1", ...extra }, ghost: { on: true } } },
    globalBuffLevels: { known: { elite: 1 }, unknownKey: { elite: 1 } },
  });
  const cleaned = dropStaleRows(mk({ talentPotential: 3, parts: { p1: true, bogus: true } }), catalog).state;
  const cfg = cleaned.inspire.sources.src;
  check("旧キーtalentPotentialは鼓舞ソースcfgから取り除かれる", !("talentPotential" in cfg), cfg);
  check("未知の鼓舞ソースidは捨てられる", Object.keys(cleaned.inspire.sources).join() === "src", Object.keys(cleaned.inspire.sources));
  check("cfg.partsは既知のパーツidだけ残る", JSON.stringify(cfg.parts) === JSON.stringify({ p1: true }), cfg.parts);
  check("onは厳密なtrueだけがtrue", cfg.on === true);
  check("on=\"true\"(文字列)はfalseになる", dropStaleRows(mk({ on: "true" }), catalog).state.inspire.sources.src.on === false);
  check("globalBuffLevelsは既知のバフidのキーだけ残る", Object.keys(cleaned.globalBuffLevels).join() === "known", Object.keys(cleaned.globalBuffLevels));

  // 行のトグル: 欠損/booleanでない値はON、明示的なfalseはOFFのまま。
  const rowState = (extra) => ({ v: 1, enemy: enemyNeutral, rows: [row({ opId: "real", entryIdx: 0, moduleId: null, ...extra })] });
  const r1 = dropStaleRows(rowState({}), catalog).state.rows[0];
  check("specialOn/inspireOn欠損は両方true", r1.specialOn === true && r1.inspireOn === true, r1);
  const r2 = dropStaleRows(rowState({ specialOn: "no", inspireOn: 0 }), catalog).state.rows[0];
  check("specialOn/inspireOnがbooleanでなければ(falseではないので)true", r2.specialOn === true && r2.inspireOn === true, r2);
  const r3 = dropStaleRows(rowState({ specialOn: false, inspireOn: false }), catalog).state.rows[0];
  check("明示的なfalseはfalseのまま", r3.specialOn === false && r3.inspireOn === false, r3);
}

console.log("\n=== resolveConditionalValueの段階/スキルLvのクランプ ===\n");
{
  const stageBuff = {
    id: "stg", name: "stg", kind: "pct", value: 0.6, scope: { type: "individual" }, singleTarget: false, bonus: null,
    source: { talent: null, skill: null, scale: null, basePct: null, stage: { values: [0.2, 0.4, 0.6] }, defaults: { stageIndex: 2 } },
  };
  const val = (b, lv) => resolveConditionalValue(b, lv);
  check("段階: 範囲超え(99)は最後の値", val(stageBuff, { stageIndex: 99 }) === 0.6);
  check("段階: 0以下は最初の値", val(stageBuff, { stageIndex: 0 }) === 0.2 && val(stageBuff, { stageIndex: -5 }) === 0.2);
  check("段階: 未指定はdefaultsのstageIndexを使う", val(stageBuff, {}) === 0.4);
  const skillBuff = {
    id: "sk", name: "sk", kind: "pct", value: 0.3, scope: { type: "individual" }, singleTarget: false, bonus: null,
    source: { talent: null, basePct: null, skill: { valuesByLevel: [0.1, 0.2, 0.3] }, defaults: { skillLevel: 2 } },
  };
  check("スキルLv: 0は最初の値、999は最後の値", val(skillBuff, { skillLevel: 0 }) === 0.1 && val(skillBuff, { skillLevel: 999 }) === 0.3);
  check("スキルLv: 未指定はdefaultsのskillLevelを使う", val(skillBuff, {}) === 0.2);
}

console.log("\n=== makeDefaultRowの既定値 ===\n");
{
  const entry = { skillNum: "1", skillLabel: "s1", variantLabel: null, multiplier: { value: 1, source: "auto" }, multiplierCandidates: [], selfAtkPct: { value: 0, source: "auto" }, hits: { value: 1, source: "auto" }, damageType: { value: "physical", source: "auto" }, tags: [] };
  const o = { ...op(1000, 0, null), id: "dflt", fkEntries: [entry], phases: [{ maxLevel: 90, atkMin: 900, atkMax: 1000 }] };
  const r = makeDefaultRow(o, 0);
  check("スキルLv10・潜在5・モジュールLv3", r.skillLevel === 10 && r.potential === 5 && r.moduleLv === 3, r);
  check("specialOn/inspireOnは既定でtrue", r.specialOn === true && r.inspireOn === true);
  check("buffPct/buffFlat/ignoreDefは0、buffIds/stonesは空", r.buffPct === 0 && r.buffFlat === 0 && r.ignoreDef === 0 && r.buffIds.length === 0 && r.stones.length === 0, r);
}


console.log("\n=== ステージの検索と選んだ敵 ===\n");
{
  const s = (code, name, more = {}) => ({ code, name, variants: [], ...more });
  const index = [
    s("15-10", "途中一致"),
    s("5-10", "大陸の章", { mainland: true }),
    s("5-1", "短い番号"),
    s("5-10", "長夜の黎明"),
    s("AB-1", "5-10の記憶"),
    s("5-100", "番号の頭"),
  ];
  const labels = (q, limit = 20) => searchStages(index, q, limit).items.map(stageLabel);
  check(
    "番号の一致 → 番号の頭 → 名前の頭 → 途中の一致 → 大陸版の順",
    labels("5-10").join() === "5-10 長夜の黎明,5-100 番号の頭,AB-1 5-10の記憶,15-10 途中一致,5-10 大陸の章",
    labels("5-10"),
  );
  check("全角・大文字小文字の違いを無視する", labels("ａｂ－１").join() === "AB-1 5-10の記憶", labels("ａｂ－１"));
  check("空白で区切った語は全部含むものだけ", labels("5-10 黎明").join() === "5-10 長夜の黎明", labels("5-10 黎明"));
  check("空の入力は0件", searchStages(index, "  ", 20).total === 0);
  const cut = searchStages(index, "5-10", 2);
  check("件数で切ってもtotalは切る前の数", cut.items.length === 2 && cut.total === 5, cut);
  check("番号の無いステージは名前だけ", stageLabel(s("", "炎国")) === "炎国");

  const picked = { id: "a", hp: 100, def: 20, res: 30 };
  check("敵をidで引く", findStageEnemy({ enemies: [picked] }, "a") === picked && findStageEnemy({ enemies: [picked] }, "b") === null && findStageEnemy(null, "a") === null);
  check("デバフ欄だけの違いは「変更あり」にしない", !isEnemyEdited({ hp: 100, def: 20, res: 30, defFlat: 5 }, picked));
  check("敵の重量と飛行属性も編集対象", isEnemyEdited({...picked,weight:2},picked) && isEnemyEdited({...picked,flying:true},picked));
  check("状態異常だけでは敵の基本値は不変", !isEnemyEdited({...picked,weightless:true,levitate:true,frozen:true},picked));
  check("HP・防御・術耐性のどれかが違えば「変更あり」", ["hp", "def", "res"].every((k) => isEnemyEdited({ ...picked, [k]: 1 }, picked)));

  const m = (stat, op, value) => ({ stat, op, value });
  const text = describeModifiers([m("def", "add", 50), m("magic_resistance", "add", -10), m("def", "mul", 2.5), m("max_hp", "mul", 1.5), m("max_hp", "mul", 3)]);
  check("補正の内訳は計算した順に項目ごとにまとめる", text === "HP×1.5×3・防御+50×2.5・術耐性-10", text);
  check("補正が無ければ空文字", describeModifiers([]) === "");

  const clean = (enemySource) => dropStaleRows({ v: 1, enemy: {}, rows: [], enemySource }, { operators: [] }).state.enemySource;
  const source = { stageId: "main_05-10", enemyId: "enemy_1507_mephi" };
  check("元にした敵のidは残り、余計なキーは落ちる", JSON.stringify(clean({ ...source, x: 1 })) === JSON.stringify(source));
  check("形の違う・無い・長すぎる元の敵はnull", [undefined, "x", { stageId: 1, enemyId: "e" }, { stageId: "s" }, { stageId: "s".repeat(101), enemyId: "e" }].every((v) => clean(v) === null));
}

console.log("\n=== 素質・特性の解放、重複、ダメージ段階、共有状態 ===\n");
{
  const operator = op(1000, 0, 0);
  operator.phases = [{ maxLevel: 50, atkMin: 1000, atkMax: 1000 }, { maxLevel: 80, atkMin: 1000, atkMax: 1000 }];
  Object.assign(operator.modules[0], { unlockPhase: 1, unlockLevel: 60 });
  const eff = (stat, value, condition = "", opts = {}) => ({ stat, value, condition, ...opts });
  const candidate = (effects, opts = {}) => ({ name: "テスト", phase: 0, level: 1, potential: 0, effects, ...opts });
  const group = (id, ...choices) => ({ id, choices });
  const catalog = { operators: [operator], buffers: [], silverashSlash: [{ multiplier: 2, maxStacks: 2 }] };
  const enemy = { ...enemyNeutral, def: 700, res: 40, vulnPct: 0.1 };
  const r = { ...makeDefaultRow(operator, BASIC_ATTACK), slashMode: "add", slashLevel: 1, slashCount: 1 };
  const compute = (changes = {}) => computeTotal(catalog, [{ ...r, ...changes }], enemy).results[0];
  const set = (key, value) => setPassiveCount(operator, r, key, value);
  const same = (actual, expected, label) => approxEqual(actual, expected, 1e-6, label);
  const flat = (value) => eff("atkFlat", value, "撃破数", { limit: 4 });
  operator.passives = [
    group("trait", candidate([eff("attackScale", 1.5, "遠距離")])),
    group("talent1", candidate([flat(10)], { level: 30 }), candidate([flat(20)], { phase: 1, potential: 3 }),
      candidate([flat(30)], { moduleId: "m", moduleLv: 2, phase: 1, level: 60, potential: 4 })),
    group("talent2", candidate([eff("atkPct", 0.2), eff("extraArts", 0.5, "軽量", { base: 0.3 })], { phase: 1 })),
  ];
  same(compute().attack, 1200, "常時ATKと条件OFF");
  const before = JSON.stringify(r);
  const growth = passiveGrowth(operator, r, "talent1");
  check("素質の効果だけ変わる潜在とモジュールの境目を抽出", growth.potentialRanks.join() === "3,4" &&
    growth.modules[0]?.levels.join() === "2", growth);
  const plain = passiveGrowth(operator, {...r,moduleId:null}, "talent1");
  check("未装備時にモジュール限定の潜在を案内しない", plain.potentialRanks.join() === "3", plain);
  const locked = passiveGrowth(operator, {...r,elite:0,level:20}, "talent1");
  check("未解放の素質には育成の選択を出さない", !locked.potentialRanks.length && !locked.modules.length);
  check("素質から変化点を調べても育成を変更しない", before === JSON.stringify(r));
  same(compute().parts[1].rowDamage, 1200 * 0.3 * 0.6 * 1.1, "条件未成立時の追加術");
  set("talent1:atkFlat", 3);
  set("trait:attackScale", true);
  set("talent2:extraArts", true);
  const x = compute({ multiplier: 2, hits: 2, buffFlat: 10, buffPct: 0.3 });
  same(x.attack, 1650, "固定上昇の後に自己・外部の割合上昇");
  same(x.parts[0].rowDamage, (1650 * 2 * 1.5 - 700) * 1.1 * 2, "通常倍率と素質倍率の積の後に防御");
  same(x.parts[1].rowDamage, 1650 * 0.5 * 0.6 * 1.1 * 2, "追加術は主攻撃倍率なしで2回");
  same(x.slashDamage, (1650 * 2 - 700) * 1.1, "付与斬撃には固定・割合の攻撃力だけを継承");
  same(compute({ moduleLv: 1 }).attack, 1060 * 1.2, "モジュールLv1では基本素質");
  same(compute({ level: 59 }).attack, 1060 * 1.2, "装備可能レベル未満は基本素質");
  same(compute({ potential: 2 }).attack, 1030 * 1.2, "潜在未解放なら直前の候補");
  same(compute({ elite: 0, level: 29 }).attack, 1000, "解放レベル未満では保存済みの条件も無効");
  same(compute({ elite: 0, level: 30 }).attack, 1030, "素質の解放レベルちょうど");
  check("素質とモジュールの潜在境界", JSON.stringify(atkPotentialGroups(operator, null, r)) ===
    JSON.stringify([{ from: 0, to: 2 }, { from: 3, to: 3 }, { from: 4, to: 5 }]));
  set("talent1:atkFlat", false);
  const restored = dropStaleRows({ rows: [r] }, catalog).state.rows[0];
  setPassiveCount(operator, restored, "talent1:atkFlat", true);
  check("共有・OFF後も重複数を復元", restored.passiveSettings["talent1:atkFlat"] === 3);
  const hostile = { ...r, passiveSettings: { fake: 1, "talent1:atkFlat": 1000, "trait:attackScale": "1" },
    passiveCustom: { trait: { stat: "__proto__", value: 1 }, talent1: { stat: "atkPct", value: 10 }, talent2: { stat: "extraHit", value: 0.5 } } };
  const clean = dropStaleRows({ rows: [hostile] }, catalog).state.rows[0];
  check("不正値と存在しない効果を除外し上限を適用", Object.keys(clean.passiveSettings).length === 1
    && clean.passiveSettings["talent1:atkFlat"] === 4 && Object.keys(clean.passiveCustom).join() === "talent1");
  same(compute(clean).attack, 1120 * 1.3, "素質別の手動補正");
  check("不正な貫通率は破棄", !cleanPassiveCustom(operator, { trait: { stat: "defIgnorePct", value: 101 } }).trait);
  operator.passives = [group("trait", candidate([eff("defIgnorePct", 0.5), eff("defIgnoreFlat", 100),
    eff("resIgnoreFlat", 10), eff("resDownPct", 0.25), eff("damageScale", 1.2), eff("physicalScale", 1.5),
    eff("vulnerable", 1.25), eff("extraArts", 0.4)]))];
  const mixed = compute({ extraParts: [{ dmgType: "arts", multiplier: 2, dmgMult: 1 }] });
  same(mixed.parts[0].defEff, 250, "割合と固定の防御無視");
  same(mixed.parts[0].rowDamage, 750 * 1.2 * 1.5 * 1.25, "軽減後の物理倍率と重複しない脆弱");
  same(mixed.parts[1].rowDamage, 2000 * 0.8 * 1.2 * 1.25, "術耐性低下の後に無視。物理増幅は乗らない");
  check("混合攻撃でも素質が発生するのは一度", mixed.parts.length === 3 && mixed.parts[2].dmgType === "arts");
  same(mixed.slashDamage, 1300 * 1.1, "本人の貫通や与ダメージ増加は付与斬撃に非継承");
  same(compute({ slashMode: "only" }).ownDamage, 0, "斬撃のみなら追加攻撃なし");
  operator.passives = [group("trait", candidate([eff("floor", 0.4), eff("followup", 300, "追撃", { key: "extraHit" })]))];
  set("trait:extraHit", true);
  const followup = compute();
  same(followup.parts[0].rowDamage, 400 * 1.1, "最低保証を変更");
  same(followup.parts[1].rowDamage, 600 * 1.1, "追加攻撃のみに防御無視");
  check("個別スイッチから表示用の同じ効果を取得", passiveGroups(operator, r)[0].controls.some((c) => c.count && c.key === "extraHit"));
}

console.log("\n=== engine.js が document を参照していないこと ===\n");
{
  const here = path.dirname(fileURLToPath(import.meta.url));
  const staticDir = path.join(here, "static");
  const engineFiles = ["engine.js", ...readdirSync(path.join(staticDir, "engine")).map((f) => path.join("engine", f))];
  check("engine/ にモジュールがある", engineFiles.length > 1);
  for (const file of engineFiles) {
    const src = readFileSync(path.join(staticDir, file), "utf8");
    check(`${file} に 'document' という文字列が出現しない`, !src.includes("document"));
    check(`${file} に 'window' という文字列が出現しない`, !src.includes("window"));
  }
}

console.log(`\n${allOk ? "=== すべて合格 ===" : "=== 不合格の項目あり ==="}`);
process.exitCode = allOk ? 0 : 1;
