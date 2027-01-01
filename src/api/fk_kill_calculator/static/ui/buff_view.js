// フレームキル計算機 — 潜在の選択肢・バフの軸の選択・条件付き/個別バフのカード。

import {
  atkPotentialGroups,
  buffModuleBonus,
  buffSecondary,
  buffStackCount,
  buffStackLimit,
  deploymentCost,
  findOperator,
  inspirePotentialGroups,
  resolveConditionalValue,
  talentPotentialGroups,
  WIND_EYE_COST,
} from "../engine.js";
import { escapeHtml, fmtPct, trimNum } from "./dom.js";
import { buffRequirement, renderBuffTarget } from "./enemy_view.js";
import { buffLevels, catalog, formation, linkedOperatorFor } from "./store.js";

const effectNames = {
  atkFlat: "基礎攻撃力", attackScale: "攻撃倍率", damageScale: "与ダメージ", physicalScale: "物理",
  vigor: "勇猛", defIgnoreFlat: "防御無視", resIgnoreFlat: "術耐性無視", penetration: "防御無視・術耐性無視",
  extraArts: "追加術", extraTrue: "追加確定", artsAmp: "術増幅",
  enemyVulnerable: "脆弱", enemyArtsWeak: "対術脆弱", enemyPhysicalWeak: "対物理脆弱",
  enemyElementalWeak: "対元素脆弱", enemyArtsElementalWeak: "対術・対元素脆弱",
  enemyArtsTaken: "術被ダメージ", enemyPhysicalTaken: "物理被ダメージ",
};

export function buffEffectName(b) {
  return effectNames[b.rules?.effect] ?? "攻撃力";
}

export function buffValueLabel(b, value, levels) {
  const pct = (n) => fmtPct(n, 2) + "%";
  const label = buffEffectName(b);
  if (b.rules?.effect?.startsWith("enemy")) return value ? label + "+" + pct(value - 1) : "未発動";
  switch (b.rules?.effect) {
    case "atkFlat": return label + "+" + trimNum(value);
    case "attackScale":
    case "damageScale":
    case "physicalScale":
    case "extraArts":
    case "extraTrue": return label + " " + pct(value);
    case "vigor":
    case "artsAmp": return label + "+" + pct(value);
    case "defIgnoreFlat": return "防御" + trimNum(value) + "無視";
    case "resIgnoreFlat": return "術耐性" + trimNum(value) + "無視";
    case "penetration": return "防御" + pct(value) + "・術耐性" + pct(buffSecondary(b, levels) * buffStackCount(b, levels)) + "無視";
    default: return "+" + (b.kind === "pct" ? pct(value) : trimNum(value));
  }
}

function countControl(b, field, label, limit, count) {
  const options = Array.from({ length: limit + 1 }, (_, i) =>
    `<option value="${i}"${i === count ? " selected" : ""}>${i} / ${limit}</option>`).join("");
  return `<label class="cond-count">${escapeHtml(label)}
    <select data-role="global-buff-level" data-buff-id="${escapeHtml(b.id)}" data-field="${field}">${options}</select></label>`;
}

export function buffExtraControls(b, levels, showToggle = false) {
  const rules = b.rules;
  let html = "";
  const check = (key, on, text) => `<label class="check-label cond-toggle-label">
    <input type="checkbox" data-role="global-buff-level" data-buff-id="${escapeHtml(b.id)}" data-field="${key}" ${on ? "checked" : ""}>
    ${escapeHtml(text)}</label>`;
  if (showToggle && b.toggle) html += check("toggleOn", levels.toggleOn, b.toggle.label);
  if (!rules) return html;
  if (rules.optionalScale) html += check("scaleOn", levels.scaleOn, "S" + b.source.scale.skillNum + "発動中");
  const limit = buffStackLimit(b, levels);
  if (limit) {
    const count = buffStackCount(b, levels);
    if (levels.linkedKills != null) {
      const idx = linkedOperatorFor(b)?.idx;
      const link = idx != null && !showToggle
        ? `<button type="button" class="source-ref" data-action="focus-kills" data-idx="${idx}">撃破数へ ↗</button>` : "";
      html += `<span class="special-hint">本人の撃破数を使用（${count}）${link}</span>`;
    } else html += countControl(b, "stacks", rules.stacks, limit, count);
  }
  const bonus = buffModuleBonus(b, levels);
  if (bonus) {
    const { label, limit } = rules.moduleBonus;
    if (b.id === "shu") html += check("baseOn", !levels.baseOff, "【歳】4名以上");
    html += limit === 1 ? check("bonusCount", levels.bonusCount, label + "（+" + fmtPct(bonus) + "%）")
      : countControl(b, "bonusCount", label, limit, levels.bonusCount ?? 0);
  }
  return html;
}

