// フレームキル計算機 — 保存/共有された状態の検証と補完(dropStaleRows)。

import { summonFor, tokensFor } from "./summon_catalog.js";
import { isSummon, restoreSummons } from "./summons.js";
import { normalizeStones } from "./stone_board.js";
import { enemyWeight } from "./enemy.js";
import { cleanHitGroups, hasHitGroups } from "./hit_groups.js";
import { cleanPassiveCustom, normalizePassiveSettings } from "./passives.js";
import { attackEntries, attackKey, BASIC_ATTACK, findEntry, makeDefaultExtraParts } from "./entry.js";
import { maxEliteFor, maxLevelForElite, normalizePotentialRank } from "./stats.js";
import { matchesBuffSkill } from "./buffs.js";
import { buffEligible } from "./buff_rules.js";

/**
 * カタログに存在しない opId/entryIdx を指す行を取り除く
 * （ゲームデータ更新でオペレーター/スキルが変わったURL状態を安全に読み込むため）。
 * ついでにカタログに存在しないバフidを`row.buffIds`/`state.globalBuffIds`から
 * 静かに(トースト無し)取り除き、`specialOn`の省略時デフォルト(true)も補う
 * （古い形のstate/共有URLにはこれらのフィールドが無いため、そのまま読めるようにする）。
 * `row.inspireOn`の省略時デフォルト(true)も補い、`state.inspire.sources`から
 * カタログに存在しないソースid/パーツid・バフidを同じく静かに取り除く。
 * `source`付き条件付きバフ全てに`state.globalBuffLevels[id]`のデフォルト値
 * (`source.defaults`由来。未設定/一部欠損分だけ補う)を補完し、カタログから消えた
 * バフidのエントリは静かに取り除く。また古い形の`amiya_guard_normal`/
 * `amiya_guard_skill`(現在は`amiya_guard`+toggleの1本)が`globalBuffIds`に残っていれば
 * `amiya_guard`(+`amiya_guard_skill`だった場合はtoggleOn)へ移行する。
 * `globalBuffLevels`の補完対象はconditionalに限らず`b.source`を持つ全バフ(個別も含む)。
 * 古い形の`stainless_1`/`stainless_2`(現在は`stainless_s1`+toggleの1本)が
 * `row.buffIds`/鼓舞ソースの`buffIds`に残っていれば`stainless_s1`へ移行する
 * (`stainless_2`だった箇所が1つでもあれば共有toggleをONにする。toggleはバフ単位で
 * 共有する状態[`globalBuffLevels`]なので、どの行/ソース由来でも1回ONにすれば良い)。
 * `row.potential`/鼓舞ソースcfgの`potential`は潜在ランク(0〜5の数値)。このツールは
 * まだプロトタイプ段階のため丁寧な移行(booleanだった古い値から最も近いランクを推測する等)
 * はせず、数値でなければ単純に既定値(5=潜在6)へリセットする(オーナー指示)。
 * 古いcfgの`talentPotential`フィールドは`potential`に統合済みなので削除する。
 * 混合スキル: `row.extraParts`の長さが`entry.parts`の2番目以降の数と合わない、
 * または要素の形(multiplier/hits/dmgType/dmgMultを持つ)が壊れていれば、
 * `makeDefaultExtraParts`でentry既定値から作り直す(プロトタイプなので丁寧な移行は
 * しない。entryIdxが範囲外/別エントリになった行も既存の扱いに任せる)。
 * @returns {{state:object, dropped:number}}
 */
/**
 * `extraParts`が「`entry.parts`の2番目以降の数だけ、正しい形の要素を持つ配列」かを
 * 検証する(`dropStaleRows`が壊れていれば作り直すために使う。プロトタイプなので詳細な
 * 移行はしない: 形が合わなければ丸ごとentry既定値で作り直す)。
 */
function isValidExtraParts(extraParts, expectedLen) {
  // `{"length":0}`のような配列もどきを通すと後段の`.map`で例外になるので、必ずArray.isArrayで見る。
  if (expectedLen === 0) return extraParts == null || (Array.isArray(extraParts) && extraParts.length === 0);
  if (!Array.isArray(extraParts) || extraParts.length !== expectedLen) return false;
  return extraParts.every(
    (p) => p && typeof p.multiplier === "number" && typeof p.dmgType === "string" && typeof p.dmgMult === "number",
  );
}

