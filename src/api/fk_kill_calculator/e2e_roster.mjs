// カード版だけの編成操作。通常版と別の保存先を使う実際のサンプルで試す。
import { leadWithAngelina } from "./e2e_base.mjs";
import assert from "node:assert/strict";

const example = "/FrameKillCalculator?example=roster";
const storageKey = "fkc-state-v1-sample-roster-2";
const lineup = ["予願アンジェリーナ","ウァン","碁石","焔狐竜オーキッド"];

export async function runRosterScenario(browser,baseUrl) {
  const page = await browser.newPage({viewport:{width:1120,height:800}});
  page.setDefaultTimeout(6500);
  const errors = [];
  page.on("pageerror",e => errors.push(e.message));
  const loc = key => page.locator(key);
  const card = i => loc(".op-tile:not(.summon-member .op-tile)").nth(i);
  const charts = () => loc('.job-chart[aria-hidden=true] path[stroke-linejoin]').evaluateAll(paths => paths.map(p => p.getAttribute("d")));
  const names = () => loc(".op-tile .tile-name").allTextContents();
  const selected = () => loc('.op-tile[aria-pressed=true] .tile-name').innerText();
  const damage = () => loc("#verdict-numbers").innerText();
  const undo = () => page.getByRole("button",{name:"元に戻す",exact:true}).click();
  const pop = loc(".flyout:popover-open");
  const close = async () => { await page.keyboard.press("Escape"); await pop.waitFor({state:"hidden"}); };
  const add = loc("#add-row-btn");
  const search = loc(".roster-search input");
  const tools = loc(".roster-tools");
  const position = () => tools.locator(":scope>button, .roster-actions button").evaluateAll(nodes =>
    nodes.map(e => [e.offsetLeft,e.offsetTop,e.offsetWidth,e.offsetHeight]));
  const drag = async i => {
    const a = await card(i).boundingBox();
    await page.mouse.move(a.x+43,a.y+12);
    await page.mouse.down();
    await page.mouse.move(a.x+45,a.y+33,{steps:4});
    await loc(".roster-drop").waitFor();
  };
  const overBin = async () => {
    const r = await loc(".roster-drop").boundingBox();
    await page.mouse.move(r.x+80,r.y+r.height/2,{steps:4});
    await loc(".roster-drop.drop-ready").waitFor();
    assert.equal(await loc(".drop-ready").count(),1);
    assert.equal(await loc(".roster-remove").isVisible(),false);
  };
  try {
    await page.goto(baseUrl+example);
    await card(2).waitFor();
    assert.deepEqual(await names(),["ブレイズ",...lineup.slice(1)]);
    await leadWithAngelina(page);
    assert.deepEqual(await names(),lineup);
    assert.equal(await loc("#deck-tiles > div").count(),3);
    const wang = loc(".unit-card:has(.summon-member)");
    const power = wang.locator("[data-field=unit-power]");
    const solo = wang.locator("[data-field=solo-group]");
    const parts = () => wang.locator(".line-toggle").evaluateAll(nodes=>nodes.map(n=>n.getAttribute("aria-pressed")));
    assert.deepEqual(await parts(),["false","true"]);
    await power.click();
    await page.reload();
    await power.waitFor();
    assert.equal(await power.getAttribute("aria-pressed"),"false");
    await solo.click();
    assert.equal(await loc("#verdict-numbers b").first().innerText(),await wang.locator(".unit-head b").innerText());
    await solo.click();
    assert.equal(await power.getAttribute("aria-pressed"),"false");
    await power.click();
    assert.deepEqual(await parts(),["false","true"]);
    const sky = await charts();
    assert.equal(sky.length,3);
    assert.equal(new Set(sky).size,2,"同じ職業には同じ星図を使う");
    const original = await damage();
    const anchors = await position();
    assert.equal(await selected(),lineup[0]);
    assert.match(await loc(".brief-target").innerText(),/重量3.*45%/);
    await add.click();
    assert.equal(await search.evaluate(input => document.activeElement === input),true);
    await search.fill("ロサ S3");
    await pop.getByRole("button",{name:"ロサ S3"}).waitFor();
    await close();
    assert.deepEqual(await names(),lineup);
    assert.equal(await selected(),lineup[0]);
    assert.equal(await damage(),original);
    await add.click();
    assert.equal(await search.inputValue(),"");
    await search.fill("ロサ S3");
    await search.press("Enter");
    assert.deepEqual(await names(),[...lineup,"ロサ"]);
    assert.equal(await selected(),"ロサ");
    assert.deepEqual(await position(),anchors);
    await page.click(".roster-remove");
    assert.deepEqual(await names(),lineup);
    await undo();
    assert.deepEqual(await names(),[...lineup,"ロサ"]);
    assert.equal(await selected(),"ロサ");
    await page.click(".roster-remove");
    assert.equal(await damage(),original);
    // 複製後の段数編集は元のメンバーに及ばない。
    await card(2).click();
    await loc("[data-field=count-1]").selectOption("3");
    await tools.locator("[data-action=dup-row]").click();
    assert.equal(await loc("[data-field=count-1]").inputValue(),"3");
    await loc("[data-field=count-1]").selectOption("2");
    await card(2).click();
    assert.equal(await loc("[data-field=count-1]").inputValue(),"3");
    await card(3).click();
    await page.click(".roster-remove");
    assert.equal(await loc("[data-field=count-1]").inputValue(),"3");
    await loc("[data-field=count-1]").selectOption("5");
    assert.equal(await damage(),original);
    await card(0).click();
    // 上の「外す」はドラッグの移動先にしない。隠しても周囲の位置を保つ。
    const upper = await loc(".roster-remove").boundingBox();
    await drag(1);
    assert.deepEqual(await position(),anchors);
    await page.mouse.move(upper.x+upper.width/2,upper.y+upper.height/2,{steps:4});
    assert.equal(await loc(".drop-ready").count(),0);
    await page.mouse.up();
    assert.equal(await loc(".roster-remove").isVisible(),true);
    assert.deepEqual(await names(),lineup);
    assert.equal(await selected(),lineup[0]);
    await drag(1);
    await overBin();
    await page.keyboard.press("Escape");
    await page.mouse.up();
    assert.deepEqual(await names(),lineup);
    assert.equal(await selected(),lineup[0]);
    await drag(1);
    await page.mouse.move(16,16);
    await page.mouse.up();
    assert.deepEqual(await names(),lineup);
    await drag(0);
    const right = await card(2).boundingBox();
    await page.mouse.move(right.x+right.width-4,right.y+14,{steps:7});
    await page.mouse.up();
    assert.deepEqual(await names(),[...lineup.slice(1),lineup[0]]);
    assert.deepEqual(await charts(),[...sky.slice(1),sky[0]],"ドラッグしても星図は本人に対応する");
    assert.equal(await damage(),original);
    await card(2).press("Alt+ArrowLeft");
    await card(1).press("Alt+ArrowLeft");
    assert.deepEqual(await names(),lineup);
    assert.deepEqual(await charts(),sky);
    assert.deepEqual(await position(),anchors);
    await page.waitForFunction(key=>{
      const rows = JSON.parse(localStorage.getItem(key))?.rows;
      return rows?.length === 4 && rows[0].opId === "char_1015_aglna2" && rows[2].opId.endsWith("_stone1") && rows[3].opId.includes("orchd2");
    },storageKey);
    await page.reload();
    await card(2).waitFor();
    assert.deepEqual(await names(),lineup);
    await loc(".summon-member .op-tile").click();
    await drag(0);
    await overBin();
    await page.mouse.up();
    assert.equal(await selected(),lineup[2]);
    assert.doesNotMatch(await loc("#enemy-plate").innerText(),/反重力/);
    assert.equal(await loc("#buff-tile .tile-value").innerText(),"0件");
    await loc(".board-key").click();
    assert.equal(await pop.locator('.stone-cell[aria-pressed=true]').count(),3);
    await pop.locator('[data-cell="9"]').click();
    assert.equal(await pop.locator('.stone-cell[aria-pressed=true]').count(),4);
    assert.match(await pop.locator(".member-total").innerText(),new RegExp(await loc(".summon-member .tile-value").innerText()));
    await close();
    await undo();
    assert.deepEqual(await names(),lineup);
    assert.match(await loc("#enemy-plate").innerText(),/反重力/);
    assert.equal(await loc("#buff-tile .tile-value").innerText(),"1件");
    await loc(".summon-member .op-tile").click();
    await loc(".board-key").click();
    assert.equal(await pop.locator('.stone-cell[aria-pressed=true]').count(),4,"復元で他のメンバーの編集を巻き戻さない");
    await close();
    await page.click("#buff-tile");
    assert.equal(await loc(".roster-remove").isDisabled(),true);
    assert.equal(await tools.locator("[data-action=dup-row]").isDisabled(),true);
    await add.click();
    await search.fill("ウァン S3");
    await close();
    assert.equal(await loc("#global-buffs-section").isVisible(),true);
    await card(0).click();
    for (const remaining of [3,1,0]) {
      await page.click(".roster-remove");
      assert.equal(await loc(".op-tile").count(),remaining);
    }
    await loc("#empty-panel input").waitFor();
    await page.waitForFunction(key=>JSON.parse(localStorage.getItem(key))?.rows.length===0,storageKey);
    await page.reload();
    await loc("#empty-panel input").waitFor();
    assert.equal(await page.evaluate(()=>localStorage.getItem("fkc-state-v1")),null);
    assert.deepEqual(errors,[]);
    console.log("PASS  編成の追加・キャンセル・複製・並べ替え・削除・復元と自動バフの同期");
  } finally { await page.close(); }
}

