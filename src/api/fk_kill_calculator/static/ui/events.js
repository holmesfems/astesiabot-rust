// フレームキル計算機 — #app に委譲したイベント処理。

import {
  BASIC_ATTACK,
  addInitialSummon,
  attackKey,
  autoEnableSourcedBuffs,
  cleanPassiveCustom,
  enemyWeight,
  findEntry,
  findModule,
  findOperator,
  makeDefaultExtraParts,
  makeDefaultRow,
  memberRange,
  replaceMember,
  selectSummonAttack,
  isSummon,
  maxLevelForElite,
  normalizeStones,
  resolveEntryValues,
  setHitGroup,
  setPassiveCount,
  syncSkillBuffs,
  toggledBuffIds,
  toggledGlobalBuff,
  toggledInspireSource,
} from "../engine.js";
import { ENEMY_PERCENT_FIELDS, ROW_PERCENT_FIELDS, showToast } from "./dom.js";
import { filterBuffs, render, renderLive } from "./page_view.js";
import { catalogDefaults, partCatalogDefaults, valuesEqual } from "./row_view.js";
import {
  changeStageDifficulty,
  clearStage,
  onEnemyAction,
  onEnemyNameInput,
  onStageQueryInput,
  openEnemyPanel,
  openStageEnemies,
  pickEnemy,
  pickStage,
  renameEnemy,
  resetEnemyToSource,
  showAllEnemies,
} from "./stage_events.js";
import {
  blankRow,
  catalog,
  enemyOpen,
  expandedIdx,
  formation,
  inspireDescOpenIds,
  inspireOrigin,
  setBuffLevels,
  setBuffPanelOpen,
  setEnemyOpen,
  setExpandedIdx,
  setSourceCfg,
  shareUrlForState,
  sourceCfg,
  specialDescOpenIdx,
  skillAndBuffIndex,
  stagePicker,
  state,
} from "./store.js";

/* ---------------- イベント処理 ---------------- */

function readFieldValue(el, isPercentField) {
  const raw = parseFloat(el.value);
  const num = Number.isFinite(raw) ? raw : 0;
  return isPercentField ? num / 100 : num;
}

function onEnemyFieldChange(el) {
  const field = el.dataset.field;
  const isPercent = ENEMY_PERCENT_FIELDS.has(field);
  const value = field === "weight" ? enemyWeight(el.valueAsNumber) : readFieldValue(el, isPercent);
  // inputで反映済みの値と同じなら何もしない。フォーカスが外れた瞬間のchangeで
  // 再描画すると、いまクリックされようとしているボタン(↺・共有URL)が差し替わって
  // クリックが失われるため。
  if (valuesEqual(state.enemy[field], value)) return;
  state.enemy[field] = value;
  renderLive();
}

function onOperatorNameChange(idx, name) {
  const op = catalog.operators.find((o) => o.name === name);
  if (!op) {
    // 一致しない入力(未確定/誤入力)は無視するが、opId自体はクリアしておく
    // (存在しないオペレーターのまま計算に混ざらないようにする)。
    setExpandedIdx(replaceMember(state.rows, idx, null, blankRow()));
    Object.assign(state, syncSkillBuffs(catalog, state));
    render();
    return;
  }
  setExpandedIdx(replaceMember(state.rows, idx, op, makeDefaultRow(op)));
  // このオペレーターをsource.operatorIdに持つ条件付きバフ(例: ホルンの「軍事要塞」)を
  // 一度だけ自動でONにする(以後はユーザー操作でOFFにでき、行の他フィールド変更では
  // 再ONにならない。呼び出しタイミングをここ[opId確定時]だけに絞ることで実現している)。
  state.globalBuffIds = autoEnableSourcedBuffs(catalog, state.globalBuffIds || [], op.id);
  Object.assign(state, syncSkillBuffs(catalog, state, state.rows[idx]));
  render();
}

