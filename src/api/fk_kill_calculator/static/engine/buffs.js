// フレームキル計算機 — バフの内訳・潜在の選択肢・FK行とのリンク・単体バフの競合判定。

import { BASIC_ATTACK, findEntry, findOperator, resolveTalentTableValue, talentTableRowFor } from "./entry.js";
import { effectiveElite, effectiveModuleId } from "./stats.js";
import { isSummon } from "./summons.js";
import { selectPassive } from "./passives.js";
import { buffTarget } from "./enemy.js";
import { addSharedEffect, buffBase, buffEligible, receivesBuff, sharedEffects } from "./buff_rules.js";

/**
 * バフ内訳を計算する。個別バフ(row.buffIds)も全体バフ(globalBuffIds)も
 * 本人除外と対象タグを確認し、適用できる効果だけを集計する。
 * @returns {{individualPct:number, individualFlat:number, conditionalPct:number,
 *            conditionalFlat:number, extraPct:number, extraFlat:number,
 *            appliedConditional:Array<{id:string,name:string,value:number,kind:string,bonusApplied:boolean}>,
 *            notAppliedConditional:Array<{id:string,name:string}>}}
 */
/** 条件付きバフの`targets`で「味方全員」を表す特別なタグ(Rust側`tags.rs::ALL_TAG`と同じ)。 */
export const ALL_TAG = "全員";

/**
 * `b.source`(素質由来 or スキルLv由来)を持つ条件付きバフの値を、選択中の軸
 * (`levels`。省略/未選択の軸は`source.defaults`にフォールバック)で解決する。
 * `b.source`が無い(固定`pct`/`flat`)バフはそのまま`b.value`を返す。
 * `b.toggle`(省略可)がONなら最後に`toggle.mult`を掛ける。
 * @param {object} b カタログの`Buffer`(dto.rs参照)。
 * @param {{elite?:number, potential?:number, moduleId?:(string|null), moduleLevel?:number,
 *           skillLevel?:number, toggleOn?:boolean}} levels
 */
// 潜在(0〜5=潜在1〜6)を「値が変わる境目」でまとめる汎用ヘルパー(素質ソース・行/鼓舞ソースのATK潜在・
// 鼓舞ソースの素質凸境目のどれにも使う)。
// `tables`は各要素が`table[p]`(潜在p=0〜5の値)を持つ配列(長さ6)の配列で、
// どれか1つでも値の組が変われば境目にする(例: 素質×モジュールの全テーブルで揃って
// 同じ潜在はまとめる。エイヤは潜在1-5/潜在6)。
// 戻り値: [{ from, to }](0-indexed、昇順)。
export function potentialGroups(tables) {
  const keyOf = (p) => tables.map((t) => t[p] ?? 0).join(",");
  const groups = [];
  for (let p = 0; p < 6; p++) {
    const last = groups[groups.length - 1];
    if (last && keyOf(last.to) === keyOf(p)) last.to = p;
    else groups.push({ from: p, to: p });
  }
  return groups;
}

// 素質ソース(talent)向けの全テーブル(昇進×潜在 + 各モジュールのLv×潜在)を集めて
// potentialGroupsに渡す。
export function talentPotentialGroups(talent, rules) {
  const tables = [talent, rules?.secondary, rules?.stackLimit].filter(Boolean).flatMap((talent) => [
    ...((talent && talent.valuesByEliteAndPotential) || []),
    ...((talent && talent.modules) || []).flatMap((m) => m.valuesByLevelAndPotential || []),
  ]);
  return potentialGroups(tables);
}

