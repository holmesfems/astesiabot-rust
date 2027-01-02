// 試作の編成比較と、ダメージに応じたバフの表示。各シナリオで保存先を分離する。
import { leadWithAngelina } from "./e2e_base.mjs";
import assert from "node:assert/strict";

const sample = "/FrameKillCalculator?example=roster";

export async function runComparisonScenario(browser,baseUrl) {
  const page = await browser.newPage({viewport:{width:1130,height:820}});
  page.setDefaultTimeout(6000);
  const errors = [];
  page.on("pageerror",err => errors.push(err.message));
  const loc = key => page.locator(key);
  const byRow = (i,field) => loc(`[data-field="${field}"]`).nth(i);
  const enable = i => byRow(i,"enabled").click();
  const solo = i => byRow(i,"solo").click();
  const flags = () => loc("[data-field=enabled]").evaluateAll(nodes => nodes.map(n => n.getAttribute("aria-pressed")==="true"));
  const total = () => loc("#verdict-numbers b").first().innerText();
  const ratio = () => loc(".bar-track .bar-seg").count();
  const placement = () => loc("#deck-tiles > div").evaluateAll(nodes => nodes.map(n => {
    const r = n.getBoundingClientRect();
    return [r.x,r.y,r.width,r.height];
  }));
  const buffs = () => loc("#buff-tile .tile-value").innerText();
  const select = i => loc(".op-tile").nth(i).click();
  try {
    await page.goto(baseUrl+sample);
    await loc(".op-tile").nth(3).waitFor();
    await leadWithAngelina(page);
    const original = await total();
    const slots = await placement();
    assert.deepEqual(await flags(),[true,false,true,true]);
    await enable(3);
    const partial = await total();
    assert.notEqual(partial,original);
    await solo(2);
    assert.deepEqual(await flags(),[false,false,true,false]);
    assert.equal(await total(),await loc(".op-tile .tile-value").nth(2).innerText());
    assert.equal(await ratio(),1);
    assert.doesNotMatch(await loc("#enemy-plate").innerText(),/反重力/);
    assert.equal(await buffs(),"0件");
    await page.click('.detail-nav [data-section="math"]');
    assert.equal(await loc(".op-tile[aria-pressed=true] .tile-name").innerText(),"碁石");
    assert.equal(await loc(".row-stats b").last().innerText(),await total());
    assert.match(await loc(".row-formula").innerText(),/スタック/);
    assert.doesNotMatch(await loc(".row-effects").innerText(),/予願アンジェリーナ/);
    // OFF だった行も一時的に Solo にでき、Solo を移したり外したりしても元の指定を保つ。
    await solo(3);
    assert.deepEqual(await flags(),[false,false,false,true]);
    assert.equal(await total(),await loc(".op-tile .tile-value").nth(3).innerText());
    await solo(3);
    assert.equal(await total(),partial);
    assert.deepEqual(await flags(),[true,false,true,false]);
    assert.equal(await buffs(),"1件");
    assert.deepEqual(await placement(),slots);
    await solo(2);
    await page.reload();
    await loc(".op-tile").nth(3).waitFor();
    assert.equal(await loc(".op-tile[aria-pressed=true] .tile-name").innerText(),"碁石");
    assert.deepEqual(await flags(),[false,false,true,false]);
    await page.click(".roster-actions [data-action=dup-row]");
    assert.equal(await loc("[data-field=solo][aria-pressed=true]").count(),1);
    assert.deepEqual(await flags(),[false,false,true,false,false,false]);
    await loc(".op-tile").nth(3).click();
    await page.click(".roster-remove");
    await loc(".op-tile").nth(2).press("Alt+ArrowLeft");
    assert.deepEqual(await flags(),[false,true,false,false]);
    await loc(".op-tile").first().press("Alt+ArrowRight");
    await page.click(".roster-remove");
    assert.deepEqual(await flags(),[true,false]);
    await page.getByRole("button",{name:"元に戻す",exact:true}).last().click();
    assert.deepEqual(await flags(),[false,false,true,false]);
    await solo(2);
    assert.equal(await total(),partial);
    await enable(0);
    await enable(2);
    assert.equal(await total(),"0");
    assert.equal(await ratio(),0);
    assert.equal(await loc('[data-fly="tips"]').count(),0);
    await enable(0);
    await enable(2);
    await enable(3);
    assert.equal(await total(),original);
    // 除外中の発動元の自動バフを、手動で指定し直すことができる。
    await solo(2);
    await page.click("#buff-tile");
    const flight = loc('.effect-toggle[data-buff-id="angelina_alter"]');
    assert.equal(await flight.getAttribute("aria-pressed"),"false");
    assert.equal(await flight.isVisible(),false);
    await page.fill("#buff-search","離陸");
    await flight.click();
    await page.fill("#buff-search","");
    assert.equal(await flight.isVisible(),true);
    assert.match(await flight.innerText(),/変化なし/);
    assert.equal(await buffs(),"1件");
    await solo(2);
    await solo(3);
    assert.equal(await buffs(),"1件");
    await solo(3);
    // 自動反重力の切り替え前後で、縦にずれて次のボタンを誤操作しない。
    for (const width of [320,390,600,870,1150]) {
      await page.setViewportSize({width,height:830});
      await select(0);
      const y = (await loc(".roster-member").first().boundingBox()).y;
      await solo(2);
      assert.equal((await loc(".roster-member").first().boundingBox()).y,y);
      await solo(2);
      assert.equal((await loc(".roster-member").first().boundingBox()).y,y);
    }
    assert.deepEqual(errors,[]);
    console.log("PASS  編成のON/OFF・Solo・復元・複製・貢献内訳・自動バフと手動指定・位置保持");
  } finally { await page.close(); }
}

