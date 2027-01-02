// 本人の指令と、ダメージを発生させる側の攻撃を分ける。召喚物は検索候補に含めない。
const units = new WeakMap();
const commands = new WeakMap();
const KALTS = "char_003_kalts";

export function tokensFor(owner) {
  return owner?.summons ?? (owner?.summon ? [owner.summon] : []);
}

function skillSources(owner) {
  // Frost S2の段別など、旧版で同じ指令の複数の攻撃がある場合は元の1件を使う。
  return [...owner.fkEntries,...owner.skillEntries].filter(e => e.skill && !e.variantLabel);
}

function attack(entry, tags, type, atk, scales, hits = 1) {
  const levels = entry.multiplierByLevel.length;
  const pct = atk ?? Array(levels).fill(0);
  const mult = scales ?? Array(levels).fill(1);
  return {
    ...entry, tags, stoneBoard:undefined, parts:undefined, variantLabel:null, special:null,
    skill: { ...entry.skill, scope:hits ? "attack" : "noDamage", hitsByLevel:[], ignoreDefByLevel:[] },
    hits:{ value:hits }, damageType:{ value:type }, multiplierCandidates:[],
    multiplier:{ value:mult.at(-1) }, multiplierByLevel:mult, multiplierFixed:false,
    selfAtkPct:{ value:pct.at(-1) }, selfAtkPctByLevel:pct, selfAtkPctFixed:false,
  };
}

// FK掲載順は共有URLの一部。既存の行を置き換えず、本人用の指令を末尾に追加する。
// 例：ウァンの「S3」は本人の通常攻撃と碁石の起動を別々にON/OFFできる。
export function ownerCommands(op) {
  if (!op?.summons || op.id === KALTS) return [];
  if (!commands.has(op)) {
    const board = op.fkEntries.find(e => e.stoneBoard)?.stoneBoard;
    const entries = skillSources(op).map(e => {
      const id = e.skill.id;
      const buff = ["skchr_ling_1","skchr_ling_3","skchr_mgllan_3","skchr_radian_2","skchr_radian_3"].includes(id);
      const source = id === "skchr_ling_2" || id === "skchr_rfrost_2" ? e :
        attack(e,e.tags,op.basicDamageType,buff ? e.selfAtkPctByLevel : null);
      return { ...source, ownerAttack:true, childBoard:board };
    });
    commands.set(op,entries);
  }
  return commands.get(op);
}

function kaltsPassives(owner, token, modules) {
  return owner.passives.filter(g => g.id !== "trait").map(g => {
    if (g.id !== "talent1") return g;
    const choices = g.choices.map(choice => {
      const mod = modules.find(m => m.id === choice.moduleId);
      const value = mod?.typeName === "A" && token.isAtkByModuleLevel?.[choice.moduleLv - 1];
      return value ? { ...choice, effects: [{ stat: "atkPct", key: "integrated", value, condition: "統合戦略" }] } : choice;
    });
    return { ...g, choices };
  });
}

function tokenPassives(owner,token,modules) {
  if (owner.id === KALTS) return kaltsPassives(owner,token,modules);
  if (token.trap) return owner.passives.filter(g =>
    g.id === "trait" || owner.id === "char_2027_wang" || (owner.id === "char_458_rfrost" && g.id === "talent1"));
  if (owner.id === "char_4140_lasher") return owner.passives.filter(g => g.id === "talent1");
  return [];
}

function unitSkills(owner,token,tags,basicDamageType) {
  const entries = [];
  for (const e of skillSources(owner)) {
    const id = e.skill.id;
    const atk = token.skillAtkByLevel[id];
    if (!atk && owner.id !== KALTS) continue;
    if (token.trap || id === "skchr_otter_2") {
      const source = id === "skchr_rfrost_2" ? attack(e,tags,"physical",null,token.trapScaleByLevel) : e;
      const skillLabel = id === "skchr_otter_2" ? "ミーボ起爆" : e.skillLabel;
      // S1・S2は1個の碁石の攻撃。S3のように現在の盤面から過去の連結数を決められない。
      const stoneLine = ["skchr_wang_1","skchr_wang_2"].includes(id) ?
        owner.fkEntries.find(row => row.stoneBoard)?.stoneBoard : undefined;
      entries.push({ ...source, tags, skillLabel, referenceOwner:true, stoneLine });
      continue;
    }
    const type = id === "skchr_kalts_3" ? "true" : id === "skchr_ling_1" ? "arts" : basicDamageType;
    const scales = id === "skchr_ling_2" ? e.multiplierByLevel : null;
    const main = attack(e,tags,type ?? "physical",atk,scales,type ? 1 : 0);
    main.skillLabel = e.skillLabel.replace(/^指令：/,"");
    if (id === "skchr_ling_3") {
      entries.push(
        { ...main, variantLabel:"通常形態" },
        { ...attack(e,tags,"arts",atk.map(v => v + token.advancedAtk)), variantLabel:"上位形態" },
        { ...e, tags, variantLabel:"周囲術・0.5秒ごと", referenceOwner:true },
      );
    } else {
      if (id === "skchr_mgllan_1") main.skillLabel = "バインドのみ";
      if (id === "skchr_radian_2") main.skillLabel += "（1発）";
      entries.push(main);
    }
  }
  return entries;
}

export function summonFor(owner,id) {
  const tokens = tokensFor(owner);
  const token = id ? tokens.find(t => t.id === id) : tokens[0];
  if (!token) return null;
  if (units.has(token)) return units.get(token);
  const ranged = /_(soul2|drone1|drone3|mcbird|tower3)$/.test(token.id);
  const tags = token.trap ? ["罠"] : [ranged ? "遠距離" : "近距離", "召喚物"];
  const basicDamageType = token.trap || token.id.endsWith("_drone1") ? null :
    /_(soul2|drone2|mcbird|tower3)$/.test(token.id) ? "arts" : "physical";
  const modules = token.modules ?? owner.modules.map(m => ({...m,atkByLevel:[0,0,0],costByLevel:[]}));
  const bursts = owner.id === KALTS ? owner.fkEntries.filter(e => ["素質2","モジュールX"].includes(e.skillNum))
    .map(e => ({...e,tags,skillLabel:e.skillNum === "素質2" ? "ブレークリビルド" : "初回HP50%未満",damageType:{value:"true"}})) : [];
  const unit = {
    id:token.id, name:token.name, ownerId:owner.id, ownerName:owner.name, trap:!!token.trap,
    tags, basicDamageType, phases:token.phases, costByElite:token.costByElite, modules,
    inspireByPotential:token.inspireByPotential, passives:tokenPassives(owner,token,modules),
    fkEntries:bursts, skillEntries:unitSkills(owner,token,tags,basicDamageType), skillUnlockPhase:owner.skillUnlockPhase,
  };
  units.set(token,unit);
  return unit;
}