// 対象になれる行だけで受け手の状態を選択。対象外と条件不成立を区別する。
// 初回配置コストからの判定と手動指定を区別。自動に戻すと育成の変更に再び追従する。
export function renderWindEyeReceipt(op, row, on, attrs, title, effect = "") {
  const cost = deploymentCost(op, row);
  const manual = typeof row.receiving?.silverash_alter === "boolean";
  const name = escapeHtml(title);
  const mode = manual
    ? `<button type="button" class="eye-auto" data-action="reset-wind-eye" ${attrs}
        aria-label="${name}をコストで自動判定に戻す">自動に戻す</button>`
    : `<span class="eye-auto">自動</span>`;
  return `<div class="eye-receipt">
    <label class="receive-buff${on ? " is-on" : ""}">
      <input type="checkbox" data-role="receiving" ${attrs} data-buff-id="silverash_alter"
        data-field="receiving-silverash_alter" ${on ? "checked" : ""}>
      <span>${name}</span><small>コスト ${cost ?? "不明"}</small>${effect ? `<b>${escapeHtml(effect)}</b>` : ""}
    </label>${mode}</div>`;
}

export function renderReceiving(breakdown, opId, row, attrs, flightLinked = false) {
  const fields = breakdown.recipients
    .filter(({ b }) => !(flightLinked && b.id === "angelina_alter") &&
      !(opId === b.source.operatorId && ["silverash_alter", "halo_arts"].includes(b.id)))
    .map(({ b, on, value, levels }) => {
      const label = b.rules.recipient;
      if (b.id === "silverash_alter") {
        return renderWindEyeReceipt(findOperator(catalog, opId), row, on, attrs, label, buffValueLabel(b, value, levels));
      }
      return `<label class="receive-buff${on ? " is-on" : ""}">
        <input type="checkbox" data-role="receiving" ${attrs} data-buff-id="${escapeHtml(b.id)}"
         data-field="receiving-${escapeHtml(b.id)}" ${on ? "checked" : ""}>
        <span>${escapeHtml(label)}（${escapeHtml(b.name)}）</span>
        <b>${escapeHtml(buffValueLabel(b, value, levels))}</b></label>`;
    }).join("");
  return fields ? `<div class="receive-group"><span class="group-label">受ける全体バフの条件</span>${fields}</div>` : "";
}

// 潜在ラベル("潜在1"〜"潜在6")。0始まりのpotentialRankをそのままindexに使う。
function potentialOptionLabel(group) {
  return group.from === group.to ? `潜在${group.from + 1}` : `潜在${group.from + 1}-${group.to + 1}`;
}