// 混合スキル: data-part(1以上)ならrow.extraParts[part-1]、それ以外(未指定/0)なら
// row自身を対象にする共通ヘルパー。multiplier/dmgMultだけがdata-partを
// 持ちうる(selfPct/buffPct/ignoreDef等は元々data-part無しの入力なので、このヘルパーを
// 通しても常にrow自身が返る)。
function partTarget(row, el) {
  const partIndex = el.dataset.part ? Number(el.dataset.part) : 0;
  if (partIndex <= 0) return row;
  if (!row.extraParts) row.extraParts = [];
  if (!row.extraParts[partIndex - 1]) row.extraParts[partIndex - 1] = { multiplier: 0, dmgType: "physical", dmgMult: 1 };
  return row.extraParts[partIndex - 1];
}

// 行の値(混合スキルのパーツ1以降も)を、今のスキルLvでのentryのカタログ既定値へ戻す。
function snapRowToEntry(row, entry) {
  if (entry) Object.assign(row, resolveEntryValues(entry, row.skillLevel));
  row.extraParts = makeDefaultExtraParts(entry, row.skillLevel);
}

function onRowFieldChange(el) {
  const field = el.dataset.field;
  const attack = field === "entryIdx" || field === "rosterAttack";
  // data-idx はフォーカスを戻す元のカード。罠の指令のみ本人のスキル選択欄と共有する。
  const idx = attack ? skillAndBuffIndex(Number(el.dataset.idx)) : Number(el.dataset.idx);
  const row = state.rows[idx];
  if (!row) return;

  if (field === "opName") {
    if (isSummon(row)) return;
    onOperatorNameChange(idx, el.value);
    return;
  }
  if (field === "slashMode" || field === "slashLevel" || field === "slashCount") {
    row[field] = field === "slashMode" ? el.value : Number(el.value);
    render();
    return;
  }
  if (field === "slashAtk1" || field === "slashAtk2") {
    const value = el.valueAsNumber;
    const atk = Number.isFinite(value) && value >= 0 ? value : null;
    if (row[field] !== atk) {
      row[field] = atk;
      renderLive();
    }
    return;
  }
  if (attack) {
    const op = findOperator(catalog, row.opId);
    const wasBasic = row.entryIdx === BASIC_ATTACK;
    const newIdx = Number(el.value);
    const entry = op ? findEntry(op, newIdx) : null;
    row.entryIdx = newIdx;
    delete row.hitGroups;
    if (row.receiving) delete row.receiving.angelina_alter;
    if (row.opId === "char_4165_ctrail" && row.passiveSettings) delete row.passiveSettings["talent1:attackScale"];
    row.entryKey = newIdx === BASIC_ATTACK ? null : attackKey(entry);
    Object.assign(state, syncSkillBuffs(catalog, state, row));
    if (entry?.skill) row.skillLevel = Math.min(row.skillLevel, entry.multiplierByLevel.length);
    // FK対象を選び直しても、選んでいたスキルLvはそのまま保つ(育成状況はスキル間で
    // 揃っていることが多いため)。Lv数の少ないスキルでは値の解決時にクランプされる。
    snapRowToEntry(row, entry);
    if (entry?.ownerAttack && wasBasic) {
      const focus = addInitialSummon(op,state.rows,idx);
      if (expandedIdx === idx) setExpandedIdx(focus);
    }
    render();
    return;
  }
  if (field === "skillLevel") {
    // スキルLvを変えたら、その時点のカタログ既定値(倍率/セルフ%)へ行フィールドを
    // 再スナップする(entryIdx変更と同じ扱い。ユーザーはそこから更に手動で上書きできる)。
    const op = findOperator(catalog, row.opId);
    const entry = op ? findEntry(op, row.entryIdx) : null;
    row.skillLevel = Number(el.value);
    snapRowToEntry(row, entry);
    render();
    return;
  }
  if (field === "specialOn") {
    // 特殊強化は置き換え系を持たないので、ONにしても行フィールドの
    // 再スナップは不要(加算系/乗算系はcomputeTotal側で都度計算される)。
    row.specialOn = el.checked;
    render();
    return;
  }
  if (field === "inspireOn") {
    row.inspireOn = el.checked;
    render();
    return;
  }
  if (field === "inspireSourceId") {
    const source = catalog.inspireSources.find(s => s.id === el.value);
    const op = findOperator(catalog,row.opId);
    if (op?.inspireByPotential && el.value === op.ownerId) row.inspireSourceId = op.ownerId;
    else if (el.value && (!source || source.operatorId === row.opId)) return;
    else if (source) row.inspireSourceId = source.id;
    else delete row.inspireSourceId;
    render();
    return;
  }
  if (field === "multiplierCandidate") {
    if (el.value !== "") row.multiplier = Number(el.value);
    render();
    return;
  }
  if (field === "potential") {
    // 潜在セレクト(0〜5の数値。攻撃の潜在)。
    row.potential = Number(el.value);
    render();
    return;
  }
  if (field === "moduleId") {
    row.moduleId = el.value || null;
    render();
    return;
  }
  if (field === "moduleLv") {
    row.moduleLv = Number(el.value);
    render();
    return;
  }
  if (field === "elite") {
    const op = findOperator(catalog, row.opId);
    row.elite = Number(el.value);
    // 昇進を変えたらレベルはその昇進の最大値へ合わせる(仕様どおり)。
    row.level = op ? maxLevelForElite(op, row.elite) : row.level;
    render();
    return;
  }
  if (field === "dmgType") {
    // 混合スキル: data-partが付いていればそのパーツ(row.extraParts[part-1])を、
    // 無ければ従来通りrow自身(=パーツ0)を更新する。
    partTarget(row, el).dmgType = el.value;
    render();
    return;
  }
  const isPercent = ROW_PERCENT_FIELDS.has(field);
  const value = readFieldValue(el, isPercent);
  const target = partTarget(row, el);
  if (field === "selfPct" && isSummon(row)) {
    for (const input of el.closest(".decay-control")?.querySelectorAll("input") ?? []) if (input !== el) input.value = el.value;
  }
  // 理由はonEnemyFieldChangeと同じ（blur時のchangeでクリック中のボタンを差し替えない）。
  if (valuesEqual(target[field], value)) return;
  target[field] = value;
  renderLive();
}

