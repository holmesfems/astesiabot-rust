// 通常版と同じテストサーバー、独立したブラウザーコンテキストで試作を確認する。
import { leadWithAngelina, openBaseForm } from "./e2e_base.mjs";
import assert from "node:assert/strict";

async function checkAttackPicker(page,skill) {
  if (!await page.evaluate(() => CSS.supports("(appearance:base-select) and selector(::picker(select))"))) return;
  const original = await skill.inputValue();
  const damage = () => page.locator(".verdict-diff b").innerText();
  const initial = await damage();
  const focused = () => skill.evaluate(el => document.activeElement === el);
  await skill.press("Space");
  assert.ok(await skill.evaluate(el => el.matches(":open") && el.selectedOptions[0] === document.activeElement));
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("Escape");
  assert.equal(await skill.inputValue(),original);
  assert.equal(await damage(),initial);
  assert.ok(await focused());
  const plate = page.locator("#enemy-plate");
  const {x,y,width,height} = await plate.boundingBox();
  await skill.click();
  await page.mouse.click(x + width/2,y + height/2);
  assert.ok(await skill.evaluate(el => !el.matches(":open")));
  assert.equal(await plate.getAttribute("aria-expanded"),"false","リストを閉じる操作で背後の敵設定を開かない");
  await skill.click();
  await page.keyboard.press("Home");
  await page.keyboard.press("Enter");
  assert.equal(await skill.inputValue(),"-1");
  assert.ok(await focused(),"攻撃を確定して再描画しても選択欄から操作を続けられる");
  await page.keyboard.press("Space");
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  assert.equal(await skill.inputValue(),original);
  assert.equal(await damage(),initial);
}

// S番号を目盛りに分けても、表示中の攻撃は元の選択肢と一致する。通常攻撃に前のS番号を残さない。
async function checkEditor(page) {
  const op = page.getByRole("textbox",{name:"オペレーター",exact:true});
  const skill = page.getByRole("combobox",{name:"攻撃方法",exact:true});
  assert.ok(await op.isEditable());
  const selected = () => skill.evaluate(el => el.selectedOptions[0].text);
  const caption = async () => (await page.locator(".attack-field :is(.field-seal text,.skill-caption)").allTextContents()).join(" ");
  const value = await skill.inputValue();
  assert.equal(await caption(),await selected());
  await skill.selectOption({index:0});
  assert.equal(await caption(),await selected());
  assert.equal(await page.locator(".attack-field .field-seal text").count(),0);
  await skill.selectOption(value);
  assert.equal(await caption(),await selected());
  assert.equal(await page.locator(".attack-field .field-seal text").textContent(),"S3");
  await checkAttackPicker(page,skill);
  await skill.scrollIntoViewIfNeeded();
  assert.ok(await skill.evaluate(el => {
    const dial = el.closest("label").querySelector(".field-seal").getBoundingClientRect();
    return document.elementFromPoint(dial.x + dial.width / 2,dial.y + dial.height / 2) === el;
  }),"スキル番号も同じ選択欄のタップ範囲");
  const chart = selector => page.locator(selector + " .tile-chart").evaluate(el => el.innerHTML);
  assert.equal(await chart(".operator-field"),await chart(".op-tile[aria-pressed=true]"));
}

