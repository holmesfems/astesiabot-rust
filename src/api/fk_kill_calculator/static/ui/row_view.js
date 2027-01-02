// フレームキル計算機 — オペレーター行の展開ビュー。

import {
  BASIC_ATTACK,
  RED_TILE_CELL,
  STONE_BOARD_SIZE,
  analyzeStoneBoard,
  attackOptions,
  tokensFor,
  isSummonAttack,
  isSummon,
  computeInspireSource,
  hasHitGroups,
  buffEligible,
  findEntry,
  findModule,
  findOperator,
  maxEliteFor,
  maxLevelForElite,
  isStoneInRange,
  moduleUsable,
  resolveConditionalValue,
  resolveEntryValues,
  resolveStoneBoardValues,
  skillLevelWarning,
  skillUnlockWarning,
  valueAtLevel,
} from "../engine.js";
import { buffValueLabel, renderIndividualBuffLevels, renderRowPotentialSelect, skillLevelOptionLabel } from "./buff_view.js";
import { escapeHtml, fmtInt, fmtPct, trimNum } from "./dom.js";
import { renderFormulaLine } from "./formula_view.js";
import { renderTargetAttack } from "./enemy_view.js";
import { renderHitGroups } from "./hit_group_view.js";
import { renderPassives } from "./passive_view.js";
import {
  buffLevels,
  buffLevelsState,
  catalog,
  formation,
  autoOpenIdx,
  sourceCfg,
  skillAndBuffIndex,
  state,
} from "./store.js";

function entryOptionLabel(entry) {
  const prefix = /^\d+$/.test(entry.skillNum) ? `S${entry.skillNum}` : entry.skillNum;
  const label = prefix === entry.skillLabel ? prefix : `${prefix} ${entry.skillLabel}`;
  if (entry.skill?.id === "skchr_cutter_2") return label + "（敵の飛行状態に連動）";
  return entry.variantLabel ? `${label} / ${entry.variantLabel}` : label;
}

export function attackOptionHtml(op,row,options = attackOptions(op,row.entryIdx)) {
  if (tokensFor(op).length) options = options.filter(({e}) => !isSummonAttack(op,e));
  if (op.ownerId) {
    const linked = findEntry(op,row.linkedSkill)?.skill?.id;
    options = options.filter(({e}) => !e.skill || e.skill.id === linked);
  }
  const basicLabel = tokensFor(op).length ? "スキル未使用・手入力" : op.basicDamageType === null ? "手入力（通常攻撃ダメージなし）" : "通常攻撃・手入力";
  return `<option value="${BASIC_ATTACK}"${row.entryIdx === BASIC_ATTACK ? " selected" : ""}>${basicLabel}</option>` +
    options.map(({ e, i }) => `<option value="${i}"${i === row.entryIdx ? " selected" : ""}>${escapeHtml(entryOptionLabel(e))}${i < op.fkEntries.length ? " 【FK】" : ""}</option>`).join("");
}

export function operatorDatalist() {
  return `<datalist id="operator-datalist">${catalog.operators
    .map((o) => `<option value="${escapeHtml(o.name)}">`)
    .join("")}</datalist>`;
}

export function moduleOptions(op, row) {
  let html = `<option value="">なし</option>`;
  for (const m of op.modules) {
    const sel = row.moduleId === m.id ? " selected" : "";
    html += `<option value="${escapeHtml(m.id)}"${sel}>${escapeHtml(m.typeName)} ${escapeHtml(m.name)}</option>`;
  }
  return html;
}

// 候補を選ぶと倍率の数値だけを代入する。同じ数値は一つにまとめ、初期値しかない場合は
// 入力欄のリセットだけで元に戻れるので候補欄を省く。
function multiplierCandidates(entry, skillLevel, idx) {
  if (!entry?.multiplierCandidates?.length) return "";
  const values = [...new Set(entry.multiplierCandidates.map(c => valueAtLevel(c.valuesByLevel, skillLevel)))];
  const initial = catalogDefaults(entry, skillLevel).multiplier;
  if (values.length === 1 && valuesEqual(values[0], initial)) return "";
  return `<label>攻撃倍率の候補
    <select data-role="row" data-field="multiplierCandidate" data-idx="${idx}">
      <option value="">候補から選ぶ</option>
      ${values.map(value => `<option value="${value}">${fmtPct(value, 3)}%${valuesEqual(value, initial) ? "（初期値）" : ""}</option>`).join("")}
    </select>
  </label>`;
}

// カタログ側の既定値(entry由来。現在のスキルLvでの値)。行のフィールドがユーザー操作で
// この値から変わっていれば「↺」リセットボタンを出す。entryが無ければ全てnull。
// 特殊強化は置き換え系を持たない(加算系/乗算系は都度計算する
// 別枠なので、ここでの既定値には影響しない)ため`specialOn`は見ない。
export function catalogDefaults(entry, skillLevel) {
  if (!entry) return { multiplier: null, selfPct: null, hits: null, dmgType: null };
  const values = resolveEntryValues(entry, skillLevel);
  return { multiplier: values.multiplier, selfPct: values.selfPct, hits: values.hits, dmgType: values.dmgType, ignoreDef: values.ignoreDef };
}

// 混合スキル: パーツ(entry.parts[partIndex])単位のカタログ既定値
// (multiplier/dmgTypeのみ。Hit数は行で共通、selfPct/dmgMultはパーツを持たない)。
export function partCatalogDefaults(part, skillLevel) {
  if (!part) return { multiplier: null, dmgType: null };
  return {
    multiplier: valueAtLevel(part.multiplierByLevel, skillLevel),
    dmgType: part.damageType.value,
  };
}

