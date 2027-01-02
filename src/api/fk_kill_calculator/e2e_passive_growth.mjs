// 素質の設定と育成欄は同じ行を両方向から変更する。実カタログと通常・試作の両画面で確認。
import { openBaseForm } from "./e2e_base.mjs";
import assert from "node:assert/strict";
import { findOperator, makeDefaultRow, passiveGrowth, selectPassive } from "./static/engine.js";

export function verifyPassiveGrowth(catalog) {
  const growth = (id, key) => {
    const op = findOperator(catalog, "char_" + id);
    return passiveGrowth(op,makeDefaultRow(op),key);
  };
  assert.deepEqual(growth("2027_wang","talent2"), {
    potentialRanks:[4], modules:[{ id:"uniequip_002_wang", typeName:"X", levels:[2,3] }],
  });
  assert.deepEqual(growth("2027_wang","talent1"), {potentialRanks:[2], modules:[]});
  assert.deepEqual(growth("2027_wang","trait").potentialRanks,[]);
  assert.deepEqual(growth("1015_aglna2","talent2"),{potentialRanks:[4],modules:[]});
  assert.deepEqual(growth("4145_ulpia","talent2").modules.map(m => m.typeName), ["Y"]);

  const signature = c => c && JSON.stringify([c.name,c.description,c.effects]);
  let operators = 0, count = 0;
  for (const op of catalog.operators) {
    const row = makeDefaultRow(op);
    let found = false;
    for (const g of op.passives) {
      const {potentialRanks,modules} = passiveGrowth(op,row,g.id);
      if (!selectPassive(g,op,row)) continue;
      if (potentialRanks.length || modules.length) { count++; found = true; }
      const change = patch => signature(selectPassive(g,op,{...row,...patch}));
      for (let i = 1; i <= 5; i++) {
        assert.equal(potentialRanks.includes(i), change({potential:i-1}) !== change({potential:i}), op.id + g.id);
      }
      for (const {id} of op.modules) {
        const levels = modules.find(m => m.id === id)?.levels ?? [];
        let prev = change({moduleId:null});
        for (let lv = 1; lv <= 3; lv++) {
          const next = change({moduleId:id,moduleLv:lv});
          assert.equal(levels.includes(lv),prev !== next,op.id + g.id + id);
          prev = next;
        }
      }
    }
    if (found) operators++;
  }
  console.log("PASS 素質・特性の育成変更", operators, "人", count, "枠");
}