// 行/鼓舞ソースのATK潜在(単一テーブル)を「値が変わる境目」でグルーピングする。
// `op.atkPotentialByRank`が無い(簡易オブジェクト)場合は境目無し(潜在1-6の1グループ)扱い。
// `entry`/`row`を渡すと、`entry.special.mulMultiplier`(乗算系特殊強化の
// 素質値テーブル)がある場合にATK潜在テーブルと合成する(境目の和集合)。テーブルは行自身の
// 現在の昇進/実効モジュール(`effectiveElite`/`effectiveModuleId`)に対応する「潜在ごとの
// 値配列」を使う(`talentTableRowFor`。elite/moduleIdを変えれば選ぶ配列も変わるが、
// この関数自体はrenderの度に呼ばれるので都度追従する)。
// 例: ファイヤーウォッチはATK潜在境目(潜在1-3/4-6)と素質「暗殺者」の境目(潜在1-4/5-6)の
// 和で「潜在1-3/潜在4/潜在5-6」の3択になる。
export function atkPotentialGroups(op, entry, row, includeCost = false) {
  const tables = [];
  if (op && op.atkPotentialByRank) tables.push(op.atkPotentialByRank);
  if (includeCost && op?.costPotentialByRank) tables.push(op.costPotentialByRank);
  // ATK潜在が同じでも、選択中の素質の値や重複上限が変わる位置で分ける。
  for (const group of op?.passives ?? []) {
    const choices = [0, 1, 2, 3, 4, 5].map((potential) => selectPassive(group, op, { ...row, potential }));
    tables.push(choices.map((c) => c?.effects.length ? c.potential : 0));
  }
  const mulTable = entry && entry.special && entry.special.mulMultiplier;
  if (mulTable && row) {
    const elite = effectiveElite(op, row);
    const moduleId = effectiveModuleId(op, row);
    const rowVec = talentTableRowFor(mulTable, elite, moduleId, row.moduleLv);
    if (rowVec) tables.push(rowVec);
  }
  // 碁石盤も素質の値で結果が変わるので、増加率と貫通の境目を合成する(ウァンは潜在5で変わる)。
  const board = entry?.stoneBoard ?? entry?.childBoard;
  const inspire = op?.summons?.[0]?.inspireByPotential;
  if (inspire && row?.elite === 2) tables.push(inspire);
  if (board && row) {
    const elite = effectiveElite(op, row);
    const moduleId = effectiveModuleId(op, row);
    for (const talent of [board.damagePerStack, board.resPenPerStack]) {
      const rowVec = talentTableRowFor(talent, elite, moduleId, row.moduleLv);
      if (rowVec) tables.push(rowVec);
    }
  }
  if (!tables.length) return [{ from: 0, to: 5 }];
  return potentialGroups(tables);
}

// 鼓舞ソースの潜在セレクトの境目。ATK加算の変化点 ∪ 素質凸(pctPotentialBonus)が
// 解放される境目(`source.talentPotentialRank`。0始まり)。素質凸境目は「そのrank以上なら1、
// 未満なら0」という仮想テーブルとしてpotentialGroupsに一緒に渡すことで、ATK/素質凸どちらの
// 境目でも自然にグループが分かれる(例: 濁心スカジは潜在1-3/潜在4/潜在5-6)。
export function inspirePotentialGroups(source, costPotentialByRank) {
  const tables = [(source && source.atkPotentialByRank) || [0, 0, 0, 0, 0, 0]];
  if (costPotentialByRank) tables.push(costPotentialByRank);
  const rank = source && source.talentPotentialRank;
  if (rank != null) tables.push([0, 1, 2, 3, 4, 5].map((p) => (p >= rank ? 1 : 0)));
  return potentialGroups(tables);
}

