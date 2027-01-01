// 敵によって変わる素質・スキル・バフは、全員が同じ攻撃時点を参照する。
import assert from "node:assert/strict";
import {
  attackEntries, BASIC_ATTACK, computeEffectiveGlobalBuffLevels, computeTotal, dropStaleRows, findOperator,
  makeDefaultRow, resolveEntryValues, setPassiveCount,
} from "./static/engine.js";

export function verifyEnemyStatus(catalog) {
  const neutral = { hp:0, def:0, res:50, resFlat:0, defFlat:0, defPct:0, vulnPct:0 };
  const operator = code => findOperator(catalog,"char_"+code);
  const row = (code,skill,variant) => {
    const op = operator(code);
    if (!skill) return makeDefaultRow(op,BASIC_ATTACK);
    const idx = attackEntries(op).findIndex(e => e.skillNum === skill && (!variant || e.variantLabel === variant));
    assert.ok(idx>=0,code);
    return makeDefaultRow(op,idx);
  };
  const calc = (rows, enemy, ids = []) => computeTotal(catalog, rows, {...neutral,...enemy}, ids, {},
    computeEffectiveGlobalBuffLevels(catalog,{rows,globalBuffIds:ids}));
  const angel = row("1015_aglna2","3");
  const team = [angel,row("197_poca"),row("474_glady"),row("4036_forcer")];
  const passives = opts => {
    const [a,b,c,d] = calc(team,opts).results;
    return [a.parts[1].multiplier,b.passive.defIgnorePct,c.passive.attackScale,d.passive.defIgnoreFlat];
  };
  assert.deepEqual(passives({weight:4}),[0.45,0.6,1.51,300]);
  assert.deepEqual(passives({weight:4,weightless:false}),[0.3,0.6,1,300]);
  assert.deepEqual(passives({weight:3}),[0.45,0,1.51,0]);
  assert.deepEqual(passives({weight:0}),[0.45,0,1.51,0]);
  assert.equal(calc(team,{weight:0}).enemy.effectiveWeight,-1);
  assert.equal(calc(team,{weight:0,weightless:false}).enemy.effectiveWeight,0);
  assert.equal(calc([angel,row("291_aglina","3")],{weight:0}).enemy.effectiveWeight,-1);
  assert.deepEqual(passives({}),[0.3,0,1,0]);
  const old = {...angel, passiveSettings:{"talent1:extraArts":1}};
  assert.equal(calc([old],{weight:5}).results[0].parts[1].multiplier,0.3);
  setPassiveCount(operator("1015_aglna2"),angel,"talent1:extraArts",1);
  assert.deepEqual(angel.passiveSettings,{});
  const copy = dropStaleRows({rows:[old],enemy:{weight:5,weightless:false}},catalog).state;
  assert.deepEqual(copy.rows[0].passiveSettings,{});
  assert.equal(copy.enemy.weightless,false);
  assert.equal(calc([angel,row("291_aglina","3"),angel],{weight:5}).enemy.effectiveWeight,4);
  for (const skill of ["1","2","3"]) {
    const a = row("1015_aglna2",skill);
    assert.equal(calc([a],{weight:4}).enemy.effectiveWeight,3);
    assert.equal(calc([{...a,receiving:{angelina_alter:false}}],{weight:4}).enemy.effectiveWeight,4);
    assert.equal(calc([{...a,elite:0}],{weight:4}).enemy.effectiveWeight,4);
    assert.equal(calc([{...a,slashMode:"only"}],{weight:4}).enemy.effectiveWeight,4);
  }
  assert.equal(calc([row("1015_aglna2")],{weight:4}).enemy.effectiveWeight,4);
  assert.equal(calc([row("291_aglina","3")],{weight:4}).enemy.effectiveWeight,3);

  const mixed = enemy => calc([angel],enemy,["angelina_alter"]).results[0];
  const base = mixed({weight:4});
  const frozen = mixed({weight:4,frozen:true});
  assert.equal(base.parts[0].rowDamage,frozen.parts[0].rowDamage);
  assert.equal(frozen.parts[1].resEff,35);
  assert.equal(Math.round(frozen.rowDamage),Math.round(869*1.48*(3.8+0.45*0.65)));
  assert.equal(mixed({frozen:true,resFlat:5}).parts[1].resEff,30);
  assert.equal(mixed({frozen:true,frozenImmune:true}).parts[1].resEff,50);
  assert.equal(mixed({frozen:true,res:10}).parts[1].resEff,0);
  const wang = {...row("2027_wang","3"), stones:[6,7,8]};
  assert.equal(calc([wang],{res:70,frozen:true}).results[0].parts[0].resEff,70-15-3*13);
  const air = enemy => {
    const [a,b] = calc([row("503_rang"),row("4009_irene")],enemy).results;
    return [a.passive.attackScale,b.passive.defIgnorePct];
  };
  assert.deepEqual(air({}),[1,0]);
  assert.deepEqual(air({levitate:true}),[1.5,0.55]);
  assert.deepEqual(air({flying:true}),[1.5,0.55]);
  assert.deepEqual(air({levitate:true,levitateImmune:true}),[1,0]);
  const forBuff = (id,e) => calc([angel],e,[id]).results[0].breakdown.appliedConditional.length;
  for (const [id,field] of [["gnosis_cold","cold"],["gnosis_frozen","frozen"],["qanipalaat","levitate"]]) {
    assert.equal(forBuff(id,{}),0);
    assert.equal(forBuff(id,{[field]:true}),1);
  }
  assert.equal(forBuff("gnosis_frozen",{frozen:true,frozenImmune:true}),0);
  assert.equal(forBuff("qanipalaat",{flying:true}),1);
  const g = row("206_gnosis","3");
  assert.equal(calc([g],{}).total,0);
  assert.equal(calc([g],{frozen:true}).results[0].multiplier,6);
  assert.equal(calc([g],{frozen:true,frozenImmune:true}).total,0);
  const aurora = row("422_aurora","2");
  assert.equal(calc([aurora],{}).results[0].multiplier,1);
  assert.equal(calc([aurora],{frozen:true}).results[0].multiplier,3.3);
  assert.equal(calc([{...aurora,multiplier:1.4}],{}).results[0].multiplier,1.4);
  for (const variant of ["地上","飛行"]) {
    const r = row("301_cutter","2",variant);
    const entry = attackEntries(operator("301_cutter"))[r.entryIdx];
    for (const [idx,base] of [3,3.1,3.2,3.4,3.5,3.6,3.8,4,4.2,4.5].entries()) {
      const level = {...r,skillLevel:idx+1,...resolveEntryValues(entry,idx+1)};
      assert.equal(calc([level],{}).results[0].multiplier,base);
      assert.equal(calc([level],{levitate:true}).results[0].multiplier,2*base);
    }
  }
  console.log("PASS 敵の重量・反重力・術耐性・凍結・飛行条件と複数行の整合");
}

