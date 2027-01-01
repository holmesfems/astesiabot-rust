// 狭い画面の操作。キーボードで見える範囲が縮んでも敵の数値を入力できることを確かめる。
import assert from "node:assert/strict";

const phone = {viewport:{width:393,height:660},hasTouch:true,isMobile:true};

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
      await page.evaluate(() => window.scrollTo(0,0));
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

export async function runMobileScenario(browser,baseUrl) {
  await keyboardScenario(browser,baseUrl);
  console.log("PASS  狭い画面でのキーボード入力");
}
