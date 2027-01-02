// 特性・素質の表示。解放状態・適用中の倍率・条件は計算結果と同じものを使う。
import { airborne, droneScale, findEntry, findModule, moduleUsable, passiveGrowth, resolveStoneBoardValues,
  resolveSpecialCurrentValue, specialAddCanApply, specialUiState } from "../engine.js";
import { buffExtraControls, buffValueLabel, renderReceiving } from "./buff_view.js";
import { buffLevels, catalog, specialDescOpenIdx } from "./store.js";
import { escapeHtml, fmtInt, fmtPct, trimNum } from "./dom.js";
import { buffRequirement, enemyReference, renderBuffTarget, weightText } from "./enemy_view.js";

function effectText(e, count) {
  const { stat, value, base } = e;
  const n = count || e.minimum || 1;
  const v = value * n;
  const pct = (x) => fmtPct(x, 2) + "%";
  const plus = (x) => x > 0 ? "+" : "";
  if (e.key === "criticalBonus") return "会心時+" + pct(v);
  const range = (format) => base == null ? format(value)
    : count ? format(value) + "（OFF時 " + format(base) + "）"
    : format(base) + "（ON時 " + format(value) + "）";
  switch (stat) {
    case "atkPct": return base == null ? "攻撃力" + plus(v) + pct(v) : "攻撃力 " + range((x) => plus(x) + pct(x));
    case "atkFlat": return "攻撃力+" + trimNum(v);
    case "attackScale": return "攻撃倍率 " + range(pct);
    case "damageScale": return "与ダメージ " + pct(e.limit ? 1 + v : value);
    case "physicalScale": return "物理 " + pct(v);
    case "artsScale": return "術 " + (e.limit ? pct(1 + v) : range(pct));
    case "vulnerable": return "脆弱 " + range((x) => pct(x - 1));
    case "defIgnoreFlat": return "防御" + trimNum(v) + "無視";
    case "defIgnorePct": return "防御" + pct(v) + "無視";
    case "resIgnoreFlat": return "術耐性" + trimNum(v) + "無視";
    case "resIgnorePct": return "術耐性" + pct(v) + "無視";
    case "defDownFlat": return "防御−" + trimNum(v);
    case "defDownPct": return "防御−" + pct(v);
    case "resDownFlat": return "術耐性−" + trimNum(v);
    case "resDownPct": return "術耐性−" + pct(v);
    case "artsTakenFlat": return "術被ダメージ+" + trimNum(v);
    case "floor": return "最低保証 " + range(pct);
    case "extraHit": return "+" + v + "Hit";
    case "charge": return "チャージ " + n + "発";
    case "chargeScale": return "チャージ倍率 " + pct(value);
    case "jump": return "与ダメージ " + pct(value ** n);
    case "drone": return "追加術 " + pct(droneScale(e, count));
    case "droneCap": return "上限+" + pct(value);
    case "droneUnit": return "命中数の上限+" + value + "機";
    case "units": return count + "機";
    case "kills": return "特性倍率−" + pct(v);
    case "artsFromDef": return "敵防御の" + pct(base == null ? value : base + value * count) + "を追加術";
    case "followup": return "+1Hit（防御" + trimNum(v) + "無視）";
    case "flatElemental": return "元素 " + trimNum(v);
    case "flatArts": return "術 " + trimNum(v);
    case "flatTrue": return "確定 " + trimNum(v);
    default: {
      const type = { extraArts: "術", extraPhysical: "物理", extraTrue: "確定", extraElemental: "元素" }[stat];
      return "追加" + type + " " + range(pct) + (n > 1 ? " ×" + n : "");
    }
  }
}

// 要約と素質カードで、同じ判定結果と倍率を使う。
export function weightEffect(c, enemy) {
  const on = c.count > 0;
  const values = c.effects.filter(e => on || e.base != null).map(e =>
    effectText({ ...e, value: on ? e.value : e.base, base: null }, 1)).join("・");
  return {
    label: "敵の重量 " + weightText(enemy),
    value: values || "未適用",
    condition: c.condition + (enemy.weight == null ? "で強化" : on ? "・成立" : "・不成立"),
  };
}

