// フレームキル計算機 — 敵欄の「ステージから選ぶ」の描画。

import { describeModifiers, findStageEnemy, isEnemyEdited, searchStages, stageLabel } from "../engine.js";
import { escapeHtml, fmtInt } from "./dom.js";
import { enemyHeading, enemyListKey, enemyPinKey, renameEnemyForm, renderEnemyList as renderBook } from "./enemy_list_view.js";
import { enemyBook, stagePicker, state } from "./store.js";

const MAX_CANDIDATES = 20;
const MAX_ENEMIES = 10;

const DIFFICULTY_LABELS = { normal: "通常", challenge: "強襲", easy: "低難度", tough: "高難度", six_star: "六つ星" };
const TYPE_LABELS = {
  MAIN: "本編",
  SUB: "サブ",
  ACTIVITY: "イベント",
  DAILY: "曜日",
  CAMPAIGN: "殲滅作戦",
  CLIMB_TOWER: "保全駐在",
  GUIDE: "案内",
};
const LEVEL_TYPE_LABELS = { BOSS: "ボス", ELITE: "精鋭" };

function difficultyLabel(difficulty) {
  return Object.hasOwn(DIFFICULTY_LABELS,difficulty) ? DIFFICULTY_LABELS[difficulty] : difficulty;
}

function nameKey(s) {
  return s.normalize("NFKC").toLowerCase().replace(/\s/g,"")
    .replace(/[ぁ-ゖ]/g, ch => String.fromCharCode(ch.charCodeAt(0) + 96));
}

export function renderEnemySuggestions() {
  const {nameIndex, nameQuery, nameError} = stagePicker;
  const query = nameKey(nameQuery);
  if (!query) return "";
  if (nameError) return '<p class="field-hint" role="alert">候補を読み込めませんでした。再入力で再試行します</p>';
  if (!nameIndex) return '<p class="field-hint">敵を検索中…</p>';
  const matches = nameIndex.filter(({name,index}) => nameKey(name).includes(query) || nameKey(index || "") === query);
  const rank = ({name,index}) => {
    const key = nameKey(name);
    if (key === query || nameKey(index || "") === query) return 0;
    return key.startsWith(query) ? 1 : 2;
  };
  matches.sort((a,b) => rank(a) - rank(b) || +a.stages[0].mainland - +b.stages[0].mainland);
  return matches.map(({name,stages,index}) => {
    const button = (s, primary) => {
      const code = [s.mainland && "大陸版",s.code,s.difficulty !== "normal" && difficultyLabel(s.difficulty)].filter(Boolean).join(" ");
      const stats = `HP ${fmtInt(s.hp)}　防御 ${s.def}　術耐性 ${s.res}`;
      return `<button type="button" data-action="suggest-enemy" data-stage-id="${escapeHtml(s.stage)}" data-enemy-id="${escapeHtml(s.enemy)}"
        aria-label="${escapeHtml(name + " " + code + " " + stats)}" title="${escapeHtml(code + " " + stats)}">
        ${primary ? `<strong>${escapeHtml(name)} <em>${escapeHtml(index || "")}</em></strong><small>${stats}</small>`
          : `<span>${escapeHtml(code)}</span>`}</button>`;
    };
    return `<div class="enemy-suggestion">${button(stages[0],true)}
      <div class="suggestion-stages">${stages.map(s => button(s,false)).join("")}</div></div>`;
  }).join("");
}

function countLabel(e) {
  if (!e.count_varies) return `×${e.count}`;
  return e.count > 0 ? `×${e.count}以上` : "数は変動";
}

export function renderStageCandidates() {
  const { index, query, candidatesOpen, error } = stagePicker;
  if (error) return `<p class="field-hint" role="alert">${escapeHtml(error)}</p>`;
  if (!candidatesOpen || !query.trim()) return "";
  if (!index) return `<p class="field-hint">ステージの一覧を読み込み中…</p>`;
  const { total, items } = searchStages(index, query, MAX_CANDIDATES);
  if (total === 0) return `<p class="field-hint">当てはまるステージがありません</p>`;
  const rows = items
    .map((s) => {
      const notes = [TYPE_LABELS[s.type] ?? s.type, s.variants.map((v) => difficultyLabel(v.difficulty)).join(" / ")];
      const mainland = s.mainland ? `<span class="pick-sub pick-tag">大陸版</span> ` : "";
      const id = s.ambiguous ? ` <span class="pick-sub">${escapeHtml(s.variants[0].id)}</span>` : "";
      const current = enemyBook && s.variants.find(v => v.id === stagePicker.preferredStage);
      return `<li><button type="button" class="pick-item" data-action="pick-stage" data-stage-id="${escapeHtml(current?.id ?? s.variants[0].id)}">
        <span>${mainland}${escapeHtml(stageLabel(s))}${id}</span><span class="pick-sub">${escapeHtml(notes.join("・"))}</span></button></li>`;
    })
    .join("");
  const more = total > items.length ? `<p class="field-hint">ほかに${total - items.length}件あります。続けて入力すると絞り込めます</p>` : "";
  return `<ul class="pick-list" aria-label="ステージの候補">${rows}</ul>${more}`;
}

