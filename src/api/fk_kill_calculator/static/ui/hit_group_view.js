import { escapeHtml as esc, fmtInt, fmtPct } from "./dom.js";

const damageNames = { physical:"物理", arts:"術", true:"確定", elemental:"元素" };

// 「適用」はこの敵に当たったかどうか。発動に必要な前段も別の敵に当たり得る。
export function renderHitGroups(idx, result) {
  const groups = result.parts.filter(d => d.group);
  if (!groups.length) return "";
  const items = groups.map(d => {
    const {label, i, on, count, max, locked, unlock, hint, ignoreDef} = d.group;
    const attrs = `data-role="hit-group" data-idx="${idx}" data-group="${i}"`;
    const rate = damageNames[d.dmgType] + " " + fmtPct(d.baseMultiplier,3) + "%";
    const info = locked ? "SLv" + unlock + "で解放" : rate + (max === 1 ? "" : " × " + count);
    const value = on ? fmtInt(d.rowDamage) : locked ? "未解放" : "OFF";
    const picker = max === 1 || locked ? "" : `
      <select ${attrs} data-field="count-${i}" aria-label="${esc(label)}の命中数" ${on ? "" : "disabled"}>
        ${Array.from({length:max},(_,j) => `<option value="${j+1}"${count === j+1 ? " selected" : ""}>${j+1} / ${max}</option>`).join("")}
      </select>`;
    return `<div class="hit-part${on ? " is-on" : ""}">
      <label>
        <input type="checkbox" ${attrs} data-field="include-${i}" aria-label="${esc(label)}を適用" ${on ? "checked" : ""} ${locked ? "disabled" : ""}>
        <span class="hit-name"><strong>${esc(label)}</strong><small>${info}</small></span>
        <b>${value}</b>
      </label>
      ${picker}
      ${hint || ignoreDef ? `<span class="hit-hint">${esc([hint, ignoreDef ? "防御" + fmtInt(ignoreDef) + "無視" : ""].filter(Boolean).join("・"))}</span>` : ""}
    </div>`;
  }).join("");
  const title = `この敵に当たる段　<b>${result.groupHits} Hit</b>`;
  const list = `<div class="hit-list">${items}</div>`;
  if (groups.length > 4) return `<details class="hit-many"><summary>${title}</summary>${list}</details>`;
  return `<div class="hit-title">${title}</div>${list}`;
}