// CDP で実際のタッチ列を送り、タップ・スクロール・ドラッグを区別する。
// 画面の状態と計算結果はユーザーに見えるカード・入力欄で検査する。
export async function runRosterTouchScenario(browser,baseUrl) {
  const page = await browser.newPage({viewport:{width:375,height:756},hasTouch:true,isMobile:true});
  page.setDefaultTimeout(6500);
  const errors = [];
  page.on("pageerror",e => errors.push(e.message));
  const loc = key => page.locator(key);
  const cards = loc(".op-tile:not(.summon-member .op-tile)");
  const strip = loc("#deck-tiles");
  const touch = await page.context().newCDPSession(page);
  const send = (type,x,y) => touch.send("Input.dispatchTouchEvent",{
    type,touchPoints:x == null ? [] : [{x,y,radiusX:2,radiusY:2,force:1,id:1}],
  });
  async function swipe(handle,dx,dy,cancel=false) {
    const rect = await handle.boundingBox();
    const x = rect.x + rect.width/2, y = rect.y + rect.height/2;
    await send("touchStart",x,y);
    for (let step=1;step<=6;step++) await send("touchMove",x+dx*step/6,y+dy*step/6);
    await send(cancel ? "touchCancel" : "touchEnd");
  }
  try {
    await page.goto(baseUrl+example);
    await cards.nth(2).waitFor();
    await page.tap("#add-row-btn");
    await page.fill(".roster-search input","ロサ S3");
    await page.tap(".roster-search .quick-list button");
    assert.equal(await cards.count(),4);
    const grip = cards.last().locator(".grip");
    await swipe(grip,0,-50);
    assert.equal(await cards.count(),4);
    const distance = await grip.evaluate(el=>{
      const box = el.getBoundingClientRect();
      return document.querySelector("#deck").getBoundingClientRect().bottom + 40 - box.y - box.height/2;
    });
    await swipe(grip,0,distance,true);
    assert.equal(await cards.count(),4);
    assert.equal(await loc(".roster-drop").isVisible(),false);
    await swipe(grip,0,distance);
    assert.equal(await cards.count(),3);
    await page.getByRole("button",{name:"元に戻す"}).tap();
    await cards.nth(3).waitFor();
    const scroll = () => strip.evaluate(el => el.scrollLeft);
    await cards.nth(2).scrollIntoViewIfNeeded();
    const before = await scroll();
    await swipe(cards.nth(2),110,6);
    assert.equal(await cards.count(),4);
    assert.ok(await scroll() < before);
    for (const width of [320,360,390,680,850]) {
      await page.setViewportSize({width,height:760});
      const fits = await page.evaluate(() => {
        const toolbar = document.querySelector(".roster-tools");
        return toolbar.scrollWidth<=toolbar.clientWidth+1 && document.body.scrollWidth<=document.body.clientWidth+1;
      });
      assert.ok(fits,width+"pxで画面内に収まる");
    }
    assert.deepEqual(errors,[]);
    console.log("PASS  編成カードのタッチ操作・中断・復元・横スクロール・狭い画面");
  } finally { await page.close(); }
}

