// 天球儀は確定した撃破だけで駆動し、試算は確定値、選択、保存のいずれも書き換えない。
import assert from "node:assert/strict";

const demo = "/FrameKillCalculator?example=clockwork";
const card = '.personal .effect-toggle[data-buff-id="durian"]';
const total = page => page.locator("#verdict-numbers b").innerText();
const gear = page => page.locator(".dial-carrier").getAttribute("transform");
const rotating = async page => {
  await page.waitForFunction(previous =>
    document.querySelector(".dial-carrier").getAttribute("transform") !== previous,await gear(page));
};
async function still(page) {
  const angle = await gear(page);
  await page.waitForTimeout(125);
  assert.equal(await gear(page),angle);
}

async function checkShareArea(page) {
  assert.deepEqual(await page.locator("#share-url-btn").boundingBox(),await page.locator(".observation").boundingBox(),
    "共有操作はHPの有無にかかわらず結果カードの全面を使う");
}

async function checkCopyFeedback(page) {
  const share = page.getByRole("button",{name:"共有URLをコピー"});
  const feedback = page.locator(".damage-heading #share-feedback");
  const mark = page.locator(".share-mark");
  const amount = page.locator("#verdict-numbers b");
  const before = await amount.boundingBox();
  await page.evaluate(() => {
    Object.defineProperty(navigator,"clipboard",{configurable:true,value:{
      writeText:() => new Promise(resolve => { window.finishCopy = resolve; }),
    }});
  });
  await share.press("Enter");
  assert.equal(await feedback.textContent(),"","書き込みが完了するまで成功を表示しない");
  await page.evaluate(() => window.finishCopy());
  await feedback.filter({hasText:"✓ コピーしました"}).waitFor();
  await page.mouse.move(0,0);
  assert.equal(await mark.isVisible(),false);
  assert.deepEqual(await amount.boundingBox(),before);
  await mark.waitFor();
  assert.equal(await feedback.textContent(),"");
  assert.deepEqual(await amount.boundingBox(),before);
}

async function gauge(page) {
  await checkShareArea(page);
  const pos = await page.evaluate(() => {
    const rect = s => document.querySelector(s).getBoundingClientRect();
    const track = rect(".bar-track");
    const hp = rect(".dial-hp");
    return { x:rect(".dial-mark").left, start:track.left, width:track.width,
      hpCenter:hp.left+hp.width/2, face:rect(".observation").width,
      available:document.querySelector("#verdict-section").clientWidth,
      length:[...document.querySelectorAll(".bar-seg")].reduce((n,el) => n+el.getBoundingClientRect().width,0) };
  });
  assert.ok(Math.abs((pos.x-pos.start)/pos.width-.8) < .001,"敵HPは常に目盛りの80%地点");
  assert.ok(Math.abs(pos.hpCenter-pos.x)<1,"敵HPの数値は撃破ラインの下");
  assert.ok(Math.abs(pos.face-pos.available)<1,"天球儀とゲージが判定欄の全幅を使う");
  assert.equal(await page.locator(".hud-actions,.summary-key,.help-key,#verdict-suggestions,[data-fly=results],[data-fly=tips]").count(),0);
  assert.equal(await page.locator("#verdict-bar").count(),1);
  return pos;
}

async function compare(page,button) {
  const before = await total(page);
  const value = await button.getAttribute("aria-pressed");
  await button.hover();
  const prediction = page.locator(".forecast");
  await prediction.waitFor();
  const amount = await prediction.locator("b").innerText();
  const tiles = page.locator(".op-tile");
  const preview = await tiles.evaluateAll(items => items.map(el =>
    el.dataset.change?.slice(2) ?? el.querySelector(".tile-value").textContent));
  assert.equal(await total(page),before,"プレビュー中は合計を維持");
  assert.equal(await button.getAttribute("aria-pressed"),value);
  const diff = await page.locator(".damage-delta").innerText();
  if (await button.getAttribute("data-action") === "toggle-source-buff") {
    assert.ok((await page.locator(".preview-in-flyout").innerText()).includes(diff));
  } else {
    assert.equal(await button.locator(".preview-amount").innerText(),diff);
  }
  await button.click();
  assert.equal(await total(page),amount,"適用・解除の試算と確定後が一致");
  assert.deepEqual(await tiles.locator(".tile-value").allTextContents(),preview);
  assert.equal(await prediction.isHidden(),true);
  assert.equal(await page.locator(".preview-amount,.preview-in-flyout").count(),0);
}