export async function runPersonalScenario(browser,baseUrl) {
  const page = await browser.newPage({viewport:{width:565,height:880}});
  page.setDefaultTimeout(6000);
  const errors = [];
  page.on("pageerror",err => errors.push(err.message));
  const loc = key => page.locator(key);
  const more = loc(".show-unchanged");
  const button = id => loc(`.personal .effect-toggle[data-buff-id="${id}"]`);
  const power = button("plasma");
  const pierce = button("alanna");
  const physical = button("hoederer");
  const topic = () => page.click('.detail-nav [data-section="buffs"]');
  const card = loc(".inspire-card");
  try {
    await page.goto(baseUrl+sample);
    await loc(".summon-member .op-tile").click();
    await topic();
    assert.equal(await loc(".op-tile[aria-pressed=true] .tile-name").innerText(),"碁石");
    assert.equal(await power.getAttribute("data-idx"),"1");
    assert.match(await loc(".personal .group-title").innerText(),/ウァンの個別バフ/);
    assert.equal(await loc(".personal .effect-grid > :first-child.inspire-card").count(),1);
    assert.match(await card.innerText(),/鼓舞を設定/);
    assert.equal(await power.isVisible(),true);
    assert.equal(await physical.isVisible(),false);
    assert.equal(await pierce.isVisible(),false);
    assert.match(await more.innerText(),/2件/);
    await more.click();
    assert.match(await physical.innerText(),/変化なし/);
    await physical.click();
    await more.click();
    assert.equal(await pierce.isVisible(),false);
    assert.equal(await physical.isVisible(),true);
    assert.equal(await physical.getAttribute("aria-pressed"),"true");
    await physical.click();
    assert.equal(await physical.isVisible(),false);
    await loc(".op-tile").first().click();
    await topic();
    assert.equal(await pierce.isVisible(),true);
    await page.click("#enemy-plate");
    await page.fill("#enemy-def","0");
    assert.equal(await pierce.isVisible(),false);
    assert.equal(await physical.isVisible(),true);
    await page.fill("#enemy-def","500");
    assert.equal(await pierce.isVisible(),true);
    await page.keyboard.press("Escape");
    await loc(".follow-add").first().click();
    await loc(".follow-picker:popover-open button:not(.fly-close)").click();
    await loc(".unit-card:has(.follow-main) [data-kind=本人] .line-toggle").click();
    await loc(".follow-main").first().click();
    assert.equal(await loc('[data-field="slashMode"]').count(),0);
    assert.equal(await pierce.isVisible(),false);
    assert.equal(await physical.isVisible(),false);
    assert.equal(await power.isVisible(),true);
    await loc('[data-field="slashAtk1"]').fill("1000");
    assert.equal(await power.isVisible(),false);
    await page.keyboard.press("Escape");
    assert.equal(await card.isVisible(),true);
    assert.deepEqual(errors,[]);
    console.log("PASS  鼓舞は先頭カード、個別バフは実ダメージで絞り込み・選択済みと斬撃・敵の編集に追従");
  } finally { await page.close(); }
}