export async function runFollowUpScenario(browser,baseUrl) {
  const page = await browser.newPage({viewport:{width:375,height:800},hasTouch:true});
  page.setDefaultTimeout(6000);
  const errors = [];
  page.on("pageerror",e => errors.push(e.message));
  const loc = s => page.locator(s);
  const first = s => loc(s).first();
  const total = async () => Number((await first("#verdict-numbers b").innerText()).replaceAll(",",""));
  const close = () => page.keyboard.press("Escape");
  const owner = loc(".unit-card:has(.follow-main) .unit-head .tile-name");
  try {
    await page.goto(baseUrl+example);
    await first(".follow-add").waitFor();
    assert.equal(await loc(".detail-nav button").count(),3);
    await first('[data-field="solo"]').tap();
    const own = await total();
    const name = await first(".op-tile .tile-name").innerText();
    await first(".follow-add").tap();
    const choice = loc(".follow-picker:popover-open .follow-list button");
    const delta = Number((await choice.locator("b").innerText()).replaceAll(",",""));
    assert.ok(delta>0);
    assert.equal(await total(),own);
    await choice.tap();
    assert.equal(await total(),own+delta);
    assert.equal(await owner.innerText(),name);
    assert.equal(await loc(".bar-track .bar-seg").count(),2);
    assert.equal(await first(".op-tile .tile-value").innerText(),own.toLocaleString("en-US"));
    assert.equal(await loc(".unit-card:has(.follow-main)").evaluate(e => {
      const end = e.querySelector(".unit-line").getBoundingClientRect().bottom;
      const join = e.querySelector("[data-kind=追撃]").getBoundingClientRect().top;
      return e.offsetWidth<=e.parentElement.clientWidth && Math.abs(end-join)<2;
    }),true);
    await loc("[data-field=unit-follow]").tap();
    const field = key => loc('.follow-settings:popover-open [data-field="'+key+'"]');
    assert.equal(await field("slashMode").count(),0);
    await field("slashCount").selectOption("2");
    await field("slashAtk1").pressSequentially("2000");
    assert.equal(await field("slashAtk1").inputValue(),"2000");
    await field("slashAtk2").fill("2700");
    const combined = await total();
    assert.ok(combined>own+delta);
    await close();
    const body = loc(".unit-card:has(.follow-main) [data-kind=本人] .line-toggle");
    const slash = first("[data-field=switch-slash]");
    const check = async (personal,follow,damage) => {
      assert.equal(await body.getAttribute("aria-pressed"),String(personal));
      assert.equal(await slash.getAttribute("aria-pressed"),String(follow));
      assert.equal(await total(),damage);
      assert.equal(await loc(".bar-track .bar-seg").count(),Number(personal)+Number(follow));
      assert.equal(await loc(".unit-card:has(.follow-main) .unit-isolate").getAttribute("aria-pressed"),"true");
    };
    await check(true,true,combined);
    await body.tap();
    const slashOnly = Number((await loc(".follow-main b").innerText()).replaceAll(",",""));
    assert.ok(Math.abs(own+slashOnly-combined)<=1 && slashOnly>0);
    await check(false,true,slashOnly);
    await page.reload();
    await loc(".follow-main").waitFor();
    await check(false,true,slashOnly);
    await slash.tap();
    await check(false,false,0);
    await body.tap();
    await check(true,false,own);
    await body.tap();
    await check(false,false,0);
    await slash.tap();
    await check(false,true,slashOnly);
    await body.tap();
    await check(true,true,combined);
    await slash.tap();
    await check(true,false,own);
    await page.evaluate(() => Object.defineProperty(navigator,"clipboard",{configurable:true,
      value:{writeText:async text => {window.followShare = text;}}}));
    await page.locator("#share-url-btn").press("Enter");
    const url = await page.evaluate(() => window.followShare);
    assert.ok(url.includes("#state="));
    await page.goto("about:blank");
    await page.goto(url);
    await loc(".follow-main").waitFor();
    assert.equal(await total(),own);
    await first("[data-field=switch-slash]").tap();
    assert.equal(await total(),combined);
    await first(".op-tile").press("Alt+ArrowRight");
    assert.equal(await loc(".op-tile:not(.summon-member .op-tile)").nth(1).locator(".tile-name").innerText(),name);
    assert.equal(await owner.innerText(),name);
    await loc(".roster-actions [data-action=dup-row]").click();
    assert.equal(await loc(".follow-main").count(),2);
    assert.equal(await total(),combined);
    await loc(".roster-remove").click();
    assert.equal(await loc(".follow-main").count(),1);
    await loc(".follow-main").click();
    assert.equal(await field("slashAtk2").inputValue(),"2700");
    await loc(".follow-remove").click();
    assert.equal(await loc(".follow-main").count(),0);
    assert.equal(await total(),own);
    assert.deepEqual(errors,[]);
    console.log("PASS  凛御S2 追撃の追加・試算・本人と斬撃の独立切替・共有・Solo・並べ替え・複製・削除");
  } finally { await page.close(); }
}

