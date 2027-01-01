// 狭い画面の操作。キーボードで見える範囲が縮んでも敵の数値を入力でき、
// 下へスクロールすると結果と編集中の対象だけが上端に残ることを確かめる。
import assert from "node:assert/strict";

const phone = {viewport:{width:393,height:660},hasTouch:true,isMobile:true};
const text = (page,name) => page.locator("#summary-bar " + name).innerText();
const scrollTo = async (page,y) => {
  await page.evaluate(y => window.scrollTo(0,y),y);
  await page.waitForTimeout(60);
  // 帯の出入りの動きが終わってから位置を測る。
  await page.evaluate(() => Promise.all(document.getElementById("summary-bar").getAnimations().map(a => a.finished.catch(() => {}))));
};

async function open(browser,baseUrl,example,options = phone) {
  const page = await browser.newPage(options);
  page.setDefaultTimeout(8000);
  const errors = [];
  page.on("pageerror",e => errors.push(e.message));
  await page.goto(baseUrl + "/FrameKillCalculator?example=" + example);
  await page.locator(".op-tile").nth(2).waitFor();
  return { page,errors };
}

// iOS ではページの大きさが変わらず、見える範囲だけが縮んで下へずれる。
function panViewport() {
  const view = {width:innerWidth,height:innerHeight,offsetTop:0,offsetLeft:0,scale:1};
  const viewport = new EventTarget();
  for (const key in view) Object.defineProperty(viewport,key,{get:() => view[key]});
  Object.defineProperty(window,"visualViewport",{configurable:true,value:viewport});
  window.showKeyboard = () => {
    view.height = 330;
    viewport.dispatchEvent(new Event("resize"));
    view.offsetTop = 200;
    viewport.dispatchEvent(new Event("scroll"));
  };
}

async function typeUnderKeyboard(page,selector,value,keyboard) {
  const field = page.locator(selector);
  await field.tap();
  await keyboard();
  await page.waitForTimeout(80);
  const state = await field.evaluate(el => {
    const box = el.closest(".flyout"), view = visualViewport;
    const inner = el.getBoundingClientRect(), outer = box.getBoundingClientRect();
    return { open:box.matches(":popover-open"),focused:document.activeElement === el,
      font:parseFloat(getComputedStyle(el).fontSize),
      above:inner.top - Math.max(outer.top + box.querySelector(".fly-header").offsetHeight,view.offsetTop),
      below:Math.min(outer.bottom,view.offsetTop + view.height) - inner.bottom };
  });
  assert.ok(state.open && state.focused,selector + " を押しても設定を閉じない");
  assert.ok(state.above >= 0 && state.below >= 0,selector + " が見える範囲に残る " + JSON.stringify(state));
  assert.ok(state.font >= 16,"iOS の自動拡大が起きない文字の大きさ");
  await page.keyboard.press("ControlOrMeta+A");
  await page.keyboard.type(value);
  assert.equal(await field.inputValue(),value);
  assert.equal(await field.evaluate(el => document.activeElement === el),true,"入力中の再描画でもフォーカスを保つ");
}

async function keyboardScenario(browser,baseUrl) {
  // ページごと縮むブラウザーと、見える範囲だけを動かすブラウザーの両方を通す。
  for (const pan of [false,true]) {
    const { page,errors } = await open(browser,baseUrl,"roster");
    try {
      if (pan) {
        await page.addInitScript(panViewport);
        await page.reload();
        await page.locator(".op-tile").nth(2).waitFor();
      }
      const keyboard = async () => {
        if (pan) return page.evaluate(() => window.showKeyboard());
        await page.setViewportSize({width:393,height:330});
        await page.evaluate(() => window.scrollBy(0,180));
      };
      await page.locator("#enemy-plate").tap();
      for (const [selector,value] of [["#enemy-hp","31000"],["#enemy-def","700"],["#enemy-res","20"],["#enemy-weight","5"]]) {
        await typeUnderKeyboard(page,selector,value,keyboard);
      }
      assert.match(await page.locator("#enemy-plate").innerText(),/31,000/);
      await page.locator(".flyout:popover-open .fly-close").tap();
      await page.setViewportSize(phone.viewport);
      await scrollTo(page,0);
      // 編成側の設定も、開いたボタンが画面の外へ出るほど動いても入力を続けられる。
      await page.locator('[data-fly="growth"]').tap();
      await typeUnderKeyboard(page,'.flyout:popover-open [data-field="level"]',"80",async () => {
        await keyboard();
        await page.evaluate(() => window.scrollBy(0,400));
      });
      assert.deepEqual(errors,[]);
    } finally { await page.close(); }
  }
}

