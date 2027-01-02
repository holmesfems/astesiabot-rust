// regen_seeds 実行後、コミット前の作業ツリーと更新前の Seed を比較する。
// AI への引き継ぎと確認方法は data/fk_kill_calc/SEED_REVIEW.md を参照。
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual as same, parseArgs } from "node:util";

const REVIEWED = "data/fk_kill_calc/reviewed_operators.txt";
const DOC = "data/fk_kill_calc/SEED_REVIEW.md";
const git = (...args) => execFileSync("git", args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
const unique = (items) => [...new Set(items)];

function seed(read) {
  const json = (file) => JSON.parse(read("data/seed/" + file + ".json"));
  const {operators:combat,tokens} = json("operator_combat");
  return {
    combat, tokens,
    operators: json("operator_data").operators,
    skills: json("skill_data").id_to_item,
  };
}

export function reviewWorkingTree(base = "HEAD") {
  const commit = git("rev-parse", "--verify", "--end-of-options", base + "^{commit}").trim();
  const before = seed((path) => git("show", commit + ":" + path));
  const after = seed((path) => readFileSync(path, "utf8"));
  const reviewed = new Set(readFileSync(REVIEWED, "utf8").split(/\s+/).filter(Boolean));
  return reviewOperators(before, after, reviewed);
}

function snapshot({ operators, combat, skills, tokens }, id) {
  const op = operators[id];
  const c = combat[id];
  if (!op && !c) return null;
  const detail = c?.detail ?? {};
  const skillIds = (op?.skills ?? detail.skills ?? []).map((s) => s.skill_id);
  const problems = [];
  if (!op) problems.push("育成データなし");
  if (!c) problems.push("戦闘データなし");
  if (detail.cn_only != null && op?.cn_only != null && op.cn_only !== detail.cn_only) problems.push("実装地域が不一致");
  if (op && c && !same(skillIds, detail.skills?.map((s) => s.skill_id))) problems.push("スキルID不一致");
  const skillData = skillIds.map((key, i) => {
    const item = skills[key];
    if (!item) problems.push("S" + (i + 1) + "のデータなし");
    return item;
  });
  return {
    id, name: c?.name || op?.name || id, branch: detail.branch_name ?? "",
    cnOnly: op?.cn_only ?? detail.cn_only,
    form: op?.is_patch ? "職分変更" : detail.alter_of ? "異格" : "",
    skillIds, skillData, problems,
    // 本人のデータが変わらず、子の成長曲線や上位形態の数値だけが変わることもある。
    summons: (detail.token_ids ?? []).map(key => {
      const unit = tokens?.[key];
      return [key,unit,unique(unit?.skill_ids ?? []).map(s => skills[s])];
    }),
    moduleIds: (c?.modules ?? []).map((m) => m.eq_id),
    modules: [c?.modules, op?.modules?.map((m) => [m.eq_type, m.cn_only])],
    talents: c?.talents,
    traits: [detail.trait_description, detail.trait_candidates],
    stats: [c?.phases, c?.atk_base, c?.atk_potential_by_rank, c?.atk_trust_max, c?.skill_unlock_phase,
      detail.damage_type, detail.skills, detail.token_ids, detail.sub_profession_id],
    tags: [c?.nation_id, c?.team_id, c?.group_id, c?.profession, c?.position, op?.stars],
  };
}

// 1体が複数の段を受けるかは説明と数値キーを突き合わせて判断する。
// 例：剛連射の倍率は解放前からある。キーの存在だけで有効化しない。
export function stageCandidates(skill) {
  if (!skill) return [];
  const keys = new Set([skill.blackboard, ...(skill.blackboard_by_level ?? [])]
    .flatMap(board => Object.keys(board ?? {})));
  const scales = [...keys].filter(k => /atk_scale|damage_scale|hitwall_scale|last_atk_bonus/.test(k));
  const texts = (skill.templates ?? []).map(t => t.replace(/<[^>]*>/g, ""));
  const desc = [...texts,skill.description].join(" ");
  const reasons = [];
  if (scales.length >= 2) reasons.push("複数倍率");
  if (/最[終後]の?一?撃|最後に|往復|戻る途中|着地し|剛連射|最後一[撃擊]|最后一[击次]|返回途中|随后|之后自身/.test(desc)) reasons.push("連撃・追撃");
  if (/(物理.{0,6}(術|法术)|(術|法术).{0,6}物理)(ダメージ|伤害)/.test(desc)) reasons.push("複数属性");
  if (/追加で[^。\n]{0,54}(ダメージ|攻撃)|额外[^。\n]{0,48}(伤害|攻击)|追加元素|extra_ep_damage|atk_scale_ep/.test(desc)
      || scales.some(k => /extra_ep_damage|atk_scale_ep/.test(k))) reasons.push("条件付き追加");
  if (!reasons.length) return [];
  const changed = (skill.levels ?? []).flatMap((level,i,levels) =>
    i && levels[i-1].template !== level.template ? [i+1] : []);
  const scaleChange = changed.filter(lv => {
    const get = n => texts[skill.levels[n-1].template] ?? "";
    return scales.some(k => get(lv).includes("{" + k) !== get(lv-1).includes("{" + k));
  });
  if (scaleChange.length) reasons.push("説明の倍率変更Lv" + scaleChange.join("/"));
  else if (changed.length) reasons.push("説明変更Lv" + changed.join("/"));
  return reasons;
}

// 説明文は確認の優先順位にだけ使う。未検出の場合も新規 ID は必ず確認対象。
function inspect(op) {
  const checks = [...op.problems];
  if (op.summons.length) checks.push("召喚物・罠の攻撃主体とスキル連動");
  const parts = [op.talents, op.traits, op.modules, ...op.skillData.map((s) => [s?.templates, s?.description, s?.blackboard])];
  const text = JSON.stringify(parts);
  if (/味方|友軍|編成|所属|陣営|オペレーター全員|友方|我方|编入|干员|阵营|鼓舞|術増幅|充盈|離陸|起飞|升空/.test(text)) checks.push("全体・個別バフと対象条件");
  if (/鼓舞|inspire/.test(text)) checks.push("鼓舞の参照攻撃力");
  if (/攻撃力|攻击力|ダメージ|伤害|atk|damage|ignore|penetrate|def_penetrate|magic_resist/.test(JSON.stringify(parts.slice(0, 3)))) {
    checks.push("素質・特性の条件と重複");
  }
  if (/無視|无视|防御|耐性|穿透|法术抗性|脆弱|增伤|ignore|penetrate/.test(text)) checks.push("防御・術耐性・与被ダメージ");
  if (/召喚|召唤|援軍|援军|連続|追加|多段|额外|连续|回復|治疗|確定|真实|元素|attack_times|times_attack/.test(text)) {
    checks.push("通常攻撃・スキルの倍率、別ヒットと種別");
  }
  for (const [i,skill] of op.skillData.entries()) {
    const reasons = stageCandidates(skill);
    if (reasons.length) checks.push("S" + (i+1) + " 段別命中（" + reasons.join("・") + "）");
  }
  return checks;
}

function differences(prev, next) {
  if (!next) return ["削除"];
  if (!prev) return ["新規"];
  const changes = [];
  if (prev.cnOnly && next.cnOnly === false) changes.push("日本版実装");
  else if (prev.cnOnly !== next.cnOnly) changes.push("実装地域変更");
  if (prev.form !== next.form) changes.push("形態");
  if (!same(prev.stats, next.stats)) changes.push("攻撃・職分");
  if (!same(prev.tags, next.tags)) changes.push("所属・タグ");
  if (!same(prev.talents, next.talents)) changes.push("素質");
  if (!same(prev.traits, next.traits)) changes.push("特性");
  if (!same(prev.summons, next.summons)) changes.push("召喚物・罠");
  if (!same(prev.modules, next.modules)) changes.push("モジュール");
  if (!same(prev.skillIds, next.skillIds)) changes.push("スキル構成");
  else next.skillData.forEach((s, i) => {
    if (!same(s, prev.skillData[i])) changes.push("S" + (i + 1));
  });
  return changes;
}

export function reviewOperators(before, after, reviewed) {
  const ids = (s) => [...Object.keys(s.operators), ...Object.keys(s.combat)];
  const report = [];
  for (const id of unique([...ids(before), ...ids(after)]).sort()) {
    const prev = snapshot(before, id);
    const next = snapshot(after, id);
    const changes = differences(prev, next);
    if (next && prev && !reviewed.has(id)) changes.unshift("未確認");
    if (!changes.length && !next?.problems.length) continue;
    const { name, branch, form, cnOnly, skillIds, moduleIds } = next ?? prev;
    const checks = next ? inspect(next) : ["参照切れと旧URL"];
    const skillKeys = Object.fromEntries((next ?? prev).skillData.map((s, i) =>
      [skillIds[i], Object.keys(s?.blackboard ?? {}).sort()]));
    const tokenIds = (next ?? prev).summons.map(([key]) => key);
    report.push({ id, name, branch, form, cnOnly, changes, skillIds, skillKeys, moduleIds, tokenIds, checks });
  }
  // 既存の更新件数が多いときも新規・未確認を先頭に出す。
  const priority = (r) => ["新規", "未確認", "日本版実装"].includes(r.changes[0]) ? 0 : 1;
  return report.sort((a, b) => priority(a) - priority(b));
}

// 外部の名前で PR の表やリンクを壊さず、メンション等も発生させない。
const clean = (s) => String(s).replace(/[\r\n|`@<>\[\]\\]/g, " ").slice(0, 90);
export function renderReview(report) {
  const lines = ["## 星詠みの作戦室（FrameKillCalculator）", ""];
  if (!report.length) return [...lines, "新規・未確認のオペレーターと戦闘データの変更はありません。"].join("\n");
  const { GITHUB_REPOSITORY: repo, GITHUB_SHA: sha, GITHUB_SERVER_URL: host } = process.env;
  const link = repo && sha && host ? host + "/" + repo + "/blob/" + sha + "/" + DOC : DOC;
  lines.push("**要確認 " + report.length + "名**　[確認手順とAIへの依頼例](" + link + ")",
    "", "通常攻撃・各スキルの段別命中、素質・特性のON/OFF、全体バフの対象／対象外、異格シルバーアッシュS2の斬撃を確認してください。候補は説明文と数値キーによる目安です。",
    "", "| 対象 | 検知 | 確認候補 |", "|---|---|---|");
  for (const r of report.slice(0, 30)) {
    const who = [clean(r.name), "`" + clean(r.id) + "`", clean(r.branch), r.form, r.cnOnly ? "大陸版" : ""].filter(Boolean).join(" ");
    lines.push("| " + who + " | " + (r.changes.join("・") || "データ不整合") + " | " + (r.checks.join("、") || "自動収録の確認") + " |");
  }
  if (report.length > 30) lines.push("", "ほか " + (report.length - 30) + "名。全件は下記コマンドで確認できます。");
  const base = /^[0-9a-f]{40}$/i.test(sha ?? "") ? sha : "<更新前のSHA>";
  lines.push("", "更新後の作業ツリーで `node .github/scripts/fkc_seed_review.mjs --base " + base + " --json` を実行すると、更新前のコミットと比較できます。");
  return lines.join("\n");
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { values } = parseArgs({ options: { base: { type: "string" }, json: { type: "boolean" } } });
  const report = reviewWorkingTree(values.base);
  console.log(values.json ? JSON.stringify(report, null, 2) : renderReview(report));
}