function renderControl(c, name, idx, result) {
  const on = c.count > 0;
  const key = escapeHtml(c.id);
  const text = c.effects.map((e) => effectText(e, c.count)).join("・");
  const enemy = result.enemy;
  if (c.target?.startsWith("weight")) {
    const { label, value, condition } = weightEffect(c, enemy);
    return enemyReference("weight", label, value, condition);
  }
  const air = enemy.levitate ? "浮遊中" : enemy.flying ? "飛行中" : "地上";
  const guaranteed = c.target === "guaranteedVsFlying";
  if (c.target === "flying" || (guaranteed && enemy.inAir)) {
    return enemyReference("flying", "敵は" + air, on ? text : "未適用", guaranteed ? "空中で確定" : "飛行ユニット対象");
  }
  if (c.linked) {
    const b = catalog.buffers.find((b) => b.id === c.linked);
    if (!b) return "";
    const levels = buffLevels(b);
    const buff = result.breakdown.appliedConditional.find((b) => b.id === c.linked);
    const target = buffRequirement(b.id);
    const value = buff ? " " + buffValueLabel(b, buff.value, levels) : on && !target ? "（本人に適用なし）" : "";
    const label = b.exclusiveGroup || b.rules?.effect?.startsWith("enemy") ? b.name :
      b.rules?.activeSkill === "*" ? "スキル中" : "全体バフと連動";
    const extra = on ? buffExtraControls(b, levels, true) : "";
    return `<button class="chip passive-link" data-action="toggle-global-buff" data-buff-id="${escapeHtml(c.linked)}" aria-pressed="${on}">${escapeHtml(label)} ${on ? "ON" : "OFF"}${escapeHtml(value)}</button>
      ${on ? renderBuffTarget(target) : ""}
      ${b.note && b.rules?.manual ? `<p class="field-hint">${escapeHtml(b.note)}</p>` : ""}
      ${extra ? `<div class="cond-source-controls">${extra}</div>` : ""}`;
  }
  const attrs = `data-role="passive" data-idx="${idx}" data-passive="${key}"`;
  const coupled = result.row.opId === "char_4165_ctrail" && c.id === "talent1:attackScale" &&
    result.breakdown.recipients.some(({ b }) => b.id === "angelina_alter");
  const condition = coupled ? "離陸中（予願アンジェリーナと連動）" :
    c.standalone ? "単独で計算" : c.key === "guaranteed" ? "スキルで確定" : c.condition || "常時";
  const toggle = c.standalone ? "" :
    `<input type="checkbox" ${attrs} data-field="${key}" ${on ? "checked" : ""} aria-label="${escapeHtml(name + " " + condition + " " + text)}">`;
  const select = c.limit > 1 && !c.standalone ?
    `<select ${attrs} data-field="${key}-count" aria-label="${escapeHtml(condition)}の指定">
      ${Array.from({ length: c.limit + 1 }, (_, i) => i > 0 && i < c.minimum ? "" :
        `<option value="${i}"${i === c.count ? " selected" : ""}>${i} / ${c.limit}</option>`).join("")}
    </select>` : "";
  const airLink = guaranteed ? enemyReference("flying", "敵は地上", "空中で確定") : "";
  return airLink + `<div class="passive-control${on ? " is-on" : ""}">
    <label>${toggle}<span>${escapeHtml(condition)}</span><b>${escapeHtml(text)}</b></label>${select}
  </div>`;
}

const CUSTOM_LABELS = {
  atkPct: "攻撃力 +%", atkFlat: "基礎攻撃力 +", attackScale: "攻撃倍率 %", damageScale: "与ダメージ倍率 %",
  defIgnoreFlat: "防御無視（固定）", defIgnorePct: "防御無視 %", resIgnoreFlat: "術耐性無視（固定）",
  resIgnorePct: "術耐性無視 %", floor: "最低保証 %", extraHit: "追加Hit数", extraPhysical: "追加物理 %",
  extraArts: "追加術 %", extraTrue: "追加確定 %", extraElemental: "追加元素 %",
  flatArts: "追加術（固定）", flatTrue: "追加確定（固定）",
};