export function resolveConditionalValue(b, levels = {}) {
  if (!b || !b.source) return b ? b.value : 0;
  const source = b.source;
  const defaults = source.defaults || {};
  let base;
  if (source.stage) {
    // 離散段階ソース(スキルLvではなく段階で値が変わる。例: ナスティS3)。
    const stageIndex = levels.stageIndex ?? defaults.stageIndex ?? 1;
    const idx = Math.min(Math.max(stageIndex, 1), source.stage.values.length) - 1;
    base = source.stage.values[idx] ?? 0;
  } else if (!source.talent && source.basePct == null && source.skill) {
    // 純粋なスキルソース(値そのもの。talent/base_pctが無ければscaleと組み合わせる余地も無い)。
    const skillLevel = levels.skillLevel ?? defaults.skillLevel ?? 1;
    const idx = Math.min(Math.max(skillLevel, 1), source.skill.valuesByLevel.length) - 1;
    base = source.skill.valuesByLevel[idx] ?? 0;
  } else {
    // talent または base_pct を主軸とし、scale(あれば)を掛け合わせる。
    let primary;
    if (source.talent) {
      const elite = levels.elite ?? defaults.elite ?? 2;
      const potential = levels.potential ?? defaults.potential ?? 5;
      const moduleId = levels.moduleId !== undefined ? levels.moduleId : (defaults.moduleId ?? null);
      const moduleLevel = levels.moduleLevel ?? defaults.moduleLevel ?? 3;
      // 特殊強化の乗算系(mulMultiplier)と共通。モジュールは昇進2でしか装備できないので、E0/E1では無視する。
      primary = resolveTalentTableValue(source.talent, { elite, potential, moduleId, moduleLevel });
    } else {
      primary = source.basePct ?? 0;
    }
    let scaleFactor = 1;
    if (source.scale && (!b.rules?.optionalScale || levels.scaleOn)) {
      const skillLevel = levels.skillLevel ?? defaults.skillLevel ?? 1;
      const idx = Math.min(Math.max(skillLevel, 1), source.scale.valuesByLevel.length) - 1;
      scaleFactor = source.scale.valuesByLevel[idx] ?? 1;
    }
    const v = buffBase(b, { ...defaults, ...levels }, primary);
    // スズランS3は脆弱の増加分だけを強化する。
    base = b.rules?.effect === "enemyVulnerable" && v > 0 ? 1 + (v - 1) * scaleFactor : v * scaleFactor;
  }
  if (b.toggle) {
    const toggleOn = levels.toggleOn ?? false;
    if (toggleOn) base *= b.toggle.mult;
  }
  return base;
}

export function computeBuffBreakdown(row, entry, catalog, globalBuffIds = [], globalBuffLevels = {}, enemy) {
  const buffers = (catalog && catalog.buffers) || [];
  const byId = new Map(buffers.map((b) => [b.id, b]));
  const entryTags = entry && entry.tags ? entry.tags : [];
  const shared = sharedEffects();
  const recipients = [];

  let individualPct = 0,
    individualFlat = 0;
  for (const id of new Set(row.buffIds || [])) {
    const b = byId.get(id);
    if (!b || b.scope.type !== "individual" || !buffEligible(b, row, entry)) continue;
    const value = b.source ? resolveConditionalValue(b, (globalBuffLevels && globalBuffLevels[id]) || {}) : b.value;
    if (addSharedEffect(shared, b, value, globalBuffLevels[id] ?? {})) continue;
    if (b.kind === "pct") individualPct += value;
    else individualFlat += value;
  }

  let conditionalPct = 0,
    conditionalFlat = 0;
  const appliedConditional = [];
  const notAppliedConditional = [];
  // exclusiveGroupが同じ条件付きバフは同時に効かないので、グループごとに最大値の1件だけ残す
  // (UIは片方をONにするともう片方をOFFにするが、共有URL等で両方ONの状態が来ても二重に乗せない)。
  const bestInGroup = new Map();
  for (const id of globalBuffIds) {
    const b = byId.get(id);
    if (!b || b.scope.type !== "conditional" || !b.exclusiveGroup) continue;
    if (enemy && buffTarget(id, enemy)?.active === false) continue;
    const cur = bestInGroup.get(b.exclusiveGroup);
    if (!cur || resolveConditionalValue(b, globalBuffLevels[id]) > resolveConditionalValue(cur, globalBuffLevels[cur.id])) {
      bestInGroup.set(b.exclusiveGroup, b);
    }
  }
  for (const id of new Set(globalBuffIds)) {
    const b = byId.get(id);
    if (!b || b.scope.type !== "conditional") continue;
    if (enemy && buffTarget(id, enemy)?.active === false) {
      notAppliedConditional.push({ id, name: b.name });
      continue;
    }
    if (b.exclusiveGroup && bestInGroup.get(b.exclusiveGroup) !== b) continue;
    const eligible = buffEligible(b, row, entry);
    const receiver = b.id === "silverash_alter" && catalog.operators ? findOperator(catalog, row.opId) : null;
    const receives = eligible && receivesBuff(b, row, entry, receiver);
    const levels = globalBuffLevels?.[id] ?? {};
    let baseValue = resolveConditionalValue(b, levels);
    if (b.id === "lemuen" && row.opId === b.source.operatorId && b.rules.secondary) {
      baseValue += resolveTalentTableValue(b.rules.secondary, { ...b.source.defaults, ...levels });
    }
    if (eligible && baseValue > 0 && b.rules?.recipient) recipients.push({ b, on: receives, value: baseValue, levels });
    if (!receives) {
      notAppliedConditional.push({ id, name: b.name });
      continue;
    }
    const bonusMatches = !!(b.bonus && b.bonus.targetTags.some((t) => entryTags.includes(t)));
    let value;
    if (bonusMatches) {
      value = b.bonus.mult != null ? baseValue * b.bonus.mult : b.bonus.value;
    } else {
      value = baseValue;
    }
    if (!addSharedEffect(shared, b, value, levels)) {
      if (b.kind === "pct") conditionalPct += value;
      else conditionalFlat += value;
    }
    appliedConditional.push({ id, name: b.name, value, kind: b.kind, bonusApplied: bonusMatches });
  }

  return {
    shared,
    recipients,
    individualPct,
    individualFlat,
    conditionalPct,
    conditionalFlat,
    extraPct: individualPct + conditionalPct,
    extraFlat: individualFlat + conditionalFlat,
    appliedConditional,
    notAppliedConditional,
  };
}

