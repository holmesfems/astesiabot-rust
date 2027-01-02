// 敵リスト。選び直しても編成や全体バフには触れない。
import { escapeHtml as esc, fmtInt } from "./dom.js";
import { enemyTitle, RECENT_LIMIT } from "./enemy_book.js";
import { enemyBook, stagePicker, state } from "./store.js";

export function enemyListKey() {
  return `<button type="button" class="enemy-list-key" data-action="enemy-list" data-field="enemy-list">
    敵リスト <b>${enemyBook.others.length + 1}</b></button>`;
}

export function enemyPinKey() {
  return `<button type="button" class="enemy-pin" data-action="pin-enemy" data-field="pin-enemy"
    aria-pressed="${enemyBook.pinned}" title="保存した敵は履歴の上限を超えても残ります">
    <svg class="ui-icon" viewBox="0 0 24 24" aria-hidden="true"><use href="#icon-save"/></svg>
    ${enemyBook.pinned ? "保存済み" : "保存"}</button>`;
}

export function enemyHeading(profile) {
  const code = profile.enemySource?.code;
  return `${code ? `<span class="target-code">${esc(code)}</span> ` : ""}<strong class="target-name">${esc(enemyTitle(profile))}</strong>`;
}

export function renameEnemyForm(candidates) {
  return `<form class="enemy-rename" data-role="rename-enemy">
    <label>敵の名前<input type="text" id="enemy-name" data-field="enemy-name" maxlength="48" required autocomplete="off" placeholder="名前で検索・自由入力" aria-controls="enemy-suggestions" value="${esc(stagePicker.renameText)}"></label>
    <button type="submit">決定</button><button type="button" data-action="enemy-back">戻る</button>
    <div id="enemy-suggestions">${candidates}</div>
    ${state.enemySource ? '<button type="button" class="detach-stage" data-action="clear-stage">数値を残してステージの参照を外す</button>' : ""}
  </form>`;
}

function listRow(profile, index, difficultyLabel) {
  const current = index === -1;
  const e = profile.enemy;
  const name = esc(enemyTitle(profile));
  const difficulty = profile.enemySource?.difficulty;
  const notes = [difficulty && difficultyLabel(difficulty), e.flying && "飛行", e.frozen && !e.frozenImmune && "凍結",
    e.cold && "寒冷", e.levitate && !e.flying && !e.levitateImmune && "浮遊"].filter(Boolean);
  const confirm = stagePicker.confirmDelete === index;
  return `<div class="enemy-list-row${current ? " current" : ""}">
    <button type="button" class="enemy-load" data-action="${current ? "enemy-back" : "switch-enemy"}" data-index="${index}" ${current ? 'aria-current="true"' : ""}>
      <span>${enemyHeading(profile)} ${current ? "<small>選択中</small>" : ""}</span>
      <small>HP ${fmtInt(e.hp)}　防御 ${fmtInt(e.def)}　術耐性 ${e.res}　重量 ${e.weight ?? "—"}${notes.length ? " ・ " + esc(notes.join("・")) : ""}</small>
    </button>
    ${current ? enemyPinKey() : confirm ?
      `<div class="enemy-confirm"><button type="button" data-action="delete-enemy" data-index="${index}">削除</button><button type="button" data-action="cancel-delete">戻る</button></div>` :
      `<button type="button" class="enemy-delete" aria-label="${name}をリストから削除" data-action="confirm-delete" data-index="${index}">
        <svg class="ui-icon" viewBox="0 0 24 24" aria-hidden="true"><use href="#icon-remove"/></svg></button>`}
  </div>`;
}

export function renderEnemyList(difficultyLabel) {
  const group = (pinned,title) => {
    const html = enemyBook.others.map((item,i) => item.pinned === pinned ? listRow(item,i,difficultyLabel) : "").join("");
    return html ? `<h4>${title}</h4>${html}` : "";
  };
  return `<div class="enemy-list">
    <div class="enemy-line"><strong>敵リスト</strong><button type="button" data-action="enemy-back">← 設定に戻る</button></div>
    <div class="enemy-create"><button type="button" data-action="change-stage">ステージから選ぶ</button>
      <button type="button" data-action="new-enemy">＋ 手入力で追加</button>
      <button type="button" data-action="copy-enemy">現在の敵を複製</button></div>
    ${listRow(state,-1,difficultyLabel)}
    ${group(true,"★ 保存した敵")}
    ${group(false,"最近の敵")}
    <p class="field-hint">このブラウザーに変更を自動保存します。最近の敵は${RECENT_LIMIT}件まで。★ 保存した敵はこの上限に含みません。</p>
  </div>`;
}