// 設定はこの行の潜在・装備を直接使う。モジュールは装備とLvを1回で選べる。
function renderPassiveGrowth(op, row, idx, group, title) {
  if (!group.choice) return "";
  const { potentialRanks, modules } = passiveGrowth(op, row, group.id);
  if (!potentialRanks.length && !modules.length) return "";
  const fields = [];
  function control(key, label, options, hint) {
    fields.push(`<label>${label}
      <select data-role="passive-growth" data-idx="${idx}" data-growth="${key}"
        data-field="${group.id}-${key}" aria-label="${title}の${label}">${options}</select>
      <small>${escapeHtml(hint)}</small></label>`);
  }
  if (potentialRanks.length) {
    const ranks = potentialRanks.map(p => p + 1);
    const hint = ranks.length === 5 ? "潜在ごとに変化" : "潜在" + ranks.join("・") + "で変化";
    const options = Array.from({ length: 6 }, (_, rank) =>
      `<option value="${rank}"${row.potential === rank ? " selected" : ""}>潜在${rank + 1}</option>`).join("");
    control("potential", "潜在", options, hint);
  }
  let warning = "";
  if (modules.length) {
    const options = '<option value="">なし</option>' + op.modules.map(mod => {
      const levels = [1,2,3].map(lv => {
        const selected = row.moduleId === mod.id && row.moduleLv === lv;
        return `<option value="${escapeHtml(mod.id)}:${lv}"${selected ? " selected" : ""}>${escapeHtml(mod.typeName)} Lv${lv}</option>`;
      }).join("");
      return `<optgroup label="${escapeHtml(mod.typeName + "　" + mod.name)}">${levels}</optgroup>`;
    }).join("");
    const hint = modules.map(m => m.typeName + " Lv" + m.levels.join("・")).join(" / ") + "で変化";
    control("module", "モジュール", options, hint);
    const selected = findModule(op, row.moduleId);
    if (selected && !moduleUsable(selected, row.elite, row.level)) {
      warning = `<div class="special-hint">昇進${selected.unlockPhase} Lv${selected.unlockLevel}で装備可能（現在は未反映）</div>`;
    }
  }
  return `<div class="passive-growth">${fields.join("")}</div>${warning}`;
}

function stoneBonus(op, entry, row) {
  const bonus = resolveStoneBoardValues(op, entry, row);
  return `<div class="passive-stones">碁石1個につき <b>与ダメージ +${fmtPct(bonus.damagePerStack)}%</b>
    <b>術耐性${trimNum(bonus.resPenPerStack)}無視</b></div>`;
}

function renderEditor(row, idx, group, referenceOwner) {
  const item = row.passiveCustom?.[group.id];
  const options = Object.entries(CUSTOM_LABELS)
    .filter(([key]) => !referenceOwner || (key !== "atkPct" && key !== "atkFlat"))
    .map(([key, text]) => `<option value="${key}"${item?.stat === key ? " selected" : ""}>${text}</option>`).join("");
  return `<form class="passive-editor" data-role="passive-edit" data-group="${group.id}" data-idx="${idx}">
    <span>手動補正を1つ追加できます。自動で反映済みの効果との重複にご注意ください。</span>
    <select name="stat" aria-label="手動補正の種類">${options}</select>
    <input name="value" type="number" step="any" min="0" required placeholder="補正値" aria-label="手動補正の値" value="${item?.value ?? ""}">
    <button type="submit" class="chip">${item ? "変更" : "追加"}</button>
    ${item ? '<button type="submit" class="chip" name="clear" formnovalidate>解除</button>' : ""}
  </form>`;
}

// チェック切り替えや敵ステータスの入力で説明を閉じたり、未確定の手入力を捨てたりしない。
// 下書きは表示中の同じ行にだけ戻し、保存・共有するのは確定済みの補正のみ。
export function withPassiveDetails(container, draw) {
  const previous = container.querySelector(".passive-panel");
  draw();
  if (!previous) return;
  const panel = container.querySelector(".passive-panel");
  if (!panel || previous.dataset.idx !== panel.dataset.idx || previous.dataset.op !== panel.dataset.op) return;
  for (const old of previous.querySelectorAll("details[open]")) {
    const details = panel.querySelector(`details[data-passive-group="${CSS.escape(old.dataset.passiveGroup)}"]`);
    if (!details) continue;
    details.open = true;
    const draft = old.querySelector("form");
    const form = details.querySelector("form");
    if (draft && form) {
      for (const name of ["stat", "value"]) form.elements.namedItem(name).value = draft.elements.namedItem(name).value;
    }
  }
}

// entry.special.requiresModule(加算系)が指すモジュールの表示名("X"等)をop.modulesから
// 引く。見つからなければ"X"にフォールバックする(該当モジュールは大抵種別Xのため)。
function moduleTypeNameFor(op, moduleId) {
  const m = op && op.modules.find((mm) => mm.id === moduleId);
  return m ? m.typeName : "X";
}