function onResetField(idx, field, partIndex = 0) {
  const row = state.rows[idx];
  const op = findOperator(catalog, row.opId);
  const entry = op ? findEntry(op, row.entryIdx) : null;
  // 混合スキル: partIndexが1以上ならentry.parts[partIndex]基準の既定値を
  // row.extraParts[partIndex-1]へ書き戻す。
  if (partIndex > 0) {
    const part = entry && entry.parts && entry.parts[partIndex];
    const defaults = partCatalogDefaults(part, row.skillLevel);
    if (defaults[field] === null || defaults[field] === undefined) return;
    if (!row.extraParts) row.extraParts = [];
    if (!row.extraParts[partIndex - 1]) row.extraParts[partIndex - 1] = { multiplier: 0, dmgType: "physical", dmgMult: 1 };
    row.extraParts[partIndex - 1][field] = defaults[field];
    render();
    return;
  }
  const defaults = catalogDefaults(entry, row.skillLevel);
  if (defaults[field] === null || defaults[field] === undefined) return;
  row[field] = defaults[field];
  render();
}

function toggleRowBuff(idx, buffId) {
  const row = state.rows[idx];
  if (!row) return;
  row.buffIds = toggledBuffIds(row.buffIds,buffId);
  render();
}

function toggleStone(idx, cell) {
  const row = state.rows[idx];
  if (!row) return;
  const stones = new Set(row.stones || []);
  if (stones.has(cell)) stones.delete(cell);
  else stones.add(cell);
  row.stones = normalizeStones([...stones]);
  render();
}

function clearStones(idx) {
  const row = state.rows[idx];
  if (!row) return;
  row.stones = [];
  render();
}

function toggleGlobalBuff(buffId) {
  Object.assign(state, toggledGlobalBuff(catalog, state, buffId, formation.globalBuffIds));
  render();
}