function renderDifficulties(stage) {
  return `<div class="chip-row" role="group" aria-label="難度">${stage.variants
    .map(
      (v) =>
        `<button type="button" class="chip" data-action="stage-difficulty" data-stage-id="${escapeHtml(v.id)}" aria-pressed="${v.id === stage.id}">${escapeHtml(difficultyLabel(v.difficulty))}</button>`,
    )
    .join("")}</div>`;
}

function lastMark(stage, e) {
  if (!e.last) return "";
  const label = stage.waves > 1 ? `Wave ${e.last.map((l) => l.wave).join("・")} の最後` : "最後に出る敵";
  return `<span class="last-mark">${label}${e.last.some((l) => l.varies) ? "（変動あり）" : ""}</span>`;
}

// Wave の最後に出る敵は、倒すと次へ進む(ステージが終わる)ので先頭にまとめ、「もっと見る」で隠さない。
function renderEnemyList(stage) {
  const lasts = stage.enemies.filter((e) => e.last).sort((a, b) => a.last[0].wave - b.last[0].wave);
  const others = stage.enemies.filter((e) => !e.last);
  const current = enemyBook && state.enemySource?.stageId === stage.id ? state.enemySource.enemyId : null;
  // 選択中の敵は「もっと見る」に隠さず、Wave の最後に出る敵の直後に置く。
  const selected = others.findIndex(e => e.id === current);
  if (selected > 0) others.unshift(others.splice(selected,1)[0]);
  const shown = stagePicker.showAll ? others : others.slice(0, MAX_ENEMIES);
  const rest = others.length - shown.length;
  const enemies = [...lasts, ...shown];
  const rows = enemies
    .map((e) => {
      const sub = [LEVEL_TYPE_LABELS[e.level_type], countLabel(e), e.flying && "飛行",
        e.frozen_immune && "凍結無効", e.levitate_immune && "浮遊無効"].filter(Boolean).join(" ");
      const active = e.id === current;
      return `<li${e.last ? ' class="is-last"' : ""}><button type="button" class="pick-item" data-action="pick-enemy" data-enemy-id="${escapeHtml(e.id)}"${active ? ' aria-current="true"' : ""}>
        <span>${lastMark(stage, e)}${active ? '<small class="pick-current">選択中</small> ' : ""}${escapeHtml(e.name)} <span class="pick-sub">${escapeHtml(sub)}</span></span>
        <span class="pick-sub">HP ${fmtInt(e.hp)} / 防 ${fmtInt(e.def)} / 術 ${Number(e.res)} / 重量 ${e.weight ?? "—"}</span></button></li>`;
    })
    .join("");
  const more = rest > 0 ? `<li><button type="button" class="pick-item" data-action="show-all-enemies"><span>もっと見る（残り${rest}種類）</span></button></li>` : "";
  return `<ul class="pick-list" aria-label="このステージの敵">${rows}${more}</ul>`;
}

/** 選んだ敵の名前と、値を手で直したかどうか。数値欄の打鍵中もここだけ差し替える。 */
export function renderStagePicked() {
  const { stage } = stagePicker;
  if (enemyBook) {
    const e = stage && state.enemySource && findStageEnemy(stage, state.enemySource.enemyId);
    const edited = e && isEnemyEdited(state.enemy,e);
    return `<strong>ステータス</strong>${edited ? '<span class="badge-changed">変更あり</span><button type="button" data-action="reset-enemy">元の値に戻す</button>' : ""}`;
  }
  if (!stage) return "";
  const picked = state.enemySource && findStageEnemy(stage, state.enemySource.enemyId);
  if (!picked) return "";
  const edited = isEnemyEdited(state.enemy, picked);
  const modifiers = describeModifiers(picked.modifiers);
  const buttons = [
    stagePicker.enemiesOpen ? "" : `<button type="button" class="chip" data-action="open-enemies">敵を選び直す</button>`,
    edited ? `<button type="button" class="chip" data-action="reset-enemy">元の値に戻す</button>` : "",
  ].join("");
  return `<p class="stage-picked-name"><strong>${escapeHtml(picked.name)}</strong>
      ${modifiers ? `<span class="pick-sub">${escapeHtml(modifiers)}</span>` : ""}
      ${edited ? `<span class="badge-changed">変更あり</span>` : ""}</p>
    ${picked.other_effects ? `<p class="field-hint">ほかにも補正あり（素質・スキルなど。この値には入っていません）</p>` : ""}
    ${buttons ? `<div class="chip-row">${buttons}</div>` : ""}`;
}