export async function runEnemyScenario(browser, baseUrl) {
  const page = await browser.newPage({viewport:{width:570,height:714}});
  page.setDefaultTimeout(7000);
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  const lab = baseUrl + "/FrameKillCalculator/static/lab/full.html";
  const loc = key => page.locator(key);
  const pop = loc(".flyout:popover-open");
  const ref = loc(".passive-panel .enemy-ref[data-target=weight]");
  const damage = async () => Number((await loc(".verdict-diff b").first().innerText()).replaceAll(",",""));
  const read = key => loc("#enemy-"+key).getAttribute("aria-pressed");
  const close = async () => { await page.keyboard.press("Escape"); await pop.waitFor({state:"hidden"}); };
  const choose = async name => {
    await page.fill('[data-field="opName"]',name);
    await page.click('.quick-list button[aria-label="' + name + '"]');
  };
  const fits = async () => {
    const {x,y,width,height} = await pop.boundingBox();
    assert.ok(x>=0 && y>=0 && x+width<=page.viewportSize().width && y+height<=page.viewportSize().height);
    assert.ok(await pop.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  };
  try {
    await page.goto(lab+"?example=angelina");
    await ref.waitFor();
    assert.match(await ref.innerText(),/4 → 3[\s\S]*45%/);
    assert.equal(await damage(),5177);
    assert.equal(await loc('[data-passive="talent1:extraArts"]').count(),0);
    await page.click(".toast-action button");
    assert.equal(await damage(),5080);
    assert.match(await ref.innerText(),/不成立[\s\S]*30%/);
    assert.match(await loc(".brief-target").innerText(),/重量4.*追加術 30%/);
    await page.click(".brief-target");
    assert.equal(await page.evaluate(() => document.activeElement.id),"enemy-weight");
    await fits();
    await page.click("[data-action=auto-weightless]");
    assert.equal(await read("weightless"),"true");
    assert.equal(await damage(),5177);
    assert.match(await loc(".brief-target").innerText(),/重量3.*追加術 45%/);
    await page.click("#enemy-frozen");
    assert.equal(await damage(),5263);
    assert.match(await loc("#enemy-plate").innerText(),/術耐性 50 → 35/);
    assert.match(await loc(".enemy-total").innerText(),/5,263/);
    assert.match(await loc(".row-formula").textContent(),/実効術耐性35（凍結 −15）/);
    await page.click("#enemy-levitate");
    assert.match(await loc("#enemy-status-note").innerText(),/浮遊時間は通常/);
    await page.fill("#enemy-weight","5");
    assert.match(await loc("#enemy-status-note").innerText(),/浮遊時間は半減/);
    assert.match(await ref.innerText(),/30%/);
    await page.fill("#enemy-weight","");
    assert.match(await ref.innerText(),/未設定/);
    await page.fill("#enemy-weight","0");
    assert.match(await ref.innerText(),/0 → -1[\s\S]*45%/);
    assert.match(await loc("#enemy-plate").innerText(),/重量 0 → -1/);
    assert.match(await loc("#enemy-status-note").innerText(),/重量 0 → -1/);
    assert.match(await loc(".brief-target").innerText(),/重量-1/);
    await page.fill("#enemy-weight","-1");
    await page.press("#enemy-weight","Tab");
    assert.equal(await loc("#enemy-weight").inputValue(),"-1");
    assert.match(await ref.innerText(),/-1 → -2/);
    await page.fill("#enemy-weight","4");
    await page.click("#enemy-weightless");
    await page.waitForFunction(() => {
      const e = JSON.parse(localStorage.getItem("fkc-state-v1-example-angelina"))?.enemy;
      return e?.weightless === false && e.frozen && e.levitate && e.weight === 4;
    });
    await page.reload();
    await ref.waitFor();
    assert.equal(await loc(".toast-action").count(),0);
    assert.match(await ref.innerText(),/30%/);
    await ref.click();
    assert.equal(await read("frozen"),"true");
    assert.equal(await read("levitate"),"true");
    assert.equal(await read("weightless"),"false");
    await page.fill("#stage-query","5-10");
    await page.click('[data-stage-id="main_05-10"]');
    const faust = loc('[data-enemy-id="enemy_1508_faust"]');
    assert.match(await faust.innerText(),/凍結無効[\s\S]*重量 5/);
    await faust.click();
    assert.equal(await loc("#enemy-weight").inputValue(),"5");
    assert.equal(await loc("#enemy-frozen").isDisabled(),true);
    assert.doesNotMatch(await loc(".row-formula").textContent(),/凍結 −15/);
    await page.fill("#enemy-weight","3");
    assert.match(await ref.innerText(),/45%/);
    await page.click('[data-action="reset-enemy"]');
    assert.equal(await loc("#enemy-weight").inputValue(),"5");
    await page.click('[data-action="open-enemies"]');
    await page.click('[data-enemy-id="enemy_1507_mephi"]');
    assert.equal(await loc("#enemy-weight").inputValue(),"3");
    assert.equal(await loc("#enemy-frozen").isEnabled(),true);
    for (const width of [320,375,830,1200]) {
      await page.setViewportSize({width,height:660});
      // resize と ResizeObserver の両方が新しいビューポートで配置した後に検証する。
      await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
      if (!await pop.count()) await ref.click();
      await fits();
    }
    await close();
    await page.goto(lab+"?quick=1");
    await page.fill("#empty-panel input","カッター S2");
    await page.click(".quick-list button");
    const target = loc(".target-attack .enemy-ref");
    assert.match(await target.innerText(),/450%/);
    assert.equal(await damage(),Math.round(727*4.5));
    await target.click();
    await page.click("#enemy-levitate");
    assert.match(await target.innerText(),/900%/);
    assert.equal(await damage(),727*9);
    await close();
    await choose("オーロラ S2");
    assert.match(await target.innerText(),/100%/);
    await target.click();
    await page.click("#enemy-frozen");
    assert.match(await target.innerText(),/330%/);
    await close();
    await choose("ノーシス S3");
    await page.click(".detail-nav [data-section=traits]");
    await page.click('.passive-link[data-buff-id=gnosis_frozen]');
    await loc('.passive-panel .enemy-ref[data-target=frozen]').click();
    await page.click("#enemy-cold");
    assert.equal(await read("frozen"),"false");
    assert.equal(await damage(),0);
    await close();
    assert.equal(await loc('.passive-link[data-buff-id=gnosis_cold]').getAttribute("aria-pressed"),"true");
    await choose("予願アンジェリーナ S3");
    await page.click("#buff-tile");
    await page.fill("#buff-search","離陸");
    await page.click("[data-fly=global-angelina_alter]");
    await pop.locator(".source-ref").click();
    await pop.locator('[data-field="elite"]').waitFor();
    assert.equal(await page.inputValue("[data-field=opName]"),"予願アンジェリーナ");
    await close();
    await page.click(".brief-target");
    await page.fill("#enemy-def","1000");
    await page.fill("#enemy-weight","3");
    await close();
    await page.click("#add-row-btn");
    await page.fill(".roster-search input","ロサ S3");
    await page.click('.roster-search [aria-label="ロサ S3"]');
    await page.click(".detail-nav [data-section=traits]");
    assert.match(await ref.innerText(),/3 → 2[\s\S]*不成立/);
    const rosa = loc(".op-tile .tile-value").last();
    const initial = await rosa.innerText();
    await ref.click();
    await page.click("#enemy-weightless");
    await close();
    assert.match(await ref.innerText(),/重量 3[\s\S]*防御60%無視/);
    assert.notEqual(await rosa.innerText(),initial);
    await choose("ウルピアヌス S3");
    await page.click("#buff-tile");
    await page.fill("#buff-search","ウルピアヌス");
    await page.click("[data-fly=global-ulpianus]");
    await pop.locator("[data-action=focus-kills]").click();
    assert.equal(await page.evaluate(() => document.activeElement.dataset.passive),"talent2:atkFlat");
    assert.equal(await page.inputValue("[data-field=opName]"),"ウルピアヌス");
    assert.deepEqual(errors,[]);
    console.log("PASS 敵欄への誘導・取り消し・状態異常・ステージ耐性・育成参照・狭い画面");
  } finally { await page.close(); }
}