// `source`付き条件付きバフの軸選択(昇進/潜在/モジュール/モジュールLv/スキルLv/トグル)。
// 全てselect/checkboxなので常にrenderで確定させる(onInspireFieldChangeと同じ方針)。
function onGlobalBuffLevelChange(el) {
  const buffId = el.dataset.buffId;
  const field = el.dataset.field;
  if (field === "baseOn") {
    setBuffLevels(buffId, { baseOff: !el.checked });
  } else if (el.type === "checkbox") {
    setBuffLevels(buffId, { [field]: field === "bonusCount" ? Number(el.checked) : el.checked });
  } else if (field === "moduleId") {
    setBuffLevels(buffId, { moduleId: el.value || null });
  } else {
    setBuffLevels(buffId, { [field]: Number(el.value) });
  }
  render();
}

/* ---------------- イベント処理: 鼓舞ソース ---------------- */

function toggleInspireSource(sourceId) {
  const source = (catalog.inspireSources || []).find((s) => s.id === sourceId);
  if (!source) return;
  Object.assign(state, toggledInspireSource(catalog, state, source));
  render();
}

function toggleSourceBuff(sourceId, buffId) {
  const source = (catalog.inspireSources || []).find((s) => s.id === sourceId);
  if (!source) return;
  const cfg = sourceCfg(source);
  setSourceCfg(sourceId, { buffIds:toggledBuffIds(cfg.buffIds,buffId) });
  render();
}

// select/checkbox(スキル・潜在・モジュール・モジュールLv・自己%パーツ)は
// 常にrenderで確定させる(row側のonRowFieldChangeと同じ方針。構造が変わるため)。
// 手入力バフ+%(数値input)だけはrenderLive経由でカーソル位置を保つ。
function onInspireFieldChange(el) {
  const sourceId = el.dataset.sourceId;
  const field = el.dataset.field;
  const source = (catalog.inspireSources || []).find((s) => s.id === sourceId);
  if (!source) return;
  const cfg = sourceCfg(source);

  if (field.startsWith("part:")) {
    const partId = field.slice("part:".length);
    setSourceCfg(sourceId, { parts: { ...(cfg.parts || {}), [partId]: el.checked } });
    render();
    return;
  }
  if (field === "skillNum") {
    // スキルを選び直しても、選んでいたスキルLvはそのまま保つ(FK行のentryIdx変更と同じ扱い)。
    setSourceCfg(sourceId, { skillNum: el.value });
    Object.assign(state, syncSkillBuffs(catalog, state, null, sourceId));
    render();
    return;
  }
  if (field === "skillLevel") {
    setSourceCfg(sourceId, { skillLevel: Number(el.value) });
    render();
    return;
  }
  if (field === "potential") {
    // 潜在セレクト(0〜5の数値。攻撃と素質の潜在をまとめて選ぶ)。
    setSourceCfg(sourceId, { potential: Number(el.value) });
    render();
    return;
  }
  if (field === "moduleId") {
    setSourceCfg(sourceId, { moduleId: el.value || null });
    render();
    return;
  }
  if (field === "moduleLv") {
    setSourceCfg(sourceId, { moduleLv: Number(el.value) });
    render();
    return;
  }
  if (field === "elite") {
    const elite = Number(el.value);
    // 昇進を変えたらレベルはその昇進の最大値へ合わせる(行と同じ仕様)。
    setSourceCfg(sourceId, { elite, level: maxLevelForElite(source, elite) });
    render();
    return;
  }
  if (field === "buffPct") {
    const value = readFieldValue(el, true);
    if (valuesEqual(cfg.buffPct, value)) return;
    setSourceCfg(sourceId, { buffPct: value });
    renderLive();
    return;
  }
  if (field === "level" || field === "trust") {
    const value = readFieldValue(el, false);
    if (valuesEqual(cfg[field], value)) return;
    setSourceCfg(sourceId, { [field]: value });
    renderLive();
  }
}