export async function runPreviewScenario(browser, baseUrl) {
  const page = await browser.newPage();
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  const preview = baseUrl + "/FrameKillCalculator/static/lab/full.html";
  const pop = page.locator(".flyout:popover-open");
  const open = async key => {
    const anchor = page.locator(`[data-fly="${key}"]`);
    await anchor.click();
    await pop.waitFor();
    const rect = await pop.boundingBox();
    const a = await anchor.boundingBox();
    assert.ok(Math.min(Math.abs(rect.y - a.y - a.height), Math.abs(a.y - rect.y - rect.height)) < 10, key + "の近くに表示");
    assert.ok(rect.x >= 0 && rect.x + rect.width <= page.viewportSize().width, key + "が画面内");
  };
  const close = async () => {
    await page.keyboard.press("Escape");
    await pop.waitFor({state:"hidden"});
  };
  const damage = () => page.locator(".verdict-diff b").innerText();
  const section = async id => {
    const button = page.locator(`.detail-nav [data-section="${id}"]`);
    if (await button.getAttribute("aria-expanded") !== "true") await button.click();
  };
  const toggle = async id => {
    const btn = page.locator(`.effect-toggle[data-buff-id="${id}"]`);
    await btn.scrollIntoViewIfNeeded();
    const positions = () => page.locator(".effect-toggle").evaluateAll(nodes => nodes.map(el => {
      const {x,y,width,height} = el.getBoundingClientRect();
      return [x,y,width,height];
    }));
    const before = await positions();
    const pressed = await btn.getAttribute("aria-pressed");
    await btn.click();
    assert.notEqual(await btn.getAttribute("aria-pressed"),pressed);
    assert.deepEqual(await positions(),before, id + "のON/OFFで一覧が動かない");
  };
  try {
    await page.goto(preview);
    assert.equal(await page.locator("#page-footer-actions,.scope-note").count(),0);
    assert.deepEqual(await page.locator("footer a").allInnerTexts(),["GitHub","MIT License"]);
    assert.match(await page.locator("footer").innerText(),/© \d{4} holmesfems/);
    await page.fill("#empty-panel input","予願 S3");
    await page.keyboard.press("Enter");
    await page.waitForSelector(".brief");
    const solo = await damage();
    await checkEditor(page);
    assert.equal(await damage(),solo);
    assert.match(await page.innerText(".brief"),/離陸中.*第二素質 攻撃力 \+18%/s);
    assert.equal(await page.locator(".row-expanded .rowfoot,[data-section=build]").count(),0);
    assert.equal(await page.isVisible(".operator-field [data-fly=growth]"),true);
    assert.equal(await page.isVisible(".attack-field [data-fly=auto]"),true);
    await section("traits");
    const flightToggle = page.locator('.passive-panel [data-role=receiving][data-buff-id=angelina_alter]');
    await flightToggle.uncheck();
    assert.notEqual(await damage(),solo);
    await flightToggle.check();
    assert.equal(await damage(),solo);
    await open("auto");
    assert.equal(await pop.locator("[data-field=multiplierCandidate]").count(),0,"初期値だけの倍率候補は省く");
    await page.selectOption(".skill-line select","8");
    await close();
    await open("growth");
    await pop.locator('[data-field=level]').fill("65");
    await close();
    const reduced = await damage();
    for (const name of ["シルバーアッシュ","予願アンジェリーナ"]) {
      await page.fill('[data-field=opName]', name + " S3");
      await page.click(`.quick-list [aria-label="${name} S3"]`);
    }
    assert.match(await page.innerText(".operator-field .field-summary"),/Lv65/);
    assert.match(await page.innerText(".attack-summary"),/特化1/);
    assert.equal(await damage(),reduced);
    await open("auto");
    await page.selectOption(".skill-line select","10");
    await close();
    await open("growth");
    await pop.locator('[data-field=level]').fill("90");
    await close();
    assert.equal(await damage(),solo);
    await page.click("#buff-tile");
    await toggle("closure");
    await page.click(".op-tile");
    const initial = await damage();
    for (const width of [1200, 390, 320]) {
      await page.setViewportSize({width,height:840});
      const fieldSizes = await page.locator(".field-choice").evaluateAll(nodes => nodes.map(el => {
        const face = el.querySelector("input,.skill-caption");
        const tools = el.closest(".editor-field").querySelector(".field-tools").getBoundingClientRect();
        return el.clientWidth >= face.scrollWidth - 1 && el.getBoundingClientRect().top >= tools.bottom - 1;
      }));
      assert.deepEqual(fieldSizes,[true,true],width + "pxで名前・攻撃と設定ボタンが重ならない");
      await open("growth");
      await pop.locator('[data-field="level"]').fill("70");
      assert.notEqual(await damage(),initial);
      await pop.locator('[data-field="level"]').fill("90");
      await close();
      await section("buffs");
      await toggle("plasma");
      await toggle("plasma");
      await page.click("#buff-tile");
      await toggle("castle3");
      await toggle("castle3");
      await page.fill("#buff-search","ロドス");
      await open("global-closure");
      const mod = pop.locator('[data-field="moduleId"]');
      await mod.selectOption({index:0});
      assert.notEqual(await damage(),initial);
      await mod.selectOption({index:1});
      await close();
      assert.equal(await page.inputValue("#buff-search"),"ロドス");
      await page.fill("#buff-search","離陸");
      await open("global-angelina_alter");
      const flight = pop.locator('[data-role="receiving"]');
      await flight.uncheck();
      assert.notEqual(await damage(),initial);
      await flight.check();
      await close();
      await page.click(".op-tile");
      assert.equal(await damage(),initial);
      await section("math");
      assert.ok(await page.locator(".row-formula").isVisible());
      assert.match(await page.locator(".row-effects").innerText(),/クロージャ/);
      assert.equal(await page.locator(".row-stats b").last().innerText(),initial);
    }
    await page.click('[data-action="dup-row"]');
    assert.equal(await page.locator(".op-tile").count(),2);
    assert.ok(await page.evaluate(() => document.body.scrollWidth <= document.body.clientWidth));
    await page.waitForFunction(() => JSON.parse(localStorage.getItem("fkc-state-v1-preview"))?.rows.length === 2);
    assert.equal(await page.evaluate(() => localStorage.getItem("fkc-state-v1")),null);
    await page.reload();
    await page.waitForSelector(".row-expanded");
    assert.equal(await page.locator(".op-tile").count(),2);
    await page.click("#lab-switcher");
    assert.equal(await page.locator("#lab-pages:popover-open #single-workspace").isVisible(),true);
    await page.click("#single-workspace");
    await page.fill("#empty-panel input","予願 S3");
    await page.keyboard.press("Enter");
    await page.waitForSelector(".brief");
    assert.equal(await damage(),solo);
    await page.fill("[data-field=opName]","シルバーアッシュ S3");
    await page.click('.quick-list [aria-label="シルバーアッシュ S3"]');
    assert.equal(await page.innerText("#buff-tile .tile-value"),"0件");
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem("fkc-state-v1-preview")).rows.length),2);
    await page.fill("[data-field=opName]","GALLUS²");
    await page.click('.quick-list [aria-label="GALLUS² 通常"]');
    const attack = page.getByRole("combobox",{name:"攻撃方法",exact:true});
    assert.equal(await attack.inputValue(),"-1");
    assert.equal(await attack.locator("option").count(),1);
    await page.fill("[data-field=opName]","ウィシャデル S3");
    await page.click('.quick-list [aria-label="ウィシャデル S3"]');
    assert.ok((await attack.locator("option").allTextContents()).includes("素質1 【FK】"));
    assert.deepEqual(errors,[]);
    console.log("PASS  preview: fixed cards, local settings, live results and isolated saves");
  } finally {
    await page.close();
  }
}