// 「補正」バッジの文言。固定(Manualかつスキルレベルに追従しない)なら「補正(固定)」、
// スキルLvに追従するManual(multiplier_key/self_atk_pct_factor経由)ならただの「補正」。
function manualBadgeLabel(field, entry) {
  const fixedMap = { multiplier: entry.multiplierFixed, selfPct: entry.selfAtkPctFixed };
  return fixedMap[field] ? "補正(固定)" : "補正";
}

// 混合スキル: `partIndex`が1以上ならentry.parts[partIndex](FkPart)を基準に
// manual補正バッジ/↺リセットボタンを判定する(field=multiplier/hits/dmgTypeのみ)。
// `partIndex`省略/0なら従来通りentry基準(selfPctも含む全フィールド対応)。
export function fieldBadges(entry, field, currentValue, idx, skillLevel, partIndex = 0) {
  if (!entry) return "";
  const part = partIndex > 0 ? entry.parts && entry.parts[partIndex] : null;
  const sourceMap = part
    ? { multiplier: part.multiplier, dmgType: part.damageType }
    : { multiplier: entry.multiplier, selfPct: entry.selfAtkPct, hits: entry.hits, dmgType: entry.damageType };
  const src = sourceMap[field];
  const partAttr = partIndex ? ` data-part="${partIndex}"` : "";
  // renderLiveが入力欄を作り直さずにバッジだけ差し替えられるよう、常にラッパーで包む。
  let html = `<span class="field-badges" data-badges-for="${field}" data-idx="${idx}"${partAttr}>`;
  if (src && src.source === "manual") {
    const label = part ? (field === "multiplier" && part.multiplierFixed ? "補正(固定)" : "補正") : manualBadgeLabel(field, entry);
    html += `<span class="badge badge-manual" title="スキルごとの個別設定値">${escapeHtml(label)}</span>`;
  }
  const defaults = part ? partCatalogDefaults(part, skillLevel) : catalogDefaults(entry, skillLevel);
  const def = defaults[field];
  if (def !== null && def !== undefined && !valuesEqual(def, currentValue)) {
    html += `<button type="button" class="badge badge-reset" data-action="reset-field" data-field="${field}" data-idx="${idx}"${partAttr} title="カタログ既定値に戻す" aria-label="カタログ既定値に戻す">↺</button>`;
  }
  return html + `</span>`;
}

export function valuesEqual(a, b) {
  if (typeof a === "number" && typeof b === "number") return Math.abs(a - b) < 1e-9;
  return a === b;
}

// entry.tagsを小さな地味なチップで並べる。
function renderTagsChips(entry) {
  if (!entry || !entry.tags || !entry.tags.length) return "";
  return `<div class="row-tags">${entry.tags.map((t) => `<span class="tag-chip">${escapeHtml(t)}</span>`).join("")}</div>`;
}

// 個別バフ(行ごとに選ぶ)のトグルチップ一覧。同じsingle_targetバフが他の行でも
// 選ばれていれば⚠を出す(singleConflicts: findSingleTargetConflictsの戻り値)。
function renderIndividualBuffChips(row, idx, singleConflicts) {
  const entry = findEntry(findOperator(catalog, row.opId), row.entryIdx);
  const individual = (catalog.buffers || []).filter(b => b.scope.type === "individual" &&
    (buffEligible(b, row, entry) || (!isSummon(row) && row.buffIds?.includes(b.id))));
  if (!individual.length) return "";
  const chips = individual
    .map((b) => {
      const on = (row.buffIds || []).includes(b.id);
      // sourceを持つ個別バフは、チップの下の育成カードで選んだ現在値を表示する。
      const value = b.source ? resolveConditionalValue(b, buffLevels(b)) : b.value;
      const pctLabel = buffValueLabel(b, value, buffLevels(b));
      const conflict = on && singleConflicts.has(b.id);
      const warn = conflict ? `<span class="chip-warn" title="単体対象のバフです。他の行でも選ばれています">⚠</span>` : "";
      return `<button type="button" class="chip" data-action="toggle-row-buff" data-idx="${idx}" data-buff-id="${escapeHtml(b.id)}" aria-pressed="${on}">${warn}${escapeHtml(b.name)} ${pctLabel}</button>`;
    })
    .join("");
  // どの入力にも結び付かない見出しなので<label>にせず、チップ群をgroupにして見出しを名前に結ぶ。
  const labelId = `row-${idx}-individual-buffs-label`;
  return `<div class="row-field"><span class="group-label" id="${labelId}">この行だけに掛けるバフ</span><div class="chip-row" role="group" aria-labelledby="${labelId}">${chips}</div>${renderIndividualBuffLevels(row.buffIds)}</div>`;
}

// 全体でONの条件付きバフのうち、このエントリに効いているもの。1件も無ければ何も出さない。
function renderConditionalStatusLine(r) {
  if (!r || !r.breakdown) return "";
  const { appliedConditional } = r.breakdown;
  if (!appliedConditional.length) return "";
  const parts = appliedConditional.map((c) => {
    const b = catalog.buffers.find((buff) => buff.id === c.id);
    const value = c.value ? buffValueLabel(b, c.value, buffLevels(b)) : "未発動";
    return `<span class="cond-applies">${c.value ? "✓ " : ""}${escapeHtml(c.name)} ${escapeHtml(value)}</span>`;
  });
  return `<p class="row-conditional-status">条件付き: ${parts.join(" ")}</p>`;
}

