import assert from "node:assert/strict";
import {
  attackEntries, BASIC_ATTACK, compactBuffSettings, computeTotal, deploymentCost, dropStaleRows,
  findEntry, findOperator, makeDefaultRow, replaceMember, syncSummons,
} from "./static/engine.js";

const ownerId = "char_003_kalts";
const tokenId = "token_10002_kalts_mon3tr";
const enemy = { hp:5000, def:500, res:50, defFlat:0, defPct:0, resFlat:0, vulnPct:0 };
const indexOf = (op,num) => attackEntries(op).findIndex(e => e.skillNum === num);

function verifySummons(catalog) {
  const owner = findOperator(catalog,ownerId);
  const child = findOperator(catalog,tokenId);
  const separate = catalog.operators.find(o => o.name === "Mon3tr");
  assert.ok(separate && separate.id !== child.id);
  const make = num => makeDefaultRow(owner,indexOf(owner,num));
  const pair = num => {
    const rows = [];
    assert.equal(replaceMember(rows,0,owner,make(num)),1);
    return rows;
  };
  const calculate = rows => {
    syncSummons(catalog,rows);
    return computeTotal(catalog,rows,enemy);
  };
  const total = rows => Math.round(calculate(rows).total);
  assert.equal(total(pair("1")),902);
  assert.equal(total(pair("2")),2164);
  const rows = pair("3");
  const [parent,token] = rows;
  assert.equal(total(rows),5047);
  assert.equal(parent.enabled,false);
  assert.equal(token.opId,tokenId);
  assert.equal(deploymentCost(child,token),10);
  parent.trust = 0;
  parent.buffPct = 1;
  parent.potential = 0;
  token.solo = true;
  assert.equal(total(rows),5047);
  assert.equal(calculate(rows).results[1].atk,1402);
  token.buffPct = 0.5;
  assert.equal(total(rows),5748);
  token.buffPct = 0;
  parent.skillLevel = 7;
  assert.equal(total(rows),4066);
  token.selfPct = 0;
  assert.equal(total(rows),1402);
  parent.elite = 0;
  parent.level = 1;
  assert.equal(total(rows),545);

  const integrated = pair("3");
  integrated[0].moduleId = "uniequip_004_kalts";
  assert.equal(total(integrated),5047);
  integrated[1].passiveSettings["talent1:integrated"] = 1;
  assert.equal(total(integrated),5748);

  const clean = rows => dropStaleRows({v:1, enemy, rows},catalog).state;
  const roundTrip = rows => dropStaleRows(compactBuffSettings(clean(rows),catalog),catalog).state.rows;
  assert.equal(roundTrip([token]).length,0);
  assert.equal(roundTrip([parent]).length,1);
  assert.equal(roundTrip([makeDefaultRow(separate,BASIC_ATTACK)]).length,1);
  assert.equal(total(roundTrip(integrated)),5748);
  for (const slashMode of ["add","only"]) {
    const stale = pair("3");
    Object.assign(stale[1],{slashMode,slashCount:2,slashAtk1:9999});
    const raw = computeTotal(catalog,stale,enemy);
    assert.equal(raw.results[1].slashes.length,0);
    assert.equal(Math.round(raw.total),5047);
    const loaded = roundTrip(stale);
    assert.equal(loaded[1].slashMode,"off");
    assert.equal(loaded[1].slashAtk1,undefined);
    assert.equal(total(loaded),5047);
  }
  for (const op of [owner,separate]) {
    const operator = { ...makeDefaultRow(op,BASIC_ATTACK), slashMode:"add" };
    assert.ok(calculate(roundTrip([operator])).results[0].slashDamage > 0);
  }
  for (const num of ["素質2","モジュールX"]) {
    const old = make(num);
    delete old.entryKey;
    old.hits = 2;
    old.multiplier = 1.5;
    old.dmgMult = 0.75;
    old.buffPct = 1;
    for (const slashMode of ["only","add","off"]) {
      const legacy = { ...old, slashMode, slashCount:2, solo:true };
      const withOther = [legacy,make("2")];
      const upgraded = roundTrip(withOther);
      assert.equal(total(upgraded),total(withOther));
      assert.equal(total(roundTrip(upgraded)),total(withOther));
    }
    const migrated = roundTrip([old]);
    assert.equal(migrated.length,2);
    assert.equal(migrated[0].entryIdx,BASIC_ATTACK);
    assert.equal(findEntry(child,migrated[1].entryIdx).skillNum,num);
    assert.equal(total(migrated),3825);
    assert.equal(total(migrated),total([old]));
    migrated[0].potential = 0;
    assert.equal(total(migrated),3375);
    migrated[0].moduleId = null;
    assert.equal(total(migrated),num === "素質2" ? 2700 : 0);
    migrated[0].elite = 1;
    assert.equal(total(migrated),0);
  }
  const two = [...pair("2"),...pair("3")];
  two[0].level = 1;
  two[2].skillLevel = 7;
  const restored = roundTrip(two);
  assert.equal(total(restored.slice(0,2)),1683);
  assert.equal(total(restored.slice(2)),4066);
  replaceMember(restored,0,separate,makeDefaultRow(separate,BASIC_ATTACK));
  assert.deepEqual(restored.map(r => r.opId),[separate.id,ownerId,tokenId]);
}