// 同じオペレーターでも別のスキルのLvは使わない。
export function matchesBuffSkill(buffer, row, catalog) {
  if (!row || row.opId !== buffer.source?.operatorId || row.entryIdx === BASIC_ATTACK) return false;
  const num = buffer.rules?.activeSkill ?? buffer.source.skill?.skillNum ?? buffer.source.scale?.skillNum;
  if (!num || !catalog) return true;
  const entry = findEntry(findOperator(catalog, row.opId), row.entryIdx);
  return num === "*" ? !!entry?.skill : entry?.skillNum === num;
}

/**
 * バフの発動元スキルを選択した行を優先する。素質の育成状況は他の行でも参照できる。
 * `effectiveBuffLevels`と、UIの「FK行（<name>）の設定を使用」表示の両方から使う
 * 共通ロジック(計算と表示を同じ判定基準に揃えるため)。
 */
export function findLinkedRow(buffer, state, catalog) {
  if (!buffer || !buffer.source) return null;
  const opId = buffer.source.operatorId;
  const rows = (state && state.rows) || [];
  if (buffer.source.skill || buffer.source.scale || buffer.rules?.activeSkill) {
    const match = rows.find((r) => matchesBuffSkill(buffer, r, catalog));
    if (match || !buffer.source.talent) return match ?? null;
  }
  return rows.find((r) => r.opId === opId) ?? null;
}

// 吟遊者は行なしで鼓舞欄から参加できる。スキル装着条件もここで照合する。
export function findLinkedBard(b, state, catalog) {
  if (!b.source?.talent) return null;
  const bard = catalog?.inspireSources?.find((s) => s.operatorId === b.source.operatorId);
  const cfg = bard && state?.inspire?.sources?.[bard.id];
  const num = b.rules?.activeSkill;
  if (!cfg?.on || (num && num !== "*" && cfg.skillNum !== num)) return null;
  return { bard, cfg };
}