// 札の下の欄を切り替える。欄は常に札のすぐ下から見せるので、ページの先頭へ戻す。
// 敵のHPが入っていれば敵の欄は閉じる(開いたままだと、選んだ欄が画面の外へ押し出される)。
function showPanel({ row = expandedIdx, buffs = false, origin = null }) {
  setExpandedIdx(row);
  setBuffPanelOpen(buffs, origin);
  if (state.enemy.hp > 0) setEnemyOpen(false);
  render();
  window.scrollTo(0, 0);
}

function addRow() {
  state.rows.push(blankRow());
  showPanel({ row: state.rows.length - 1 });
  document.querySelector('.row-expanded [data-field="opName"]').focus({ preventScroll: true });
}

function dupRow(idx) {
  const { start, end } = memberRange(state.rows, idx);
  const copies = structuredClone(state.rows.slice(start, end));
  for (const copy of copies) {
    delete copy.solo;
    delete copy.soloWithOwner;
  }
  state.rows.splice(end, 0, ...copies);
  showPanel({ row: end + idx - start });
}

function delRow(idx) {
  const { end } = memberRange(state.rows, idx);
  state.rows.splice(idx, end - idx);
  Object.assign(state, syncSkillBuffs(catalog, state));
  showPanel({ row: state.rows.length ? Math.min(idx, state.rows.length - 1) : null });
}

function toggleEnemy() {
  setEnemyOpen(!enemyOpen);
  render();
  window.scrollTo(0, 0);
}

function focusBard(bardId) {
  const key = CSS.escape(bardId);
  const query = document.getElementById("buff-search");
  if (query) { query.value = ""; filterBuffs(query); }
  const anchor = document.querySelector(`[data-fly="bard-${key}"]`);
  const skill = document.querySelector(`select[data-source-id="${key}"][data-field="skillNum"]`);
  (anchor ?? skill)?.scrollIntoView({block:"center"});
  anchor?.click();
  skill?.focus({preventScroll:true});
}

// 育成を他の行・鼓舞から参照するカードでは、参照元と同じフォームへ案内する。
function focusSource(idx, bardId, target) {
  if (bardId) {
    showPanel({ buffs:true });
    focusBard(bardId);
  } else if (state.rows[idx]?.opId) {
    showPanel({row:idx});
    if (target === "buffs") {
      const link = document.querySelector('.detail-nav [data-section="buffs"]');
      if (link?.getAttribute("aria-expanded") === "false") link.click();
      link?.focus();
      return;
    }
    const skill = target === "skillLevel";
    const anchor = document.querySelector(skill ? '[data-fly="auto"]' : '[data-fly="growth"]');
    anchor?.scrollIntoView({block:"center"});
    if (anchor?.getAttribute("aria-expanded") !== "true") anchor?.click();
    document.querySelector(`.row-expanded [data-role="row"][data-field="${skill ? "skillLevel" : "elite"}"]`)?.focus();
  }
}

let shareAttempt = 0;
async function shareUrl() {
  // 連打時は直近のコピーだけが表示の更新と解除を行う。
  const attempt = ++shareAttempt;
  const feedback = document.getElementById("share-feedback");
  if (feedback) feedback.textContent = "";
  let url;
  try {
    url = shareUrlForState();
    await navigator.clipboard.writeText(url);
    if (attempt !== shareAttempt) return;
    if (!feedback) return showToast("URLをコピーしました");
    feedback.textContent = "✓ コピーしました";
    setTimeout(() => {
      if (attempt === shareAttempt) feedback.textContent = "";
    },1600);
  } catch {
    if (attempt !== shareAttempt) return;
    const dialog = document.getElementById("share-fallback");
    if (!url) return showToast("共有URLを作成できませんでした");
    if (!dialog) return showToast("コピーに失敗しました（手動でコピーしてください）");
    const input = dialog.querySelector("input");
    input.value = url;
    dialog.showModal();
    // 長いリンクでも冒頭のドメインが見える向きで全選択する。
    input.setSelectionRange(0,url.length,"backward");
    input.scrollLeft = 0;
  }
}