// 行のATK潜在セレクト。値が変わる境目だけを
// 選択肢にする(`atkPotentialGroups`。バフカードの潜在セレクトと同じUX)。ATK潜在を
// 持たないオペレーターは境目が無い(選択肢が「潜在1-6」の1つだけ)ため、セレクト自体を
// 隠す(オーナー承認の仕様)。`entry`も渡し、`entry.special.mulMultiplier`
// (乗算系特殊強化の素質値テーブル)があればATK潜在境目と合成する(例: ファイヤーウォッチは
// 潜在1-3/潜在4/潜在5-6の3択になる)。
export function renderRowPotentialSelect(op, entry, row, idx) {
  const groups = atkPotentialGroups(op, entry, row, formation.globalBuffIds.includes("silverash_alter"));
  if (groups.length <= 1) return "";
  const opts = groups
    .map((g) => {
      const selected = row.potential >= g.from && row.potential <= g.to;
      return `<option value="${g.to}"${selected ? " selected" : ""}>${potentialOptionLabel(g)}</option>`;
    })
    .join("");
  return `<label>潜在
    <select data-role="row" data-field="potential" data-idx="${idx}">${opts}</select>
  </label>`;
}

// 鼓舞ソースの潜在セレクト(攻撃と素質の潜在をまとめて選ぶ)。
// 境目はATK潜在の変化点 ∪ 素質凸(自己%パーツの`pctPotentialBonus`)の解放境目
// (`inspirePotentialGroups`。詳細はengine.jsのコメント参照)。
export function renderInspirePotentialSelect(source, cfg) {
  const cost = formation.globalBuffIds.includes("silverash_alter") && findOperator(catalog, source.operatorId)?.costPotentialByRank;
  const groups = inspirePotentialGroups(source, cost);
  if (groups.length <= 1) return "";
  const opts = groups
    .map((g) => {
      const selected = cfg.potential >= g.from && cfg.potential <= g.to;
      return `<option value="${g.to}"${selected ? " selected" : ""}>${potentialOptionLabel(g)}</option>`;
    })
    .join("");
  return `<label>潜在
    <select data-role="inspire" data-source-id="${escapeHtml(source.id)}" data-field="potential">${opts}</select>
  </label>`;
}

// スキルLvラベル("1"〜"7" + "特化1"〜"特化3")。Lv1始まりのskillLevelをそのままindexに使う。
export function skillLevelOptionLabel(skillLevel) {
  return skillLevel <= 7 ? `SLv${skillLevel}` : `特化${skillLevel - 7}`;
}