// 発生元の育成とON/OFFは編成で共有。受け取り先では有効な候補と、休止中の指定だけを示す。
export function renderInspireChoice(row, idx, ownerInspire) {
  const levels = buffLevelsState();
  const options = [];
  if (ownerInspire) {
    const {sourceId,sourceName,amount} = ownerInspire;
    const selected = sourceId === row.inspireSourceId;
    options.push(`<option value="${escapeHtml(sourceId)}"${selected ? " selected" : ""}>${escapeHtml(sourceName)}　${amount ? "+" + fmtInt(amount) : "未解放"}</option>`);
  }
  for (const source of catalog.inspireSources) {
    if (source.operatorId === row.opId) continue;
    const selected = source.id === row.inspireSourceId;
    const cfg = sourceCfg(source);
    if (!cfg.on && !selected) continue;
    const result = cfg.on && computeInspireSource(source, cfg, catalog, formation.globalBuffIds, levels);
    const value = result ? "+" + fmtInt(Math.max(0, result.amount)) : "OFF";
    options.push(`<option value="${escapeHtml(source.id)}"${selected ? " selected" : ""}>${escapeHtml(source.name)} S${escapeHtml(cfg.skillNum)}　${value}</option>`);
  }
  return `<label class="inspire-choice${row.inspireSourceId ? " is-fixed" : ""}">
    <span aria-hidden="true">${row.inspireSourceId ? "指定" : "自動"}</span>
    <select aria-label="受け取る鼓舞" data-role="row" data-field="inspireSourceId" data-idx="${idx}"${options.length ? "" : " disabled"}>
      <option value="">自動（攻撃力が最大の1件）</option>${options.join("")}
    </select></label>`;
}

// 入口は未設定でも表示。各行の受け取りはその場で変更し、発生元の設定は全体バフと共有する。
function renderBuffHeader(result, row, idx) {
  const sources = catalog.inspireSources ?? [];
  const jump = sources.length ? `<button type="button" class="inspire-link" data-action="open-inspire"
    data-field="inspire-list" data-idx="${idx}">鼓舞を設定 <span aria-hidden="true">↗</span></button>` : "";
  const header = `<div class="personal-head"><p class="group-title">バフ <span class="group-sub">攻撃力に足すもの</span></p>${jump}</div>`;
  if (!result.ownerInspire && !row.inspireSourceId && !sources.some(s => sourceCfg(s).on)) return header;
  const applied = result.inspireApplied;
  const on = row.inspireOn !== false;
  const source = sources.find(s => s.id === (applied?.sourceId ?? row.inspireSourceId));
  const amount = applied ? `<b>攻撃力 +${fmtInt(applied.amount)}</b>` :
    !on ? "受け取りOFF" : source && !sourceCfg(source).on ? "発生元OFF" : "効果なし";
  const viaOwner = result.ownerInspire && (applied?.sourceId ?? row.inspireSourceId) === result.ownerInspire.sourceId;
  const status = source ? `<button type="button" class="inspire-source-link" data-action="open-inspire"
    data-field="inspire-applied" data-idx="${idx}" data-source-id="${escapeHtml(source.id)}">
    <span class="inspire-name">${escapeHtml(source.name)} S${escapeHtml(sourceCfg(source).skillNum)}</span> ${amount} <span aria-hidden="true">↗</span></button>`
    : viaOwner ? `<button type="button" class="inspire-source-link" data-action="focus-source" data-idx="${idx-1}">
      <span class="inspire-name">${escapeHtml(result.ownerInspire.sourceName)}</span> ${amount} ↗</button>`
    : `<span class="inspire-unavailable">${on ? "適用できる鼓舞なし" : "受け取りOFF"}</span>`;
  return header + `<div class="inspire-receive">
    <label class="check-label"><input type="checkbox" data-role="row" data-field="inspireOn"
      data-idx="${idx}" ${on ? "checked" : ""}>鼓舞を受ける</label>
    ${renderInspireChoice(row, idx,result.ownerInspire)}${status}
  </div>`;
}

function renderPersonalFields(result,idx,singleConflicts) {
  const {row} = result;
  return `<div class="group" data-buff-idx="${idx}">
      ${renderBuffHeader(result,row,idx)}
      ${renderIndividualBuffChips(row, idx, singleConflicts)}
      ${renderConditionalStatusLine(result)}
      <div class="row-grid2">
        <label>追加の攻撃力 +%
          <input type="number" step="any" data-role="row" data-field="buffPct" data-idx="${idx}" value="${fmtPct(row.buffPct, 3)}">
        </label>
        <label>基礎攻撃力 +（%補正前）
          <input type="number" step="any" data-role="row" data-field="buffFlat" data-idx="${idx}" value="${trimNum(row.buffFlat || 0)}">
        </label>
      </div>
    </div>`;
}

// 昇進(0/1/2=E0/E1/E2)のセレクト選択肢。そのオペレーターが到達できる段階まで
// (`maxEliteFor`。フェーズが少ないオペレーターは選択肢自体が少ない)。
export function eliteOptions(op, row) {
  const maxElite = maxEliteFor(op);
  let html = "";
  for (let e = 0; e <= maxElite; e++) {
    html += `<option value="${e}"${row.elite === e ? " selected" : ""}>E${e}</option>`;
  }
  return html;
}

// 「[E2▾] Lv[ 90 ]/90  信頼度[100]%」の3列コントロール。昇進セレクトを変えると
// (onRowFieldChangeが)レベルをその昇進の最大値へリセットする。
function renderEliteLevelTrustControls(op, row, idx) {
  const maxLevel = maxLevelForElite(op, row.elite);
  return `<div class="row-grid3">
    <label>昇進
      <select data-role="row" data-field="elite" data-idx="${idx}">${eliteOptions(op, row)}</select>
    </label>
    <label>Lv
      <div class="level-with-max">
        <input type="number" step="1" min="1" max="${maxLevel}" data-role="row" data-field="level" data-idx="${idx}" value="${row.level}">
        <span class="level-max-hint">/${maxLevel}</span>
      </div>
    </label>
    <label>信頼度%
      <input type="number" step="1" min="0" max="100" data-role="row" data-field="trust" data-idx="${idx}" value="${row.trust}">
    </label>
  </div>`;
}

// entryのスキルが現在の昇進でまだ解放されていない場合の警告(計算は続行する)。
function renderSkillUnlockWarning(op, entry, row) {
  if (!op || !entry) return "";
  const warning = skillUnlockWarning(op, entry, row);
  if (!warning) return "";
  return `<p class="special-hint">${escapeHtml(warning)}（計算は続行されます）</p>`;
}