// datalistのサジェスト選択による"input"か。Chromium/Safariは
// inputType="insertReplacementText"のInputEvent、Firefoxはinputの無い素のEventを投げる。
// 手打ちで名前が完全一致しただけでは確定しない(「アーミヤ」→「アーミヤ（医療）」のように
// 別オペレーター名の途中で確定してしまうため)。
function isDatalistPick(ev) {
  return typeof InputEvent === "undefined" || !(ev instanceof InputEvent) || ev.inputType === "insertReplacementText";
}

export function onAppInput(ev) {
  const el = ev.target;
  if (!el.dataset) return;
  if (el.id === "enemy-name") {
    onEnemyNameInput(el.value);
    el.setCustomValidity("");
    return;
  }
  // オペレーター名入力は「値がop.nameから導出される」フィールドなので、毎キー入力で
  // 再描画してしまうと確定前の文字列がop.nameで即座に上書きされ、入力できなくなる。
  // 確定は"change"（blur/Enter）に任せ、打鍵の"input"では何もしない。
  // ただしdatalistのサジェストを選んだ時だけはその場で確定する(blurを待たない)。
  if (el.dataset.field === "opName") {
    if (isDatalistPick(ev) && catalog.operators.some((o) => o.name === el.value)) {
      onRowFieldChange(el);
    }
    return;
  }
  if (el.dataset.role === "buff-search") filterBuffs(el);
  else if (el.dataset.role === "stage") onStageQueryInput(el);
  else if (el.dataset.role === "enemy") onEnemyFieldChange(el);
  else if (el.dataset.role === "row" && el.tagName === "INPUT" && el.type !== "checkbox") onRowFieldChange(el);
  else if (el.dataset.role === "inspire" && el.tagName === "INPUT" && el.type !== "checkbox") onInspireFieldChange(el);
}

export function onAppSubmit(ev) {
  const form = ev.target;
  if (form.dataset.role === "rename-enemy") {
    ev.preventDefault();
    renameEnemy(form.querySelector("#enemy-name"));
    return;
  }
  if (form.dataset.role !== "passive-edit") return;
  ev.preventDefault();
  const row = state.rows[Number(form.dataset.idx)];
  const op = row && findOperator(catalog, row.opId);
  const id = form.dataset.group;
  if (!op?.passives?.some((g) => g.id === id)) return;
  const custom = { ...row.passiveCustom };
  if (ev.submitter?.name === "clear") delete custom[id];
  else {
    const stat = form.elements.namedItem("stat").value;
    const value = form.elements.namedItem("value").valueAsNumber;
    const item = cleanPassiveCustom(op, { [id]: { stat, value } })[id];
    if (!item) {
      showToast("補正値を確認してください。防御・術耐性の無視率と最低保証は100%まで、追加Hit数は1〜100の整数です。");
      return;
    }
    custom[id] = item;
  }
  row.passiveCustom = custom;
  if (row.passiveSettings) delete row.passiveSettings[id + ":custom"];
  form.closest("details").open = false;
  render();
}