// 3列で名前の長さ・条件の有無によって差分の位置がばらついていた幅。
async function cardPlacement(page) {
  async function preview(id,expected) {
    const button = page.locator(`.effect-toggle[data-buff-id="${id}"]`);
    await button.scrollIntoViewIfNeeded();
    const before = await button.boundingBox();
    await button.hover();
    const badge = button.locator(".preview-amount");
    assert.equal(await badge.getAttribute("data-operation"),"適用");
    assert.equal(await badge.innerText(),expected);
    assert.deepEqual(await button.boundingBox(),before);
    const pos = await badge.evaluate(tag => {
      const card = tag.closest(".effect-card");
      const outer = card.getBoundingClientRect(), rect = tag.getBoundingClientRect();
      return { top:rect.top-outer.top, right:outer.right-rect.right,
        clearance:card.querySelector(".effect-label").getBoundingClientRect().top-rect.bottom };
    });
    assert.ok(pos.top < 0 && pos.right >= 0 && pos.clearance >= 0,id + " の上辺に本文と重ならず表示");
    return [pos.top,pos.right];
  }
  const anchor = await preview("plasma","+3,381");
  assert.deepEqual(await preview("exusiai","+376"),anchor);
  await page.click("#buff-tile");
  assert.deepEqual(await preview("castle3","+751"),anchor);
  assert.deepEqual(await preview("silverash_alter","+3,261"),anchor);
  await page.click(".global-buff-head .show-unchanged");
  assert.deepEqual(await preview("yukari_s2","±0"),anchor);
  await page.keyboard.press("Escape");
  assert.equal(await page.locator(".preview-amount").count(),0);
}