// スキルLv(1〜n)のセレクト選択肢。nは`entry.multiplierByLevel`の長さ(データが
// 10未満のスキルにも対応)。
export function skillLevelOptionsN(n, current) {
  // Lv数の少ないスキル(例: 7段階)では、計算側のクランプと同じく最大Lvを選択表示にする。
  current = Math.min(Math.max(current, 1), n);
  let html = "";
  for (let lv = 1; lv <= n; lv++) {
    html += `<option value="${lv}"${current === lv ? " selected" : ""}>${skillLevelOptionLabel(lv)}</option>`;
  }
  return html;
}

// `elite`/`skillLevel`の組み合わせから、まだ解放されていないスキルLvを選んでいる
// 場合の警告(「特化は昇進2で解放」/「SLv5以上は昇進1で解放」)。計算は続行する
// (skillUnlockWarningと同じ方針)。`cfgLike`は`{elite, skillLevel}`を持つrow/inspireのcfg。
export function renderSkillLevelWarning(cfgLike) {
  const warning = skillLevelWarning(cfgLike.elite, cfgLike.skillLevel ?? 10);
  if (!warning) return "";
  return `<p class="special-hint">${escapeHtml(warning)}（計算は続行されます）</p>`;
}

// 行のスキルLvセレクト(Hit数と並べる)。選択肢の数は
// entry.multiplierByLevelの長さに合わせる(無ければ10=SLv1〜特化3のフルセットにフォールバック)。
function renderSkillLevelSelect(entry, row, idx) {
  const n = (entry.multiplierByLevel && entry.multiplierByLevel.length) || 10;
  return `<label>スキルLv
      <select data-role="row" data-field="skillLevel" data-idx="${idx}">${skillLevelOptionsN(n, row.skillLevel ?? 10)}</select>
    </label>`;
}

// 選択中のモジュールが現在の昇進/レベルでは装備できない場合のヒント
// (実データのunlockPhase/unlockLevelから組み立てる。ATKには加算されない)。
export function renderModuleUnusableHint(op, row) {
  if (!op || !row.moduleId) return "";
  const module = findModule(op, row.moduleId);
  if (!module || moduleUsable(module, row.elite, row.level)) return "";
  return `<p class="special-hint">モジュール${escapeHtml(module.typeName)}は昇進${module.unlockPhase} Lv${module.unlockLevel}以上で装備可能（現在は加算されません）</p>`;
}

export function stoneTalentNote(values) {
  return values.maxStacks > 0
    ? `第二素質: 1スタックごとにダメージ+${fmtPct(values.damagePerStack)}%・術耐性-${trimNum(values.resPenPerStack)}（最大${trimNum(values.maxStacks)}）`
    : "第二素質は昇進2で解放（今は線のボーナスなし）";
}

// 碁石盤(ウァン S3): Hit数の代わりに出す5x5の盤面。中央は赤マスで置けない。
// 碁石の数字はスタック数。発動する/線の数にだけ入る/孤立で未起動、を色で分ける。
function renderStoneBoard(op, entry, row, idx) {
  const values = resolveStoneBoardValues(op, entry, row);
  const stones = new Map(analyzeStoneBoard(row.stones, values.maxStacks).map((s) => [s.cell, s]));
  const cells = Array.from({ length: STONE_BOARD_SIZE ** 2 }, (_, cell) => {
    if (cell === RED_TILE_CELL) return `<div class="stone-cell stone-red-tile" role="img" aria-label="赤マス">赤マス</div>`;
    const stone = stones.get(cell);
    const rangeClass = isStoneInRange(cell) ? "" : " stone-out";
    const stateClass = !stone ? "" : !stone.active ? "stone-idle" : stone.fires ? "stone-fire" : "stone-line";
    const mark = stone ? `<span class="stone ${stateClass}">${stone.active ? stone.stacks : ""}</span>` : "";
    return `<button type="button" class="stone-cell${rangeClass}" data-action="toggle-stone" data-role="stone" data-field="stone-${cell}" data-idx="${idx}" data-cell="${cell}" aria-pressed="${!!stone}" aria-label="${Math.floor(cell / STONE_BOARD_SIZE) + 1}行${(cell % STONE_BOARD_SIZE) + 1}列">${mark}</button>`;
  }).join("");
  return `
    <div class="stone-board-block">
      <div class="stone-board-label">碁石の配置</div>
      <div class="stone-board">${cells}</div>
      <p class="stone-board-legend">緑=発動 / 灰=範囲外（線の数にだけ入る） / 点線=孤立で未起動。数字はスタック数</p>
      <p class="stone-board-legend stone-talent">${stoneTalentNote(values)}</p>
      <button type="button" class="stone-clear" data-action="clear-stones" data-idx="${idx}">盤面を空にする</button>
    </div>`;
}

// Hit数。碁石盤のエントリはHit数の代わりに盤面を出す。混合スキル
// (`entry.parts`が2件以上)は全パーツ共通のHit数1つ(1回の攻撃で全パーツが同時に出るため)。
function renderHitsSection(op, entry, row, idx) {
  const parts = (entry && entry.parts) || [];
  if (entry && entry.stoneBoard) return renderStoneBoard(op, entry, row, idx);
  const mixed = parts.length >= 2;
  const label = mixed ? `Hit数（${escapeHtml(parts.map((p) => p.label).join("・"))}共通）` : "Hit数";
  return `
    <label>${label}
      <input type="number" step="1" min="0" data-role="row" data-field="hits" data-idx="${idx}" value="${row.hits}">
      ${fieldBadges(entry, "hits", row.hits, idx, row.skillLevel)}
    </label>`;
}

