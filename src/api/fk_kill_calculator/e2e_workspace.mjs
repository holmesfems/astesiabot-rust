// 公開URLを経由して、共通ナビ、旧形式の読み込み、編成例との分離、共有を確かめる。
import assert from "node:assert/strict";

// FK 専用版で保存した Ash S3 の400%弾。entryKey、重量、素質の指定はまだ無い。
const previous = {
  v: 1, enemy: { hp: 5000, def: 110, res: 0, defFlat: 0, defPct: 0, resFlat: 0, vulnPct: 0 },
  rows: [{
    opId: "char_456_ash", entryIdx: 1, dmgType: "physical", potential: 5, elite: 2,
    level: 90, trust: 100, skillLevel: 10, moduleId: "uniequip_002_ash", moduleLv: 3,
    multiplier: 4, selfPct: 0, hits: 1, buffPct: 0, buffFlat: 0, dmgMult: 1, ignoreDef: 0,
    buffIds: [], specialOn: true, inspireOn: true, extraParts: [], stones: [],
  }],
  globalBuffIds: [], globalBuffLevels: {}, inspire: { sources: {} },
};

// 最初の画面のボタンと3人の編成例。前の例を保存した端末でも、いまの例から始まる。
async function checkExamples(browser,baseUrl) {
  const page = await browser.newPage({viewport:{width:390,height:844}});
  page.setDefaultTimeout(9000);
  const names = () => page.locator(".op-tile .tile-name").allTextContents();
  const verdict = () => page.locator("#verdict-section").innerText();
  try {
    await page.goto(baseUrl + "/FrameKillCalculator");
    await page.getByRole("button",{name:"ブレイズ S3 で試す",exact:true}).click();
    await page.locator(".row-expanded").waitFor();
    assert.deepEqual(await names(),["ブレイズ"]);
    assert.match(await page.locator(".attack-summary").innerText(),/400%/);
    assert.equal(await page.locator(".op-tile .tile-value").innerText(),"6,656");

    await page.goto(baseUrl + "/FrameKillCalculator?example=slash");
    await page.locator(".follow-main").waitFor();
    assert.match(await verdict(),/撃破できる/);
    await page.click(".unit-card:has(.follow-main) [data-kind=本人] .line-toggle");
    assert.match(await verdict(),/足りない/);
    assert.equal(await page.locator(".follow-main b").innerText(),await page.locator("#verdict-numbers b").first().innerText());
    await page.click(".follow-main");
    await page.click(".follow-remove");
    assert.equal(await page.locator("#verdict-numbers b").first().innerText(),"0");
    assert.equal(await page.locator("[data-field=enabled]").getAttribute("aria-pressed"),"false");

    const old = { ...previous, enemy:{...previous.enemy,hp:30000} };
    await page.evaluate(state => {
      localStorage.setItem("fkc-state-v1-sample-clockwork",JSON.stringify(state));
      localStorage.setItem("fkc-growth-v1-clockwork-char_017_huang",JSON.stringify({elite:0,level:1}));
    },old);
    await page.goto(baseUrl + "/FrameKillCalculator?example=clockwork");
    await page.locator(".op-tile").nth(2).waitFor();
    assert.deepEqual(await names(),["ブレイズ","ウァン","碁石","焔狐竜オーキッド"]);
    assert.match(await verdict(),/足りない\s*あと\s*832/);
    await page.click('.personal .effect-toggle[data-buff-id="durian"]');
    assert.match(await verdict(),/撃破できる\s*余裕\s*1,046/,"バフを1つ足すと撃破できる");
    await page.waitForFunction(() => JSON.parse(localStorage.getItem("fkc-state-v1-sample-clockwork-3"))?.rows[0].buffIds.length);
    await page.reload();
    await page.locator(".op-tile").nth(2).waitFor();
    assert.match(await verdict(),/余裕\s*1,046/,"編集した編成例は次回も残る");
    assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem("fkc-state-v1-sample-clockwork"))),old,"前の例の編集は消さない");
  } finally { await page.close(); }
}

async function checkLoading(browser,baseUrl) {
  const page = await browser.newPage({viewport:{width:320,height:720},reducedMotion:"no-preference"});
  page.setDefaultTimeout(8000);
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  let requests = 0;
  await page.route("**/catalog.json*",async route => {
    requests++;
    await gate;
    await route.continue();
  });
  try {
    await page.goto(baseUrl+"/FrameKillCalculator?example=roster",{waitUntil:"domcontentloaded"});
    const loader = page.locator("#star-loader");
    assert.equal(await loader.evaluate(el=>getComputedStyle(el).animationDelay),"0.3s");
    await page.waitForFunction(()=>getComputedStyle(document.querySelector("#star-loader")).opacity==="1");
    const turning = () => loader.locator(".sky-dial").evaluate(el=>el.getAnimations().length);
    assert.equal(await turning(),1);
    assert.ok(await loader.evaluate(el=>el.scrollWidth<=el.clientWidth));
    await page.emulateMedia({reducedMotion:"reduce"});
    assert.equal(await turning(),0);
    release();
    await page.locator(".op-tile").first().waitFor();
    assert.equal(requests,1);
    assert.equal(await loader.count(),0);
    assert.equal(await page.locator("#app").evaluate(el=>el.getAnimations().length),0);
    await page.route("**/catalog.json*",route=>route.fulfill({status:503,body:"{}"}));
    await page.reload({waitUntil:"domcontentloaded"});
    await page.getByText("計算機の読み込みに失敗しました。",{exact:false}).waitFor();
    assert.equal(await loader.count(),0);
  } finally {
    release();
    await page.close();
  }
}