/**
 * バフ1件分の軸選択(`resolveConditionalValue`の`levels`引数)を組み立てる。
 * 通常は`state.globalBuffLevels[buffer.id]`(未設定分は`source.defaults`)をそのまま使うが、
 * このバフの`source.operatorId`と同じオペレーターのFK行があれば、
 * 昇進(elite)/潜在(potential)/モジュール(moduleId・moduleLevel)/スキルLv(skillLevel)は
 * その行の設定を優先する(「行の育成状況＝バフの育成状況」という前提。例: ホルンの
 * 「軍事要塞」はホルン自身の昇進/潜在/モジュールで値が決まる)。トグル(`toggleOn`。
 * 例: 前衛アーミヤの「スキル中は効果2倍」)は行に対応する概念が無いためユーザー操作のまま
 * (`state.globalBuffLevels`から読む)。
 * `talent`/`skill`/`scale`のいずれも持たないソース(段階のみ。例: ナスティS3)は
 * リンクしても差し替わる軸が無いため対象外にする(UIの「FK行の設定を使用」表示も
 * 同じ判定を使うため、`renderBuffAxisControls`から呼ばれるui.js側のヘルパーも
 * この関数と同じ条件[`src.talent || src.skill || src.scale`]を使うこと)。
 * `computeBuffBreakdown`(行/鼓舞ソース双方)・`findSingleTargetConflicts`・`suggest`・
 * UIのバフカードなど、バフの値を解決する箇所は全てこの関数(または
 * `computeEffectiveGlobalBuffLevels`が返すmap)経由で軸選択を得ること。
 */
export function effectiveBuffLevels(buffer, state, catalog) {
  const d = (buffer.source && buffer.source.defaults) || {};
  const stored = (state && state.globalBuffLevels && state.globalBuffLevels[buffer.id]) || {};
  const base = {
    elite: d.elite ?? 2,
    potential: d.potential ?? 5,
    moduleId: d.moduleId ?? null,
    moduleLevel: d.moduleLevel ?? 3,
    skillLevel: d.skillLevel ?? 1,
    stageIndex: d.stageIndex ?? 1,
    toggleOn: false,
    ...stored,
  };
  const src = buffer.source;
  if (!src || !(src.talent || src.skill || src.scale)) return base;
  const row = findLinkedRow(buffer, state, catalog);
  if (!row) {
    // 攻撃行を持たず鼓舞欄だけにいる吟遊者も、同じ育成設定を使用する。
    const linked = findLinkedBard(buffer, state, catalog);
    if (!linked) return base;
    const { bard, cfg } = linked;
    return { ...base, elite: cfg.elite, potential: cfg.potential, moduleId: effectiveModuleId(bard, cfg), moduleLevel: cfg.moduleLv };
  }
  const op = findOperator(catalog, row.opId);
  return {
    ...base,
    elite: row.elite,
    potential: row.potential,
    moduleId: effectiveModuleId(op, row),
    moduleLevel: row.moduleLv,
    ...(["extraArts", "extraTrue"].includes(buffer.rules?.effect) ? { referenceRow: row } : {}),
    ...(buffer.id === "ulpianus" ? { linkedKills: row.passiveSettings?.["talent2:atkFlat"] ?? 0 } : {}),
    ...(buffer.rules?.optionalScale && stored.scaleOn == null ? { scaleOn: matchesBuffSkill(buffer, row, catalog) } : {}),
    skillLevel: matchesBuffSkill(buffer, row, catalog) ? row.skillLevel : base.skillLevel,
  };
}

/**
 * カタログの全バフに`effectiveBuffLevels`を適用したbuffId→軸選択のmap。
 * `computeTotal`/`findSingleTargetConflicts`/`suggest`/`computeInspireSource`に渡す
 * `globalBuffLevels`はこの解決済みmapを使う(呼び出し側がFK行リンクを個別に意識せず
 * 済むようにするための唯一の差し込み口。ui.jsの`buffLevelsState()`もこれをそのまま使う)。
 */
export function computeEffectiveGlobalBuffLevels(catalog, state) {
  const buffers = (catalog && catalog.buffers) || [];
  const out = {};
  for (const b of buffers) out[b.id] = effectiveBuffLevels(b, state, catalog);
  return out;
}