async function summaryScenario(browser,baseUrl) {
  const { page,errors } = await open(browser,baseUrl,"roster");
  const bar = page.locator("#summary-bar");
  const hudTop = () => page.locator("#hud").evaluate(el => el.getBoundingClientRect().top);
  try {
    assert.equal(await bar.isVisible(),false,"上端では元の表示だけ");
    await page.locator('.detail-nav [data-section="buffs"]').tap();
    await scrollTo(page,0);
    // 1pxずつ境目を越えても、ページの高さと位置は変わらず、切り替わりは往復で1回ずつ。
    const walk = await page.evaluate(async () => {
      const summary = document.getElementById("summary-bar");
      const height = document.getElementById("app").offsetHeight;
      const frame = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const states = [];
      let moved = false, lost = false;
      for (const range of [[100,360,2],[360,100,-2]]) {
        for (let y=range[0];y!==range[1];y+=range[2]) {
          window.scrollTo(0,y);
          await frame();
          moved ||= window.scrollY !== y || document.getElementById("app").offsetHeight !== height;
          states.push(summary.classList.contains("is-shown"));
          lost ||= !states.at(-1) && document.querySelector("#verdict-numbers b").getBoundingClientRect().top < 0;
        }
      }
      return { moved,lost,changes:states.filter((v,i) => i && v !== states[i-1]).length };
    });
    assert.deepEqual(walk,{moved:false,lost:false,changes:2},"境目でちらつかず、位置も跳ねず、合計はいつも見えている");

    // 編成の下半分が残っている境目でも、帯が手前に出て押せる。
    await scrollTo(page,300);
    assert.ok(await bar.evaluate(el => {
      const r = el.getBoundingClientRect();
      return [8,r.height/2,r.height-4].every(y => el.contains(document.elementFromPoint(r.width/2,y)));
    }),"帯を元の表示の後ろに隠さない");
    await scrollTo(page,560);
    assert.equal(await bar.isVisible(),true);
    const box = await bar.boundingBox();
    assert.ok(box.y === 0 && box.height <= 60,"帯は画面の上端の1割以下");
    assert.ok(await hudTop() < -200,"敵の情報と編成は固定しない");
    assert.equal(await text(page,"b"),await page.locator("#verdict-numbers b").innerText());
    assert.equal(await text(page,".summary-state"),"撃破できる");
    assert.equal(await text(page,".summary-name"),await page.locator(".op-tile[aria-pressed=true] .tile-name").innerText());
    assert.doesNotMatch(await bar.innerText(),/防御|術耐性/);

    // 帯だけが見える位置でも、長押しの試算が読める。
    const before = await text(page,"b");
    const buff = page.locator('.personal .effect-toggle[aria-pressed="false"]').first();
    await buff.scrollIntoViewIfNeeded();
    await page.waitForTimeout(60);
    const point = await buff.boundingBox();
    const finger = await page.context().newCDPSession(page);
    await finger.send("Input.dispatchTouchEvent",{type:"touchStart",touchPoints:[{x:point.x+20,y:point.y+20}]});
    await page.locator("#summary-bar.is-preview").waitFor();
    assert.equal(await text(page,".summary-label"),"適用後");
    assert.equal(await text(page,"b"),await page.locator(".forecast b").innerText());
    await finger.send("Input.dispatchTouchEvent",{type:"touchEnd",touchPoints:[]});
    await page.locator("#summary-bar:not(.is-preview)").waitFor();
    assert.equal(await text(page,"b"),before);

    // 帯から全体を開いても読んでいた位置は動かず、敵の設定に入れる。
    const at = await page.evaluate(() => scrollY);
    await bar.tap();
    assert.equal(await bar.isVisible(),false);
    assert.ok(Math.abs(await hudTop()) < 1);
    assert.equal(await page.evaluate(() => scrollY),at);
    await page.locator("#enemy-plate").tap();
    await page.fill("#enemy-hp","99999");
    await page.locator(".flyout:popover-open .fly-close").tap();
    assert.equal(await page.evaluate(() => scrollY),at,"敵の設定を開閉しても読んでいた位置を保つ");
    await scrollTo(page,at-60);
    assert.equal(await bar.isVisible(),true,"続きを読み始めたら帯に戻る");
    assert.equal(await text(page,".summary-state"),"足りない");
    await bar.tap();
    await page.locator(".op-tile").nth(1).tap();
    await page.locator('.detail-nav [data-section="buffs"]').tap();
    await scrollTo(page,at);
    assert.equal(await text(page,".summary-name"),await page.locator(".op-tile").nth(1).locator(".tile-name").innerText());

    // 本文のリンクから敵の設定を開いたときも、対応する欄を上端に出す。
    await page.evaluate(() => document.getElementById("enemy-plate").click());
    assert.ok(Math.abs(await hudTop()) < 1);
    await page.keyboard.press("Escape");
    await scrollTo(page,at-58);
    await bar.press("Enter");
    await page.keyboard.press("Escape");
    assert.equal(await bar.evaluate(el => document.activeElement === el),true);

    await bar.tap();
    await page.locator("#buff-tile").tap();
    await scrollTo(page,700);
    assert.equal(await text(page,".summary-name"),"全体バフ");
    for (const width of [320,360,430,595]) {
      await page.setViewportSize({width,height:660});
      assert.ok(await page.evaluate(() => document.body.scrollWidth <= document.body.clientWidth));
      assert.ok(await page.locator(".summary-result").evaluate(el => el.scrollWidth <= el.clientWidth),width + "pxで結果が欠けない");
    }
    await page.setViewportSize({width:1200,height:740});
    await page.waitForTimeout(60);
    assert.equal(await bar.isVisible(),false);
    assert.equal(await page.locator("#hud").evaluate(el => getComputedStyle(el).position),"sticky","PC幅では元の固定表示");
    assert.deepEqual(errors,[]);
  } finally { await page.close(); }
}

export async function runMobileScenario(browser,baseUrl) {
  await keyboardScenario(browser,baseUrl);
  await summaryScenario(browser,baseUrl);
  console.log("PASS  狭い画面でのキーボード入力と、スクロール中の結果の帯");
}