async function desktop(page) {
  const loc = s => page.locator(s);
  const toggle = loc(".dial-clock-toggle");
  const buff = loc(card);
  const forecast = loc(".forecast");
  const mark = await gauge(page);
  assert.equal(await total(page),"34,268");
  assert.ok(Math.abs(mark.length/mark.width-.8*34268/35100)<.001);
  assert.equal(await loc(".damage-delta").isHidden(),true);
  await buff.scrollIntoViewIfNeeded();
  const pos = await buff.boundingBox();
  const panel = await loc(".observation").boundingBox();
  const hand = () => loc(".dial-hand").evaluate(el => el.style.transform);
  const initial = await hand();
  await buff.hover();
  assert.match(await forecast.innerText(),/適用後 36,146\s*余裕 1,046/);
  assert.equal(await loc(".damage-delta").innerText(),"+1,878");
  const change = buff.locator(".preview-amount");
  assert.equal(await change.getAttribute("data-operation"),"適用");
  assert.equal(await change.innerText(),"+1,878");
  assert.deepEqual(await buff.boundingBox(),pos);
  assert.equal(await loc(".op-tile[data-change]").getAttribute("data-change"),"→ 8,034");
  assert.equal(await loc(".dial-ghost").isVisible(),true);
  assert.equal(await loc(".dial-forecast.projected").count(),1);
  assert.equal(await hand(),initial);
  assert.equal(await toggle.isHidden(),true);
  await still(page);
  await page.keyboard.press("Escape");
  assert.equal(await forecast.isHidden(),true);
  assert.equal(await loc(".op-tile[data-change]").count(),0);
  await compare(page,loc('.personal .effect-toggle[data-buff-id="exusiai"]'));
  assert.notEqual(await hand(),initial);
  assert.equal(await toggle.isHidden(),true);
  await compare(page,buff);
  await rotating(page);
  assert.equal(await loc(".observation.locked").count(),1);
  assert.equal(await toggle.isVisible(),true);
  assert.deepEqual(await loc(".observation").boundingBox(),panel);
  assert.deepEqual(await buff.boundingBox(),pos);
  assert.equal((await gauge(page)).x,mark.x);
  const svg = await loc(".dial-vault").elementHandle();
  await compare(page,loc('.personal .effect-toggle[data-buff-id="exusiai"]'));
  assert.equal(await svg.evaluate(el => el.isConnected),true,"達成中の再描画で天球儀を作り直さない");
  await rotating(page);
  await toggle.click();
  await still(page);
  await page.reload();
  await toggle.waitFor();
  assert.equal(await toggle.getAttribute("aria-label"),"天球儀を動かす");
  await still(page);
  await toggle.click();
  await rotating(page);
  await page.emulateMedia({reducedMotion:"reduce"});
  await page.waitForFunction(() => document.querySelector(".dial-clock-toggle.dial-paused"));
  await still(page);
  await buff.focus();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Shift+Tab");
  await forecast.waitFor();
  assert.match(await forecast.innerText(),/解除後 34,268\s*あと 832/);
  assert.equal(await change.getAttribute("data-operation"),"解除");
  assert.equal(await change.innerText(),"−1,878");
  await page.keyboard.press("Space");
  assert.equal(await total(page),"34,268");
  assert.equal(await forecast.isHidden(),true,"フォーカス復元で逆の試算が出ない");
  assert.equal(await toggle.isHidden(),true);
  await page.keyboard.press("Enter");
  assert.equal(await total(page),"36,146");
  assert.equal(await buff.locator(".effect-star").evaluate(el => el.getAnimations().length),0,"動きの軽減時は星を瞬かせない");
  await still(page);
  assert.equal(await loc(".observation").evaluate(el => el.getAnimations({subtree:true}).length),0);
  await buff.click();

  // 鼓舞の直接編集、受け取り、全体バフのSolo/全員、効果なしでも確定値と同じ。
  await page.click('[data-field="inspire-list"]');
  await compare(page,loc('.effect-toggle[data-source-id="skadi2"]'));
  await page.click('[data-fly="bard-skadi2"]');
  const sourceBuff = loc('.flyout:popover-open [data-action="toggle-source-buff"]').first();
  await sourceBuff.hover();
  assert.match(await loc(".preview-in-flyout").innerText(),/合計/);
  await compare(page,sourceBuff);
  await page.keyboard.press("Escape");
  await page.click('[data-action="back-from-inspire"]');
  await compare(page,loc(".inspire-card .check-label"));
  await page.click("#buff-tile");
  const castle = loc('.effect-toggle[data-buff-id="castle3"]');
  await compare(page,castle);
  await loc("[data-field=solo]").nth(1).click();
  await compare(page,castle);
  await loc("[data-field=solo]").nth(1).click();
  await compare(page,loc('.effect-toggle[data-source-id="skadi2"]'));

  await page.click("#enemy-plate");
  const hp = loc("#enemy-hp");
  await hp.fill("1");
  assert.equal(await loc(".beyond").count(),1);
  assert.equal((await gauge(page)).x,mark.x);
  await hp.fill("0");
  assert.equal(await loc(".dial-mark").isHidden(),true);
  assert.equal(await toggle.isHidden(),true);
  await checkShareArea(page);
  await hp.fill("123456789");
  await page.keyboard.press("Escape");
  for (const width of [320,366,390,600,612,870,1200]) {
    await page.setViewportSize({width,height:830});
    await gauge(page);
    assert.ok(await page.evaluate(() => document.body.scrollWidth <= document.body.clientWidth));
    // ウァン本人と碁石で2枚。4列に入るときはスクロール不要、3列なら横に送れる。
    const strip = await loc("#deck-tiles").evaluate(el => ({capacity:el.clientWidth, content:el.scrollWidth}));
    if (width >= 600) assert.equal(strip.content <= strip.capacity+1,strip.capacity >= 760);
  }
}