// `source`(素質/スキルLv/スケール/固定基礎値/段階由来の動的値解決)を持つバフの
// 「値が変わる軸」だけをインラインの<select>で出す共通ヘルパー(dedupe済み。値が変わらない
// 軸は`b.source`側に無いので出ない)。conditionalのカード(renderConditionalSourceCard)と
// individualの育成設定カード(renderIndividualBuffLevelCard)の両方から使う。戻り値の
// select/checkboxは全て`data-role="global-buff-level" data-buff-id="..."`という共通の
// 書式なので、スコープ(conditional/individual)を問わず`onGlobalBuffLevelChange`が処理する。
// `b.toggle`(例: 前衛アーミヤの「スキル中は効果2倍」、ステインレスS1の「装置2台」)が
// あればチェックボックスも出す。
// `linkedOp`が渡されている(=このバフがFK行の育成設定にリンクしている)間は、
// 昇進/潜在/モジュール/スキルLvのセレクトを出さず「FK行（<name>）の設定を使用」の
// ヒントだけを出す(トグルは引き続きユーザー操作できるので出す)。
export function renderBuffAxisControls(b, levels, linkedOp) {
  const value = resolveConditionalValue(b, levels);
  const source = b.source;
  const talent = source.talent;
  const skill = source.skill;
  const scale = source.scale;
  const stage = source.stage;

  let controls = "";
  let hint = "";
  if (linkedOp) {
    const attrs = linkedOp.bardId ? `data-source-id="${escapeHtml(linkedOp.bardId)}"` : `data-idx="${linkedOp.idx}"`;
    hint = `<p class="special-hint">${linkedOp.kind}（${escapeHtml(linkedOp.name)}）の設定を使用
      <button type="button" class="source-ref" data-action="focus-source" ${attrs}>設定へ ↗</button></p>`;
  }
  if (talent && !linkedOp) {
    if (talent.eliteVaries) {
      const opts = [0, 1, 2]
        .map((e) => `<option value="${e}"${levels.elite === e ? " selected" : ""}>E${e}</option>`)
        .join("");
      controls += `<select data-role="global-buff-level" data-buff-id="${escapeHtml(b.id)}" data-field="elite">${opts}</select>`;
    }
    if (talent.potentialVaries) {
      // 値が変わる境目だけを選択肢にする(例: 潜在1-5/潜在6)。option値はグループ内の最大潜在。
      const opts = talentPotentialGroups(talent, b.rules)
        .map((g) => {
          const selected = levels.potential >= g.from && levels.potential <= g.to;
          return `<option value="${g.to}"${selected ? " selected" : ""}>${potentialOptionLabel(g)}</option>`;
        })
        .join("");
      controls += `<select data-role="global-buff-level" data-buff-id="${escapeHtml(b.id)}" data-field="potential">${opts}</select>`;
    }
    // モジュールは昇進2でしか装備できないので、E0/E1の間はモジュール欄を出さない。
    const minElite = talent.valuesByEliteAndPotential.findIndex((byPot) => (byPot[levels.potential] ?? 0) > 0);
    if (value <= 0 && minElite > levels.elite) {
      hint = `<p class="special-hint">「${escapeHtml(b.name)}」の素質は昇進${minElite}で解放</p>`;
    } else if (talent.modules.length && levels.elite >= 2) {
      const moduleOpts =
        `<option value=""${!levels.moduleId ? " selected" : ""}>なし</option>` +
        talent.modules
          .map((m) => `<option value="${escapeHtml(m.moduleId)}"${levels.moduleId === m.moduleId ? " selected" : ""}>${escapeHtml(m.typeName)}</option>`)
          .join("");
      controls += `<select data-role="global-buff-level" data-buff-id="${escapeHtml(b.id)}" data-field="moduleId">${moduleOpts}</select>`;
      if (levels.moduleId) {
        const lvOpts = [1, 2, 3]
          .map((lv) => `<option value="${lv}"${levels.moduleLevel === lv ? " selected" : ""}>Lv${lv}</option>`)
          .join("");
        controls += `<select data-role="global-buff-level" data-buff-id="${escapeHtml(b.id)}" data-field="moduleLevel">${lvOpts}</select>`;
      } else if (value <= 0 && minElite === -1) {
        // スズランのように、モジュール未装備だと値が0(=効果なし)のケースのヒント。
        const m = talent.modules[0];
        hint = `<p class="special-hint">「${escapeHtml(b.name)}」はモジュール${escapeHtml(m.typeName)}装備時のみ有効</p>`;
      }
    }
  }
  if (skill && !linkedOp) {
    const opts = skill.valuesByLevel
      .map((_, i) => {
        const lv = i + 1;
        return `<option value="${lv}"${levels.skillLevel === lv ? " selected" : ""}>${skillLevelOptionLabel(lv)}</option>`;
      })
      .join("");
    controls += `<select data-role="global-buff-level" data-buff-id="${escapeHtml(b.id)}" data-field="skillLevel">${opts}</select>`;
  }
  // talent/base_pctに掛け合わせるスキルLv別スケール。全レベルで値が同じ(varies=false。
  // 例: スワイヤーS1のtalent_scale)ならセレクトを出さない。
  if (scale && scale.varies && !linkedOp?.skillLinked) {
    const opts = scale.valuesByLevel
      .map((_, i) => {
        const lv = i + 1;
        return `<option value="${lv}"${levels.skillLevel === lv ? " selected" : ""}>${skillLevelOptionLabel(lv)}</option>`;
      })
      .join("");
    controls += `<select data-role="global-buff-level" data-buff-id="${escapeHtml(b.id)}" data-field="skillLevel">${opts}</select>`;
  }
  // スキルLvではなく離散段階(例: ナスティS3の装置アップグレード段階)。
  if (stage) {
    const opts = stage.values
      .map((_, i) => {
        const idx = i + 1;
        const label = stage.labels[i] ?? `${idx}`;
        return `<option value="${idx}"${levels.stageIndex === idx ? " selected" : ""}>${escapeHtml(label)}</option>`;
      })
      .join("");
    controls += `<select data-role="global-buff-level" data-buff-id="${escapeHtml(b.id)}" data-field="stageIndex">${opts}</select>`;
  }
  controls += buffExtraControls(b, levels);
  if (b.toggle) {
    controls += `<label class="check-label cond-toggle-label">
      <input type="checkbox" data-role="global-buff-level" data-buff-id="${escapeHtml(b.id)}" data-field="toggleOn" ${levels.toggleOn ? "checked" : ""}>
      ${escapeHtml(b.toggle.label)}
    </label>`;
  }

  hint += renderBuffTarget(buffRequirement(b.id));
  return { controls, hint, value };
}

