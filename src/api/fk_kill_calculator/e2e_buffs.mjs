// Rustが生成した実カタログを、画面と同じ経路で検証する。e2e.mjs から起動。
// 説明文の翻訳や並び順に依存しないようIDで選び、目標値はゲームデータの代表例から独立に指定。
import { strict as assert } from "node:assert";
import {
  attackEntries, autoEnableSourcedBuffs, BASIC_ATTACK, compactBuffSettings,
  computeEffectiveGlobalBuffLevels, computeInspireSource, computeTotal, defaultInspireSourceCfg,
  deploymentCost, dropStaleRows, findEntry, findOperator, makeDefaultRow, resolveConditionalValue, setPassiveCount, syncSkillBuffs,
} from "./static/engine.js";

export function verifySharedBuffs(catalog) {
  const enemy = { hp: 12000, def: 1000, res: 0, defPct: 0, defFlat: 0, resFlat: 0, vulnPct: 0 };
  const row = (code, num, label) => {
    const op = findOperator(catalog, "char_" + code);
    assert.ok(op, code);
    const i = num ? attackEntries(op).findIndex((e) => e.skillNum === num && (!label || e.variantLabel === label)) : BASIC_ATTACK;
    if (num) assert.ok(i >= 0, code + " S" + num);
    return makeDefaultRow(op, i);
  };
  const calc = (rows, globalBuffIds = [], globalBuffLevels = {}, sources = {}, target = enemy) => {
    const state = { rows, globalBuffIds, globalBuffLevels, inspire: { sources } };
    return computeTotal(catalog, rows, target, globalBuffIds, sources, computeEffectiveGlobalBuffLevels(catalog, state)).results;
  };
  const set = (r, id, n) => setPassiveCount(findOperator(catalog, r.opId), r, id, n);
  const eq = (actual, expected, label) => assert.ok(Math.abs(actual - expected) < 1e-6,
    label + " " + actual + " ≠ " + expected);
  const opIds = (r) => autoEnableSourcedBuffs(catalog, [], r.opId);
  const amiya = row("002_amiya");
  const ash = row("456_ash");
  const closure = row("4228_closur");
  const angelina = row("1015_aglna2");
  const contrail = row("4165_ctrail");
  const formation = [closure, angelina, contrail, amiya, ash];
  const buffs = [...opIds(closure), ...opIds(angelina)];
  assert.ok(buffs.includes("closure") && buffs.includes("angelina_alter"));
  closure.moduleId = null;
  const ground = calc(formation, buffs);
  for (const i of [0, 1, 3]) eq(ground[i].attack, ground[i].atk * 1.04, "ロドス所属・本人を含む");
  for (const i of [2, 4]) eq(ground[i].attack, ground[i].atk, "対象外");
  closure.moduleId = "uniequip_002_closur";
  closure.moduleLv = 3;
  angelina.receiving = { angelina_alter: true };
  set(contrail, "talent1:attackScale", 1);
  const air = calc(formation, buffs, {}, {}, { ...enemy, weight: 4 });
  eq(air[0].attack, air[0].atk * 1.08, "クロージャの素質を本人に重ねない");
  const attack = 869 * (1 + 0.08 + 0.18);
  eq(air[1].rowDamage, (attack - 1000) + attack * 0.45, "軽量・ロドス・離陸で最低保証を超える");
  eq(air[2].attack, air[2].atk * 1.18, "コントレイル離陸");
  eq(air[2].passive.attackScale, 1.12, "本人の攻撃倍率と連動");
  eq(air[3].attack, air[3].atk * 1.08, "ロドスのみ");
  eq(air[4].attack, air[4].atk, "Ashは対象外");
  const low = calc([{ ...closure, elite: 1 }, { ...angelina, elite: 1 }, amiya], buffs);
  eq(low[2].attack, low[2].atk, "素質未解放");
  assert.equal(air[4].breakdown.recipients.length, 0);

  // 以前の保存データや手入力に本人対象外のIDが残っていても、本人の効果は常に1回。
  for (const [code, num, id] of [["103_angel", null, "exusiai"], ["171_bldsk", "2", "plasma"],
    ["225_haak", "3", "durian"], ["4015_spuria", "2", "sprria_s2"]]) {
    const self = row(code, num);
    const stale = { ...self, buffIds: [id], slashMode: "add" };
    const clean = dropStaleRows({ rows: [stale], enemy, buffRevision: 1 }, catalog).state.rows[0];
    assert.deepEqual(clean.buffIds, [], id);
    const [original, before, after] = calc([{ ...self, slashMode: "add" }, stale, clean]);
    eq(before.rowDamage, original.rowDamage, id + "の自己強化は重複せず消えない");
    eq(after.rowDamage, original.rowDamage, id + "を復元しても同じ");
  }
  const [sniper, caster] = calc([ash, amiya].map((r) => ({ ...r, buffIds: ["sprria_s2"] })));
  eq(sniper.attack, sniper.atk * 1.3, "スプリアS2は味方狙撃に適用");
  eq(caster.attack, caster.atk, "スプリアS2は術師に適用しない");

  const siege = { ...row("112_siege"), moduleId: "uniequip_002_siege" };
  const zima = row("115_headbr");
  const [leader, member] = calc([siege, zima], ["siege"]);
  eq(leader.attack, leader.atk * 1.18, "シージX本人分");
  eq(member.attack, member.atk * 1.1, "シージX味方分");
  const [student, other] = calc([zima, amiya], ["zima_alter", "rosa"], { rosa: { bonusCount: 2 } });
  eq(student.attack, student.atk * (1 + 0.18 * 2 + 0.14 + 2 * 0.15), "学生自治団");
  eq(other.attack, other.atk * 1.18, "自治団以外");
  const ulpianus = row("4145_ulpia");
  set(ulpianus, "talent2:atkFlat", 5);
  const [own, abyssal] = calc([ulpianus, row("263_skadi")], ["ulpianus"]);
  eq(own.passive.atkFlat, 38 * 5, "本人の撃破数");
  eq(abyssal.passive.atkFlat, 38 * 0.6 * 5, "他のアビサル");
  const [uika, nyamu] = calc([row("4184_dolris"), row("4185_amoris")], ["uika", "saki"], { saki: { stacks: 3 } });
  eq(nyamu.passive.defIgnorePct, 0.15, "音符・防御無視");
  eq(nyamu.passive.resIgnorePct, 0.075, "音符・術耐性無視");
  eq(nyamu.parts.at(-1).rowDamage, uika.attack * 0.3, "三角初華の攻撃力を参照");
  const mlynar = row("4064_mlynar", "3", "通常攻撃");
  set(mlynar, "trait:wait", 40);
  const extra = row("4064_mlynar", "3", "追加確定ダメージ");
  const [source, ally, single] = calc([mlynar, row("1014_nearl2"), extra], ["mlynar_s3"]);
  eq(ally.parts.at(-1).rowDamage, source.attack * 0.12, "他のカジミエーシュへの追撃");
  assert.equal(single.parts.length, 1, "追撃だけの行は二重計上しない");
  const [lemuen, laterano] = calc([{ ...row("4193_lemuen"), moduleId: "uniequip_003_lemuen" }, row("332_archet")], ["lemuen"]);
  eq(lemuen.damageFactor, 1.35, "指名手配・本人");
  eq(laterano.damageFactor, 1.25, "指名手配・他のラテラーノ");
  const [base] = calc([{ ...amiya, slashMode: "add" }]);
  const [weak] = calc([{ ...amiya, slashMode: "add", receiving: { yukari_s2: true } }],
    ["pramanix", "shamare", "suzuran_weak", "reed_alter", "hibiscus_alter", "halo_arts", "yukari_s2", "w", "aphris"],
    { suzuran_weak: { scaleOn: true } }, {}, { ...enemy, vulnPct: 0.4 });
  eq(weak.ownDamage, base.ownDamage * 1.5 * 1.4 * 1.3, "脆弱・対術脆弱・術増幅の各最大値");
  eq(weak.slashDamage, base.slashDamage * 1.5 * 1.27, "斬撃は敵側の脆弱と物理被ダメージのみ");
  const surtr = { ...row("350_surtr"), moduleId: "uniequip_003_surtr" };
  const [blocking, otherArts] = calc([surtr, amiya], ["surtr_weak"]);
  eq(blocking.damageFactor, 1.1, "術戦士Yの特性を本人に二重適用しない");
  eq(otherArts.damageFactor, 1.1, "術戦士Yの特性を共有");
  eq(calc([{ ...surtr, moduleId: null }, amiya], ["surtr_weak"])[1].damageFactor, 1, "術戦士Y未装備");
  const gavial = { ...row("1026_gvial2"), moduleId: "uniequip_003_gvial2" };
  const [weakPhys] = calc([{ ...gavial, slashMode: "only", moduleLv: 2 }], ["gavial_alter_weak"]);
  eq(weakPhys.slashes[0].damageFactor, 1.05, "百錬ガヴィルYの対物理脆弱が付与斬撃に反映");
  const [slash] = calc([{ ...nyamu.row, slashMode: "add" }], ["uika", "saki"], { saki: { stacks: 12 } });
  eq(slash.slashDamage, calc([{ ...nyamu.row, slashMode: "only" }])[0].slashDamage, "斬撃は貫通や追撃を継承しない");

  const bards = {};
  const amounts = [];
  for (const s of catalog.inspireSources) {
    const cfg = { ...defaultInspireSourceCfg(s), on: true };
    bards[s.id] = cfg;
    const x = computeInspireSource(s, cfg, catalog);
    amounts.push(x.amount);
    const moduleId = s.modules.find((m) => m.typeName === "X")?.id;
    if (!moduleId) continue;
    const without = computeInspireSource(s, { ...cfg, moduleId, parts: { module_x_two_ops: false } }, catalog);
    const withTwo = computeInspireSource(s, { ...cfg, moduleId, parts: { module_x_two_ops: true } }, catalog);
    eq(withTwo.attack - without.attack, withTwo.atk * 0.08, s.name + "のモジュールX");
  }
  eq(calc([amiya], [], {}, bards)[0].inspireApplied.amount, Math.max(...amounts), "鼓舞は最大値1つ");
  const receivers = [
    { ...amiya, inspireSourceId: "skadi2", slashMode: "add" },
    { ...amiya, inspireSourceId: "sora", slashMode: "add" },
    { ...amiya, inspireOn: false, inspireSourceId: "sora" },
    { ...amiya, inspireSourceId: "gone" },
    { ...row("1012_skadi2"), inspireSourceId: "skadi2" },
  ];
  const saved = compactBuffSettings({ rows: receivers, globalBuffIds: [], inspire: { sources: bards } }, catalog);
  const loaded = dropStaleRows(JSON.parse(JSON.stringify(saved)), catalog).state;
  assert.deepEqual(loaded.rows.map(r => r.inspireSourceId), ["skadi2", "sora", "sora", undefined, undefined]);
  const [skadi, sora, off, best, self] = calc(loaded.rows, [], {}, loaded.inspire.sources);
  for (const [target, id] of [[skadi, "skadi2"], [sora, "sora"]]) {
    const source = catalog.inspireSources.find(s => s.id === id);
    eq(target.attack - off.attack, computeInspireSource(source, bards[id], catalog).amount, id + "だけの鼓舞");
    eq(target.slashes[0].refAtk, target.attack, "付与斬撃に同じ鼓舞が1回だけ乗る");
  }
  assert.equal(off.inspireApplied, null);
  eq(best.inspireApplied.amount, Math.max(...amounts), "廃止された鼓舞は自動に戻す");
  assert.notEqual(self.inspireApplied.sourceId, "skadi2");

  const eye = ["silverash_alter"];
  const cost20 = { ...row("1048_orchd2", "1"), potential: 0 };
  const cost19 = { ...cost20, potential: 1 };
  const op = findOperator(catalog, cost20.opId);
  assert.equal(deploymentCost(op, cost20), 20);
  assert.equal(deploymentCost(op, cost19), 19);
  const forceOn = { ...cost20, receiving: { silverash_alter: true } };
  const forceOff = { ...cost19, receiving: { silverash_alter: false } };
  const checkEye = (result, pct) => eq(result.breakdown.conditionalPct, pct, "風雪の眼の攻撃力");
  const targets = [cost20, cost19, forceOn, forceOff, row("2027_wang")];
  for (const [i, result] of calc(targets, eye).entries()) checkEye(result, [0, .1, .1, 0, .1][i]);
  checkEye(calc([cost19], eye, { silverash_alter: { moduleLevel: 2 } })[0], .07);
  checkEye(calc([cost19], eye, { silverash_alter: { moduleLevel: 1 } })[0], 0);
  const owner = { ...row("1045_svash2"), moduleId: "uniequip_002_svash2", moduleLv: 3, receiving: { silverash_alter: false } };
  for (const result of calc([owner, cost19], eye)) checkEye(result, .1);
  for (const result of calc([{ ...owner, moduleId: null }, cost19], eye)) checkEye(result, 0);
  const bard = catalog.inspireSources.find(s => s.id === "sora");
  checkEye(computeInspireSource(bard, bards.sora, catalog, eye), .1);
  checkEye(computeInspireSource(bard, { ...bards.sora, receiving: forceOff.receiving }, catalog, eye), 0);

  const fromBard = { rows: [], inspire: { sources: { heidi: bards.heidi } } };
  Object.assign(fromBard, syncSkillBuffs(catalog, fromBard, null, "heidi"));
  assert.deepEqual(fromBard.globalBuffIds, ["heidi_s1"]);
  fromBard.inspire.sources.heidi.on = false;
  assert.deepEqual(syncSkillBuffs(catalog, fromBard, null, "heidi").globalBuffIds, []);

  const swire = row("308_swire", "1");
  const auto = { rows: [swire], globalBuffIds: ["swire"] };
  Object.assign(auto, syncSkillBuffs(catalog, auto, swire));
  assert.deepEqual(auto.globalBuffIds, ["swire_s1"]);
  auto.rows = [row("308_swire", "2")];
  Object.assign(auto, syncSkillBuffs(catalog, auto, auto.rows[0]));
  assert.deepEqual(auto.globalBuffIds, ["swire_s2"]);
  auto.rows = [];
  assert.deepEqual(syncSkillBuffs(catalog, auto).globalBuffIds, []);
  const { state } = dropStaleRows({ rows: [
    { ...zima, buffIds: ["swire_s1"] }, siege, { ...angelina, passiveSettings: { "talent2:atkPct": 1 } },
    { ...closure, passiveSettings: { "talent2:atkPct": 0 } },
  ], enemy, globalBuffLevels: { closure: { moduleLevel: 1 } } }, catalog);
  assert.ok(!state.globalBuffIds.includes("closure"), "明示OFF");
  assert.ok(state.globalBuffIds.includes("angelina_alter"));
  assert.ok(state.globalBuffIds.includes("swire_s1"));
  assert.deepEqual(state.rows[0].buffIds, []);
  assert.equal(state.rows[0].receiving.swire_s1, true);
  assert.equal(state.rows[1].receiving.swire_s1, false);
  state.globalBuffIds = [];
  const compact = compactBuffSettings(state, catalog);
  assert.deepEqual(Object.keys(compact.globalBuffLevels), ["closure"]);
  const restored = dropStaleRows(JSON.parse(JSON.stringify(compact)), catalog).state;
  assert.deepEqual(restored.globalBuffLevels, state.globalBuffLevels);
  assert.deepEqual(restored.globalBuffIds, [], "再読み込みでOFFを戻さない");

  // すべてのバフでRustとJSの初期値が一致し、対象が1人以上いること。
  const entries = catalog.operators.flatMap((op) => [findEntry(op, BASIC_ATTACK), ...attackEntries(op)]);
  for (const b of catalog.buffers) {
    eq(resolveConditionalValue(b), b.value, b.id + "既定値");
    const tags = b.scope.targetTags ?? b.rules?.recipientTags;
    for (const tag of tags ?? []) {
      assert.ok(tag === "全員" || entries.some((e) => e.tags.includes(tag)), b.id + " " + tag);
    }
  }
}