/**
 * 保存/共有された状態(localStorage・`#state=`共有URL)は誰でも作れる信頼できない入力。
 * ui.jsは数値フィールドを`<input value="${...}">`等へそのまま埋め込むため、有限の数値に
 * ならない値(HTMLを含む文字列等)は既定値に置き換える。`null`/`undefined`も既定値扱い
 * (従来の`x != null ? x : 既定値`と同じ)。
 */
function finiteNumberOr(v, fallback) {
  const n = v == null ? NaN : Number(v);
  // 1e308のような巨大値は二分探索(suggest)や積の計算を壊すので、現実の入力より十分大きい
  // 上限(±NUM_CAP)で頭打ちにする。実在の敵HP/防御やダメージはこれより遥かに小さい。
  return Number.isFinite(n) ? Math.max(-NUM_CAP, Math.min(NUM_CAP, n)) : fallback;
}

const NUM_CAP = 1e9;

function cleanSlashAtk(value) {
  return typeof value === "number" && value >= 0 ? finiteNumberOr(value, null) : null;
}

// 列挙値は既知の値以外を既定値へ戻す(UIの<select>やダメージ式の分岐に未知の文字列を入れない)。
const DMG_TYPES = ["physical", "arts", "true"];
function enumOr(v, allowed, fallback) {
  return allowed.includes(v) ? v : fallback;
}
/** 整数に丸めて[lo,hi]へ収める。数値でなければfallback。 */
function intInRange(v, lo, hi, fallback) {
  return Math.max(lo, Math.min(hi, Math.round(finiteNumberOr(v, fallback))));
}
/** 文字列かnull(モジュールid等。UIへ埋め込む前にescapeされるが、型だけは揃える)。 */
function stringOrNull(v) {
  return typeof v === "string" ? v : null;
}

// 敵の数値欄。重量は0と未設定を区別するため別に扱う。
const ENEMY_FIELDS = ["hp", "def", "res", "defFlat", "defPct", "resFlat", "vulnPct"];

/** 敵欄の値の元にしたステージと敵の id。表示に使うだけで、計算は`enemy`の数値だけでする。 */
function cleanEnemySource(raw) {
  const isId = (v) => typeof v === "string" && v.length > 0 && v.length <= 100;
  if (!raw || !isId(raw.stageId) || !isId(raw.enemyId)) return null;
  const source = { stageId: raw.stageId, enemyId: raw.enemyId };
  // ステージを再取得する前や通信失敗時にも、何の数値か分かるようにする。
  for (const key of ["code", "name", "difficulty", "enemyName"]) {
    if (isId(raw[key])) source[key] = raw[key];
  }
  return source;
}

export function cleanEnemyProfile(raw) {
  const values = raw?.enemy ?? {};
  const enemy = Object.fromEntries(ENEMY_FIELDS.map((k) => [k, finiteNumberOr(values[k], 0)]));
  // 旧ステージの欠けた項目だけ復元できるよう、不在と明示的な未設定を区別。
  if (Object.hasOwn(values, "weight")) enemy.weight = enemyWeight(values.weight);
  for (const key of ["weightless", "cold", "frozen", "levitate", "flying", "frozenImmune", "levitateImmune"]) {
    if (typeof values[key] === "boolean") enemy[key] = values[key];
  }
  const enemyName = typeof raw?.enemyName === "string" ? raw.enemyName.trim().slice(0, 48) : "";
  return { enemy, enemySource: cleanEnemySource(raw?.enemySource), enemyName };
}