// mulMultiplier(素質値テーブル)が現在の行の昇進で未解放(全潜在0)な間の
// 最小昇進を求める("素質は昇進<N>で解放"ヒント用)。見つからない(理論上起きない)場合は
// テーブルの行数(=最大昇進+1)を返す。
function minEliteForMulMultiplier(table) {
  const rows = (table && table.valuesByEliteAndPotential) || [];
  const idx = rows.findIndex((r) => r.some((v) => v > 0));
  return idx >= 0 ? idx : rows.length;
}

// 特殊強化のヒント文。加算系(requiresModule)がモジュール条件を満たさない間は
// 「特殊強化「<label>」はモジュール<X> Lv<N>以上で有効」、乗算系(mulMultiplier。素質値テーブル参照)が
// 素質未解放の間は「特殊強化「<label>」は素質が昇進<N>で解放」を出す(`specialUiState`と同じ優先順位:
// requiresModuleを先に判定する)。
// モジュール自体が現在の昇進/レベルで装備できない間は、実データ(unlockPhase/
// unlockLevel)から「昇進<X> Lv<Y>以上で装備可能」を示す。装備はできているが
// モジュールLv側の条件(addSelfAtkPctByModuleLevelの最初の非ゼロ要素)を
// 満たさない間は従来どおり「モジュール<X> Lv<N>以上で有効」を示す。
function specialHintText(op, entry, row) {
  const sp = entry.special;
  if (sp.requiresModule && !specialAddCanApply(op, entry, row)) {
    const module = findModule(op, sp.requiresModule);
    const typeName = module ? module.typeName : moduleTypeNameFor(op, sp.requiresModule);
    if (module && !moduleUsable(module, row.elite, row.level)) {
      return `特殊強化「${sp.label}」はモジュール${typeName}（昇進${module.unlockPhase} Lv${module.unlockLevel}以上で装備可能）が必要`;
    }
    const arr = sp.addSelfAtkPctByModuleLevel || [];
    const nonZeroIdx = arr.findIndex((v) => v > 0);
    const minLv = nonZeroIdx >= 0 ? nonZeroIdx + 1 : 1;
    return `特殊強化「${sp.label}」はモジュール${typeName} Lv${minLv}以上で有効`;
  }
  if (sp.mulMultiplier) {
    return `特殊強化「${sp.label}」は素質が昇進${minEliteForMulMultiplier(sp.mulMultiplier)}で解放`;
  }
  return "";
}

// ⓘ説明文の末尾に付ける「現在: +N%」/「現在: ×N」。
function specialCurrentValueText(cur) {
  if (!cur) return "";
  return cur.kind === "mul" ? `現在: ×${trimNum(cur.value)}` : `現在: +${fmtPct(cur.value)}%`;
}

// 「特殊強化: <label>」チェックボックス + ⓘ説明文トグル。
// entry.specialが無いスキルは何も出さない。加算系(requiresModule)でモジュール条件を
// 満たさない間、乗算系(mulMultiplier。素質値テーブル参照)で
// 素質が未解放の間は、それぞれチェックボックスの代わりにヒントを出す
// (`specialUiState`が判定する)。
function renderSpecialCheckbox(op, entry, row, idx) {
  if (!entry || !entry.special) return "";
  const sp = entry.special;
  if (row.slashMode === "only" && !sp.requiresModule) return "";
  const uiState = specialUiState(op, entry, row);
  const current = resolveSpecialCurrentValue(op, entry, row);
  const descOpen = specialDescOpenIdx.has(idx);
  const descText = [sp.description, specialCurrentValueText(current)].filter(Boolean).join(" / ");
  const infoBtn = sp.description
    ? `<button type="button" class="special-info-btn" data-action="toggle-special-desc" data-idx="${idx}" aria-expanded="${descOpen}" title="${escapeHtml(descText)}">ⓘ</button>`
    : "";
  const descBlock = descOpen && sp.description ? `<p class="special-desc">${escapeHtml(descText)}</p>` : "";

  if (uiState === "hint") {
    return `<div class="row-field"><p class="special-hint">${escapeHtml(specialHintText(op, entry, row))}${infoBtn}</p>${descBlock}</div>`;
  }
  const value = current ? effectText({
    stat: current.kind === "mul" ? "attackScale" : "atkPct", value: current.value,
  }) : "";
  return `<div class="row-field">
    <div class="passive-control${row.specialOn !== false ? " is-on" : ""}"><label>
      <input type="checkbox" data-role="row" data-field="specialOn" data-idx="${idx}" ${row.specialOn !== false ? "checked" : ""}>
      <span>${escapeHtml(sp.label)}</span><b>${escapeHtml(value)}</b>
    </label>${infoBtn}</div>
    ${descBlock}
  </div>`;
}

