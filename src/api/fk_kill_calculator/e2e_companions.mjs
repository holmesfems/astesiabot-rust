// 指令と攻撃主体の組み合わせ、ON/OFFと保存の境界を実データで検証する。
import assert from "node:assert/strict";
import {
  addSummon, attackEntries, attackOptions, buffEligible, buffRecipients, compactBuffSettings, computeTotal, deploymentCost, dropStaleRows,
  findEntry, findOperator, globalBuffImpact, makeDefaultRow, replaceMember, resolveEntryValues, setPassiveCount, syncSummons,
} from "./static/engine.js";

const target = {hp:5000,def:300,res:20,defFlat:0,defPct:0,resFlat:0,vulnPct:0};
const command = (op,num) => attackOptions(op).find(({e}) => e.skillNum === String(num)).i;

function verifyUnits(catalog) {
  const byName = name => catalog.operators.find(op => op.name === name);
  const pair = (name,num) => {
    const op = byName(name);
    const rows = [];
    replaceMember(rows,0,op,makeDefaultRow(op,command(op,num)));
    return rows;
  };
  const calc = (rows,enemy=target) => {
    syncSummons(catalog,rows);
    return computeTotal(catalog,rows,enemy);
  };
  const roundTrip = rows => dropStaleRows(compactBuffSettings({v:1,enemy:target,rows},catalog),catalog).state.rows;
  const select = (row,index) => {
    const op = findOperator(catalog,row.opId);
    const {entryKey} = makeDefaultRow(op,index);
    Object.assign(row,resolveEntryValues(findEntry(op,index),row.skillLevel),{entryIdx:index,entryKey});
  };
  const issue = (rows,num) => {
    select(rows[0],command(findOperator(catalog,rows[0].opId),num));
    return calc(rows).results[1];
  };

  const personal = catalog.buffers.filter(b => b.scope.type === "individual");
  const direct = ["plasma","durian","hoederer"];
  for (const owner of catalog.operators.filter(o => o.summons)) {
    const skills = attackOptions(owner).filter(({e}) => e.skill);
    assert.equal(skills.length,new Set(skills.map(({e}) => e.skill.id)).size);
    for (const {e} of skills) {
      const rows = pair(owner.name,e.skillNum);
      const token = owner.summons.find(t => t.skillAtkByLevel[e.skill.id]);
      assert.equal(rows[1].opId,token.id);
      assert.equal(catalog.operators.some(o => o.id === token.id),false);
      const unit = findOperator(catalog,token.id);
      const entry = findEntry(unit,rows[1].entryIdx);
      const allowed = unit.trap ? [] : direct;
      assert.deepEqual(personal.filter(b => buffEligible(b,rows[1],entry)).map(b => b.id),allowed,unit.name);
      // 古い共有URLに召喚物が受けられないバフが入っていても、表示・計算に残さない。
      const injected = structuredClone(rows);
      injected[1].buffIds = personal.map(b => b.id);
      const restored = roundTrip(injected);
      assert.deepEqual(restored[1].buffIds,allowed);
      assert.equal(calc(injected).total,calc(restored).total,owner.name + " 受け取り条件");
      rows[1].slashMode = "add";
      for (let level=1;level<=e.multiplierByLevel.length;level++) {
        Object.assign(rows[0],{skillLevel:level},resolveEntryValues(e,level));
        const {results,total} = calc(rows);
        assert.ok(Number.isFinite(total));
        assert.equal(results[1].row.skillLevel,level);
        assert.equal(results[1].slashes.length,0);
        const saved = roundTrip(rows);
        assert.deepEqual(saved.map(r=>r.entryKey),rows.map(r=>r.entryKey));
        assert.equal(saved[1].slashMode,"off");
        assert.equal(calc(saved).total,total,owner.name + " " + e.skill.id + " Lv" + level);
      }
    }
  }

  const dragons = pair("リィン",3);
  assert.equal(calc(dragons).results[1].attack,1766);
  const base = calc(dragons).results[0].rowDamage;
  for (const [id,damage] of [["plasma",2260.7],["durian",1907.5],["hoederer",1466*1.1],["exusiai",1466]]) {
    dragons[1].buffIds = [id];
    const {results} = calc(dragons);
    assert.equal(results[0].rowDamage,base,"召喚物だけへの付与");
    assert.equal(results[1].rowDamage,damage,id);
  }
  dragons[1].buffIds = [];
  select(dragons[1],1);
  assert.equal(calc(dragons).results[1].dmgType,"arts");
  assert.equal(calc(dragons).results[1].attack,883 * 2.8);
  dragons[0].skillLevel = 7;
  assert.equal(calc(dragons).results[1].row.entryIdx,1,"特化変更でも上位形態を保つ");
  select(dragons[1],2);
  dragons[1].solo = true;
  dragons[0].buffFlat = 200;
  const tick = calc(dragons);
  assert.equal(tick.results[1].attack,tick.results[0].attack);
  assert.equal(tick.total,tick.results[0].attack * dragons[1].multiplier * 0.8);
  assert.equal(calc(roundTrip(dragons)).total,tick.total);
  dragons[0].skillLevel = 10;
  const soul2 = issue(dragons,2);
  assert.deepEqual([soul2.op.name,soul2.dmgType,soul2.final,soul2.row.solo],["「逍遥」","arts",441*4.5,true]);
  const soul1 = issue(dragons,1);
  assert.deepEqual([soul1.op.name,soul1.dmgType,soul1.attack],["「清平」","arts",891]);
  dragons[0].level = 59;
  const locked = calc(dragons).results[1];
  assert.equal(deploymentCost(locked.op,locked.row),12);

  const drones = pair("マゼラン",3);
  drones[0].moduleId = "uniequip_003_mgllan";
  const drone = calc(drones).results[1];
  assert.deepEqual([drone.op.name,drone.atk,drone.dmgType],["DDF・A",803,"physical"]);
  assert.equal(deploymentCost(drone.op,drone.row),5);
  assert.equal(issue(drones,2).attack,549);
  drones[1].buffFlat = 1000;
  assert.equal(issue(drones,1).rowDamage,0,"足止めドローンは強化しても攻撃しない");
  assert.equal(roundTrip([dragons[0],drones[1]]).length,1,"別の召喚師の子を結びつけない");

  const wang = pair("ウァン",3);
  const [parent,stone] = wang;
  assert.equal(parent.enabled,false);
  stone.stones = [6,7,8];
  const res50 = {...target,res:50};
  assert.equal(Math.round(calc(wang,res50).total),11122);
  stone.solo = true;
  parent.buffIds = ["plasma"];
  const boosted = calc(wang,res50);
  assert.deepEqual(buffRecipients(catalog,wang),[parent],"碁石Soloでも攻撃力の受け取り先は本人だけ");
  assert.equal(boosted.results[1].attack,756*1.9);
  assert.equal(boosted.total,boosted.results[1].rowDamage);
  assert.equal(calc(roundTrip(wang),res50).total,boosted.total);
  const impacts = globalBuffImpact(catalog,{rows:wang,enemy:res50,globalBuffIds:[],inspire:{sources:{}}},boosted);
  assert.ok(impacts.buffs.size);
  assert.ok(!impacts.buffs.has("sesa"),"碁石だけのSoloに物理用は表示しない");
  const copy = structuredClone(wang);
  delete stone.solo;
  delete copy[1].solo;
  copy[0].buffIds = [];
  assert.deepEqual(calc([...wang,...copy]).results.map(r=>r.attack),[756*1.9,756*1.9,756,756]);
  const single = issue(wang,1);
  assert.equal(single.multiplier,1.35);
  setPassiveCount(single.op,stone,"talent2:stoneLine",true);
  assert.equal(stone.passiveSettings["talent2:stoneLine"],2);
  assert.equal(calc(wang,res50).results[1].resEff,24);
  assert.equal(issue(wang,2).multiplier,5.8);
  setPassiveCount(single.op,stone,"talent2:stoneLine",3);
  const connected = calc(roundTrip(wang),res50).results[1];
  assert.deepEqual([connected.resEff,connected.damageFactor],[11,1.45]);
  assert.equal(issue(wang,3).parts[0].count,3);
  assert.equal(calc(wang,res50).total,boosted.total,"S3は盤面で連結を決める。S1・2の手動設定と重ねない");
  const old = byName("ウァン");
  const raw = {...makeDefaultRow(old,attackEntries(old).findIndex(e=>e.skillNum === "3")),stones:[6,7,8]};
  const saved = roundTrip([raw]);
  assert.equal(saved.length,1);
  assert.equal(Math.round(calc(saved,res50).total),11122);
  // 旧FK値を手動補正したあとで明示的に分割した場合も、起爆の条件を維持する。
  for (const [name,num] of [["ウァン","3"],["メイヤー","2"],["リィン","3"],["ドロシー","1"],["Frost","2"]]) {
    const owner = byName(name);
    const idx = attackEntries(owner).findIndex(e => e.skillNum === num && (name !== "Frost" || e.parts?.length));
    const rows = [{...makeDefaultRow(owner,idx),stones:[6,7,8],multiplier:2.35,dmgMult:1.13,ignoreDef:5,buffPct:0.13}];
    const before = calc(rows,res50).total;
    addSummon(owner,rows,0);
    assert.equal(rows.length,2);
    assert.equal(calc(roundTrip(rows),res50).total,before,name + "の旧設定を新しい2枚に移す");
  }

  const frost = pair("Frost",2);
  assert.deepEqual(calc(frost).results.map(r => [r.hits,r.multiplier,r.passive.defIgnoreFlat]),[[3,1.8,120],[1,2,120]]);
  frost[1].passiveSettings["trait:attackScale"] = 1;
  assert.equal(calc(frost).results[0].multiplier,1.8,"罠の倍化を本人に乗せない");
  assert.equal(calc(frost).results[1].multiplier,4);
  assert.equal(pair("Ela",3).length,1);
  const mayer = pair("メイヤー",2);
  assert.equal(mayer[0].enabled,false);
  assert.equal(calc(mayer).total,518*6*0.8);
  const radian = pair("レイディアン",2);
  assert.equal(calc(radian).results[1].inspireApplied.amount,1035*0.15);
  radian[0].potential = 0;
  const low = calc(radian);
  assert.equal(low.results[1].inspireApplied.amount,low.results[0].attack*0.12);
  radian[1].inspireOn = false;
  assert.equal(calc(radian).results[1].inspireApplied,null);
}