// 旧版の行にあった本人分の設定を、1回だけ全体設定へ移す。明示的なOFFは尊重する。
const PREVIOUS_PASSIVES = {
  closure: "talent2:atkPct", angelina_alter: "talent2:atkPct", siege: "talent1:atkPct",
  gavial: "talent1:atkPct", mulberry: "talent1:atkPct", gnosis: "talent2:atkPct",
  skadi: "talent1:atkPct", rosa: "talent2:atkPct", zima_alter: "talent2:atkPct",
  shu: "talent2:atkPct", silverash_alter: "talent1:atkPct", mon3tr: "talent1:atkPct",
  nyamu: "talent2:atkPct", heidi_s1: "talent1:atkPct", umiri: "talent2:damageScale",
  pallas: "talent1:atkPct", varkis: "talent1:attackScale", aphris: "talent2:resIgnoreFlat",
  uika: "talent2:extraArts", saki: "talent1:note", archet: "talent1:atkPct",
  lemuen: "talent1:damageScale", pramanix: "talent1:vulnerable", shamare: "talent1:vulnerable",
  lappland: "talent1:vulnerable", gnosis_cold: "talent1:cold", gnosis_frozen: "talent1:freeze",
  suzuran_weak: "talent2:vulnerable", halo_weak: "talent2:vulnerable", toledo: "talent1:vulnerable",
  justice: "talent1:vulnerable", lucilla: "talent1:vulnerable", iana: "talent1:vulnerable",
  nyamu_weak: "talent1:vulnerable", reed_alter: "talent1:artsScale", hibiscus_alter: "talent1:artsScale",
  qanipalaat: "talent1:artsScale", ho_olheyak: "talent2:artsScale", phonor: "talent1:artsScale",
  skyfire: "talent1:artsScale", sesa: "talent1:physicalScale", w: "talent2:physicalScale",
  eunectes: "talent2:physicalScale",
  gavial_alter_weak: "talent2:physicalScale", astesia_weak: "trait:artsScale",
  sideroca_weak: "trait:artsScale", surtr_weak: "trait:artsScale", viviana_weak: "trait:artsScale",
};

function migrateToSharedBuffs(state, catalog) {
  if (state.buffRevision === 1) return state;
  const ids = new Set(Array.isArray(state.globalBuffIds) ? state.globalBuffIds : []);
  const levels = { ...state.globalBuffLevels };
  const auto = new Set(Array.isArray(state.autoSkillBuffIds) ? state.autoSkillBuffIds : []);
  const rows = state.rows.map((r) => {
    if (!r?.opId) return r;
    const receiving = { ...r.receiving };
    for (const b of catalog.buffers ?? []) {
      if (b.source?.operatorId !== r.opId || !Object.hasOwn(PREVIOUS_PASSIVES, b.id)) continue;
      const prev = r.passiveSettings?.[PREVIOUS_PASSIVES[b.id]];
      if (b.id === "angelina_alter" && prev != null) receiving[b.id] = prev === 1;
      if (b.id === "rosa" && r.passiveSettings?.["talent2:students"]) {
        levels.rosa = { ...levels.rosa, bonusCount: r.passiveSettings["talent2:students"] };
      }
      if (b.id === "saki" && prev) levels.saki = { ...levels.saki, stacks: prev };
      if (b.id === "halo_weak" && prev === 1) levels.halo_weak = { ...levels.halo_weak, toggleOn: true };
      if (b.rules?.activeSkill && !matchesBuffSkill(b, r, catalog)) continue;
      if (b.id !== "angelina_alter" && (prev === 0 || (b.rules?.manual && !prev))) continue;
      if (b.id === "uika" && !prev) continue;
      if (b.rules?.activeSkill) auto.add(b.id);
      ids.add(b.id);
    }
    for (const id of ["swire_s1", "swire_s2"]) {
      const used = Array.isArray(r.buffIds) && r.buffIds.includes(id);
      if (used) ids.add(id);
      if (receiving[id] == null) receiving[id] = used;
    }
    return { ...r, receiving };
  });
  // 現在の編成で選択されていない旧個別バフは、将来ONにした時の受け手を制限しない。
  for (const row of rows) if (row?.receiving) {
    for (const id of ["swire_s1", "swire_s2"]) if (!ids.has(id)) delete row.receiving[id];
  }
  if (ids.has("swire_s2")) ids.delete("swire_s1");
  return { ...state, rows, globalBuffIds: [...ids], autoSkillBuffIds: [...auto], globalBuffLevels: levels };
}

// 再読み込み時に補完した未使用の既定値だけを省く。手動でOFFにしたバフの
// 育成・撃破数・条件は、再度ONにしたとき同じ設定を使えるように残す。
export function compactBuffSettings(state, catalog) {
  const used = new Set(state.globalBuffIds);
  for (const row of [...state.rows, ...Object.values(state.inspire?.sources ?? {})]) {
    for (const id of row.buffIds ?? []) used.add(id);
  }
  const defaults = dropStaleRows({ rows: [], buffRevision: 1 }, catalog).state.globalBuffLevels;
  const entries = Object.entries(state.globalBuffLevels || {}).filter(([id, cfg]) =>
    used.has(id) || Object.entries(cfg).some(([key, value]) => defaults[id]?.[key] !== value));
  return { ...state, globalBuffLevels: Object.fromEntries(entries) };
}

