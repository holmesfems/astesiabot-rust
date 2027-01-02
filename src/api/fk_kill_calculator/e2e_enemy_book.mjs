// 試作の敵リスト。履歴、編集中の敵と共有先のブラウザーの状態を混ぜない。
import { leadWithAngelina } from "./e2e_base.mjs";
import assert from "node:assert/strict";
import { loadBook, RECENT_LIMIT, switchEnemy, uniqueEnemyName } from "./static/ui/enemy_book.js";

function checkHistory() {
  const state = {enemy:{weight:null},enemyName:"敵1"};
  const book = loadBook(state,null,false);
  book.pinned = true;
  for (let i=0;i<RECENT_LIMIT+5;i++) {
    const name = uniqueEnemyName(book,state);
    assert.equal([state,...book.others].some(p => p.enemyName === name),false);
    switchEnemy(book,state,{enemyName:name,enemy:{hp:i+1}},true);
  }
  assert.equal(book.others.length,RECENT_LIMIT+1);
  assert.equal(book.others.filter(p=>p.pinned)[0].enemyName,"敵1");
  const stored = { ...state,enemyBook:book };
  const fromShare = {enemyName:"共有",enemy:{hp:555}};
  const merged = loadBook(fromShare,stored,true);
  assert.equal(merged.others[0].enemy.hp,state.enemy.hp);
  assert.equal(merged.others.some(p=>p.pinned),true);
  assert.equal(merged.pinned,false);
}

