// 実カタログと画面で、敵1体への段別命中を検証する。
import { openBaseForm } from "./e2e_base.mjs";
import assert from "node:assert/strict";
import {
  attackEntries, attackOptions, computeTotal, dropStaleRows, hasHitGroups, hitGroups, replaceMember,
  makeDefaultExtraParts, makeDefaultRow, resolveEntryValues, setHitGroup,
} from "./static/engine.js";

const neutral = { hp: 0, def: 0, res: 0, defFlat: 0, defPct: 0, resFlat: 0, vulnPct: 0 };
const close = (a,b) => assert.ok(Math.abs(a-b) < 1e-6, a + " ≠ " + b);

export function verifyHitGroups(catalog) {
  const find = new Map();
  let levels = 0;
  for (const op of catalog.operators) {
    for (const [i,entry] of attackEntries(op).entries()) {
      if (!hasHitGroups(entry)) continue;
      const id = entry.skill.id;
      const first = attackOptions(op).find(opt => opt.e.skillNum === entry.skillNum);
      if (id === "skchr_rfrost_2") {
        // 新規は本人の追加射撃と罠の2行。旧段別も保存した状態からそのまま再編集できる。
        assert.equal(first.e.ownerAttack,true);
        assert.equal(attackOptions(op,i).find(opt => opt.e.skillNum === entry.skillNum).i,i);
      } else assert.equal(first.i,i,id);
      const base = makeDefaultRow(op,i);
      find.set(id,{entry,base});
      for (let lv = 1; lv <= entry.multiplierByLevel.length; ++lv) {
        levels++;
        const row = { ...base, ...resolveEntryValues(entry,lv), skillLevel:lv, extraParts:makeDefaultExtraParts(entry,lv) };
        const compute = (input = row) => computeTotal(catalog,[input],neutral).results[0];
        if (id === "skchr_rfrost_2") {
          const pair = [];
          const owner = {...makeDefaultRow(op,first.i),skillLevel:lv,...resolveEntryValues(first.e,lv)};
          replaceMember(pair,0,op,owner);
          assert.equal(pair.length,2);
          close(computeTotal(catalog,pair,neutral).total,compute().rowDamage);
        }
        const groups = hitGroups(entry,row);
        assert.equal(compute().parts.filter(p => p.group).length,groups.length,id);
        for (const g of groups) setHitGroup(entry,row,g.i,false);
        assert.equal(compute().rowDamage,0,id);
        for (const g of groups) {
          setHitGroup(entry,row,g.i,true);
          const result = compute();
          if (g.locked) {
            assert.equal(result.rowDamage,0,id);
            continue;
          }
          assert.ok(result.rowDamage > 0 && Number.isFinite(result.rowDamage),id);
          assert.deepEqual(result.parts.filter(p => p.group?.on).map(p => p.group.i),[g.i],id);
          assert.equal(result.parts[g.i].hits,g.count,id);
          const restored = dropStaleRows({v:1,enemy:neutral,rows:[row]},catalog).state.rows[0];
          close(compute(restored).rowDamage,result.rowDamage);
          setHitGroup(entry,row,g.i,false);
        }
      }
    }
  }
  const calc = (key, patch = {}, enemy = {}, buffs = []) =>
    computeTotal(catalog,[{...find.get("skchr_" + key).base, ...patch}],{...neutral,...enemy},buffs).results[0];
  const s1 = calc("orchd2_1",{}, {def:1000});
  close(s1.ownDamage,(s1.attack*1.6*1.2-1000)*4 + (s1.attack*2*1.2-1000)*5);
  const s2 = calc("orchd2_2",{}, {}, ["angelina_alter"]);
  assert.deepEqual(s2.parts.map(p => p.hits),[3,4,5,1]);
  close(s2.parts[0].attack,s2.parts[3].attack*1.18);
  close(s2.ownDamage,s2.parts[3].attack*(12*1.8*1.18+3)*1.2);
  // 強化攻撃は矢・着地・竜の一矢のすべてに最初から乗り、OFFにすると外れる。
  const orchid = catalog.operators.find(o => o.id === "char_1048_orchd2");
  for (const entryIdx of [-1,...attackEntries(orchid).keys()]) {
    const row = { ...makeDefaultRow(orchid,entryIdx), potential:3 };
    const damage = patch => computeTotal(catalog,[{ ...row, ...patch }],neutral).results[0].rowDamage;
    const off = damage({passiveSettings:{"talent1:attackScale":0}});
    close(damage({}),off*1.15);
    close(damage({potential:4}),off*1.2);
    const saved = JSON.parse(JSON.stringify({ ...row, passiveSettings:{"talent1:attackScale":0} }));
    const restored = dropStaleRows({v:1,enemy:neutral,rows:[saved]},catalog).state.rows[0];
    close(computeTotal(catalog,[restored],neutral).results[0].rowDamage,off);
  }
  const irene = find.get("skchr_irene_3");
  assert.deepEqual([1,4,8].map(skillLevel => hitGroups(irene.entry,{skillLevel})[1].max),[8,10,12]);
  const ash = find.get("skchr_ash_3");
  setHitGroup(ash.entry,ash.base,2,true);
  assert.deepEqual(calc("ash_3").parts.map(p => p.hits),[1,0,1]);
  setHitGroup(ash.entry,ash.base,1,true);
  assert.deepEqual(calc("ash_3").parts.map(p => p.hits),[1,1,0]);
  const amiya = calc("amiya2_2",{}, {def:1000,res:50});
  close(amiya.ownDamage,amiya.attack*(2.2*9*0.5+4.4));
  const ele = calc("kaitou_1",{hitGroups:{"追加元素":{on:true}}},{def:9999,res:90});
  close(ele.parts[1].rowDamage,ele.attack*0.5);
  assert.equal(calc("kaitou_1").parts[1].hits,0);
  const cat = calc("lolxh_2",{hitGroups:{"追加攻撃":{on:true}}},{def:500});
  assert.deepEqual(cat.parts.map(p => p.defEff),[500,300]);
  const low = calc("lolxh_2",{skillLevel:1,ignoreDef:50,hitGroups:{"追加攻撃":{on:true}}},{def:500});
  assert.deepEqual(low.parts.map(p => p.defEff),[450,350]);
  for (const [id,hits] of [["skchr_bpipe_2",2],["skchr_brigid_2",5],["skchr_caper_2",2]]) {
    const op = catalog.operators.find(o => attackEntries(o).some(e => e.skill?.id === id));
    assert.equal(makeDefaultRow(op,attackOptions(op).find(a => a.e.skill?.id === id).i).hits,hits,id);
  }
  console.log("PASS  staged attacks: " + find.size + " skills, " + levels + " skill levels, all individual stages");
}