export function onAppChange(ev) {
  const el = ev.target;
  if (!el.dataset) return;
  if (el.dataset.role === "status" && el.dataset.field === "flying") {
    state.enemy.flying = el.checked;
    if (el.checked) state.enemy.levitate = false;
    render();
    return;
  }
  if (el.id === "enemy-weight") el.value = enemyWeight(el.valueAsNumber) ?? "";
  if (el.dataset.role === "passive-growth") {
    const row = state.rows[Number(el.dataset.idx)];
    if (!row) return;
    if (el.dataset.growth === "potential") {
      row.potential = Number(el.value);
    } else if (!el.value) {
      row.moduleId = null;
    } else {
      const [moduleId, lv] = el.value.split(":");
      if (!findModule(findOperator(catalog, row.opId), moduleId) || !["1","2","3"].includes(lv)) return;
      row.moduleId = moduleId;
      row.moduleLv = Number(lv);
    }
    render();
    return;
  }
  if (el.dataset.role === "hit-group") {
    const row = state.rows[Number(el.dataset.idx)];
    const entry = row && findEntry(findOperator(catalog,row.opId),row.entryIdx);
    if (!entry) return;
    setHitGroup(entry,row,Number(el.dataset.group),el.type === "checkbox" ? el.checked : Number(el.value));
    render();
    return;
  }
  if (el.dataset.role === "receiving") {
    const { buffId, idx, sourceId } = el.dataset;
    // 鼓舞をまだONにしていなくても、発生元の設定画面で受け取り条件を編集できる。
    if (sourceId) {
      const receiving = { ...state.inspire?.sources?.[sourceId]?.receiving, [buffId]: el.checked };
      setSourceCfg(sourceId, { receiving });
      render();
      return;
    }
    const row = state.rows[Number(idx)];
    if (!row) return;
    row.receiving = { ...row.receiving, [buffId]: el.checked };
    if (buffId === "angelina_alter" && row.opId === "char_4165_ctrail" && row.passiveSettings) {
      delete row.passiveSettings["talent1:attackScale"];
    }
    render();
    return;
  }
  if (el.dataset.role === "passive") {
    const row = state.rows[Number(el.dataset.idx)];
    const op = row && findOperator(catalog, row.opId);
    if (!op) return;
    const count = el.type === "checkbox" ? el.checked : Number(el.value);
    setPassiveCount(op, row, el.dataset.passive, count);
    render();
    return;
  }
  if (el.dataset.role === "enemy") onEnemyFieldChange(el);
  else if (el.dataset.role === "row") onRowFieldChange(el);
  else if (el.dataset.role === "inspire") onInspireFieldChange(el);
  else if (el.dataset.role === "global-buff-level") onGlobalBuffLevelChange(el);
}