export function renderPassives(row, idx, result) {
  const groups = result.passive.groups;
  const entry = findEntry(result.op, row.entryIdx);
  const special = renderSpecialCheckbox(result.op, entry, row, idx);
  if (!groups.length && (entry?.referenceOwner || !result.breakdown.recipients.length) && !special) return "";
  // FK専用の計算に切り替わる素質。未解放・モジュール未装備でも同じカードに条件を表示する。
  const specialGroup = special && result.op.passives.find(g =>
    g.choices.some(choice => choice.effects.some(e => e.gate === "noSpecial")))?.id;
  const flightLinked = row.opId === "char_4165_ctrail" && groups.some((g) => g.controls.some((c) => c.id === "talent1:attackScale"));
  const items = groups.map((g) => {
    const c = g.choice ?? g.unlock;
    const title = g.id === "trait" ? "特性" : "素質" + g.id.slice(6);
    const tag = !g.choice ? `昇進${c.phase} Lv${c.level}で解放` : c.moduleId ? "モジュール反映" : "";
    const burst = g.id === "talent2" && (result.op.ownerId ?? result.op.id) === "char_003_kalts" && entry?.skillNum !== "素質2";
    const controls = burst ? `<button type="button" class="summon-burst" data-action="summon-burst" data-idx="${result.op.ownerId ? idx-1 : idx}">Mon3trで素質2を計算 ↗</button>` :
      g.controls.map((control) => renderControl(control, c.name, idx, result)).join("") +
      (g.id === specialGroup ? special : "");
    const board = entry?.stoneBoard && g.id === "talent2" && g.choice && row.slashMode !== "only";
    const note = board ? "碁石に反映" : [tag, !controls && g.choice ? "説明のみ" : ""].filter(Boolean).join(" · ");
    const growth = renderPassiveGrowth(result.op, row, result.op.ownerId ? idx - 1 : idx, g, title);
    const editor = !burst && g.choice && !result.passive.standalone && result.parts[0]?.stacks == null ? renderEditor(row, idx, g, entry?.referenceOwner) : "";
    return `<div class="passive-group${g.choice ? "" : " is-locked"}">
      <details data-passive-group="${g.id}"><summary><span>${title}</span> ${escapeHtml(c.name)}<small>${note}</small></summary>
        ${growth}${board ? stoneBonus(result.op, entry, row) : ""}
        <p>${escapeHtml(c.description)}</p>${editor}
      </details>${controls}
    </div>`;
  }).join("");
  const hint = row.slashMode === "only" ? "斬撃には攻撃力の増減のみ反映" : "条件を満たす項目を選択";
  // 予願の反重力は第1素質で解放される。第2素質が未解放・OFFでも離陸は変更できる。
  const ownFlight = row.opId === "char_1015_aglna2" && groups.some(g => g.id === "talent1" && g.choice) &&
    !result.breakdown.recipients.some(({ b }) => b.id === "angelina_alter");
  const flying = ownFlight && airborne(row, entry);
  return `<div class="group passive-panel" data-op="${escapeHtml(row.opId)}" data-idx="${idx}">
    <p class="group-title">素質・特性 <span class="group-sub">${hint}</span></p>
    ${items}
    ${groups.some(g => g.id === specialGroup) ? "" : special}
    ${ownFlight ? `<label class="receive-buff${flying ? " is-on" : ""}">
      <input type="checkbox" data-role="receiving" data-idx="${idx}" data-buff-id="angelina_alter"
        data-field="receiving-angelina_alter" ${flying ? "checked" : ""}>離陸中（反重力と連動）</label>` : ""}
    ${entry?.referenceOwner ? "" : renderReceiving(result.breakdown, row.opId, row, `data-idx="${idx}"`, flightLinked)}
    <div class="passive-result">${entry?.referenceOwner ? escapeHtml(result.op.ownerName) + "の攻撃力" : "バフ・鼓舞込みの攻撃力"} <b>${fmtInt(result.attack)}</b></div>
    <p class="field-hint">名前を開くと説明と設定を確認できます。潜在・モジュールの変更はこの行の育成に反映されます。</p>
  </div>`;
}