// バフの選択は本体だけ。右端の設定を触っても、選択や操作位置を変えない。
export async function runBuffCardScenario(browser, baseUrl) {
  const page = await browser.newPage({viewport:{width:390,height:820},hasTouch:true});
  page.setDefaultTimeout(6000);
  const errors = [];
  page.on("pageerror",e => errors.push(e.message));
  const loc = s => page.locator(s);
  const pop = loc(".flyout:popover-open");
  const total = () => loc("#verdict-numbers b").first().innerText();
  const card = loc('.effect-toggle[data-buff-id="durian"]');
  const edit = page.getByRole("button",{name:"アS3の設定",exact:true});
  const amount = card.locator("b");
  const mark = () => card.locator(".star-orbit").evaluate(el => getComputedStyle(el).visibility);
  const pointer = () => pop.locator(".setting-dial[aria-hidden=true] path").getAttribute("transform");
  const close = () => page.keyboard.press("Escape");
  const checkSettings = async () => {
    assert.equal(await loc(".effect-card .tick, .effect-card .fly-switch").count(),0);
    assert.equal(await loc('.effect-card .flyout :is([data-action="toggle-row-buff"],[data-action="toggle-global-buff"],[data-action="toggle-inspire-source"])').count(),0);
    assert.doesNotMatch(await loc(".effect-card .flyout").allTextContents().then(list => list.join("")),
      /育成設定はこのバフ|このバフを選択|発動条件は攻撃時点|fake_scale|sktok_|char_1041|operator_combat/);
  };
  const checkBounds = async () => {
    const overflow = await loc(".effect-toggle:visible").evaluateAll(buttons => buttons.filter(el => {
      const outer = el.getBoundingClientRect();
      const label = el.querySelector(".effect-label").getBoundingClientRect();
      const star = el.querySelector(".effect-star").getBoundingClientRect();
      const edit = el.nextElementSibling.getBoundingClientRect();
      const on = el.getAttribute("aria-pressed") === "true";
      const marked = [".effect-star",".star-orbit",".effect-values .ui-icon"]
        .every(s => (getComputedStyle(el.querySelector(s)).visibility === "visible") === on);
      return !marked || edit.width < 44 || star.right > edit.left || label.right > star.left + 1 ||
        label.top < outer.top - 1 || label.bottom > outer.bottom + 1 ||
        el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1;
    }).map(el => el.dataset.buffId || el.dataset.sourceId));
    assert.deepEqual(overflow,[],page.viewportSize().width + "pxで名前・条件・効果量が収まる");
  };
  try {
    await page.goto(baseUrl + "/FrameKillCalculator/static/lab/full.html?example=roster");
    await leadWithAngelina(page);
    await page.click('.detail-nav [data-section="buffs"]');
    assert.equal(await loc(".personal-owner").innerText(),"予願アンジェリーナ S3");
    const base = await total();
    await checkSettings();
    assert.equal(await card.getAttribute("aria-pressed"),"false");
    assert.equal(await mark(),"hidden");
    assert.doesNotMatch(await card.innerText(),/個別/);
    await edit.tap();
    assert.match(await pop.innerText(),/味方1名/);
    const level = pop.getByRole("combobox",{name:"スキルLv"});
    const max = await amount.innerText();
    const high = await pointer();
    assert.ok(high);
    await level.selectOption("1");
    assert.notEqual(await pointer(),high,"特化の目盛りは選択に追従する");
    assert.notEqual(await amount.innerText(),max);
    assert.equal(await pop.locator(".effect-amount").innerText(),await amount.innerText());
    assert.equal(await total(),base);
    assert.equal(await card.getAttribute("aria-pressed"),"false");
    await close();
    assert.ok(await edit.evaluate(el => el === document.activeElement));
    const position = await card.boundingBox();
    await card.tap();
    const low = await total();
    assert.notEqual(low,base);
    assert.equal(await card.getAttribute("aria-pressed"),"true");
    assert.equal(await mark(),"visible");
    assert.deepEqual(await card.boundingBox(),position);
    await checkBounds();
    await edit.press("Enter");
    await level.selectOption("10");
    assert.equal(await pointer(),high);
    assert.equal(await amount.innerText(),max);
    assert.notEqual(await total(),low);
    await close();
    await card.press("Space");
    assert.equal(await total(),base);
    assert.equal(await card.getAttribute("aria-pressed"),"false");
    assert.deepEqual(await card.boundingBox(),position);

    // 未選択のまま効果が消えても、同じ操作で戻せる。閉じたら「変化なし」に畳む。
    const exu = loc('[data-fly="personal-exusiai"]');
    await exu.press("Enter");
    const elite = pop.getByRole("combobox",{name:"昇進"});
    await elite.selectOption("1");
    assert.ok(await exu.isVisible());
    assert.match(await pop.innerText(),/昇進2/);
    await elite.selectOption("2");
    await elite.selectOption("1");
    await close();
    await exu.waitFor({state:"hidden"});
    assert.equal(await loc(".show-unchanged:focus").count(),1);
    assert.equal(await total(),base);
    await checkBounds();
    await page.click("#buff-tile");
    await loc(".show-unchanged").click();
    await checkSettings();
    for (const width of [320,366,390,505,506,596,740,769,851,1200]) {
      await page.setViewportSize({width,height:820});
      await checkBounds();
    }
    // 育成が効く素質と、特化が効く別メンバーのバフでは案内先が違う。
    await page.click('[data-fly="global-angelina_alter"]');
    await pop.getByRole("button",{name:"予願アンジェリーナの育成設定"}).click();
    assert.equal(await pop.locator('[data-field=elite]:focus').count(),1);
    await close();
    await loc(".op-tile").nth(1).click();
    await loc('[data-field=opName]').fill("ア S3");
    await loc('.quick-list [aria-label="ア S3"]').click();
    await loc(".op-tile").first().click();
    await page.click('.detail-nav [data-section="buffs"]');
    await edit.click();
    await pop.getByRole("button",{name:"アのスキル設定"}).click();
    assert.equal(await pop.locator('[data-field=skillLevel][data-idx="1"]:focus').count(),1);
    await pop.locator('[data-field=skillLevel]').selectOption("1");
    await close();
    await loc(".op-tile").first().click();
    await page.click('.detail-nav [data-section="buffs"]');
    assert.notEqual(await amount.innerText(),max);
    assert.equal(await card.getAttribute("aria-pressed"),"false");
    await loc('[data-field=opName]').fill("Blitz S2");
    await loc('.quick-list [aria-label="Blitz S2"]').click();
    await page.click('[data-fly="auto"]');
    const candidates = pop.locator('[data-field="multiplierCandidate"]');
    const multiplier = pop.locator('input[data-field="multiplier"]');
    const initial = await multiplier.inputValue();
    const alt = await candidates.locator("option").evaluateAll((opts,prev) =>
      opts.find(o => o.value && Number(o.value) * 100 !== Number(prev))?.value,initial);
    assert.ok(alt,"初期値と異なる候補は残す");
    await candidates.selectOption(alt);
    assert.equal(Number(await multiplier.inputValue()),Number(alt)*100);
    await pop.locator('[data-action="reset-field"][data-field="multiplier"]').click();
    assert.equal(await multiplier.inputValue(),initial);
    assert.deepEqual(errors,[]);
    console.log("PASS  バフの本体と設定の分離・効果量・操作位置・タッチとキー・編集中の折りたたみ");
  } finally { await page.close(); }
}