/**
 * 行のオペレーターが確定した瞬間(`opId`が今のidになった瞬間)、その
 * オペレーターを`source.operatorId`に持つ条件付きバフを一度だけ自動でONにする
 * (例: ホルンを行に追加すると「軍事要塞」がON。異格エクシア等の他のバフ付き
 * オペレーターでも同様に働く。意図的な汎用挙動)。既にONのidは変えない(冪等)。
 * 「一度だけ」という制約自体はこの関数の責務ではなく呼び出し側(ui.jsの
 * `onOperatorNameChange`。行のオペレーターを選び直した時だけ呼ぶ)が担う
 * ‐ ユーザーが手動でOFFにした後、行の他フィールドを変更してもこの関数は
 * 呼ばれないため、OFFのままになる。
 * @param {object} catalog
 * @param {string[]} globalBuffIds 現在ONの条件付きバフid一覧
 * @param {string} opId 今確定した行のオペレーターid
 * @returns {string[]} 新しいglobalBuffIds(既存の順序を保ち、該当分を末尾に追加する)
 */
export function autoEnableSourcedBuffs(catalog, globalBuffIds, opId) {
  const buffers = (catalog && catalog.buffers) || [];
  const set = new Set(globalBuffIds || []);
  for (const b of buffers) {
    if (b.scope.type !== "conditional" || !b.source || b.source.operatorId !== opId ||
        b.source.skill || b.rules?.activeSkill || b.rules?.manual) continue;
    set.add(b.id);
  }
  return Array.from(set);
}

// ズィマーS2など、スキル由来の全体バフはその技を選んだときだけ自動ON。
// 手動選択分は行を消しても残し、自動分は最後の発動元がなくなったら解除する。
export function syncSkillBuffs(catalog, state, chosenRow, chosenSourceId) {
  const enabled = new Set(state.globalBuffIds);
  const auto = new Set(state.autoSkillBuffIds);
  for (const b of catalog.buffers) {
    if (b.scope.type !== "conditional" || b.rules?.manual) continue;
    const linked = findLinkedBard(b, state, catalog);
    const skill = b.source?.skill || b.rules?.activeSkill;
    if (!skill && !linked && !auto.has(b.id)) continue;
    if (!enabled.has(b.id) && ((skill && matchesBuffSkill(b, chosenRow, catalog)) ||
        (linked && linked.bard.id === chosenSourceId))) {
      if (b.exclusiveGroup) for (const other of catalog.buffers) {
        if (other.exclusiveGroup !== b.exclusiveGroup) continue;
        enabled.delete(other.id);
        auto.delete(other.id);
      }
      auto.add(b.id);
      enabled.add(b.id);
    } else if (auto.has(b.id) && !linked && !state.rows.some((r) =>
      skill ? matchesBuffSkill(b, r, catalog) : r.opId === b.source.operatorId)) {
      auto.delete(b.id);
      enabled.delete(b.id);
    }
  }
  return { globalBuffIds: [...enabled], autoSkillBuffIds: [...auto].filter((id) => enabled.has(id)) };
}

// 両方OFFのペアからは、自動バフも発動させない。旧URLでは enabled が省略されている。
function bothAttacksOff(row) {
  return row.slashMode === "only" && row.slashDisabled === true && !isSummon(row);
}

// Solo は行の ON/OFF を一時的に覆う。本人と付与斬撃の内訳はSolo中も維持する。
export function activeRows(rows) {
  const solo = rows.find(r => r.solo === true);
  if (solo?.soloPart === "group") {
    const child = rows[rows.indexOf(solo)+1];
    if (!isSummon(child) && solo.slashMode !== "only" && solo.slashMode !== "add") return [solo];
    return [solo, ...(isSummon(child) ? [child] : [])].filter(r => r.enabled !== false && !bothAttacksOff(r));
  }
  if (solo?.soloPart === "own" || solo?.soloPart === "slash") return [solo];
  if (solo?.soloWithOwner && isSummon(solo)) {
    const owner = rows[rows.indexOf(solo)-1];
    if (owner?.slashMode === "only" && !bothAttacksOff(owner)) return [owner,solo];
  }
  if (solo) return bothAttacksOff(solo) ? [] : [solo];
  // 編成札の一括OFFは、本人・召喚物・追撃のスイッチを変えない。
  const enabled = (r,i) => r.enabled !== false && !bothAttacksOff(r) &&
    !(isSummon(r) ? rows[i-1] : r)?.groupMuted;
  return rows.every(enabled) ? rows : rows.filter(enabled);
}