export async function runEnemyBookScenario(browser,baseUrl) {
  checkHistory();
  const context = await browser.newContext({permissions:["clipboard-read","clipboard-write"],viewport:{width:550,height:840}});
  const page = await context.newPage();
  page.setDefaultTimeout(6000);
  const errors = [];
  page.on("pageerror",err => errors.push(err.message));
  const loc = key => page.locator(key);
  const button = name => loc('[data-action="' + name + '"]');
  const press = name => button(name).click();
  const choose = text => button("pick-enemy").filter({hasText:text}).first().click();
  const select = text => button("switch-enemy").filter({hasText:text}).first().click();
  const search = async code => {
    await page.fill("#stage-query",code);
    await button("pick-stage").first().click();
    await button("pick-enemy").first().waitFor();
  };
  const name = () => loc(".plate-name .target-name").innerText();
  const open = () => page.click("#enemy-plate");
  const reload = async () => { await page.reload(); await open(); };
  const rename = async value => {
    await press("rename-enemy");
    await page.fill("#enemy-name",value);
    await page.press("#enemy-name","Enter");
  };
  const hp = () => loc("#enemy-hp").inputValue();
  const diff = async (label,expected) => {
    await button("stage-difficulty").filter({hasText:label}).click();
    await page.waitForFunction(n=>document.getElementById("enemy-hp").value===n,String(expected));
  };
  const value = '試験用 <b> & "敵"';
  try {
    await page.goto(baseUrl+"/FrameKillCalculator?example=roster");
    await loc(".op-tile").nth(2).waitFor();
    await leadWithAngelina(page);
    await open();
    assert.equal(await name(),"敵1");
    await press("enemy-list");
    await press("new-enemy");
    assert.equal(await name(),"敵2");
    await rename(value);
    assert.equal(await name(),value);
    assert.equal(await loc(".target-name b").count(),0);
    await page.fill("#enemy-hp","9999");
    await press("pin-enemy");
    await search("TD-8");
    assert.equal(await hp(),"9999","敵を決定するまでは元の値を使う");
    await reload();
    await button("pick-enemy").first().waitFor();
    await choose("ナキトサカ");
    assert.equal(await name(),"ナキトサカ");
    assert.equal(await hp(),"4000");
    assert.match(await loc("#enemy-plate").innerText(),/重量 0 → -1/);
    assert.equal(await loc("#enemy-weight").inputValue(),"0");
    assert.equal(await loc("#stage-query").count(),0);
    assert.equal(await loc(".target-edit .target-code").innerText(),"TD-8");
    assert.equal(await loc(".plate-name .target-code").innerText(),"TD-8");
    assert.equal(await loc(".plate-label").innerText(),"敵");
    await page.fill("#enemy-def","322");
    await page.click("#enemy-frozen");
    await reload();
    await button("open-enemies").waitFor();
    assert.equal(await loc("#enemy-def").inputValue(),"322");
    await press("change-stage");
    assert.equal(await loc("#stage-query").inputValue(),"TD-8");
    await page.keyboard.press("Escape");
    assert.equal(await loc("#enemy-def").inputValue(),"322");
    await press("open-enemies");
    assert.match(await loc('[data-action="pick-enemy"][aria-current="true"]').innerText(),/ナキトサカ/);
    await choose("オオグライ");
    await press("enemy-list");
    await select("ナキトサカ");
    assert.match(await loc("#enemy-plate").innerText(),/重量 0 → -1/);
    assert.equal(await loc("#enemy-def").inputValue(),"322");
    assert.equal(await loc("#enemy-frozen").getAttribute("aria-pressed"),"true");
    await press("reset-enemy");
    assert.equal(await loc("#enemy-def").inputValue(),"100");
    await press("enemy-list");
    await select(value);
    assert.equal(await hp(),"9999");
    assert.equal(await button("pin-enemy").getAttribute("aria-pressed"),"true");
    await press("enemy-list");
    await press("copy-enemy");
    assert.equal(await hp(),"9999");
    assert.notEqual(await name(),value);
    await page.fill("#enemy-hp","999");
    await press("enemy-list");
    await button("confirm-delete").first().click();
    await press("cancel-delete");
    await select(value);
    assert.equal(await hp(),"9999");
    await press("enemy-list");
    await button("confirm-delete").first().click();
    await press("delete-enemy");
    assert.equal(await loc(".enemy-list-row").filter({hasText:"(2)"}).count(),0);
    await loc(".enemy-line [data-action=enemy-back]").click();
    await search("5-10");
    await choose("メフィスト");
    await diff("強襲",126000);
    const count = await loc(".enemy-list-key b").innerText();
    await diff("通常",28000);
    await diff("強襲",126000);
    assert.equal(await loc(".enemy-list-key b").innerText(),count);
    await press("open-enemies");
    await reload();
    await loc('[data-action="pick-enemy"][aria-current="true"]').waitFor();
    assert.equal(await loc('[data-action="stage-difficulty"][aria-pressed="true"]').innerText(),"強襲");
    await press("change-stage");
    await button("pick-stage").first().click();
    await button("pick-enemy").first().waitFor();
    assert.equal(await loc('[data-action="stage-difficulty"][aria-pressed="true"]').innerText(),"強襲");
    await choose("メフィスト");
    await page.route("**/stage.json*",route=>route.abort());
    await reload();
    await button("retry-stage").waitFor();
    assert.match(await loc(".stage-name").innerText(),/強襲/);
    assert.equal(await name(),"メフィスト");
    assert.equal(await hp(),"126000");
    await page.unroute("**/stage.json*");
    await press("retry-stage");
    await button("open-enemies").waitFor();
    assert.equal(await loc('[data-action="stage-difficulty"][aria-pressed="true"]').innerText(),"強襲");
    for (const width of [320,375,600,1200]) {
      await page.setViewportSize({width,height:740});
      await page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))));
      for (const selector of ["#enemy-plate",".plate-stats",".plate-name .target-name",".target-edit","#stage-picker",".flyout:popover-open"]) {
        assert.ok(await loc(selector).evaluate(n=>n.scrollWidth<=n.clientWidth+1),selector+" "+width);
      }
    }
    await page.fill("#enemy-weight","-1");
    await page.click("#enemy-weightless");
    await page.click("#enemy-weightless");
    assert.match(await loc("#enemy-plate").innerText(),/重量 -1 → -2/);
    await page.keyboard.press("Escape");
    await loc('[data-field="enabled"]').nth(2).click();
    await loc('[data-field="solo"]').nth(1).click();
    await page.click("#verdict-section #share-url-btn");
    await loc("#verdict-section #share-feedback").filter({hasText:"✓ コピーしました"}).waitFor();
    assert.equal(await loc(".toast").filter({hasText:"URLをコピーしました"}).count(),0);
    const url = await page.evaluate(()=>navigator.clipboard.readText());
    const shared = await page.evaluate(link=>JSON.parse(window.LZString.decompressFromEncodedURIComponent(link.split("#state=")[1])),url);
    assert.equal(shared.enemyBook,undefined);
    assert.equal(JSON.stringify(shared).includes("試験用"),false);
    assert.equal(shared.enemySource.code,"5-10");
    assert.equal(shared.enemy.weight,-1);
    assert.equal(Object.hasOwn(shared.enemy,"effectiveWeight"),false);
    assert.equal(shared.rows[1].solo,true);
    assert.equal(shared.rows[2].enabled,false);
    const guest = await browser.newPage();
    try {
      await guest.goto(url);
      await guest.click("#enemy-plate");
      assert.equal(await guest.locator(".enemy-list-key b").innerText(),"1");
      assert.equal(await guest.locator(".plate-name .target-name").innerText(),"メフィスト");
      assert.match(await guest.locator("#enemy-plate").innerText(),/重量 -1 → -2/);
      assert.equal(await guest.locator("#enemy-weight").inputValue(),"-1");
      assert.equal(await guest.locator(".unit-card:has([data-field=solo][aria-pressed=true]) .unit-head .tile-name").innerText(),"ウァン");
      assert.equal(await guest.locator("#verdict-numbers b").first().innerText(),await loc("#verdict-numbers b").first().innerText());
    } finally { await guest.close(); }
    await open();
    await press("rename-enemy");
    await page.fill("#enemy-name","サルカズ");
    const suggestion = text => loc(".enemy-suggestion").filter({hasText:text});
    const sword = suggestion("サルカズ魔剣士");
    await sword.waitFor();
    for (const width of [320,390,550]) {
      await page.setViewportSize({width,height:840});
      assert.ok(await loc("#enemy-suggestions").evaluate(list =>
        list.scrollWidth <= list.clientWidth &&
        [...list.querySelectorAll(".suggestion-stages span")].every(el =>
          getComputedStyle(el).whiteSpace === "nowrap" && el.scrollHeight <= el.clientHeight)
      ), `ステージ番号は幅${width}pxでも一行に収まる`);
    }
    assert.match(await sword.innerText(),/S15[\s\S]*DM-4/);
    assert.equal(await sword.locator(".suggestion-stages button").count(),3);
    assert.match(await suggestion("サルカズ魔剣隊長").innerText(),/S16[\s\S]*DM-EX-5/);
    const guardStages = await suggestion("サルカズ骨骸衛士長").locator(".suggestion-stages").innerText();
    assert.match(guardStages,/^H?13-\d+ 高難度/);
    assert.doesNotMatch(guardStages,/VEC-/,"恒常の高難度が特殊モードより先に並ぶ");
    await sword.locator("strong").click();
    await loc("#enemy-name").waitFor({state:"hidden"});
    assert.equal(await hp(),"6500");
    assert.equal(await loc("#enemy-def").inputValue(),"200");
    assert.equal(await loc("#enemy-res").inputValue(),"50");
    assert.equal(await loc("#enemy-weight").inputValue(),"2");
    assert.match(await loc("#enemy-plate").innerText(),/DM-4/);
    await press("rename-enemy");
    await page.fill("#enemy-name","さるかず魔剣");
    await sword.getByText("DM-5",{exact:true}).click();
    await loc("#enemy-name").waitFor({state:"hidden"});
    assert.match(await loc("#enemy-plate").innerText(),/DM-5/);
    await rename("サルカズ魔剣隊長");
    assert.equal(await name(),"サルカズ魔剣隊長");
    assert.equal(await hp(),"6500","自由入力の決定では数値を変更しない");
    await press("rename-enemy");
    await page.fill("#enemy-name","S16");
    await suggestion("サルカズ魔剣隊長").getByText("DM-EX-5",{exact:true}).click();
    await loc("#enemy-name").waitFor({state:"hidden"});
    assert.equal(await hp(),"9500");
    assert.equal(await loc("#enemy-def").inputValue(),"250");
    await reload();
    assert.match(await loc("#enemy-plate").innerText(),/DM-EX-5/);
    assert.deepEqual(errors,[]);
    console.log("PASS  敵一覧・保存と履歴上限・ステージ途中復元・難度・編集・取得失敗・共有範囲");
  } finally { await context.close(); }
}