export async function runPassiveGrowthScenario(browser,baseUrl) {
  for (const [skill, key, label, value] of [
    ["ブレイズ S3", "talent2", "待機ボーナス", "攻撃力+6%"],
    ["ウィーディ S3", "talent2", "蓄水砲配置バフ", "攻撃力+20%"],
    ["ファイヤーウォッチ S2", "talent1", "遠距離特効", "攻撃倍率 155%"],
  ]) {
    const mobile = await browser.newPage({viewport:{width:390,height:844}});
    mobile.setDefaultTimeout(8000);
    try {
      await mobile.goto(baseUrl + "/FrameKillCalculator?quick=1");
      await mobile.fill("#empty-panel input",skill);
      await mobile.click(".quick-list button");
      await mobile.click("[data-section=traits]");
      const card = mobile.locator(`.passive-group:has([data-fly="passive-${key}"])`);
      const toggle = card.locator("[data-field=specialOn]");
      assert.equal(await mobile.locator("[data-field=specialOn]").count(),1,skill);
      assert.ok((await card.innerText()).includes(label));
      assert.ok((await card.innerText()).includes(value));
      assert.doesNotMatch(await card.innerText(),/説明のみ/);
      const damage = async () => Number((await mobile.innerText(".op-tile .tile-value")).replaceAll(",",""));
      const before = await damage();
      await toggle.uncheck();
      assert.ok(await damage() < before, skill);
      await toggle.check();
      assert.equal(await damage(),before);
      if (skill === "ブレイズ S3") {
        await card.locator(".trait-name").click();
        const module = mobile.locator(".flyout:popover-open [data-growth=module]");
        await module.selectOption("uniequip_002_huang:2");
        assert.match(await card.innerText(),/攻撃力\+4%/);
        await module.selectOption("");
        assert.equal(await toggle.count(),0);
        assert.match(await card.innerText(),/モジュールX Lv2以上/);
      }
    } finally {
      await mobile.close();
    }
  }
  const page = await browser.newPage({viewport:{width:570,height:714}});
  page.setDefaultTimeout(7000);
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  const lab = baseUrl + "/FrameKillCalculator/static/lab/full.html";
  const pop = page.locator(".flyout:popover-open");
  const potential = pop.locator("[data-growth=potential]");
  const mod = pop.locator("[data-growth=module]");
  const rowField = name => page.locator('.row-expanded [data-role=row][data-field="' + name + '"]');
  const section = id => page.locator(".detail-nav [data-section=" + id + "]").click();
  const open = key => page.locator('[data-fly="' + key + '"]').click();
  const close = async () => { await page.keyboard.press("Escape"); await pop.waitFor({state:"hidden"}); };
  const damage = async () => Number((await page.locator(".verdict-diff b").first().innerText()).replaceAll(",",""));
  try {
    await page.goto(lab+"?example=wang");
    await potential.waitFor();
    assert.equal(await damage(),11122);
    assert.match(await pop.innerText(),/潜在5で変化[\s\S]*X Lv2・3で変化/);
    await potential.focus();
    const y = (await potential.boundingBox()).y;
    await potential.selectOption("3");
    assert.equal(await damage(),10302);
    assert.match(await page.innerText(".operator-field .field-summary"),/潜在4/);
    assert.equal(await potential.evaluate(el => document.activeElement === el),true);
    assert.match(await pop.locator(".passive-stones").innerText(),/\+13%[\s\S]*術耐性12無視/);
    await mod.selectOption("uniequip_002_wang:2");
    assert.equal(await damage(),9600);
    assert.match(await page.innerText(".operator-field .field-summary"),/X Lv2/);
    await mod.selectOption("");
    assert.equal(await damage(),7942);
    assert.match(await page.innerText(".operator-field .field-summary"),/モジュールなし/);
    assert.ok(Math.abs((await potential.boundingBox()).y-y)<1, "説明の長さが変わっても選択位置を維持");
    await page.waitForFunction(() => {
      const row = JSON.parse(localStorage.getItem("fkc-state-v1-example-wang"))?.rows[0];
      return row?.potential === 3 && row.moduleId === null;
    });
    assert.equal(await page.evaluate(() => localStorage.getItem("fkc-preview-growth-v1-char_2027_wang")),null);
    await page.reload();
    await potential.waitFor();
    assert.deepEqual([await potential.inputValue(),await mod.inputValue(),await damage()],["3","",7942]);
    await close();
    await page.click(".summon-source");
    assert.equal(await rowField("potential").inputValue(),"3");
    assert.equal(await rowField("moduleId").inputValue(),"");
    await rowField("potential").selectOption("5");
    await rowField("moduleId").selectOption("uniequip_002_wang");
    await rowField("moduleLv").selectOption("3");
    assert.equal(await damage(),11122);
    await rowField("level").fill("59");
    await close();
    await page.click(".summon-member .op-tile");
    await section("traits");
    assert.match(await page.locator(".stone-talent").textContent(),/\+12%/);
    await open("passive-talent2");
    assert.equal(await mod.inputValue(),"uniequip_002_wang:3");
    assert.equal(await potential.inputValue(),"5");
    assert.match(await pop.innerText(),/Lv60で装備可能/);
    assert.match(await pop.locator(".passive-stones").innerText(),/\+12%/);
    await close();

    await page.goto(lab+"?quick=1");
    await page.fill("#empty-panel input","予願アンジェリーナ S3");
    await page.click(".quick-list button");
    await section("traits");
    await open("passive-talent2");
    assert.equal(await mod.count(),0);
    await pop.locator("form input").fill("17");
    await potential.selectOption("3");
    assert.match(await page.innerText(".brief"),/第二素質 攻撃力 \+13%/);
    assert.equal(await pop.locator("form input").inputValue(),"17");
    await close();
    await page.fill("[data-field=opName]","ウルピアヌス S3");
    await page.click(".quick-list button");
    await section("traits");
    await open("passive-talent2");
    assert.match(await pop.innerText(),/Y Lv2・3で変化/);
    await mod.selectOption("uniequip_002_ulpia:3");
    assert.equal(await rowField("moduleId").inputValue(),"uniequip_002_ulpia");

    await close();
    await page.fill("[data-field=opName]","ケルシー");
    await page.locator(".quick-list").getByRole("button",{name:"ケルシー 素質2",exact:true}).click();
    const summary = page.locator(".attack-summary");
    await section("traits");
    await open("passive-talent2");
    await mod.selectOption("uniequip_002_kalts:3");
    await potential.selectOption("5");
    assert.match(await summary.innerText(),/1 Hit\s*確定ダメージ\s*固定 1,700/);
    assert.doesNotMatch(await summary.innerText(),/特化|術|攻撃倍率/);
    await potential.selectOption("0");
    assert.match(await summary.innerText(),/固定 1,500/);
    await mod.selectOption("uniequip_002_kalts:2");
    assert.match(await summary.innerText(),/固定 1,200/);
    await close();
    await open("auto");
    assert.equal(await pop.locator("[data-field=skillLevel], [data-field=dmgType], [data-field=selfPct]").count(),0);
    await pop.locator("[data-field=multiplier]").fill("150");
    assert.match(await summary.innerText(),/補正倍率 150%/);

    await openBaseForm(page, baseUrl + "/FrameKillCalculator");
    await page.click("#add-row-btn");
    await rowField("opName").fill("ウァン");
    await rowField("opName").press("Tab");
    await rowField("entryIdx").selectOption({label:"S3 天下劫 【FK】"});
    const details = page.locator('details[data-passive-group="talent2"]');
    await details.locator("summary").click();
    await details.locator("[data-growth=potential]").selectOption("3");
    assert.equal(await rowField("potential").inputValue(),"3");
    await details.locator("[data-growth=module]").selectOption("uniequip_002_wang:2");
    assert.equal(await rowField("moduleLv").inputValue(),"2");
    assert.equal(await details.locator("[data-growth=potential]").isVisible(),true);
    assert.deepEqual(errors,[]);
    console.log("PASS 素質の潜在・モジュールと碁石、未解放、保存・連動");
  } finally { await page.close(); }
}