export async function runSummonScenario(browser, baseUrl) {
  const page = await browser.newPage({viewport:{width:375,height:812}});
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on("pageerror",e => errors.push(e.message));
  const url = baseUrl + "/FrameKillCalculator";
  const loc = selector => page.locator(selector);
  const field = name => loc(".flyout:popover-open [data-field="+name+"]");
  const total = async () => Number((await loc("#verdict-numbers b").first().innerText()).replaceAll(",",""));
  const names = () => loc(".op-tile .tile-name").allTextContents();
  const pick = idx => idx ? loc(".lineup select[data-field=entryIdx]") : loc(".roster-seal select").first();
  const tile = idx => loc(".op-tile").nth(idx);
  const close = () => page.keyboard.press("Escape");
  try {
    const catalog = await (await page.request.get(url + "/catalog.json")).json();
    verifySummons(catalog);
    const owner = findOperator(catalog,ownerId);
    const unit = findOperator(catalog,tokenId);
    await page.goto(url + "?example=kaltsit");
    await loc(".summon-member").waitFor();
    assert.deepEqual(await names(),["ケルシー","Mon3tr"]);
    assert.equal(await loc(".roster-tools strong span").innerText(),"1");
    assert.equal(await loc(".summon-member .follow-add").count(),0);
    assert.equal(await loc(".summon-owner .follow-button").count(),1);
    assert.equal(await loc(".summon-member .op-tile").getAttribute("aria-pressed"),"true");
    assert.equal(await total(),5047);
    // 回復役をOFFのまま、本人の攻撃力を使う斬撃だけを追加・解除できる。
    const ownerSwitch = loc("[data-field=enabled]").first();
    await loc(".summon-owner .follow-button").click();
    const choice = loc(".follow-list button");
    const extra = Number((await choice.locator("b").innerText()).replaceAll(",",""));
    assert.ok(extra > 0);
    await choice.click();
    assert.equal(await ownerSwitch.getAttribute("aria-pressed"),"false");
    assert.equal(await total(),5047+extra);
    await loc(".follow-main").click();
    await loc(".follow-remove").click();
    assert.equal(await ownerSwitch.getAttribute("aria-pressed"),"false");
    assert.equal(await total(),5047);
    assert.doesNotMatch(await pick(0).textContent(),/素質2|モジュールX/);
    assert.match(await pick(1).textContent(),/ブレークリビルド/);
    await loc('[data-fly="auto"]').click();
    await loc(".summon-decay").press("Home");
    assert.equal(await total(),1402);
    await loc(".decay-control input[type=number]").fill("130");
    assert.equal(await total(),3225);
    assert.equal(await loc(".summon-decay").inputValue(),"130");
    await loc(".owner-skill").click();
    await field("skillLevel").selectOption("7");
    assert.equal(await total(),4066);
    await close();
    await pick(0).selectOption(String(indexOf(owner,"2")));
    assert.equal(await total(),1603);
    await loc(".summon-button").click();
    await loc(".summon-source").click();
    await field("level").fill("1");
    assert.equal(await total(),1224);
    await field("level").fill("90");
    await close();
    await loc("[data-section=traits]").click();
    await loc(".summon-burst").click();
    await tile(1).click();
    assert.equal(await pick(1).inputValue(),String(indexOf(unit,"素質2")));
    assert.equal(await total(),1700);
    await tile(1).click();
    assert.match(await loc(".attack-summary").innerText(),/固定 1,700/);
    await loc(".summon-member [data-field=solo]").click();
    assert.equal(await total(),1700);
    await loc(".summon-member [data-field=solo]").click();
    await loc('[data-action="dup-row"]').click();
    assert.deepEqual(await names(),["ケルシー","Mon3tr","ケルシー","Mon3tr"]);
    assert.equal(await total(),3400);
    await tile(3).click();
    await pick(3).selectOption("-1");
    assert.equal(await total(),2602);
    await tile(3).press("Alt+ArrowLeft");
    assert.equal(await tile(1).locator(".tile-value").innerText(),"902");
    assert.equal(await tile(3).locator(".tile-value").innerText(),"1,700");
    await loc(".roster-remove").click();
    assert.deepEqual(await names(),["ケルシー","ケルシー","Mon3tr"]);
    await page.reload();
    await loc(".summon-member").waitFor();
    assert.deepEqual(await names(),["ケルシー","ケルシー","Mon3tr"]);
    await loc(".summon-button").first().click();
    assert.equal(await total(),3303);
    await tile(0).click();
    await loc(".roster-remove").click();
    assert.deepEqual(await names(),["ケルシー","Mon3tr"]);
    const old = makeDefaultRow(owner,indexOf(owner,"素質2"));
    delete old.entryKey;
    const hash = await page.evaluate(state => window.LZString.compressToEncodedURIComponent(JSON.stringify(state)),
      {v:1,rows:[old],enemy,globalBuffIds:[]});
    await page.goto("about:blank");
    await page.goto(url + "#state=" + hash);
    await loc(".summon-member").waitFor();
    assert.equal(await total(),1700);
    assert.match(await loc(".attack-summary").innerText(),/固定 1,700/);
    await page.evaluate(() => Object.defineProperty(navigator,"clipboard",{configurable:true,
      value:{writeText:async text => {window.summonShare=text;}}}));
    await loc("#share-url-btn").press("Enter");
    const share = await page.evaluate(() => window.summonShare);
    await page.goto("about:blank");
    await page.goto(share);
    await loc(".summon-member").waitFor();
    assert.deepEqual(await names(),["ケルシー","Mon3tr"]);
    assert.equal(await total(),1700);
    await loc("#add-row-btn").click();
    await loc(".roster-search input").fill("Mon3tr S3");
    await loc(".roster-search .quick-list button").click();
    assert.deepEqual(await names(),["ケルシー","Mon3tr","Mon3tr"]);
    assert.equal(await loc(".summon-member .follow-add").count(),0);
    await loc('[aria-label="Mon3trに追撃を追加"]').click();
    await loc(".follow-picker:popover-open .follow-list button").click();
    assert.equal(await loc(".follow-main").count(),1);
    assert.equal(await tile(1).locator(".tile-value").innerText(),"1,700");
    assert.deepEqual(errors,[]);
    console.log("PASS ケルシーと召喚版Mon3trの連動・編成操作・旧FKの移行と再共有");
  } finally { await page.close(); }
}