// 「スキルの値」の中身。混合スキル: `entry.parts`が無い/1件以下(=通常エントリ)なら
// ダメージ種別・倍率候補・倍率%・ダメージ倍率%の単一ブロック(data-partは付けない=パーツ0扱い)、
// 2件以上ならパーツごとの小ブロック(見出し=パーツラベル。例: "物理"/"術"。倍率%/ダメージ倍率%だけ)。
// ダメージ種別は見出しで自明なので選ばせず、倍率候補セレクトも出さない(overrideでキーが指定済みのため)。
// どちらもその後にセルフ +%と防御無視。倍率は状態が小数(0.5)、入力欄は%(50)で見せる。
function standaloneEffect(passive) {
  return passive?.extras.find(e => e.standalone);
}

function renderDamagePartsSection(entry, row, idx, passive) {
  const parts = (entry && entry.parts) || [];
  const decay = isSummon(row) && entry?.skill?.id === "skchr_kalts_3";
  const max = decay ? fmtPct(resolveEntryValues(entry,row.skillLevel).selfPct, 3) : 0;
  const selfInput = `<label>${decay ? "現在の攻撃力上昇" : "自身の攻撃力"} +%
        <input type="number" step="any" data-role="row" data-field="selfPct" data-idx="${idx}" value="${fmtPct(row.selfPct, 3)}">
        ${fieldBadges(entry, "selfPct", row.selfPct, idx, row.skillLevel)}
      </label>`;
  const self = decay ? `<div class="decay-control">${selfInput}
    <input class="summon-decay" type="range" min="0" max="${max}" step="1" dir="rtl" data-role="row" data-field="selfPct" data-idx="${idx}" aria-label="メルトダウンの攻撃力上昇率" value="${fmtPct(row.selfPct,3)}">
    <span class="decay-scale"><span>発動 +${max}%</span><span>終了 0%</span></span></div>` : selfInput;
  if (row.slashMode === "only") return self;
  const single = passive?.standalone;
  const effect = standaloneEffect(passive);
  const fixed = effect?.stat.startsWith("flat");
  const selfAndIgnore = `
    <div class="row-grid2">
      ${entry?.referenceOwner ? "" : self}
      <label>防御無視（固定値）
        <input type="number" step="any" data-role="row" data-field="ignoreDef" data-idx="${idx}" value="${row.ignoreDef}">
        ${fieldBadges(entry, "ignoreDef", row.ignoreDef, idx, row.skillLevel)}
      </label>
    </div>`;
  if (parts.length < 2) {
    const fields = `
    ${single ? "" : `<div class="row-grid2">
      <label>ダメージ種別
        <select data-role="row" data-field="dmgType" data-idx="${idx}">
          <option value="physical"${row.dmgType === "physical" ? " selected" : ""}>物理</option>
          <option value="arts"${row.dmgType === "arts" ? " selected" : ""}>術</option>
          <option value="true"${row.dmgType === "true" ? " selected" : ""}>確定</option>
        </select>
        ${fieldBadges(entry, "dmgType", row.dmgType, idx, row.skillLevel)}
      </label>
      ${multiplierCandidates(entry, row.skillLevel, idx)}
    </div>`}
    <div class="row-grid2">
      <label>${single ? "補正倍率" : "攻撃倍率"} %
        <input type="number" step="any" data-role="row" data-field="multiplier" data-idx="${idx}" value="${fmtPct(row.multiplier, 3)}">
        ${fieldBadges(entry, "multiplier", row.multiplier, idx, row.skillLevel)}
      </label>
      <label>最終ダメージ倍率 %
        <input type="number" step="any" data-role="row" data-field="dmgMult" data-idx="${idx}" value="${fmtPct(row.dmgMult, 3)}">
      </label>
    </div>`;
    if (decay) return self + fields;
    if (!single || effect?.dmgType === "physical") return fields + selfAndIgnore;
    return fixed && row.slashMode !== "add" ? fields : fields + self;
  }

  return parts
    .map((part, partIndex) => {
      if (part.hitGroup && row.skillLevel < part.hitGroup.unlock) return "";
      const target = partIndex === 0 ? row : (row.extraParts && row.extraParts[partIndex - 1]) || {};
      // ダメージ種別はパーツ見出し(ラベル。例: "物理"/"術")で自明なので選ばせない
      // (カタログのpart.damageTypeのまま。row.dmgType/extraParts[i].dmgTypeに入っている)。
      const multiplier = target.multiplier ?? valueAtLevel(part.multiplierByLevel, row.skillLevel);
      const dmgMult = target.dmgMult ?? 1;
      const partAttr = partIndex ? ` data-part="${partIndex}"` : "";
      return `
      <div class="row-part-block">
        <h4 class="row-part-heading">${escapeHtml(part.label)}</h4>
        <div class="row-grid2">
          <label>攻撃倍率 %
            <input type="number" step="any" data-role="row" data-field="multiplier" data-idx="${idx}"${partAttr} value="${fmtPct(multiplier, 3)}">
            ${fieldBadges(entry, "multiplier", multiplier, idx, row.skillLevel, partIndex)}
          </label>
          <label>最終ダメージ倍率 %
            <input type="number" step="any" data-role="row" data-field="dmgMult" data-idx="${idx}"${partAttr} value="${fmtPct(dmgMult, 3)}">
          </label>
        </div>
      </div>`;
    })
    .join("") + selfAndIgnore;
}

const DMG_TYPE_LABEL = { physical: "物理", arts: "術", true: "確定" };