export async function runCompanionScenario(browser,baseUrl) {
  const page = await browser.newPage({viewport:{width:1140,height:824}});
  const url = baseUrl + "/FrameKillCalculator";
  const errors = [];
  page.on("pageerror",err=>errors.push(err.message));
  page.setDefaultTimeout(5000);
  const loc = selector => page.locator(selector);
  const tile = i => loc(".op-tile").nth(i);
  const picker = i => i ? loc(".lineup select[data-field=entryIdx]") : loc(".roster-seal select").first();
  const personal = id => loc(`.personal .effect-toggle[data-buff-id="${id}"]`);
  const power = personal("plasma");
  const current = () => loc(".op-tile[aria-pressed=true] .tile-name").innerText();
  const names = () => loc(".op-tile .tile-name").allTextContents();
  const total = () => loc("#verdict-numbers b, .verdict-pending .verdict-diff b").first().innerText();
  const open = async example => {
    await page.goto(url+"?example="+example);
    await loc(".summon-member").first().waitFor();
  };
  const share = async () => {
    await page.evaluate(() => Object.defineProperty(navigator,"clipboard",{configurable:true,
      value:{writeText:async text => {window.sharedUnits=text;}}}));
    await loc("#share-url-btn").press("Enter");
    await page.waitForFunction(()=>window.sharedUnits);
    const link = await page.evaluate(()=>window.sharedUnits);
    await page.evaluate(()=>localStorage.clear());
    await page.goto("about:blank");
    await page.goto(link);
    await loc(".summon-member").first().waitFor();
  };
  try {
    const catalog = await (await page.request.get(url + "/catalog.json")).json();
    verifyUnits(catalog);
    await open("ling");
    assert.deepEqual(await names(),["リィン","「弦驚」"]);
    assert.equal(await total(),"2,397");
    await loc(".detail-nav [data-section=buffs]").click();
    assert.deepEqual(await loc(".personal .effect-toggle").evaluateAll(els=>els.map(el=>el.dataset.buffId)),
      ["plasma","durian","hoederer"]);
    assert.match(await power.innerText(),/範囲内で抽選/);
    assert.match(await personal("durian").innerText(),/15発/);
    assert.match(await personal("hoederer").innerText(),/後方1マス/);
    await personal("durian").locator("..").locator(".adjust").click();
    assert.match(await loc(".buff-settings:visible").innerText(),/生存判定は含みません/);
    await page.keyboard.press("Escape");
    await power.click();
    assert.equal(await total(),"3,192");
    assert.equal(await tile(0).locator(".tile-value").innerText(),"931");
    await share();
    assert.equal(await total(),"3,192");
    await tile(1).click();
    await loc(".detail-nav [data-section=buffs]").click();
    assert.equal(await power.getAttribute("aria-pressed"),"true");
    await power.click();
    await picker(1).selectOption({index:2});
    assert.equal(await loc(".personal").isVisible(),true);
    assert.equal(await personal("hoederer").isVisible(),false);
    await loc(".personal .show-unchanged").click();
    assert.match(await personal("hoederer").innerText(),/後方1マス.*変化なし/);
    assert.match(await loc(".attack-summary").innerText(),/術.*180%/s);
    await picker(1).selectOption({index:3});
    await loc(".summon-member [data-field=solo]").click();
    assert.equal(await total(),"186");
    await loc(".detail-nav [data-section=math]").click();
    assert.match(await loc(".row-formula").innerText(),/リィンの攻撃力/);
    await share();
    assert.equal(await total(),"186");
    assert.equal(await loc(".summon-member .follow-add").count(),0);
    await picker(0).selectOption({index:2});
    assert.deepEqual(await names(),["リィン","「逍遥」"]);
    assert.equal(await total(),"1,588");
    await picker(0).selectOption({index:1});
    assert.deepEqual(await names(),["リィン","「清平」"]);
    assert.equal(await total(),"713");
    await open("magallan");
    assert.deepEqual(await names(),["マゼラン","DDF・A"]);
    await picker(0).selectOption({index:2});
    assert.deepEqual(await names(),["マゼラン","DDF・L"]);
    await picker(0).selectOption({index:1});
    assert.deepEqual(await names(),["マゼラン","DDF・F"]);
    assert.equal(await tile(1).locator(".tile-value").innerText(),"0");
    await open("radian");
    await loc('.detail-nav [data-section=buffs]').click();
    const source = loc('[data-field="inspireSourceId"]');
    await source.selectOption("char_4195_radian");
    const withTalent = await total();
    assert.match(await loc(".inspire-source-link").innerText(),/レイディアン 素質2/);
    await loc('[data-field="inspireOn"]').uncheck();
    assert.notEqual(await total(),withTalent);
    await loc('[data-field="inspireOn"]').check();
    await share();
    assert.equal(await total(),withTalent);
    await tile(1).click();
    await loc('.detail-nav [data-section=buffs]').click();
    assert.equal(await source.inputValue(),"char_4195_radian");

    await open("wang");
    await page.keyboard.press("Escape");
    assert.equal(await total(),"11,122");
    assert.equal(await loc(".roster-tools strong span").innerText(),"1");
    assert.equal(await loc("[data-field=enabled]").first().getAttribute("aria-pressed"),"false");
    assert.equal(await loc(".summon-member .line-label small").innerText(),"罠");
    assert.equal(await loc(".summon-burst").count(),0);
    await loc(".detail-nav [data-section=buffs]").click();
    assert.equal(await current(),"碁石");
    assert.match(await loc(".personal .group-title").innerText(),/ウァンの個別バフ/);
    assert.equal(await power.getAttribute("data-idx"),"0");
    await power.hover();
    assert.match(await power.locator(".preview-amount").innerText(),/10,010/);
    await power.click();
    assert.equal(await total(),"21,132");
    const flat = loc(".personal [data-field=buffFlat]");
    await flat.fill("50");
    const corrected = await total();
    assert.notEqual(corrected,"21,132");
    await tile(0).click();
    await loc(".detail-nav [data-section=buffs]").click();
    assert.equal(await flat.inputValue(),"50");
    assert.equal(await total(),corrected);
    await flat.fill("0");
    await tile(1).click();
    await loc(".detail-nav [data-section=buffs]").click();
    await loc(".lineup select[data-field=entryIdx]").selectOption({index:2});
    for (const i of [0,1]) assert.equal(await picker(i).evaluate(el=>el.selectedIndex),2);
    await loc("[data-fly=auto]").click();
    const level = loc(".attack-field [data-field=skillLevel]");
    await level.selectOption("7");
    assert.match(await loc(".attack-summary").innerText(),/SLv7.*480%/s);
    await level.selectOption("10");
    await page.keyboard.press("Escape");
    await picker(1).selectOption({index:3});
    assert.equal(await current(),"碁石");
    assert.equal(await total(),"21,132");
    assert.equal(await loc("[data-field=enabled]").first().getAttribute("aria-pressed"),"false");
    await loc(".personal [data-action=open-inspire]").first().click();
    assert.match(await loc(".inspire-owner").innerText(),/ウァン/);
    await loc("[data-action=back-from-inspire]").click();
    assert.equal(await current(),"碁石");
    assert.equal(await power.isVisible(),true);
    await share();
    assert.equal(await total(),"21,132");
    await tile(0).click();
    await loc(".detail-nav [data-section=buffs]").click();
    assert.equal(await power.getAttribute("aria-pressed"),"true");
    await loc(".summon-button").click();
    await loc(".roster-remove").click();
    assert.equal(await total(),"0");
    await page.getByRole("button",{name:"元に戻す",exact:true}).last().click();
    assert.equal(await total(),"21,132");
    await tile(1).click();
    await loc(".detail-nav [data-section=math]").click();
    assert.match(await loc(".row-effects").innerText(),/ワルファリンS2.*90%/s);
    await loc(".summon-member [data-field=solo]").click();
    await loc("#buff-tile").click();
    await loc("#buff-search").fill("風雪");
    await loc(".effect-toggle[data-buff-id=silverash_alter]").click();
    await loc("[data-fly=global-silverash_alter]").click();
    const eye = loc('.eye-receipt input:visible');
    assert.equal(await eye.count(),1);
    assert.equal(await eye.getAttribute("data-idx"),"0");
    const original = await total();
    await eye.click();
    assert.notEqual(await total(),original);
    await page.setViewportSize({width:320,height:750});
    for (const example of ["mayer","frost","dorothy"]) {
      await open(example);
      for (const i of [1,0]) {
        await tile(i).click();
        assert.ok(await page.evaluate(()=>document.body.scrollWidth<=innerWidth &&
          [...document.querySelectorAll(".field-tools, .field-summary, .detail-nav button, .tile-heading")]
            .every(el=>el.scrollWidth<=el.clientWidth+1)));
      }
    }
    await loc('.lineup [data-field=opName]').fill("ウルフェナイト S2");
    await loc(".quick-list button").first().click();
    await tile(1).click();
    await loc(".detail-nav [data-section=buffs]").click();
    assert.match(await loc(".personal .group-title").innerText(),/ウルフェナイトの個別バフ/);
    assert.ok(await loc(".attack-field").evaluate(field => {
      const label = field.querySelector(".field-pick label");
      const range = document.createRange();
      range.selectNodeContents([...label.childNodes].find(el=>el.textContent.includes("スキル") && el.nodeType===3));
      return range.getBoundingClientRect().right < field.querySelector(".field-tools").getBoundingClientRect().left;
    }));
    await tile(0).click();
    await loc('.lineup [data-field=opName]').fill("Ela S3");
    await loc(".quick-list button").first().click();
    assert.deepEqual(await names(),["Ela"]);
    assert.equal(await loc(".summon-member").count(),0);
    assert.equal(await loc("[data-field=enabled]").getAttribute("aria-pressed"),"true");
    // 通常攻撃で追加してから同じオペレーターのS3を検索しても、本人だけが残らない。
    const search = loc('.lineup [data-field=opName]');
    await search.fill("ウァン");
    await page.getByRole("button",{name:"ウァン 通常",exact:true}).click();
    assert.deepEqual(await names(),["ウァン"]);
    await search.fill("ウァン S3");
    await page.getByRole("button",{name:"ウァン S3",exact:true}).click();
    assert.deepEqual(await names(),["ウァン","碁石"]);
    assert.equal(await loc("[data-field=enabled]").first().getAttribute("aria-pressed"),"false");
    assert.equal(await loc(".board-key").count(),1);
    await picker(0).selectOption({index:2});
    await loc(".detail-nav [data-section=traits]").click();
    const line = loc('select[data-passive="talent2:stoneLine"]');
    assert.deepEqual(await line.locator("option").allTextContents(),["0 / 3","2 / 3","3 / 3"]);
    await line.selectOption("3");
    assert.match(await loc(".brief").innerText(),/碁石3個連結/);
    assert.ok(await page.evaluate(()=>document.body.scrollWidth<=innerWidth));
    await picker(0).selectOption({index:3});
    assert.equal(await line.count(),0);
    assert.deepEqual(errors,[]);
    console.log("PASS  召喚師・罠師の全スキル、召喚物の個別バフ制限、罠からの本人編集、本人OFF・罠Solo、鼓舞、共有と狭い画面");
  } finally { await page.close(); }
}