export function dropStaleRows(state, catalog) {
  state = migrateToSharedBuffs(state, catalog);
  const opById = new Map(catalog.operators.map((o) => [o.id, o]));
  for (const op of catalog.operators) {
    for (const token of tokensFor(op)) opById.set(token.id, summonFor(op,token.id));
  }
  const buffers = catalog.buffers || [];
  const validBuffIds = new Set(buffers.map((b) => b.id));
  const individual = new Map(buffers.filter((b) => b.scope?.type !== "conditional").map((b) => [b.id, b]));
  const cleanReceiving = (raw) => Object.fromEntries(buffers
    .filter((b) => b.rules?.recipient && typeof raw?.[b.id] === "boolean")
    .map((b) => [b.id, raw[b.id]]));
  const sourceById = new Map((catalog.inspireSources || []).map((s) => [s.id, s]));
  let dropped = 0;

  // stainless_1/stainless_2 → stainless_s1 の移行(migrateStainlessIdsの前に、
  // 移行前の生データ全体からstainless_2の使用有無を1回だけ調べる。globalBuffLevelsは
  // バフ単位で共有する状態なので、行/鼓舞ソースのどちらでどう使われていたかは問わない)。
  const rawSourceCfgs = Object.values((state.inspire && state.inspire.sources) || {});
  const hadStainless2 = [...state.rows.flatMap((r) => r?.buffIds || []), ...rawSourceCfgs.flatMap((c) => (c && c.buffIds) || [])].includes(
    "stainless_2",
  );
  const migrateStainlessIds = (ids) => {
    if (!ids || !ids.length) return ids;
    const set = new Set();
    for (const id of ids) set.add(id === "stainless_1" || id === "stainless_2" ? "stainless_s1" : id);
    return Array.from(set);
  };
  const cleanIndividual = (ids, row, entry, bard = false) =>
    migrateStainlessIds(Array.isArray(ids) ? ids : []).filter((id) => {
      const b = individual.get(id);
      if (!b || (bard && b.rules?.effect && b.rules.effect !== "vigor")) return false;
      return buffEligible(b, row, entry);
    });

  const cleanedRows = state.rows
    .flatMap((row) => {
      const op = opById.get(row?.opId);
      if (op && typeof row.entryKey === "string" && row.entryKey) {
        const entryIdx = attackEntries(op).findIndex((e) => attackKey(e) === row.entryKey);
        if (entryIdx >= 0) return [{ ...row, entryIdx }];
      } else if (op && Number.isInteger(row.entryIdx) && row.entryIdx < op.fkEntries.length && findEntry(op, row.entryIdx)) {
        // 旧URLはFKの添字または通常攻撃。範囲外だった番号を新しいスキルに割り当てない。
        return [row];
      }
      dropped++;
      return [];
    })
    .map((row) => {
      const op = opById.get(row.opId);
      const entry = findEntry(op, row.entryIdx);
      const chosen = sourceById.get(row.inspireSourceId);
      // 昇進/レベル/信頼度が無い古い形のstate/共有URLを補完する
      // (`makeDefaultRow`と同じ既定: 最大昇進・その最大レベル・信頼度100)。
      const elite = finiteNumberOr(row.elite, maxEliteFor(op));
      const level = finiteNumberOr(row.level, maxLevelForElite(op, elite));
      const maxSkillLevel = entry.skill ? entry.multiplierByLevel.length : 10;
      const skillLevel = intInRange(row.skillLevel, 1, maxSkillLevel, maxSkillLevel);
      // extraPartsの形/長さがentry.partsの2番目以降と合わなければ作り直す。
      const expectedExtraLen = Math.max(((entry && entry.parts && entry.parts.length) || 0) - 1, 0);
      // 形が合っていても、既知のフィールドだけを型を揃えて作り直す(余計なキーや非数を通さない)。
      const extraParts = isValidExtraParts(row.extraParts, expectedExtraLen)
        ? (row.extraParts || []).map((p, i) => ({
            multiplier: finiteNumberOr(p.multiplier, 1),
            dmgType: hasHitGroups(entry) ? entry.parts[i+1].damageType.value : enumOr(p.dmgType, DMG_TYPES, "physical"),
            dmgMult: finiteNumberOr(p.dmgMult, 1),
          }))
        : makeDefaultExtraParts(entry, skillLevel);
      return {
        ...row,
        entryKey: row.entryIdx === BASIC_ATTACK ? null : attackKey(entry),
        slashMode: enumOr(row.slashMode, ["only", "add"], "off"),
        slashLevel: intInRange(row.slashLevel, 1, 10, 10),
        slashCount: intInRange(row.slashCount, 1, 2, 1),
        slashAtk1: cleanSlashAtk(row.slashAtk1),
        slashAtk2: cleanSlashAtk(row.slashAtk2),
        elite,
        level,
        trust: finiteNumberOr(row.trust, 100),
        skillLevel,
        hits: finiteNumberOr(row.hits, entry.hits?.value ?? 1),
        ignoreDef: finiteNumberOr(row.ignoreDef, 0),
        buffFlat: finiteNumberOr(row.buffFlat, 0),
        dmgType: hasHitGroups(entry) ? entry.damageType.value : enumOr(row.dmgType, DMG_TYPES, entry.damageType?.value ?? "physical"),
        hitGroups: cleanHitGroups(entry, row.hitGroups),
        moduleId: stringOrNull(row.moduleId),
        moduleLv: intInRange(row.moduleLv, 1, 3, 3),
        multiplier: finiteNumberOr(row.multiplier, 1),
        selfPct: finiteNumberOr(row.selfPct, 0),
        buffPct: finiteNumberOr(row.buffPct, 0),
        dmgMult: finiteNumberOr(row.dmgMult, 1),
        // `potential`は潜在ランク(0〜5の数値)。古いboolean値などはプロトタイプ段階のため
        // 丁寧な移行はせず、数値でなければ単純に既定値(5=潜在6)へリセットする(オーナー指示)。
        potential: normalizePotentialRank(row.potential),
        buffIds: cleanIndividual(row.buffIds, row, entry),
        receiving: cleanReceiving(row.receiving),
        specialOn: row.specialOn !== false,
        passiveSettings: normalizePassiveSettings(op, row.passiveSettings),
        passiveCustom: cleanPassiveCustom(op, row.passiveCustom),
        inspireOn: row.inspireOn !== false,
        inspireSourceId: op.inspireByPotential && row.inspireSourceId === op.ownerId ? op.ownerId :
          chosen && chosen.operatorId !== row.opId ? chosen.id : undefined,
        extraParts,
        stones: normalizeStones(row.stones),
      };
    });

  const { rows, dropped:orphans } = restoreSummons(cleanedRows, opById);
  dropped += orphans;
  const solo = rows.find(row => row.solo === true);
  for (const row of rows) {
    // 旧データに召喚物の「斬撃のみ」が残っていても、召喚物自身の攻撃を計算する。
    if (isSummon(row)) {
      row.slashMode = "off";
      delete row.slashLevel;
      delete row.slashCount;
      delete row.slashAtk1;
      delete row.slashAtk2;
    }
    if (row.slashDisabled !== true || row.slashMode === "off") delete row.slashDisabled;
    if (row.enabled !== false) delete row.enabled;
    if (row.groupMuted !== true || isSummon(row)) delete row.groupMuted;
    if (row !== solo) delete row.solo;
    if (row !== solo || isSummon(row) || !["group","own","slash"].includes(row.soloPart)) delete row.soloPart;
    if (row !== solo || row.soloWithOwner !== true || !opById.get(row.opId).ownerId) delete row.soloWithOwner;
  }

  // 古い形の前衛アーミヤ2エントリ(exclusive_group)→1エントリ+toggleへの移行。
  let rawGlobalBuffIds = Array.isArray(state.globalBuffIds) ? [...new Set(state.globalBuffIds)] : [];
  const migratedToggleOn = new Set();
  const hadNormal = rawGlobalBuffIds.includes("amiya_guard_normal");
  const hadSkill = rawGlobalBuffIds.includes("amiya_guard_skill");
  if (hadNormal || hadSkill) {
    rawGlobalBuffIds = rawGlobalBuffIds.filter((id) => id !== "amiya_guard_normal" && id !== "amiya_guard_skill");
    if (validBuffIds.has("amiya_guard")) {
      rawGlobalBuffIds.push("amiya_guard");
      if (hadSkill) migratedToggleOn.add("amiya_guard");
    }
  }
  const globalBuffIds = [...new Set(rawGlobalBuffIds)].filter((id) => validBuffIds.has(id) && !buffers.some((b) => b.id === id && b.scope?.type === "individual"));
  const autoSkillBuffIds = Array.isArray(state.autoSkillBuffIds)
    ? state.autoSkillBuffIds.filter((id) => globalBuffIds.includes(id)) : [];

  // source付きバフ全て(conditional/individual問わず)にglobalBuffLevelsの
  // デフォルトを補う(初めてONにした時に見せる値と、共有URL/localStorageの欠損補完を兼ねる)。
  const rawLevels = state.globalBuffLevels || {};
  const globalBuffLevels = {};
  for (const b of buffers) {
    if (!b.source) continue;
    const d = b.source.defaults || {};
    const stored = rawLevels[b.id];
    // 保存値(外部入力)は既知のキーだけを型を揃えて取り込む(`...stored`で生のまま通さない)。
    const st = stored && typeof stored === "object" ? stored : {};
    globalBuffLevels[b.id] = {
      elite: intInRange(st.elite, 0, 2, d.elite ?? 2),
      potential: normalizePotentialRank(st.potential ?? d.potential ?? 5),
      moduleId: st.moduleId === undefined ? (d.moduleId ?? null) : stringOrNull(st.moduleId),
      moduleLevel: intInRange(st.moduleLevel, 1, 3, d.moduleLevel ?? 3),
      skillLevel: intInRange(st.skillLevel, 1, 10, d.skillLevel ?? 1),
      stageIndex: intInRange(st.stageIndex, 1, 99, d.stageIndex ?? 1),
      toggleOn: st.toggleOn === true,
      ...(b.rules?.optionalScale && typeof st.scaleOn === "boolean" ? { scaleOn: st.scaleOn } : {}),
      ...(b.rules?.stacks ? { stacks: intInRange(st.stacks, 0, 100, 0) } : {}),
      ...(b.rules?.moduleBonus ? {
        bonusCount: intInRange(st.bonusCount, 0, b.rules.moduleBonus.limit, 0),
        baseOff: b.id === "shu" && st.baseOff === true,
      } : {}),
    };
    if (migratedToggleOn.has(b.id)) globalBuffLevels[b.id].toggleOn = true;
    if (b.id === "stainless_s1" && hadStainless2) globalBuffLevels[b.id].toggleOn = true;
  }

  const rawInspireSources = (state.inspire && state.inspire.sources) || {};
  const cleanedSources = {};
  for (const [sourceId, cfg] of Object.entries(rawInspireSources)) {
    const source = sourceById.get(sourceId);
    if (!source || !cfg) continue;
    const knownPartIds = new Set((source.selfParts || []).map((p) => p.id));
    const parts = {};
    for (const [partId, on] of Object.entries(cfg.parts || {})) {
      if (knownPartIds.has(partId)) parts[partId] = on;
    }
    // 昇進/レベル/信頼度が無い古い形を補完する(行と同じ既定値)。
    // 共有URL/localStorageは外部入力なので、数値フィールドは有限の数値でなければ既定値へ
    // 戻し、onはbooleanにする(文字列のまま残すとUIのinnerHTMLにマークアップとして入り得る)。
    const elite = finiteNumberOr(cfg.elite, maxEliteFor(source));
    const level = finiteNumberOr(cfg.level, maxLevelForElite(source, elite));
    // 旧キーtalentPotentialはspread元から取り除く。
    const { talentPotential, ...restCfg } = cfg;
    cleanedSources[sourceId] = {
      ...restCfg,
      on: cfg.on === true, // ui.jsが`aria-pressed="${cfg.on}"`へ埋め込むため真偽値に限る(既定はOFF)
      elite,
      level,
      trust: finiteNumberOr(cfg.trust, 100),
      skillLevel: intInRange(cfg.skillLevel, 1, 10, 10),
      moduleId: stringOrNull(cfg.moduleId),
      skillNum: typeof cfg.skillNum === "string" ? cfg.skillNum : "",
      moduleLv: intInRange(cfg.moduleLv, 1, 3, 3),
      buffPct: finiteNumberOr(cfg.buffPct, 0),
      potential: normalizePotentialRank(cfg.potential),
      buffIds: cleanIndividual(cfg.buffIds, { opId: source.operatorId }, source, true),
      receiving: cleanReceiving(cfg.receiving),
      parts,
    };
  }

  const profile = cleanEnemyProfile(state);
  return { state: { ...state, ...profile, buffRevision: 1, rows, globalBuffIds, autoSkillBuffIds, globalBuffLevels, inspire: { sources: cleanedSources } }, dropped };
}