// 共通フォームとカードで倍率や条件の解決を共有し、概要では等倍の最終補正・ゼロの加算を省く。
export function attackSummaryFields(entry, row, condition, compact = false, passive) {
  if (condition?.inactive) return [condition.inactive];
  const parts = (entry && entry.parts) || [];
  const fields = [];
  if (row.slashMode === "only") {
    if (compact) fields.push(row.slashDisabled ? "本人・斬撃 OFF" : "斬撃のみ");
  } else if (passive?.standalone) {
    const effect = standaloneEffect(passive);
    if (!effect) return [entry?.skillNum === "モジュールX" ? "X Lv2以上で解放" : "素質未解放"];
    const type = { true: "確定", arts: "術", physical: "物理", elemental: "元素" }[effect.dmgType];
    const fixed = effect.stat.startsWith("flat");
    fields.push(type + "ダメージ", fixed ? `固定 ${fmtInt(effect.value)}` : `攻撃力の${fmtPct(effect.value, 3)}%`);
    if (row.multiplier !== 1) fields.push(`補正倍率 ${fmtPct(row.multiplier, 3)}%`);
    if (row.dmgMult !== 1) fields.push(`最終ダメージ倍率 ${fmtPct(row.dmgMult, 3)}%`);
    if (fixed && row.slashMode !== "add") return fields;
  } else if (hasHitGroups(entry)) {
    fields.push("段ごとの倍率");
  } else if (parts.length >= 2) {
    parts.forEach((p, i) => {
      const target = i === 0 ? row : (row.extraParts && row.extraParts[i - 1]) || {};
      const m = (i === 0 ? condition?.multiplier : null) ?? target.multiplier ?? valueAtLevel(p.multiplierByLevel, row.skillLevel);
      fields.push(`${p.label} ${fmtPct(m, 3)}%`);
    });
  } else {
    fields.push(DMG_TYPE_LABEL[row.dmgType] || row.dmgType, `攻撃倍率 ${fmtPct(condition?.multiplier ?? row.multiplier, 3)}%`);
    if (!compact || row.dmgMult !== 1) fields.push(`最終ダメージ倍率 ${fmtPct(row.dmgMult, 3)}%`);
  }
  if (!entry?.referenceOwner && (!compact || row.selfPct)) fields.push(`自身の攻撃力 ${row.selfPct < 0 ? "" : "+"}${fmtPct(row.selfPct, 3)}%`);
  if (row.ignoreDef && row.slashMode !== "only") fields.push(`防御無視 ${trimNum(row.ignoreDef)}`);
  return fields;
}

// 「スキルの値」の中に、カタログ既定値と違う値(=fieldBadgesが↺を出す欄)があるか。
// Hit数は「スキルの値」の外にあるので数えない。
function autoHasChanges(entry, row) {
  if (!entry) return false;
  const differs = (def, cur) => def !== null && def !== undefined && !valuesEqual(def, cur);
  const parts = entry.parts || [];
  const base = catalogDefaults(entry, row.skillLevel);
  if (differs(base.selfPct, row.selfPct)) return true;
  if (row.slashMode === "only") return false;
  if (differs(base.ignoreDef, row.ignoreDef)) return true;
  if (parts.length >= 2) {
    return parts.some((part, i) => {
      const target = i === 0 ? row : (row.extraParts && row.extraParts[i - 1]) || {};
      const cur = target.multiplier ?? valueAtLevel(part.multiplierByLevel, row.skillLevel);
      const def = i === 0 ? base.multiplier : partCatalogDefaults(part, row.skillLevel).multiplier;
      return differs(def, cur);
    });
  }
  return differs(base.multiplier, row.multiplier) || differs(base.dmgType, row.dmgType);
}

// summaryの動的部分(「変更あり」+今の値1行)。renderLiveが打鍵のたびに差し替える。
export function renderAutoSummaryDynamic(entry, row, idx, condition, passive) {
  const changed = autoHasChanges(entry, row)
    ? `<span class="badge-changed" data-role="row-auto-changed" title="カタログ既定値と違う値が入っています">変更あり</span>`
    : "";
  const summary = attackSummaryFields(entry, row, condition, false, passive).join(" ／ ");
  return `${changed}<span class="auto-now" data-role="row-auto-now" data-idx="${idx}">${escapeHtml(summary)}</span>`;
}

// 自動で埋まる値をまとめた<details>。開閉はautoOpenIdxで覚えてrender()後も保つ。
function renderAutoValues(entry, row, idx, { condition, passive }) {
  const open = autoOpenIdx.has(idx) ? " open" : "";
  const basic = row.entryIdx === BASIC_ATTACK;
  return `
    <details class="auto" data-role="row-auto" data-idx="${idx}"${open}>
      <summary>${basic || passive?.standalone ? "攻撃の値を編集" : "スキルの値"}${renderAutoSummaryDynamic(entry, row, idx, condition, passive)}</summary>
      <div class="auto-body">
        ${passive?.standalone || isSummon(row) ? "" : '<p class="field-hint">素質・特性の効果は別途計算します。</p>'}
        ${renderDamagePartsSection(entry, row, idx, passive)}
        ${condition ? '<p class="field-hint">倍率欄はスキルの基準値です。変更すると手入力の倍率を優先します。</p>' : ""}
      </div>
    </details>`;
}

export function renderSlashSummary(result) {
  const { slashes, ownDamage, slashDamage, rowDamage } = result;
  const hits = slashes.map((d) =>
    `<div><span>${d.frame}F　${d.manual ? "指定" : "自動"} ATK ${fmtInt(d.refAtk)} × ${fmtPct(d.multiplier)}%</span><b>${fmtInt(d.rowDamage)}</b></div>`,
  ).join("");
  const own = result.parts.length ? `本人 ${fmtInt(ownDamage)} ＋ ` : "";
  const label = own ? `${own}斬撃 ${fmtInt(slashDamage)}` : "斬撃合計";
  const rounding = Math.round(ownDamage) + Math.round(slashDamage) !== Math.round(rowDamage)
    || slashes.reduce((n,d) => n + Math.round(d.rowDamage),0) !== Math.round(slashDamage);
  const note = rounding ? '<small>合計は端数を足し合わせてから四捨五入しています。</small>' : "";
  return `${hits}<div><span>${label}</span><b>計 ${fmtInt(rowDamage)}</b></div>${note}`;
}