async function touch(page) {
  const buff = page.locator(card);
  await gauge(page);
  const predicted = page.locator(".forecast");
  const cdp = await page.context().newCDPSession(page);
  const finger = (type,touchPoints=[]) => cdp.send("Input.dispatchTouchEvent",{type,touchPoints});
  await buff.evaluate(el => el.scrollIntoView({block:"center"}));
  const {x,y} = await buff.boundingBox();
  await finger("touchStart",[{x:x+22,y:y+23}]);
  await predicted.waitFor();
  assert.match(await predicted.innerText(),/適用後 36,146/);
  assert.equal(await buff.locator(".preview-amount").getAttribute("data-operation"),"適用");
  const readout = await page.locator(".dial-read").boundingBox();
  assert.ok(readout.x+readout.width < (await page.locator(".dial-hp").boundingBox()).x);
  assert.equal(await total(page),"34,268");
  await finger("touchEnd");
  await predicted.waitFor({state:"hidden"});
  assert.equal(await buff.getAttribute("aria-pressed"),"false");
  await buff.tap();
  assert.equal(await total(page),"36,146");
  assert.equal(await buff.getAttribute("aria-pressed"),"true");

  // クリップボードが使えない場合も同じURLを手動コピーできる。再生操作やスクロールでは共有しない。
  await page.evaluate(() => {
    Object.defineProperty(navigator,"clipboard",{value:undefined,configurable:true});
    scrollTo(0,0);
  });
  const fallback = page.locator("#share-fallback");
  const toggle = page.locator(".dial-clock-toggle");
  await toggle.tap();
  assert.equal(await toggle.getAttribute("aria-label"),"天球儀を動かす");
  assert.equal(await fallback.isVisible(),false);
  const cardRect = await page.locator(".observation").boundingBox();
  const point = dy => [{x:cardRect.x+48,y:cardRect.y+85-dy}];
  // 慣性スクロール中のタップはブラウザーが停止操作として消費し、click にならない。
  await page.evaluate(() => {
    document.addEventListener("scrollend", function finished() {
      if (scrollY <= 0) return;
      document.removeEventListener("scrollend",finished);
      window.shareSwipeFinished = true;
    });
  });
  // 実行環境の速度でフリックにならないよう、指を止めてから離す時刻を指定する。
  const start = Date.now() / 1000 - .42;
  const swipe = (type,touchPoints,t) => cdp.send("Input.dispatchTouchEvent",{type,touchPoints,timestamp:start+t});
  await swipe("touchStart",point(0),0);
  await swipe("touchMove",point(28),.09);
  await swipe("touchMove",point(65),.18);
  await swipe("touchEnd",[],.42);
  await page.waitForFunction(() => window.shareSwipeFinished && scrollY > 0);
  assert.equal(await fallback.isVisible(),false);
  const afterScroll = await page.locator(".observation").boundingBox();
  await page.touchscreen.tap(afterScroll.x+48,afterScroll.y+50);
  await fallback.waitFor();
  assert.equal(await page.locator("#share-feedback").textContent(),"");
  assert.ok(await fallback.locator("input").evaluate(el => el.value.startsWith(location.href+"#state=") &&
    el.readOnly && el.selectionStart===0 && el.selectionEnd===el.value.length));
  await page.keyboard.press("Escape");
  assert.equal(await fallback.isVisible(),false);
  assert.equal(await total(page),"36,146");

  await page.setViewportSize({width:740,height:360});
  await buff.evaluate(el => el.scrollIntoView({block:"center"}));
  const area = await buff.boundingBox();
  await finger("touchStart",[{x:area.x+12,y:area.y+12}]);
  await predicted.waitFor();
  assert.ok((await page.locator("#buff-preview-live").boundingBox()).width>40);
  await finger("touchCancel");
  assert.equal(await predicted.isHidden(),true);
  assert.equal(await total(page),"36,146");
}

export async function runObservatoryScenario(browser,baseUrl) {
  for (const width of [1200,769,390]) {
    const mobile = width === 390;
    const viewport = {width,height:mobile ? 844 : 920};
    const page = await browser.newPage({viewport,hasTouch:mobile,isMobile:mobile,reducedMotion:"no-preference"});
    page.setDefaultTimeout(6000);
    const errors = [];
    page.on("pageerror",e => errors.push(e.message));
    try {
      await page.goto(baseUrl+demo);
      await page.locator(card).waitFor();
      if (mobile) await touch(page);
      else if (width === 769) {
        await cardPlacement(page);
        await checkCopyFeedback(page);
      }
      else await desktop(page);
      assert.deepEqual(errors,[]);
    } finally {
      await page.close();
    }
  }
  console.log("PASS  バフの試算・確定・解除、撃破位置、天球儀の駆動と停止、キーボード・長押し");
}
