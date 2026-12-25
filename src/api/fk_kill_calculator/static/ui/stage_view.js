// フレームキル計算機 — 敵欄の「ステージから選ぶ」の描画。

import { describeModifiers, findStageEnemy, isEnemyEdited, searchStages, stageLabel } from "../engine.js";
import { escapeHtml, fmtInt } from "./dom.js";
import { stagePicker, state } from "./store.js";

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
  return DIFFICULTY_LABELS[difficulty] ?? difficulty;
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
      return `<li><button type="button" class="pick-item" data-action="pick-stage" data-stage-id="${escapeHtml(s.variants[0].id)}">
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
  const shown = stagePicker.showAll ? others : others.slice(0, MAX_ENEMIES);
  const rest = others.length - shown.length;
  const enemies = [...lasts, ...shown];
  const rows = enemies
    .map((e) => {
      const sub = [LEVEL_TYPE_LABELS[e.level_type], countLabel(e)].filter(Boolean).join(" ");
      return `<li${e.last ? ' class="is-last"' : ""}><button type="button" class="pick-item" data-action="pick-enemy" data-enemy-id="${escapeHtml(e.id)}">
        <span>${lastMark(stage, e)}${escapeHtml(e.name)} <span class="pick-sub">${escapeHtml(sub)}</span></span>
        <span class="pick-sub">HP ${fmtInt(e.hp)} / 防 ${fmtInt(e.def)} / 術 ${Number(e.res)}</span></button></li>`;
    })
    .join("");
  const more = rest > 0 ? `<li><button type="button" class="pick-item" data-action="show-all-enemies"><span>もっと見る（残り${rest}種類）</span></button></li>` : "";
  return `<ul class="pick-list" aria-label="このステージの敵">${rows}${more}</ul>`;
}

/** 選んだ敵の名前と、値を手で直したかどうか。数値欄の打鍵中もここだけ差し替える。 */
export function renderStagePicked() {
  const { stage } = stagePicker;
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

export function renderStagePicker() {
  const { stage, query, enemiesOpen } = stagePicker;
  const chosen = stage
    ? `<p class="stage-name">${escapeHtml(stageLabel(stage))} <button type="button" class="badge badge-reset" data-action="clear-stage" aria-label="ステージの選択を外す" title="ステージの選択を外す（値は残ります）">×</button></p>
      ${renderDifficulties(stage)}${enemiesOpen ? renderEnemyList(stage) : ""}`
    : "";
  return `<div id="stage-picker">
    <label>ステージから選ぶ<input type="text" id="stage-query" data-role="stage" data-field="stageQuery" value="${escapeHtml(query)}" placeholder="番号か名前（例: 5-10）" autocomplete="off" enterkeyhint="search"></label>
    <div id="stage-candidates">${renderStageCandidates()}</div>
    ${chosen}
    <div id="stage-picked">${renderStagePicked()}</div>
  </div>`;
}