export function renderSlashControls(row, idx, result, attached = false) {
  if (isSummon(row)) return "";
  const levels = catalog.silverashSlash;
  const mode = row.slashMode ?? "off";
  const attrs = `data-role="row" data-idx="${idx}"`;
  if (!levels?.length) {
    const reset = attached || mode === "off" ? "" : `<select aria-label="斬撃の設定" ${attrs} data-field="slashMode">
      <option selected disabled>斬撃を計算できません</option><option value="off">斬撃なしに戻す</option></select>`;
    return `<p class="special-hint">凛御シルバーアッシュS2のデータを取得できません。斬撃は合計に含まれません。</p>${reset}`;
  }
  const level = row.slashLevel ?? levels.length;
  const settings = valueAtLevel(levels, level);
  const selector = attached ? "" : `<label class="slash-mode">凛御シルバーアッシュ S2
    <select ${attrs} data-field="slashMode">
      <option value="off"${mode === "off" ? " selected" : ""}>斬撃なし</option>
      <option value="only"${mode === "only" ? " selected" : ""}>斬撃のみ</option>
      <option value="add"${mode === "add" ? " selected" : ""}>本人の攻撃 ＋ 斬撃</option>
    </select></label>`;
  if (mode === "off") return selector;
  const counts = Array.from({ length: settings.maxStacks }, (_, i) =>
    `<option value="${i + 1}"${result.slashes.length === i + 1 ? " selected" : ""}>${i + 1}回</option>`,
  ).join("");
  const inputs = result.slashes.map((d, i) => `<label>${i + 1}撃目の攻撃力（${d.frame}F）
    <input type="number" min="0" step="any" ${attrs} data-field="slashAtk${i + 1}" placeholder="自動" value="${row[`slashAtk${i + 1}`] ?? ""}">
  </label>`).join("");
  return `${selector}
    <div class="slash-config">
      <div class="row-grid2">
        <label>付与元のS2 Lv<select ${attrs} data-field="slashLevel">${skillLevelOptionsN(levels.length, level)}</select></label>
        <label>斬撃回数<select ${attrs} data-field="slashCount">${counts}</select></label>
      </div>
      <div class="slash-result">${renderSlashSummary(result)}</div>
      <div class="row-grid2">${inputs}</div>
      <p class="field-hint">「風雪の眼」の左側から配置したときの物理斬撃です。空欄なら自身の強化・バフ・鼓舞込みの攻撃力を参照します。本人の攻撃倍率・防御無視・ダメージ倍率は引き継ぎません。</p>
      <p class="field-hint">途中で攻撃力が変わる場合は各撃の直前の値を入力してください。同じフレームの上昇は反映されません。</p>
    </div>`;
}

// 説明を開いたときだけ、そのスキルの全レベルの説明文を取得する。
// 開閉状態と取得中のPromiseは共有URL・保存データに含めない。
const openSkillRows = new WeakSet();
const skillTexts = new Map();
export async function onSkillInfoToggle(el) {
  const row = state.rows[Number(el.dataset.idx)];
  if (!row) return;
  if (!el.open) {
    openSkillRows.delete(row);
    return;
  }
  openSkillRows.add(row);
  const entry = findEntry(findOperator(catalog, row.opId), row.entryIdx);
  const level = row.skillLevel;
  if (!entry?.skill || level === entry.multiplierByLevel.length) return;
  const { id } = entry.skill;
  if (!skillTexts.has(id)) {
    skillTexts.set(id, fetch(`/FrameKillCalculator/skills/${encodeURIComponent(id)}`).then((res) => {
      if (!res.ok) throw new Error("スキル説明を取得できません");
      return res.json();
    }));
  }
  // 古いリクエストが返っても、再描画された別のスキルのDOMは書き換えない。
  try {
    const text = (await skillTexts.get(id))[level - 1];
    if (!text) throw new Error("スキルLvの説明がありません");
    el.querySelector("div").textContent = text;
  } catch {
    skillTexts.delete(id);
    const max = skillLevelOptionLabel(entry.multiplierByLevel.length);
    el.querySelector("div").textContent = `選択Lvの説明を取得できないため、${max}の説明を表示します。\n${entry.skill.description}`;
  }
}

function renderSkillInfo(entry, row, idx) {
  const skill = entry?.skill;
  if (!skill) return "";
  const text = row.skillLevel === entry.multiplierByLevel.length ? skill.description : "読み込み中…";
  const details = `<details class="skill-info" data-idx="${idx}"${openSkillRows.has(row) ? " open" : ""}>
      <summary>スキル説明（${skillLevelOptionLabel(row.skillLevel)}）</summary>
      <div>${escapeHtml(text)}</div>
    </details>`;
  if (row.slashMode === "only") {
    return `<p class="skill-scope">本人の攻撃は合計に含めません。斬撃時に有効な攻撃力上昇を確認してください。</p>${details}`;
  }
  const scope = {
    attack: entry.hits.value > 1
      ? "同じ敵に全段命中した場合です。分散する場合はHit数を調整してください。"
      : "敵1体への攻撃1回分です。素質・特性の条件は下の欄で選択できます。",
    tick: "継続効果の1回分。必要な発生回数をHit数で指定してください。",
    noDamage: "直接ダメージを見込まず初期値は0Hitです。攻撃する場合はHit数と倍率を指定してください。",
    manual: "自動判定が難しいため初期値は0Hitです。説明を確認し、倍率・属性・Hit数を入力してください。",
  }[skill.scope];
  const status = skill.scope === "manual" ? "要入力" : entry.note ? "計算範囲" : "自動推定";
  return `<div class="skill-scope"><b>${status}</b> ${escapeHtml(entry.note || scope)}</div>${details}`;
}