export async function runAttackPickerScenario(browser,baseUrl) {
  const page = await browser.newPage({viewport:{width:1100,height:800}});
  page.setDefaultTimeout(6000);
  const errors = [];
  page.on("pageerror",e => errors.push(e.message));
  const loc = s => page.locator(s);
  const seal = i => loc(".roster-seal").nth(i);
  const picker = i => seal(i).locator("select");
  const editor = loc(".lineup [data-field=entryIdx]");
  const active = () => loc('.op-tile[aria-pressed=true]').getAttribute("data-idx");
  const amount = () => loc("#verdict-numbers b").innerText();
  try {
    await page.goto(baseUrl+example);
    await picker(2).waitFor();
    await loc(".op-tile").first().click();
    const original = await amount();
    assert.deepEqual(await picker(0).locator("option").allTextContents(),await editor.locator("option").allTextContents());
    await picker(1).click();
    await page.keyboard.press("ArrowUp");
    await page.keyboard.press("Enter");
    await seal(1).locator("text").filter({hasText:"S2"}).waitFor();
    assert.equal(await active(),"0");
    assert.notEqual(await amount(),original);
    assert.equal(await seal(1).evaluate(e => e.classList.contains("changed")),true);
    await loc(".op-tile").nth(1).click();
    assert.equal(await picker(1).inputValue(),await editor.inputValue());
    await picker(1).selectOption({index:0});
    assert.equal(await seal(1).getAttribute("data-skill"),"basic");
    assert.equal(await editor.inputValue(),await picker(1).inputValue());
    await editor.selectOption({index:1});
    assert.equal(await seal(1).getAttribute("data-skill"),"S1");
    await page.setViewportSize({width:320,height:760});
    await page.emulateMedia({reducedMotion:"reduce"});
    await loc(".follow-add").first().click();
    await loc(".follow-picker:popover-open .follow-list button").click();
    await picker(0).selectOption({index:2});
    assert.equal(await loc("[data-kind=追撃]").count(),1);
    assert.equal(await seal(0).evaluate(e => e.getAnimations({subtree:true}).length),0);
    assert.ok(await picker(0).evaluate(e => e.getBoundingClientRect().bottom <=
      e.closest(".unit-card").querySelector(".unit-tools").getBoundingClientRect().top));
    await page.reload();
    await picker(0).waitFor();
    assert.equal(await seal(0).getAttribute("data-skill"),"S2");
    assert.equal(await loc("[data-kind=追撃]").count(),1);
    assert.deepEqual(errors,[]);
    console.log("PASS  編成の星環・キーボード・別の行の変更・攻撃方法との同期・追撃の保持・動きの軽減");
  } finally { await page.close(); }
}
