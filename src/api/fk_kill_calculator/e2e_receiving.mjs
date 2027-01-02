// 配置ごとに異なる鼓舞と「風雪の眼」を、同じ編成で設定・保存・共有する。
import { leadWithAngelina } from "./e2e_base.mjs";
import assert from "node:assert/strict";

export async function runReceivingScenario(browser, baseUrl) {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  page.setDefaultTimeout(6000);
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  const loc = key => page.locator(key);
  const back = loc('[data-action="back-from-inspire"]');
  const choice = loc('[data-field="inspireSourceId"]');
  const receive = loc('[data-field="inspireOn"]');
  const bard = id => loc(`.inspire-only .effect-toggle[data-source-id="${id}"]`);
  const members = loc(".op-tile:not(.summon-member .op-tile)");
  const damages = () => loc(":is(.roster-member:not(.excluded),.unit-line:not(.asleep)) .op-tile .tile-value").allTextContents();
  const pop = loc(".flyout:popover-open");
  const eye = loc(".passive-panel .eye-receipt");
  const member = async (i, section) => {
    if (await members.nth(i).getAttribute("aria-pressed") !== "true") await members.nth(i).click();
    const nav = loc(`.detail-nav [data-section="${section}"]`);
    if (await nav.getAttribute("aria-expanded") !== "true") await nav.click();
  };
  const potential = async rank => {
    await loc('[data-fly="growth"]').click();
    await pop.locator('[data-field="potential"]').selectOption(String(rank - 1));
    await page.keyboard.press("Escape");
  };
  try {
    await page.goto(baseUrl + "/FrameKillCalculator?example=roster");
    await leadWithAngelina(page);
    await member(1, "buffs");
    const base = await damages();
    await loc('[data-field="inspire-list"]').click();
    await bard("skadi2").click();
    const one = await damages();
    await bard("sora").click();
    const both = await damages();
    assert.notEqual(both[1], one[1]);
    await back.click();
    assert.equal(await choice.inputValue(), "");
    assert.match(await loc(".inspire-source-link").innerText(), /ソラ S2/);
    assert.deepEqual(await choice.locator("option").evaluateAll(opts => opts.map(o => o.value)), ["", "skadi2", "sora"]);
    if (await page.evaluate(() => CSS.supports("(appearance:base-select) and selector(::picker(select))"))) {
      await choice.tap();
      await choice.locator('option[value="skadi2"]').tap();
    } else await choice.selectOption("skadi2");
    const fixed = [both[0], one[1], both[2]];
    assert.deepEqual(await damages(), fixed, "ウァンだけ小さい方の鼓舞を選択");
    await receive.uncheck();
    assert.equal((await damages())[1], base[1]);
    assert.equal(await choice.inputValue(), "skadi2");
    await receive.check();
    await loc('[data-field="inspire-list"]').click();
    await bard("skadi2").click();
    assert.equal((await damages())[1], base[1], "指定した発生元がOFFの間は別の人から受けない");
    assert.match(await loc("#inspire-current").innerText(), /濁心スカジ.*OFF/);
    await choice.selectOption("");
    assert.deepEqual(await damages(), both);
    await bard("skadi2").click();
    await page.setViewportSize({ width: 320, height: 844 });
    const top = () => bard("skadi2").evaluate(button => button.closest(".buff-choice").offsetTop);
    const before = await top();
    await bard("cetsyr").click();
    await choice.selectOption("cetsyr");
    assert.match(await loc("#inspire-current").innerText(), /シヴィライト・エテルナ/);
    assert.ok(await page.evaluate(() => document.body.scrollWidth <= document.body.clientWidth));
    assert.equal(await top(), before, "長い名前と長押し案内でカードが移動しない");
    await bard("cetsyr").click();
    await choice.selectOption("skadi2");
    await page.setViewportSize({ width: 390, height: 844 });
    await back.click();
    await member(0, "buffs");
    await choice.selectOption("sora");
    assert.deepEqual(await damages(), fixed);

    await loc("#buff-tile").click();
    await loc("#buff-search").fill("風雪");
    await loc(".effect-toggle[data-buff-id=silverash_alter]").click();
    await loc("[data-fly=global-silverash_alter]").click();
    const first = pop.locator('.eye-receipt input[data-idx="0"]');
    const all = await damages();
    assert.ok(await first.isChecked());
    await first.uncheck();
    const changed = await damages();
    assert.notEqual(changed[0], all[0]);
    assert.deepEqual(changed.slice(1), all.slice(1));
    await pop.locator('[data-action="reset-wind-eye"]').click();
    assert.deepEqual(await damages(), all);
    await page.keyboard.press("Escape");
    await member(2, "traits");
    await potential(1);
    assert.match(await eye.innerText(), /コスト 20/);
    assert.ok(!await eye.locator("input").isChecked());
    await potential(3);
    assert.match(await eye.innerText(), /コスト 19/);
    assert.ok(await eye.locator("input").isChecked());
    await eye.locator("input").uncheck();
    await potential(6);
    assert.ok(!await eye.locator("input").isChecked(), "潜在変更後も手動指定を優先");
    assert.ok(await page.evaluate(() => document.body.scrollWidth <= document.body.clientWidth));

    const expected = await damages();
    await page.evaluate(() => {
      Object.defineProperty(navigator,"clipboard",{value:{writeText:async url=>{ window.copied = url; }}});
    });
    await page.click("#share-url-btn");
    await page.waitForFunction(()=>window.copied);
    const url = await page.evaluate(()=>window.copied);
    await page.waitForFunction(() => JSON.parse(localStorage.getItem("fkc-state-v1-sample-roster-2"))
      ?.rows[3]?.receiving?.silverash_alter === false);
    await page.reload();
    await members.first().waitFor();
    assert.deepEqual(await damages(), expected);
    await page.evaluate(() => localStorage.removeItem("fkc-state-v1-sample-roster-2"));
    await page.goto("about:blank");
    await page.goto(url);
    await members.first().waitFor();
    assert.deepEqual(await damages(), expected, "保存情報のない状態で共有URLを復元");
    for (const [i, id] of [[0, "sora"], [1, "skadi2"], [2, ""]]) {
      await member(i, "buffs");
      assert.equal(await choice.inputValue(), id);
    }
    await member(2, "traits");
    assert.ok(!await eye.locator("input").isChecked());
    await eye.locator('[data-action="reset-wind-eye"]').click();
    assert.ok(await eye.locator("input").isChecked());
    assert.deepEqual(errors, []);
    console.log("PASS  鼓舞を各人で指定・自動復帰、風雪の眼のコスト連動と手動指定、保存・共有");
  } finally { await page.close(); }
}