// 個別バフから全体バフの鼓舞を開く。設定と判定を共有し、戻り先は開いた行だけに保つ。
export async function runInspireNavigationScenario(browser, baseUrl) {
  const page = await browser.newPage({viewport:{width:390,height:800}});
  page.setDefaultTimeout(6000);
  const errors = [];
  page.on("pageerror",e => errors.push(e.message));
  const loc = key => page.locator(key);
  const go = loc('[data-field="inspire-list"]');
  const back = loc('[data-action="back-from-inspire"]');
  const source = loc(".inspire-source-link");
  const active = loc("#inspire-current");
  const skadi = loc('.inspire-only .effect-toggle[data-source-id="skadi2"]');
  const sora = loc('.inspire-only .effect-toggle[data-source-id="sora"]');
  const receive = loc('[data-field="inspireOn"]');
  const card = loc(".op-tile").nth(1);
  const damage = () => card.locator(".tile-value").innerText();
  const focus = () => page.evaluate(() => document.activeElement.dataset.field);
  const positions = () => loc("#buff-tile,.inspire-block .effect-toggle").evaluateAll(nodes =>
    nodes.map(n => [n.offsetLeft,n.offsetTop,n.offsetWidth,n.offsetHeight]));
  const open = async () => {
    await go.click();
    await skadi.waitFor();
    assert.equal(await loc(".buff-family").count(),1);
    assert.equal(await loc(".inspire-block .effect-toggle").count() >= 5,true);
  };
  try {
    await page.goto(baseUrl + "/FrameKillCalculator/static/lab/full.html?example=roster");
    await card.click();
    await page.click('.detail-nav [data-section="buffs"]');
    assert.equal(await receive.count(),0);
    const base = await damage();
    await open();
    assert.match(await active.innerText(),/未選択/);
    assert.equal(await damage(),base);
    for (const width of [320,375,640,1150]) {
      await page.setViewportSize({width,height:800});
      const before = await positions();
      await skadi.click();
      assert.notEqual(await damage(),base);
      assert.match(await active.innerText(),/濁心スカジ\s*攻撃力/);
      assert.deepEqual(await positions(),before);
      await sora.click();
      assert.match(await active.innerText(),/ソラ/);
      assert.deepEqual(await positions(),before);
      assert.ok(await page.evaluate(() => document.body.scrollWidth <= document.body.clientWidth));
      await sora.click();
      await skadi.click();
      assert.equal(await damage(),base);
    }
    await skadi.click();
    const applied = await damage();
    const amount = await skadi.locator(".effect-label b").innerText();
    await back.click();
    assert.equal(await focus(),"inspire-list");
    assert.equal(await card.getAttribute("aria-pressed"),"true");
    assert.equal(await loc(".personal").isVisible(),true);
    assert.ok((await source.innerText()).includes(amount));
    assert.match(await source.innerText(),/濁心スカジ S2/);
    await receive.uncheck();
    assert.equal(await damage(),base);
    await open();
    assert.match(await active.innerText(),/受け取りOFF/);
    assert.equal(await skadi.getAttribute("aria-pressed"),"true");
    await back.click();
    await receive.check();
    assert.equal(await damage(),applied);
    await source.click();
    const pop = loc(".flyout:popover-open");
    assert.equal(await focus(),"skillNum");
    for (const width of [320,365,390,1150]) {
      await page.setViewportSize({width,height:800});
      const dials = pop.locator(".setting-dial");
      assert.equal(await dials.count(),2);
      assert.ok(await dials.evaluateAll(nodes => nodes.every(dial => {
        const select = dial.previousElementSibling;
        const field = select.getBoundingClientRect();
        const icon = dial.getBoundingClientRect();
        return icon.bottom <= field.top || icon.right <= field.left + parseFloat(getComputedStyle(select).paddingLeft);
      })),width + "pxで鼓舞の目盛りが特化・潜在の数値と重ならない");
    }
    await pop.locator('[data-field="skillLevel"]').selectOption("1");
    const atLevel1 = await active.innerText();
    await pop.locator('[data-field="buffPct"]').fill("20");
    assert.notEqual(await active.innerText(),atLevel1);
    const updated = await skadi.locator(".effect-label b").innerText();
    await page.keyboard.press("Escape");
    await back.click();
    assert.equal(await focus(),"inspire-applied");
    assert.ok((await source.innerText()).includes(updated));
    assert.notEqual(await damage(),applied);
    await source.click();
    assert.equal(await pop.locator('[data-action="toggle-inspire-source"]').count(),0);
    await page.keyboard.press("Escape");
    assert.equal(await skadi.getAttribute("aria-pressed"),"true");
    await skadi.click();
    await back.click();
    assert.equal(await focus(),"inspire-list");
    assert.equal(await damage(),base);
    await page.click("#buff-tile");
    assert.equal(await loc("#buff-search").inputValue(),"");
    assert.equal(await back.count(),0);

    // 通常版でも、HP未入力で敵の設定欄が開いていても鼓舞の選択肢まで到達できる。
    await page.setViewportSize({width:380,height:720});
    await openBaseForm(page, baseUrl+"/FrameKillCalculator");
    await page.click("#add-row-btn");
    await loc("[data-field=opName]").fill("ウァン");
    await loc("[data-field=opName]").press("Tab");
    await go.click();
    const toggle = loc('.inspire-only [data-action="toggle-inspire-source"][data-source-id="skadi2"]');
    const rect = await toggle.boundingBox();
    assert.ok(rect.y>0 && rect.y+rect.height<=720);
    await toggle.click();
    await back.click();
    await source.click();
    assert.equal(await focus(),"skillNum");
    await back.click();
    assert.equal(await receive.isChecked(),true);
    assert.deepEqual(errors,[]);
    console.log("PASS  個別バフと鼓舞の往復・直接編集・複数時の適用値・行ごとの受け取り・通常版");
  } finally { await page.close(); }
}