export async function runGlobalImpactScenario(browser,baseUrl) {
  const page = await browser.newPage({viewport:{width:1200,height:890}});
  page.setDefaultTimeout(6000);
  const errors = [];
  page.on("pageerror",err => errors.push(err.message));
  const loc = key => page.locator(key);
  const member = (i,field) => loc(`[data-field="${field}"]`).nth(i).click();
  const button = id => loc(`.buff-choice .effect-toggle[data-buff-id="${id}"]`);
  const bard = id => loc(`.buff-choice .effect-toggle[data-source-id="${id}"]`);
  const physical = button("sesa");
  const arts = button("skyfire");
  const frozen = button("gnosis_frozen");
  const support = button("podenco");
  const visible = () => loc(".buff-choice:visible").count();
  const search = loc("#buff-search");
  const more = loc(".global-buff-head .show-unchanged");
  const total = () => loc("#verdict-numbers b").first().innerText();
  const settled = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  async function toggleInPlace(btn) {
    await btn.evaluate(el => el.scrollIntoView({block:"center"}));
    const before = await btn.boundingBox();
    await btn.click();
    await settled();
    const after = await btn.boundingBox();
    assert.ok(Math.abs(before.x-after.x)<1 && Math.abs(before.y-after.y)<1,
      "候補の増減時にも押したカードが移動しない " + JSON.stringify({width:page.viewportSize().width,before,after}));
  }
  try {
    await page.goto(baseUrl+sample);
    await loc(".op-tile").nth(2).waitFor();
    await page.click("#buff-tile");
    const full = await loc(".buff-choice").count();
    const initial = await visible();
    const damage = await total();
    assert.ok(initial > 0 && initial < full);
    assert.match(await more.innerText(),new RegExp((full-initial)+"件"));
    assert.equal(await physical.isVisible(),true);
    assert.equal(await arts.isVisible(),true);
    assert.equal(await frozen.isVisible(),false);
    await more.click();
    assert.equal(await more.getAttribute("aria-expanded"),"true");
    assert.equal(await visible(),full);
    assert.match(await frozen.innerText(),/変化なし/);
    await more.click();
    assert.equal(await visible(),initial);
    assert.equal(await total(),damage);

    // OFF・Soloは編成の合計と同じ対象を参照。物理だけ、術だけの各行に切り替える。
    await member(3,"enabled");
    await member(0,"enabled");
    assert.equal(await physical.isVisible(),false);
    assert.equal(await arts.isVisible(),true);
    await member(3,"solo");
    assert.equal(await physical.isVisible(),true);
    assert.equal(await arts.isVisible(),false);
    await physical.click();
    await member(2,"solo");
    assert.match(await loc(".global-buff-head + .field-hint").innerText(),/Solo.*碁石/);
    assert.equal(await physical.getAttribute("aria-pressed"),"true");
    assert.match(await physical.innerText(),/変化なし/);
    const solo = await total();
    await physical.click();
    assert.equal(await physical.isVisible(),false);
    assert.equal(await total(),solo);
    assert.equal(await arts.isVisible(),true);

    // 畳んだ候補も検索可能。検索中のSolo変更や検索解除で絞り込みの状態を失わない。
    await search.fill("のーしす");
    assert.equal(await frozen.isVisible(),true);
    assert.equal(await more.isVisible(),false);
    assert.equal(await loc("#buff-search-result").innerText(),(await visible())+"件");
    await member(2,"solo");
    assert.equal(await search.inputValue(),"のーしす");
    await search.fill("該当なしテスト");
    assert.equal(await visible(),0);
    assert.equal(await loc(".buff-family:visible").count(),0);
    await search.fill("");
    assert.equal(await frozen.isVisible(),false);
    await page.click("#enemy-plate");
    await page.click("#enemy-frozen");
    assert.equal(await frozen.isVisible(),true);
    await page.click("#enemy-frozen");
    assert.equal(await frozen.isVisible(),false);
    await page.keyboard.press("Escape");
    await member(2,"enabled");
    assert.equal(await visible(),0);
    assert.match(await more.innerText(),new RegExp(full+"件"));
    await more.click();
    assert.equal(await visible(),full);
    await more.click();
    for (const i of [0,2,3]) await member(i,"enabled");
    assert.equal(await total(),damage);
    assert.equal(await visible(),initial);

    // 最後の受け手を外しても編集中のポップオーバーは維持する。
    const swire = loc('[data-fly="global-swire"]');
    await swire.click();
    const receiver = loc('.flyout:popover-open [data-role="receiving"]');
    await receiver.uncheck();
    assert.equal(await swire.isVisible(),true);
    await receiver.check();
    await receiver.uncheck();
    await page.keyboard.press("Escape");
    await swire.waitFor({state:"hidden"});

    // 本人に届かない補助バフでも、鼓舞の付与元を強化するなら表示する。
    await member(2,"solo");
    assert.equal(await support.isVisible(),false);
    for (const width of [1200,390,320]) {
      await page.setViewportSize({width,height:890});
      // 直前の画面幅での列指定が解除され、固定ヘッダーの高さが確定してから測る。
      await settled();
      await toggleInPlace(bard("sora"));
      assert.equal(await support.isVisible(),true);
      assert.equal(await bard("skadi2").isVisible(),false);
      await toggleInPlace(bard("sora"));
      assert.equal(await support.isVisible(),false);
      assert.equal(await bard("skadi2").isVisible(),true);
      assert.ok(await page.evaluate(() => document.body.scrollWidth <= document.body.clientWidth));
    }
    // 計算対象はいても、碁石が起動していない場合は効果のある候補がない。
    await loc(".summon-member .op-tile").click();
    await page.click('[data-fly="stones"]');
    await page.click('[data-action="clear-stones"]');
    await page.keyboard.press("Escape");
    await page.click("#buff-tile");
    assert.equal(await visible(),0);
    assert.match(await loc(".global-buff-head + .field-hint").innerText(),/ダメージが変わるバフはありません/);
    await more.click();
    assert.equal(await visible(),full);
    assert.deepEqual(errors,[]);
    console.log("PASS  全体バフの実ダメージ判定・編成とSolo・検索・選択済み・敵状態・鼓舞経由・カード位置");
  } finally { await page.close(); }
}