// 同じブラウザーの編成・お試し状態には書き込まない。
export async function runHitGroupScenario(browser,baseUrl) {
  const page = await browser.newPage({viewport:{width:1200,height:920}});
  const errors = [];
  page.on("pageerror",e => errors.push(e.message));
  page.setDefaultTimeout(7000);
  const lab = baseUrl + "/FrameKillCalculator/static/lab/full.html";
  const loc = s => page.locator(s);
  const check = i => loc('[data-field="include-' + i + '"]');
  const count = i => loc('[data-field="count-' + i + '"]');
  const total = async () => Number((await loc(".verdict-diff b").first().innerText()).replaceAll(",",""));
  const attack = loc('[data-field="entryIdx"]');
  const byLabel = async text => attack.selectOption({index:(await attack.locator("option").allTextContents()).findIndex(t => t.includes(text))});
  const positions = () => loc(".hit-part").evaluateAll(nodes => nodes.map(n => {
    const {x,y,width,height} = n.getBoundingClientRect();
    return [x,y,width,height];
  }));
  const skill = async (name,query = name) => {
    await loc("#empty-panel input,[data-field=opName]").fill(query);
    await loc(".quick-list").getByRole("button",{name,exact:true}).click();
  };
  const nav = id => loc('.detail-nav [data-section="' + id + '"]');
  const slash = async mode => {
    if (!await loc(".follow-main").count()) {
      await loc(".follow-add").click();
      await loc(".follow-list button").click();
    }
    if (mode === "off") {
      await loc(".follow-main").click();
      return loc(".follow-remove").click();
    }
    const own = loc(".unit-card:has(.follow-main) [data-kind=本人] .line-toggle");
    if ((await own.getAttribute("aria-pressed") === "true") !== (mode === "add")) await own.click();
  };
  try {
    await page.goto(lab + "?quick=1");
    await skill("焔狐竜オーキッド S1","焔狐竜 S1");
    assert.equal(await loc(".hit-part").count(),2);
    assert.equal(await loc('[data-field="hits"]').count(),0);
    const full = await total();
    const part = async i => Number((await loc(".hit-part b").nth(i).innerText()).replaceAll(",",""));
    const first = await part(0), second = await part(1);
    assert.ok(Math.abs(full-first-second) <= 1);
    for (const width of [1200,390,320]) {
      await page.setViewportSize({width,height:920});
      await check(1).scrollIntoViewIfNeeded();
      const before = await positions();
      await check(1).uncheck();
      assert.equal(await total(),first);
      assert.equal(await count(1).isDisabled(),true);
      assert.deepEqual(await positions(),before,"OFFで段の位置を動かさない");
      await check(1).check();
      assert.equal(await total(),full);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),true);
    }
    await check(0).uncheck();
    assert.equal(await total(),second);
    await count(1).selectOption("3");
    const three = await total();
    assert.ok(Math.abs(three-second*3/5) <= 1);
    await loc('[data-fly="auto"]').click();
    const level = loc('.skill-line [data-field="skillLevel"]');
    await level.selectOption("3");
    assert.equal(await check(1).isDisabled(),true);
    assert.equal(await total(),0);
    assert.equal(await loc(".hit-part").nth(1).getByText("SLv4で解放").count(),1);
    await level.selectOption("4");
    assert.equal(await check(1).isEnabled(),true);
    assert.equal(await count(1).inputValue(),"3");
    await level.selectOption("10");
    const multiplier = loc('.flyout:popover-open input[data-field="multiplier"][data-part="1"]');
    await multiplier.fill("100");
    assert.ok(Math.abs(await total()-three/2) <= 1);
    await multiplier.fill("200");
    await page.keyboard.press("Escape");
    await nav("math").click();
    assert.match(await loc(".row-formula").innerText(),/剛射（OFF）.*0/);
    assert.match(await loc(".row-formula").innerText(),/3Hit/);
    await page.waitForFunction(() => JSON.parse(localStorage.getItem("fkc-state-v1-quick"))?.rows[0]?.hitGroups?.剛連射?.count === 3);
    await page.reload();
    await count(1).waitFor();
    assert.equal(await total(),three);
    assert.equal(await check(0).isChecked(),false);
    const url = await page.evaluate(async () => (await import("/FrameKillCalculator/static/ui/store.js")).shareUrlForState());
    const peer = await browser.newPage();
    try {
      await peer.goto(url);
      await peer.waitForSelector(".hit-groups");
      assert.equal(await peer.locator('[data-field="count-1"]').inputValue(),"3");
      assert.equal(await peer.locator('[data-field="include-0"]').isChecked(),false);
    } finally { await peer.close(); }
    await page.setViewportSize({width:1200,height:920});
    await slash("only");
    const extra = await total();
    assert.ok(extra > 0);
    assert.equal(await loc(".hit-part").count(),0);
    await slash("add");
    assert.ok(Math.abs(await total()-three-extra) <= 1);
    await check(1).uncheck();
    assert.equal(await total(),extra);
    await slash("off");
    assert.equal(await total(),0);
    await byLabel(" / 矢");
    assert.equal(await loc(".hit-part").count(),0);
    await loc(".hit-switch").click();
    assert.equal(await loc(".hit-part").count(),4);
    await skill("Ash S3");
    await check(2).check();
    assert.equal(await check(1).isChecked(),false);
    await skill("豊川祥子 S1");
    await loc(".hit-many summary").click();
    await check(5).uncheck();
    assert.equal(await loc(".hit-many[open] .hit-part").count(),8);
    await page.goto(lab + "?example=orchid");
    await count(1).waitFor();
    assert.equal(await total(),full);
    await openBaseForm(page, baseUrl + "/FrameKillCalculator");
    await page.click("#add-row-btn");
    await loc("[data-field=opName]").fill("焔狐竜オーキッド");
    await loc("[data-field=opName]").press("Tab");
    await byLabel("S1 剛射 / 段別");
    assert.equal(await total(),full);
    await check(1).uncheck();
    assert.equal(await total(),first);
    await page.click('[data-action="dup-row"]');
    assert.equal(await check(1).isChecked(),false);
    await check(1).check();
    assert.ok(Math.abs(await total()-first-full) <= 1);
    assert.deepEqual(errors,[]);
    console.log("PASS  hit group controls, layout, levels, shared URL, slashes, legacy variants, duplicate");
  } finally { await page.close(); }
}