export function onAppClick(ev) {
  const btn = ev.target.closest("[data-action]");
  if (!btn) return;
  const action = btn.dataset.action;
  const idx = btn.dataset.idx !== undefined ? Number(btn.dataset.idx) : null;
  switch (action) {
    case "reset-wind-eye": {
      const id = btn.dataset.sourceId;
      const row = id ? state.inspire?.sources?.[id] : state.rows[idx];
      if (!row?.receiving) break;
      row.receiving = { ...row.receiving };
      delete row.receiving.silverash_alter;
      render();
      break;
    }
    case "select-groups": {
      const select = btn.closest(".row-expanded").querySelector('[data-field="entryIdx"]');
      select.value = btn.dataset.entry;
      onRowFieldChange(select);
      break;
    }
    case "add-row":
      addRow();
      break;
    case "summon-burst": {
      const owner = findOperator(catalog,state.rows[idx].opId);
      selectSummonAttack(owner,state.rows,idx,"素質2");
      showPanel({ row:idx+1 });
      break;
    }
    case "edit-row":
      showPanel({ row: idx });
      break;
    case "dup-row":
      dupRow(idx);
      break;
    case "del-row":
      delRow(idx);
      break;
    case "open-buffs":
      showPanel({ buffs: true });
      break;
    case "open-inspire": {
      if (!state.rows[idx]?.opId) break;
      const origin = { field:btn.dataset.field, top:window.scrollY, row:expandedIdx };
      showPanel({ row:idx, buffs:true, origin });
      if (btn.dataset.sourceId) focusBard(btn.dataset.sourceId);
      else {
        // 通常版で敵の入力欄が開いていると鼓舞が画面外になるので、一覧の先頭に合わせる。
        if (document.querySelector("#hud.hud-open")) {
          document.getElementById("global-buffs-section").scrollIntoView({block:"start"});
        }
        document.querySelector('[data-action="back-from-inspire"]')?.focus({preventScroll:true});
      }
      break;
    }
    case "back-from-inspire": {
      const origin = inspireOrigin;
      if (!origin) break;
      showPanel({ row:origin.row ?? expandedIdx });
      const link = document.querySelector(`[data-action="open-inspire"][data-field="${CSS.escape(origin.field)}"]`) ??
        document.querySelector('[data-field="inspire-list"]');
      window.scrollTo(0,origin.top);
      link?.focus({preventScroll:true});
      if (link) {
        const rect = link.getBoundingClientRect();
        if (rect.top < document.getElementById("hud").getBoundingClientRect().bottom || rect.bottom > innerHeight) {
          link.scrollIntoView({block:"center"});
        }
      }
      break;
    }
    case "toggle-enemy":
      toggleEnemy();
      break;
    case "focus-enemy": {
      const plate = document.getElementById("enemy-plate");
      if (plate.getAttribute("aria-expanded") !== "true") plate.click();
      if (stagePicker.mode) openEnemyPanel("");
      const field = document.getElementById("enemy-" + btn.dataset.target);
      if (!field) break;
      const focus = field.disabled ? document.getElementById("enemy-status-title") : field;
      focus.focus({ preventScroll: true });
      if (focus.type === "number") focus.select();
      field.scrollIntoView({ block: "nearest" });
      break;
    }
    case "focus-source":
      focusSource(idx, btn.dataset.sourceId, btn.dataset.target);
      break;
    case "focus-kills": {
      if (state.rows[idx]?.opId !== "char_4145_ulpia") break;
      showPanel({row:idx});
      document.querySelector('.detail-nav [data-section="traits"][aria-expanded="false"]')?.click();
      const field = document.querySelector('select[data-passive="talent2:atkFlat"]');
      field?.scrollIntoView({block:"center"});
      field?.focus({preventScroll:true});
      break;
    }
    case "toggle-enemy-status": {
      const key = btn.dataset.field;
      if (!["weightless", "cold", "frozen", "levitate"].includes(key) || btn.disabled) break;
      state.enemy[key] = btn.getAttribute("aria-pressed") !== "true";
      if (key === "cold" || key === "frozen") {
        const other = key === "cold" ? "frozen" : "cold";
        state.enemy[other] = false;
        // 寒冷と凍結は同じ素質の別の倍率。範囲に入れたノーシスは状態変更に追従する。
        if (state.enemy[key] && state.globalBuffIds.includes("gnosis_" + other)) {
          toggleGlobalBuff("gnosis_" + key);
          break;
        }
      }
      render();
      break;
    }
    case "auto-weightless":
      delete state.enemy.weightless;
      render();
      break;
    case "reset-field":
      onResetField(idx, btn.dataset.field, btn.dataset.part ? Number(btn.dataset.part) : 0);
      break;
    case "pick-stage":
      pickStage(btn.dataset.stageId);
      break;
    case "stage-difficulty":
      changeStageDifficulty(btn.dataset.stageId);
      break;
    case "pick-enemy":
      pickEnemy(btn.dataset.enemyId);
      break;
    case "show-all-enemies":
      showAllEnemies();
      break;
    case "open-enemies":
      openStageEnemies();
      break;
    case "reset-enemy":
      resetEnemyToSource();
      break;
    case "clear-stage":
      clearStage();
      break;
    case "share":
      shareUrl();
      break;
    case "toggle-row-buff":
      toggleRowBuff(idx, btn.dataset.buffId);
      break;
    case "toggle-stone":
      toggleStone(idx, Number(btn.dataset.cell));
      break;
    case "clear-stones":
      clearStones(idx);
      break;
    case "toggle-global-buff":
      toggleGlobalBuff(btn.dataset.buffId);
      break;
    case "toggle-special-desc":
      if (specialDescOpenIdx.has(idx)) specialDescOpenIdx.delete(idx);
      else specialDescOpenIdx.add(idx);
      render();
      break;
    case "toggle-inspire-source":
      toggleInspireSource(btn.dataset.sourceId);
      break;
    case "toggle-source-buff":
      toggleSourceBuff(btn.dataset.sourceId, btn.dataset.buffId);
      break;
    case "toggle-inspire-desc": {
      const sourceId = btn.dataset.sourceId;
      if (inspireDescOpenIds.has(sourceId)) inspireDescOpenIds.delete(sourceId);
      else inspireDescOpenIds.add(sourceId);
      render();
      break;
    }
    default:
      if (btn.closest("#enemy-section")) onEnemyAction(btn);
      break;
  }
}

/* ---------------- 起動 ---------------- */
