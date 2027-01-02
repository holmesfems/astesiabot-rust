import { strict as assert } from "node:assert";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { renderReview, reviewOperators, stageCandidates } from "./fkc_seed_review.mjs";

function empty() {
  return { operators: {}, combat: {}, skills: {} };
}
function fixture(id = "char_001_test") {
  const seed = empty();
  const skills = [{ skill_id: "skchr_test_1" }];
  seed.operators[id] = { id, skills, cn_only: true };
  seed.combat[id] = {
    id, name: "テスト", modules: [{ eq_id: "test_x" }],
    detail: { skills, branch_name: "術師", alter_of: "test_base" },
    talents: [{ candidates: [{ description: "離陸中の味方の攻撃力が上昇" }] }],
  };
  seed.skills.skchr_test_1 = { templates: ["我方干员获得鼓舞，造成额外伤害"], blackboard: { atk: 0.1 } };
  return seed;
}

test("本人に変更がなくても召喚物の攻撃力・固有スキルの更新を親に通知する", () => {
  const before = fixture();
  before.combat.char_001_test.detail.token_ids = ["token_test"];
  before.tokens = { token_test: { phases:[{max:{atk:823}}],skill_ids:["sktok_form"] } };
  before.skills.sktok_form = { blackboard:{"2.atk":0.8} };
  const reviewed = new Set(["char_001_test"]);
  for (const change of [
    s => { s.tokens.token_test.phases[0].max.atk++; },
    s => { s.skills.sktok_form.blackboard["2.atk"] = 0.9; },
    s => { delete s.tokens.token_test; },
  ]) {
    const after = structuredClone(before);
    change(after);
    const [r] = reviewOperators(before,after,reviewed);
    assert.deepEqual(r.changes,["召喚物・罠"]);
    assert.deepEqual(r.tokenIds,["token_test"]);
    assert.ok(r.checks.includes("召喚物・罠の攻撃主体とスキル連動"));
  }
});

test("新規IDは名称や説明文によらず検出し、同名の異格と職分変更を混同しない", () => {
  const seed = fixture();
  const patch = fixture("char_002_patch");
  patch.operators.char_002_patch.is_patch = true;
  Object.assign(seed.operators, patch.operators);
  Object.assign(seed.combat, patch.combat);
  const rows = reviewOperators(empty(), seed, new Set());
  assert.deepEqual(rows.map((x) => x.form), ["異格", "職分変更"]);
  assert.deepEqual(rows[0].changes, ["新規"]);
  assert.deepEqual(rows[0].skillIds, ["skchr_test_1"]);
  assert.deepEqual(rows[0].skillKeys, { skchr_test_1: ["atk"] });
  assert.deepEqual(rows[0].moduleIds, ["test_x"]);
  assert.ok(rows[0].checks.includes("全体・個別バフと対象条件"));
  assert.ok(rows[0].checks.includes("鼓舞の参照攻撃力"));
  assert.ok(rows[0].checks.includes("素質・特性の条件と重複"));
});

test("マージ済みの未確認IDは残り、確認後も日本版実装と所属変更を検知する", () => {
  const before = fixture();
  const after = fixture();
  const done = new Set(["char_001_test"]);
  after.combat.char_001_test.name = "翻訳の修正";
  assert.deepEqual(reviewOperators(before, after, new Set())[0].changes, ["未確認"]);
  assert.deepEqual(reviewOperators(before, after, done), []);
  after.operators.char_001_test.cn_only = false;
  after.combat.char_001_test.group_id = "rhodes";
  assert.deepEqual(reviewOperators(before, after, done)[0].changes, ["日本版実装", "所属・タグ"]);
  assert.deepEqual(reviewOperators(after, empty(), done)[0].changes, ["削除"]);
});

test("モジュール・素質・特性とスキル値だけの更新も検知", () => {
  const before = fixture();
  const after = fixture();
  const op = after.combat.char_001_test;
  op.modules.push({ eq_id: "test_y" });
  op.talents = [];
  op.detail.trait_candidates = [{}];
  after.skills.skchr_test_1.blackboard.atk = 0.2;
  assert.deepEqual(reviewOperators(before, after, new Set([op.id]))[0].changes, ["素質", "特性", "モジュール", "S1"]);
});

test("片方のSeedだけにあるID・欠落したスキルはレポートに残す", () => {
  const after = fixture();
  delete after.combat.char_001_test;
  after.skills = {};
  const body = renderReview(reviewOperators(after, after, new Set(["char_001_test"])));
  assert.match(body, /戦闘データなし/);
  assert.match(body, /S1のデータなし/);
  assert.match(body, /SEED_REVIEW.md/);
  assert.match(renderReview([]), /変更はありません/);
});