export async function runWorkspaceScenario(browser,baseUrl) {
  await checkLoading(browser,baseUrl);
  await checkExamples(browser,baseUrl);
  const url = baseUrl + "/FrameKillCalculator";
  const context = await browser.newContext({viewport:{width:390,height:844}});
  const errors = [];
  context.on("weberror",e=>errors.push(e.error().message));
  // 実際のクリップボードには書かず、コピー対象だけを取得する。
  await context.addInitScript(() => {
    Object.defineProperty(navigator,"clipboard",{value:{writeText:async url=>{ window.copied = url; }}});
  });
  const page = await context.newPage();
  page.setDefaultTimeout(9000);
  const total = () => page.locator("#verdict-numbers b").first().innerText();
  const checkAsh = async () => {
    await page.locator(".op-tile").filter({hasText:"Ash"}).waitFor();
    assert.equal(await total(),"2,654");
    assert.match(await page.locator(".op-tile").innerText(),/S3\/400%/);
    assert.match(await page.locator("#enemy-plate").innerText(),/5,000/);
    assert.equal(page.url(),url);
  };
  try {
    await page.goto(baseUrl + "/");
    const home = page.locator('a[href="/FrameKillCalculator"]').first();
    assert.ok(await home.count());
    await page.goto(url);
    await page.locator("#empty-panel input").waitFor();
    assert.equal(await page.locator("h1").innerText(),"星詠みの作戦室");
    assert.equal(await page.locator(".toolnav-bar [aria-current=page]").innerText(),"ダメージ計算機");
    assert.equal(await page.locator('#lab-switcher,#lab-pages,meta[name="robots"][content="noindex"]').count(),0);
    assert.match(await page.locator("script[src$='/lab/full.js']").getAttribute("src"),/\/static\/v\d+\//);
    await page.click(".try-examples a");
    await page.locator(".op-tile").nth(2).waitFor();
    assert.equal(page.url(),url+"?example=clockwork");
    assert.ok(await page.evaluate(()=>document.body.scrollWidth<=document.body.clientWidth));
    await page.click("#roster-workspace");
    await page.locator("#empty-panel input").waitFor();
    await page.fill("#empty-panel input","予願 S3");
    await page.keyboard.press("Enter");
    await page.locator(".brief").waitFor();
    assert.match(await page.locator(".op-tile").innerText(),/予願アンジェリーナ/);
    const original = await page.locator(".verdict-diff b").innerText();
    await page.waitForFunction(()=>JSON.parse(localStorage.getItem("fkc-state-v1"))?.rows.length===1);
    assert.equal(await page.evaluate(()=>localStorage.getItem("fkc-state-v1-preview")),null);
    await page.click("#share-url-btn");
    await page.waitForFunction(()=>window.copied);
    const shared = await page.evaluate(()=>window.copied);
    assert.ok(shared.startsWith(url+"#state="));
    assert.equal(await page.evaluate(()=>JSON.parse(window.LZString.decompressFromEncodedURIComponent(window.copied.split("#state=")[1])).enemyBook),undefined);
    await page.goto("about:blank");
    await page.goto(shared);
    assert.equal(await page.locator(".verdict-diff b").innerText(),original);
    assert.equal(page.url(),url);
    const hash = await page.evaluate(state=>"#state="+window.LZString.compressToEncodedURIComponent(JSON.stringify(state)),previous);
    await page.goto(url+hash);
    await checkAsh();
    await page.reload();
    await checkAsh();
    await page.goto(baseUrl + "/");
    await page.evaluate(state=>localStorage.setItem("fkc-state-v1",JSON.stringify(state)),previous);
    await page.setViewportSize({width:1280,height:740});
    await page.goto(url);
    await checkAsh();
    await page.click(".detail-nav [data-section=buffs]");
    await page.evaluate(()=>window.scrollTo(0,document.body.scrollHeight));
    const gap = await page.evaluate(()=>document.querySelector("#hud").getBoundingClientRect().top -
      document.querySelector(".toolnav-bar").getBoundingClientRect().bottom);
    assert.ok(Math.abs(gap)<2,"計算結果はツールバーの直下に固定");
    assert.equal(await page.locator("#page-footer-actions,#verdict-suggestions").count(),0);
    assert.deepEqual(errors,[]);
    console.log("PASS  公開ページの初回操作・独立した編成例・共有URL・旧FKの復元・ナビと結果の位置");
  } finally { await context.close(); }
}