// 有効な攻撃とバフの受け取り先は一致しない。設置者の攻撃力を参照する罠等は、
// 本人OFF・子Soloでも本人の側で受け取る。直接攻撃する召喚物は独立した対象。
export function buffRecipients(catalog,rows,active = activeRows(rows)) {
  const recipients = new Set(active);
  rows.forEach((row,i) => {
    if (!isSummon(row) || !recipients.has(row)) return;
    const unit = findOperator(catalog,row.opId);
    if (!unit || rows[i-1]?.opId !== unit.ownerId) return;
    if (findEntry(unit,row.entryIdx)?.referenceOwner) {
      recipients.delete(row);
      recipients.add(rows[i-1]);
    } else if (unit.inspireByPotential && row.elite === 2 && row.inspireOn !== false
        && (!row.inspireSourceId || row.inspireSourceId === unit.ownerId)) {
      recipients.add(rows[i-1]);
    }
  });
  return rows.filter(row => recipients.has(row));
}

// 保存する設定は書き換えず、発動元のいない自動バフだけを計算から外す。
// 手動で指定した編成外のバフと鼓舞は残す。
export function activeFormation(catalog, state) {
  const rows = activeRows(state.rows);
  if (rows === state.rows) return state;
  const formation = { ...state, rows };
  return { ...formation, ...syncSkillBuffs(catalog,formation) };
}

/**
 * `single_target`(単体対象)バフが許容数を超えて選ばれているかを検出する。
 * UIが⚠警告を出すためのデータ(「本当に両方に乗るのか？」の注意喚起。計算自体は
 * 単純合算のままで、警告を出すだけに留める)。鼓舞ソース(`inspireSourceStates`。
 * ON中のソースの`buffIds`のみを数える。OFF中は効果自体が無いため対象外)側の選択も
 * 行と同じ名前空間で数える(例: エクシアを行とソース両方で選ぶと両方に⚠が出る)。
 * 許容数は通常1だが、`b.source.maxTargetsByModule`(例: エクシア。モジュールX Lv2以上
 * 装備時は2名まで許容)が現在の`globalBuffLevels`選択で条件を満たす間は`count`に緩和する。
 * @returns {Set<string>} 許容数を超えて選ばれているバフidの集合
 */
export function findSingleTargetConflicts(catalog, rows, inspireSourceStates = {}, globalBuffLevels = {}) {
  const buffers = (catalog && catalog.buffers) || [];
  const singleBuffs = buffers.filter((b) => b.singleTarget);
  const limitFor = (b) => {
    const mt = b.source && b.source.maxTargetsByModule;
    if (!mt) return 1;
    const defaults = (b.source && b.source.defaults) || {};
    const levels = (globalBuffLevels && globalBuffLevels[b.id]) || {};
    const moduleId = levels.moduleId !== undefined ? levels.moduleId : (defaults.moduleId ?? null);
    const moduleLevel = levels.moduleLevel ?? defaults.moduleLevel ?? 3;
    return moduleId === mt.moduleId && moduleLevel >= mt.minLevel ? mt.count : 1;
  };
  const limitById = new Map(singleBuffs.map((b) => [b.id, limitFor(b)]));
  const countById = new Map();
  const count = (ids) => {
    for (const id of ids || []) {
      if (!limitById.has(id)) continue;
      countById.set(id, (countById.get(id) || 0) + 1);
    }
  };
  for (const row of rows) count(row.buffIds);
  for (const cfg of Object.values(inspireSourceStates || {})) {
    if (!cfg || !cfg.on) continue;
    count(cfg.buffIds);
  }
  const conflicts = new Set();
  for (const [id, n] of countById) if (n > (limitById.get(id) ?? 1)) conflicts.add(id);
  return conflicts;
}