export function renderRowExpanded(row, idx, singleConflicts, results, inlineSlash = true) {
  const r = results[idx];
  const sourceIdx = skillAndBuffIndex(idx);
  const source = results[sourceIdx];
  const op = findOperator(catalog, row.opId);
  const entry = op ? findEntry(op, row.entryIdx) : null;
  const basic = row.entryIdx === BASIC_ATTACK;
  const onlySlash = row.slashMode === "only";

  const options = source ? attackOptions(source.op,source.row.entryIdx) : [];
  const grouped = entry && !hasHitGroups(entry) && options.find(({e}) => hasHitGroups(e) && e.skillNum === entry.skillNum);
  const entrySelectHtml = `<select data-role="row" data-field="entryIdx" data-idx="${idx}" ${op ? "" : "disabled"}>
    ${source ? attackOptionHtml(source.op,source.row,options) : ""}</select>`;

  const moduleDisabled = !op || !op.modules.length ? "disabled" : "";
  const potentialHtml = op ? renderRowPotentialSelect(op, entry, row, idx) : "";
  const formula = op && entry ? renderFormulaLine(op, row, r) : "";
  const fkInfo = entry && !basic && row.entryIdx < op.fkEntries.length
    ? `<details class="row-fkinfo">
        <summary>FK情報</summary>
        <div class="fk-meta">
          <span>FK数: ${escapeHtml(entry.fkNum || "-")}</span>
          <span>ブレ: ${escapeHtml(entry.fkErr || "-")}</span>
          <span>最終更新: ${escapeHtml(entry.lastEdited || "-")}</span>
        </div>
        <pre class="fk-detail">${escapeHtml(entry.detail || "")}</pre>
      </details>`
    : "";

  const head = `
    <div class="row-field">
      <label>オペレーター
        <input type="text" list="operator-datalist" data-role="row" data-field="opName" data-idx="${idx}"
               value="${escapeHtml(op ? op.name : "")}" ${op?.ownerId ? "readonly" : ""} placeholder="名前を入力…">
      </label>
    </div>`;
  const foot = `
    <div class="rowfoot">
      <button type="button" data-action="dup-row" data-idx="${idx}">複製</button>
      <button type="button" data-action="del-row" data-idx="${idx}">削除</button>
    </div>`;

  const isBoard = !!(entry && entry.stoneBoard);

  // オペレーター未選択の間は名前欄だけ(他の欄は意味を持たない)。
  if (!op) {
    return `${head}
    <p class="empty-hint">オペレーターを選ぶと、攻撃方法・斬撃・育成・バフを設定できます。</p>
    ${foot}`;
  }

  return `${head}
    <div class="row-field">
      <label>${op.trap ? `<span class="skill-owner">${escapeHtml(op.ownerName)}の</span>スキル` : "攻撃方法"} ${entrySelectHtml}</label>
      ${basic && op.basicDamageType === null && !onlySlash ? '<span class="field-hint">回復・非攻撃の職分は初期値が0Hitです。本人の攻撃も計算する場合はHit数と倍率を指定してください。</span>' : ""}
      <div class="row-grid2 skill-line">
        ${entry && !basic && !r.passive?.standalone && (!op.ownerId || op.trap) ? renderSkillLevelSelect(entry, source.row, sourceIdx) : ""}
        ${isBoard || onlySlash || hasHitGroups(entry) ? "" : renderHitsSection(op, entry, row, idx)}
      </div>
      ${renderSkillUnlockWarning(op, entry, row)}
      ${entry && !basic && !r.passive?.standalone ? renderSkillLevelWarning(row) : ""}
      ${renderSkillInfo(entry, row, idx)}
    </div>
    ${hasHitGroups(entry) && !onlySlash ? `<div class="hit-groups" data-idx="${idx}" data-op="${escapeHtml(row.opId)}">${renderHitGroups(idx,r)}</div>` : ""}
    ${grouped && !onlySlash ? `<button type="button" class="hit-switch" data-action="select-groups" data-idx="${idx}" data-entry="${grouped.i}">S${escapeHtml(entry.skillNum)} を段別に切り替える</button>` : ""}
    ${renderTagsChips(op.trap ? findEntry(source.op,source.row.entryIdx) : entry)}
    ${isBoard && !onlySlash ? renderHitsSection(op, entry, row, idx) : ""}
    ${r.condition ? `<div class="target-attack">${renderTargetAttack(r.condition)}</div>` : ""}
    ${renderAutoValues(entry, row, idx, r)}
    ${inlineSlash ? renderSlashControls(row, idx, r) : ""}
    ${op.ownerId ? `<button type="button" data-action="focus-source" data-idx="${idx-1}" class="summon-growth">召喚元の育成へ</button>` : `<div class="group">
      <p class="group-title">育成</p>
      ${renderEliteLevelTrustControls(op, row, idx)}
      <div class="${potentialHtml ? "row-grid3" : "row-grid2"}" data-role="module-grid">
        ${potentialHtml}
        <label>モジュール
          <select data-role="row" data-field="moduleId" data-idx="${idx}" ${moduleDisabled}>${moduleOptions(op, row)}</select>
        </label>
        <label>モジュールLv
          <select data-role="row" data-field="moduleLv" data-idx="${idx}" ${row.moduleId ? "" : "disabled"}>
            <option value="1"${row.moduleLv === 1 ? " selected" : ""}>1</option>
            <option value="2"${row.moduleLv === 2 ? " selected" : ""}>2</option>
            <option value="3"${row.moduleLv === 3 ? " selected" : ""}>3</option>
          </select>
        </label>
      </div>
      <div class="module-hint-wrap" data-role="module-hint" data-idx="${idx}">${renderModuleUnusableHint(op, row)}</div>
    </div>`}
    <div data-role="passive-panel">${renderPassives(row, idx, r)}</div>
    ${renderPersonalFields(source,sourceIdx,singleConflicts)}
    <p class="row-formula" data-role="row-formula" data-idx="${idx}">${formula}</p>
    ${fkInfo}
    ${foot}
  `;
}