function stageSearch() {
  return `<label class="stage-search">ステージから選ぶ<input type="text" id="stage-query" data-role="stage" data-field="stageQuery" value="${escapeHtml(stagePicker.query)}" placeholder="番号か名前（例: 5-10）" autocomplete="off" enterkeyhint="search"></label>
    <div id="stage-candidates">${renderStageCandidates()}</div>`;
}

function currentTarget() {
  const { stage, loadError, mode } = stagePicker;
  const source = state.enemySource;
  const picked = source && findStageEnemy(stage,source.enemyId);
  const variants = stage?.variants.length > 1;
  const subtitle = source && [source.name || (!source.code && source.stageId), !variants && difficultyLabel(source.difficulty),
    state.enemyName && source.enemyName !== state.enemyName && source.enemyName].filter(Boolean).join(" ・ ");
  const details = picked && describeModifiers(picked.modifiers);
  const title = mode === "rename" ? renameEnemyForm(renderEnemySuggestions()) :
    `<div class="enemy-line target-identity">
      <button type="button" class="target-edit" data-action="rename-enemy" data-field="rename-enemy" title="敵の名前を変更">
        ${enemyHeading(state)} <svg aria-label="名前を変更" viewBox="0 0 24 24"><path d="m4 16 12-12 4 4-12 12H4z M13 7l4 4"/></svg>
      </button>${enemyListKey()}
    </div>`;
  return `${title}
    ${subtitle ? `<div class="stage-name">${escapeHtml(subtitle)}</div>` : ""}
    ${source ? `<div class="target-actions">
      <button type="button" data-action="change-stage">ステージ変更</button>
      ${picked ? '<button type="button" data-action="open-enemies">敵を選び直す</button>' :
        loadError ? '<button type="button" data-action="retry-stage">再読み込み</button>' : '<small>読込中…</small>'}
      ${enemyPinKey()}
    </div>` : `<div class="manual-search">${stageSearch()}${enemyPinKey()}</div>`}
    ${loadError ? '<p class="field-hint" role="alert">参照元を読み込めないため、保存した数値を使っています。</p>' : ""}
    ${variants ? `<div class="stage-variants">難度 ${renderDifficulties(stage)}</div>` : ""}
    ${details ? `<div class="field-hint">${escapeHtml(details)}</div>` : ""}
    ${picked?.other_effects ? '<p class="field-hint">素質・スキルなど、数値に含まれない補正があります。</p>' : ""}`;
}

function previewPicker() {
  const { mode, draft } = stagePicker;
  if (mode === "list") return renderBook(difficultyLabel);
  if (mode === "search" || draft) {
    const back = '<button type="button" data-action="enemy-back">キャンセル</button>';
    if (!draft) return `<div class="enemy-line"><strong>1　ステージを選択</strong>${back}</div>${stageSearch()}`;
    const variant = draft.variants.find(v => v.id === draft.id);
    return `<div class="enemy-line"><strong>2　敵を選択</strong>${back}</div>
      <div class="enemy-line stage-choice"><span><b class="target-code">${escapeHtml(draft.code)}</b> ${escapeHtml(draft.name)}</span>
      <button type="button" data-action="change-stage">ステージ変更</button></div>
      ${draft.variants.length > 1 ? renderDifficulties(draft) : escapeHtml(difficultyLabel(variant?.difficulty ?? ""))}
      ${draft.enemies.length ? renderEnemyList(draft) : '<p class="field-hint">敵のデータがありません。別のステージを選んでください。</p>'}`;
  }
  return currentTarget();
}

export function renderStagePicker() {
  const { stage, enemiesOpen } = stagePicker;
  if (enemyBook) {
    const separate = ["list","search","pick"].includes(stagePicker.mode);
    return `<div id="stage-picker" class="${separate ? "enemy-subpage" : ""}">${previewPicker()}</div><div id="stage-picked">${renderStagePicked()}</div>`;
  }
  const chosen = stage
    ? `<p class="stage-name">${escapeHtml(stageLabel(stage))} <button type="button" class="badge badge-reset" data-action="clear-stage" aria-label="ステージの選択を外す" title="ステージの選択を外す（値は残ります）">×</button></p>
      ${renderDifficulties(stage)}${enemiesOpen ? renderEnemyList(stage) : ""}`
    : "";
  return `<div id="stage-picker">
    ${stageSearch()}
    ${chosen}
    <div id="stage-picked">${renderStagePicked()}</div>
  </div>`;
}