// `source`を持つ条件付きバフ1件分のカード。OFFの間はトグルチップだけ、ONになると
// `renderBuffAxisControls`が返す軸コントロールを表示する。
export function renderConditionalSourceCard(b) {
  const onIds = formation.globalBuffIds || [];
  const on = onIds.includes(b.id);
  const targetLabel = b.rules?.effect?.startsWith("enemy") ? "" : b.scope.targetTags.join("/");
  const toggleChip = `<button type="button" class="chip" data-action="toggle-global-buff" data-buff-id="${escapeHtml(b.id)}" aria-pressed="${on}">${escapeHtml(b.name)} ${escapeHtml(targetLabel)}</button>`;
  if (!on) {
    return `<div class="cond-source-card">${toggleChip}</div>`;
  }

  const levels = buffLevels(b);
  const linkedOp = linkedOperatorFor(b);
  const { controls, hint, value } = renderBuffAxisControls(b, levels, linkedOp);
  const valueLabel = buffValueLabel(b, value, levels);

  return `<div class="cond-source-card cond-source-on" data-buff-id="${escapeHtml(b.id)}">
    <div class="cond-source-header">${toggleChip}<span class="cond-source-value">${valueLabel}</span></div>
    ${b.rules && b.note ? `<p class="field-hint">${escapeHtml(b.note)}</p>` : ""}
    ${b.id === "silverash_alter" ? `<p class="field-hint">初回配置コスト${WIND_EYE_COST}以下で自動ON。各オペレーターの素質・特性から変更できます。</p>` : ""}
    ${hint}
    <div class="cond-source-controls">${controls}</div>
  </div>`;
}

// `source`を持つ個別バフ1件分の「育成設定」カード。ON/OFFは行/鼓舞ソースのチップで選ぶので、
// トグルチップの代わりに名前をそのまま見出しにする。
function renderIndividualBuffLevelCard(b) {
  const levels = buffLevels(b);
  const linkedOp = linkedOperatorFor(b);
  const { controls, hint, value } = renderBuffAxisControls(b, levels, linkedOp);
  const valueLabel = buffValueLabel(b, value, levels);
  return `<div class="cond-source-card cond-source-on" data-buff-id="${escapeHtml(b.id)}">
    <div class="cond-source-header"><span class="cond-source-name">${escapeHtml(b.name)}</span><span class="cond-source-value">${valueLabel}</span></div>
    ${b.rules && b.note ? `<p class="field-hint">${escapeHtml(b.note)}</p>` : ""}
    ${hint}
    <div class="cond-source-controls">${controls}</div>
  </div>`;
}

/** 選んでいる個別バフ(`buffIds`)のうち、育成で値が変わるものの設定カード。チップのすぐ下に出す。
 *  設定はバフごとに1つで、同じバフを選んだ他の行にも効く。 */
export function renderIndividualBuffLevels(buffIds) {
  const selected = (catalog.buffers || []).filter((b) => b.scope.type === "individual" && b.source && (buffIds || []).includes(b.id));
  return selected.length ? `<div class="buff-levels">${selected.map(renderIndividualBuffLevelCard).join("")}</div>` : "";
}
