// 現在の敵は常に計算機の state が正本。切り替えるときだけ直前の値を退避する。
// 保存マーク付きの敵を件数制限の対象から外し、共有URLには一覧を含めない。
import { cleanEnemyProfile } from "../engine.js";

export const RECENT_LIMIT = 12;

export function enemyTitle(profile) {
  return profile.enemyName || profile.enemySource?.enemyName || (profile.enemySource ? "ステージの敵" : "敵");
}

export function uniqueEnemyName(book, state, base = "") {
  const used = new Set([state,...book.others].map(enemyTitle));
  for (let i = 1; ; i++) {
    const suffix = base ? " (" + (i + 1) + ")" : String(i);
    const name = (base || "敵").slice(0,48 - suffix.length) + suffix;
    if (!used.has(name)) return name;
  }
}

function trimHistory(book) {
  let count = 0;
  book.others = book.others.filter(item => item.pinned || ++count <= RECENT_LIMIT);
}

function snapshot(state, pinned) {
  return { ...cleanEnemyProfile(state), pinned };
}

// 同じステージ・難度を往復したときは既存の保存マークを引き継ぐ。
// 手動で編集した数値や状態、別名を付けた比較用の敵はそれぞれ残す。
function sameProfile(a,b) {
  return a.enemyName === b.enemyName && a.enemySource?.stageId === b.enemySource?.stageId &&
    a.enemySource?.enemyId === b.enemySource?.enemyId && JSON.stringify(a.enemy) === JSON.stringify(b.enemy);
}

function takeMatch(book,profile) {
  const index = book.others.findIndex(item => sameProfile(profile,item));
  return index >= 0 ? book.others.splice(index,1)[0] : null;
}

// 未入力の「敵1」等はステージ選択や共有リンクを開くたびに増やさない。
function blank(profile) {
  if (profile.pinned || profile.enemySource || !/^敵\d+$/.test(profile.enemyName)) return false;
  if (typeof profile.enemy.weightless === "boolean") return false;
  return Object.entries(profile.enemy).every(([k,v]) => k === "weight" ? v == null : !v);
}

export function loadBook(state, stored, shared) {
  const raw = stored?.enemyBook;
  const others = Array.isArray(raw?.others) ? raw.others
    .filter(item => item?.enemy && typeof item.enemy === "object")
    .map(item => snapshot(item,item.pinned === true)) : [];
  const book = { others, pinned: !shared && raw?.pinned === true };
  if (!shared && typeof raw?.pendingStageId === "string" && raw.pendingStageId.length <= 100) {
    book.pendingStageId = raw.pendingStageId;
  }
  if (shared && stored?.enemy) {
    // 共有リンクを開いても、手元で編集中だった敵はリストに残す。
    const previous = snapshot(stored,raw?.pinned === true);
    if (sameProfile(previous,state)) book.pinned = previous.pinned;
    else {
      book.pinned = takeMatch(book,state)?.pinned ?? false;
      if (!blank(previous)) book.others.unshift(previous);
    }
  }
  trimHistory(book);
  if (!state.enemySource && !state.enemyName) state.enemyName = uniqueEnemyName(book,state);
  return book;
}

export function switchEnemy(book,state,next,keepBlank = false) {
  const previous = snapshot(state,book.pinned);
  const profile = cleanEnemyProfile(next);
  const index = book.others.indexOf(next);
  const saved = index < 0 ? takeMatch(book,profile) : book.others.splice(index,1)[0];
  if (keepBlank || !blank(previous)) book.others.unshift(previous);
  trimHistory(book);
  book.pinned = saved?.pinned ?? false;
  delete book.pendingStageId;
  Object.assign(state,profile);
  if (!state.enemySource && !state.enemyName) state.enemyName = uniqueEnemyName(book,state);
}