test("Markdownを壊す名前を無害化し、大きな差分では新規を優先", () => {
  const before = empty();
  for (let i = 0; i < 33; i++) {
    const row = fixture("char_" + i);
    for (const key of Object.keys(before)) Object.assign(before[key], row[key]);
  }
  const after = structuredClone(before);
  const extra = fixture("char_999_new");
  extra.combat.char_999_new.name = "|<test>\n@someone";
  for (const key of Object.keys(after)) Object.assign(after[key], extra[key]);
  after.skills.skchr_test_1.blackboard.atk = 1;
  const rows = reviewOperators(before, after, new Set(Object.keys(before.combat)));
  assert.equal(rows[0].id, "char_999_new");
  const body = renderReview(rows);
  assert.doesNotMatch(body, /@someone|<test>/);
  assert.match(body, /ほか 4名/);
  assert.match(body, /char_999_new/);
});

test("JP版モジュールの追加も拾い、素材の個数変更を除外する", () => {
  const before = fixture();
  const op = before.operators.char_001_test;
  op.modules = [{ eq_type: "X", cn_only: true, phase_costs: [[{ count: 3 }]] }];
  const after = structuredClone(before);
  after.operators.char_001_test.modules[0].phase_costs[0][0].count = 4;
  const known = new Set([op.id]);
  assert.deepEqual(reviewOperators(before, after, known), []);
  after.operators.char_001_test.modules[0].cn_only = false;
  assert.deepEqual(reviewOperators(before, after, known)[0].changes, ["モジュール"]);
});

function currentSeed() {
  const load = (key) => JSON.parse(readFileSync("data/seed/" + key + ".json", "utf8"));
  return { combat: load("operator_combat").operators, operators: load("operator_data").operators, skills: load("skill_data").id_to_item };
}

test("予願アンジェリーナとクロージャの新規実装時に共有バフを確認候補にする", () => {
  const data = currentSeed();
  const ids = ["char_1015_aglna2", "char_4228_closur"];
  const subset = empty();
  subset.skills = data.skills;
  for (const id of ids) {
    subset.operators[id] = data.operators[id];
    subset.combat[id] = data.combat[id];
  }
  const rows = reviewOperators(empty(), subset, new Set(ids));
  assert.deepEqual(rows.map((r) => r.id), ids);
  for (const r of rows) {
    assert.deepEqual(r.changes, ["新規"]);
    assert.ok(r.checks.includes("全体・個別バフと対象条件"), r.name);
    assert.equal(r.skillIds.length, 3);
  }
});

test("段別の候補をスキルごとに報告。敵の数や弾薬だけは複数段とみなさない", () => {
  const data = currentSeed();
  const skill = data.skills.skchr_orchd2_1;
  const seed = fixture();
  seed.skills.skchr_test_1 = skill;
  const [r] = reviewOperators(empty(),seed,new Set());
  assert.match(r.checks.join(" "), /S1 段別命中（複数倍率.*説明の倍率変更Lv4）/);
  assert.ok(stageCandidates({templates:["随后追加一次范围法术伤害"]}).includes("連撃・追撃"));
  assert.ok(stageCandidates({blackboard_by_level:[{atk_scale:1, extra_atk_scale:0.5}]}).includes("複数倍率"));
  assert.deepEqual(stageCandidates({templates:["同時に敵3体を攻撃し、弾薬を2発消費する"],blackboard:{atk_scale:2,cnt:3}}),[]);
  assert.deepEqual(stageCandidates(undefined),[]);
});

test("現行Seedで追跡リストの形式と差分抽出を検証", () => {
  const data = currentSeed();
  const done = readFileSync("data/fk_kill_calc/reviewed_operators.txt", "utf8").trim().split(/\s+/);
  assert.deepEqual(done, [...new Set(done)].sort());
  assert.ok(done.every((id) => /^char_\d+_\w+$/.test(id)));
  assert.ok(Object.keys(data.combat).length > 0);
  const rows = reviewOperators(data, data, new Set(done));
  // 既存の自動マージ条件を維持し、確認待ちIDの存在自体は失敗にしない。
  assert.ok(rows.every((r) => r.changes.length === 0 || r.changes.join() === "未確認"));
  const flagged = new Set(rows.map((r) => r.id));
  for (const id of Object.keys(data.combat)) if (!done.includes(id)) assert.ok(flagged.has(id), id);
});
