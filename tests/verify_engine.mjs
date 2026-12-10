import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { Script } from 'node:vm';
import { createHash } from 'node:crypto';
import {createPanelUpdater,bundleChecksum} from '../src/core/panel_update.js';
import * as C from '../src/core/captives_engine.js';
import * as H from '../src/core/holy_pact_engine.js';
import * as A from '../src/core/armory_engine.js';
import * as Tech from '../src/tech/tech_engine.js';
import * as War from '../src/battle/army_battle_engine.js';
import * as Duel from '../src/battle/duel_engine.js';
import * as Api from '../src/subapi/subapi_client.js';
import * as Context from '../src/subapi/context_extractor.js';
import * as World from '../src/subapi/living_world_engine.js';
import * as Dip from '../src/core/diplomacy_engine.js';
import * as Geo from '../src/map/map_geometry.js';
import * as MapEngine from '../src/map/map_engine.js';
import { resolvePortraitAsset,portraitHeraldry } from '../src/ui/portraits.js';
import { skins } from '../src/map/map_skins.js';
import * as D from '../src/core/static_data.js';
import * as E from '../src/core/economy_engine.js';
import { createCampaign,displayTitle,migrateSave,emptySave,ORIGINS } from '../src/core/schema.js';
import { makeCounty, makeUnit, TIERS, STATS } from '../src/core/model.js';
import { rollPool, computeD20Modifiers, resolveD20Check } from '../src/core/dice.js';
import { buildStatusText, buildDicePoolPrompt } from '../src/core/prompt_bridge.js';
import { createAdapter, applyFloor } from '../src/core/st_adapter.js';
import { extractProtocolBlocks, applyStateUpdates } from '../src/core/parser.js';

let passed=0;
async function test(number,label,run) {
  await run();
  console.log('PASS '+String(number).padStart(2,'0')+'  '+label);
  passed++;
}
const home='sun_sunbeam_1', city='sun_eastdawn_1', reg='reg_sun_eastdawn', royal='sun_s_guard';
const campaign=(options={})=>createCampaign({originId:'baron',asVassal:false,...options});
const text=lines=>'<状态更新>\n'+lines+'\n</状态更新>';
const apply=(s,...lines)=>applyStateUpdates(s,lines);
const grant=(s,id=home)=>s.territories[id]=Object.assign(makeCounty(D.COUNTIES_BY_ID.get(id)),{ownerFactionId:'player',controllerType:'direct'});
const building=(buildingId,lv=1)=>({buildingId,lv});
const unit=(s,id,count=10)=>{const u=makeUnit(D.TROOPS_BY_ID.get(id),count);s.armies[0].units.push(u);return u;};
const total=stats=>Object.values(stats).reduce((a,b)=>a+b,0);
async function mock() {
  let vars={external:'preserve'}, messages=[{role:'assistant',message_id:0,message:'序幕'}], injected=[];
  const callbacks={},calls=[];
  const host={getVariables:()=>structuredClone(vars),replaceVariables:async v=>{await Promise.resolve();vars=structuredClone(v);},
    getChatMessages:()=>structuredClone(messages),eventOn:(name,cb)=>callbacks[name]=cb,
    uninjectPrompts:ids=>{calls.push(['remove',ids]);injected=[];},injectPrompts:(a,o)=>{calls.push(['add',o]);injected=a;}};
  const a=createAdapter(host,()=>{},err=>{throw err;});await a.ready;
  await a.initialize({originId:'baron',countyId:'was_oldroad_1',asVassal:false});
  return {a,calls,get vars(){return vars;},get prompts(){return injected;},messages,emit:(name,id)=>callbacks[name](id),
    async ai(i,delta,swipe=0) {
      messages[i]={role:'assistant',message_id:i,swipe_id:swipe,message:text('财务：'+delta+'\n声望：+2')};
      await callbacks[swipe?'MESSAGE_SWIPED':'MESSAGE_RECEIVED'](i);
    }};
}
await test(1,'冻结数据、索引及 Step 0 地理与数值不变量',async()=>{
  assert.deepEqual([D.FACTIONS_BY_ID,D.PROVINCES_BY_ID,D.COUNTIES_BY_ID,D.TROOPS_BY_ID,D.REGIONAL_UNITS_BY_ID,
    D.NOBLE_S_UNITS_BY_FACTION,D.BUILDINGS_BY_ID,D.CANONICAL_HEROES_BY_ID,D.STARTERS_BY_ID,D.WONDERS_BY_ID].map(x=>x.size),[9,40,198,135,23,8,26,20,8,9]);
  for (const p of D.PROVINCES_BY_ID.values()) {
    for (const id of p.neighbors) assert.ok(D.PROVINCES_BY_ID.get(id).neighbors.includes(p.id));
    const tax=p.counties.reduce((n,c)=>n+c.monthlyTax,0);
    for (const c of p.counties) assert.equal(D.COUNTIES_BY_ID.get(c.id).basePopulation,Math.max(5000,Math.round(p.population*c.monthlyTax/tax)));
  }
  for (const w of D.WONDERS_BY_ID.values()) assert.equal(D.COUNTIES_BY_ID.get(w.countyId).provinceId,w.provinceId);
  for (const h of D.CANONICAL_HEROES_BY_ID.values()) {
    assert.equal(D.COUNTIES_BY_ID.get(h.homeCountyId).provinceId,h.homeProvinceId);
    assert.ok(D.FACTIONS_BY_ID.has(h.factionId));
  }
  for(const h of D.STARTERS_BY_ID.values()){
    const b=D.wildHeroRules.statBudgets[h.grade];assert.ok(total(h.stats)>=b.min && total(h.stats)<=b.max);
  }
  for (const u of D.TROOPS_BY_ID.values()) {
    for (const id of u.upgradesTo) assert.equal(D.TROOPS_BY_ID.get(id).factionId,u.factionId);
    if(u.archetype!=='征召兵') assert.ok(Math.abs(total(u.stats)-D.troopFormula.tierBaseTotal[u.tier]*D.troopFormula.qualityMultiplier[u.quality])<=5);
  }
  for(const b of D.BUILDINGS_BY_ID.values()) for(const a of [b.costs,b.seasons,b.upkeep]) assert.equal(a.length,b.maxLv);
  assert.throws(()=>D.TROOPS_BY_ID.clear());
  for (const name of ['battle_cards','factions_and_geo','heroes_and_starters','living_world_prompts','tech_tree','troops_and_buildings']) {
    const local=new URL('../src/data/'+name+'.json',import.meta.url);
    const source=new URL('../../docs/specs/data/'+name+'.json',import.meta.url);
    const original=await readFile(source).catch(e=>{if(e.code!=='ENOENT')throw e;return null;});
    if(original) assert.deepEqual(await readFile(local),original);
  }
});
await test(2,'九档出身、男女尊号、八位随从与旧档补全',()=>{
  for(const [gender,expected] of [['male',['国王','皇帝']],['female',['女王','女皇']]])
    assert.deepEqual(['monarch','emperor'].map(titleTier=>displayTitle({gender,titleTier})),expected);
  assert.equal(displayTitle({gender:'male',titleTier:'emperor',honorific:'霸主/天命大帝'}),'天命大帝');
  for(const [id,o] of Object.entries(ORIGINS)){
    const s=campaign({originId:id,countyId:home});
    assert.deepEqual([s.player.treasury,s.player.reputation,s.player.heroGrade,s.tech.aeLevel],[o.treasury,o.reputation,o.heroGrade,o.aeLevel]);
    assert.deepEqual(s.armies[0].units.map(u=>u.count),o.units.map(x=>x[1]));
    assert.equal(Object.values(s.territories).filter(c=>c.controllerType==='direct').length,({viscount:1,count:1,duke:2,monarch:3})[id] || 0);
  }
  const knight=campaign({originId:'knight',countyId:'sun_sunbeam_2',asVassal:true,localLord:true});
  assert.equal(knight.player.overlordCountyId,home);assert.equal(knight.player.tributeRate,0.15);
  for(const id of D.STARTERS_BY_ID.keys()){
    const s=campaign({starterId:id}), h=s.heroes[id];
    assert.deepEqual([h.source,h.affection,h.loyalty,h.factionId],['starter',55,80,'player']);
    assert.deepEqual(s.armies[0].heroIds,[id]);assert.equal(s.chronicle.at(-1).category,'hero');
    if(id==='starter_lyra')assert.deepEqual([s.armies[0].units.at(-1).templateId,s.armies[0].units.at(-1).count],['com_e_pike',20]);
    if(id==='starter_mira'){assert.equal(s.player.treasury,7200);assert.equal(s.cabinet.finance.heroId,id);}
    if(id==='starter_vorga'){const u=s.armies[0].units.at(-1);assert.deepEqual([u.templateId,u.count,u.tier,u.archetype],[null,12,'E','轻骑兵']);}
    if(id==='starter_kaela'){assert.equal(s.inventory.seedBottles.glimmer,2);assert.equal(s.cabinet.medical.heroId,id);}
    if(id==='starter_celine'){assert.equal(s.player.reputation,120);assert.equal(s.cabinet.diplomacy.heroId,id);}
    if(['starter_gerda','starter_tessa','starter_silvi'].includes(id)) assert.equal(s.inventory.items[0].equippedByHeroId,id);
    if(id==='starter_silvi') assert.ok(Object.values(s.diplomacy.relations).some(r=>r.intelErrorPct===25));
    if(id==='starter_tessa') assert.equal(s.cabinet.engineering.heroId,id);
  }
  const old=campaign();delete old.time.seasonRecruitUsed;delete old.time.seasonSeedBoostUsed;old.extra=1;
  const migrated=migrateSave(JSON.stringify(old));assert.deepEqual(migrated.time.seasonRecruitUsed,{});assert.equal(migrated.time.seasonSeedBoostUsed,false);
  assert.deepEqual(Object.keys(migrated).sort(),Object.keys(emptySave()).sort());
});
await test(3,'同楼幂等、编辑及 Swipe 恢复前置基线',async()=>{
  const m=await mock(),before=m.a.getSave();
  await m.ai(1,100);await Promise.all([m.emit('MESSAGE_RECEIVED',1),m.emit('MESSAGE_EDITED',1)]);
  assert.equal(m.vars.elo_save_v2.player.treasury,before.player.treasury+100);
  assert.equal(m.vars.elo_save_v2.player.reputation,before.player.reputation+2);
  assert.equal(applyFloor(m.a.getSave(),1,0,'改动正文'+m.messages[1].message).reason,'idempotent');
  await m.ai(1,-20,1);
  assert.equal(m.vars.elo_save_v2.player.treasury,before.player.treasury-20);
  m.messages[1].message=text('声望:+5');await m.emit('MESSAGE_EDITED',1);
  assert.equal(m.vars.elo_save_v2.player.treasury,before.player.treasury);assert.equal(m.vars.elo_save_v2.player.reputation,before.player.reputation+5);
  assert.equal(m.vars.external,'preserve');
  // A chat switch can precede the host's CHAT_CHANGED notification.
  // Never write a queued panel action for A into the newly selected chat B.
  let active='a';
  const chats={a:{},b:{}}, listeners={};
  const adapter=createAdapter({
    getCurrentChatId:()=>active,getVariables:()=>structuredClone(chats[active]),
    replaceVariables:vars=>{chats[active]=structuredClone(vars);},getChatMessages:()=>[],
    eventOn:(name,fn)=>listeners[name]=fn
  });
  await adapter.ready;await adapter.initialize({name:'甲'});active='b';
  await assert.rejects(adapter.commitPanelAction(s=>{s.player.treasury=0;}));
  assert.deepEqual(chats.b,{});await listeners.CHAT_CHANGED();await adapter.initialize({name:'乙'});
  active='a';await listeners.CHAT_CHANGED();assert.equal(adapter.getSave().player.name,'甲');assert.equal(chats.b.elo_save_v2.player.name,'乙');
});
await test(4,'面板建造扣款跨楼与换分支保鲜，失败操作原子回滚',async()=>{
  const m=await mock(),cid='was_oldroad_1';
  await m.ai(1,100);const key=m.a.getSave().snapshots.lastProcessedKey;
  const job=await m.a.commitPanelAction(s=>E.queueBuilding(s,cid,'com_market'));
  assert.equal(job.paidGold,1000);assert.equal(m.a.getSave().snapshots.lastProcessedKey,key);
  const baseline=m.a.getSave();
  await assert.rejects(m.a.commitPanelAction(s=>{s.player.treasury=0;E.queueBuilding(s,cid,'com_market');}));
  assert.deepEqual(m.a.getSave(),baseline);
  await m.ai(2,20);await m.ai(2,50,1);
  assert.equal(m.a.getSave().player.treasury,6000+100-1000+50);
  assert.deepEqual(m.a.getSave().territories[cid].constructionQueue,[job]);
});
await test(5,'16 楼快照裁剪、无嵌套、删回第 12 楼',async()=>{
  const m=await mock();let expected;
  for(let i=1;i<=16;i++){await m.ai(i,i);if(i===12)expected=m.a.getSave();}
  const points=m.a.getSave().snapshots.checkpoints;
  assert.equal(Object.keys(points).length,12);for(const value of Object.values(points))assert.ok(!Object.hasOwn(JSON.parse(value),'snapshots'));
  m.messages.splice(13);await m.emit('MESSAGE_DELETED',13);
  const back=m.vars.elo_save_v2;assert.deepEqual(back.player,expected.player);assert.deepEqual(back.territories,expected.territories);
  assert.equal(back.snapshots.lastProcessedKey,null);assert.equal(Math.max(...Object.keys(back.snapshots.checkpoints)),12);
  assert.equal(m.vars.elo_status_text,buildStatusText(back));
  const before=m.a.getSave();
  await assert.rejects(m.a.commitPanelAction(s=>{s.livingWorld.pinnedForMain.push({id:'long',source:'letter',text:'信'.repeat(90000),createdAtMsgIndex:12});}),/250 KiB/);
  assert.deepEqual(m.a.getSave(),before);
});
await test(6,'12 类协议、容错、英雄去重与四维、部队合并与确定性据点',()=>{
  const s=campaign(), initial=s.player.treasury;
  const result=apply(s,'财务：-25｜原因：盾\n声望：+999\n位置：'+city+' / 营门\n# 注释\n损坏\n财务：?\n+英雄｜姓名：维多利亚｜阵营：玩家\n+英雄｜姓名：victoria\n+英雄｜姓名：露娜｜职业：长枪兵｜等级：A\n英雄变更｜姓名：露娜｜好感：+12｜忠诚：80｜事实：归营\n+部队｜名称：红雾游兵｜职能：散兵｜等级：SSS｜品质：王牌｜人数：80\n+部队｜名称：红雾游兵｜职能：散兵｜等级：S｜品质：王牌｜人数：20\n部队变更｜名称：红雾｜人数：-12｜士气：+5\n领地变更｜郡：'+city+'｜归属：玩家｜方式：攻占\n新据点｜郡：'+city+'｜名称：断矛｜规模：营地\n+物品｜名称：短匕｜槽位：武器｜品质：卓越｜词条：破甲+10%、护甲+8%、速度+5%、隐蔽+3%、优势+2\n外交｜势力：日石王国｜关系：+10｜立场：vassal');
  assert.equal(result.diagnostics.length,3);assert.equal(s.player.treasury,initial-25);assert.equal(s.player.reputation,999);assert.equal(s.player.location.holdingName,'营门');
  const h=Object.values(s.heroes).find(x=>x.name==='露娜');
  assert.equal(Object.keys(s.heroes).length,2);assert.equal(s.heroes.victoria.source,'canonical');
  assert.deepEqual([h.affection,h.loyalty,h.auditFlag,h.cabinetTier],[12,80,'wild_high_grade','legendary']);
  assert.deepEqual(h.stats,{atk:2180,def:3510,spd:700,cov:1400});assert.equal(h.facts.at(-1),'归营');
  assert.ok(s.armies[0].heroIds.includes(h.id));
  const u=s.armies[0].units.find(x=>x.name==='红雾游兵');assert.deepEqual([u.templateId,u.tier,u.count],[null,'S',88]);
  assert.ok(Object.values(u.stats).every(n=>n%5===0));assert.ok(Math.abs(total(u.stats)-440*1.2)<=5);
  const c=s.territories[city];assert.equal(c.publicOrder,45);assert.equal(c.separatism,45);assert.equal(c.localChronicle.length,1);
  const loc=c.customHoldings[0];assert.ok([loc.xNorm,loc.yNorm].every(n=>n>=0.15 && n<=0.85));
  apply(s,'新据点|郡:'+city+'|名称:断矛|规模:营地');assert.equal(c.customHoldings.length,1);
  c.customHoldings=[];apply(s,'新据点|郡:'+city+'|名称:断矛|规模:营地');assert.deepEqual(loc,c.customHoldings[0]);
  assert.deepEqual(s.inventory.items[0].bonuses,{atkPct:10,defPct:8,spdPct:5,covPct:3,advBonus:2});
  assert.equal(s.diplomacy.relations.sunstone.score,10);assert.ok(s.diplomacy.subjugatedFactions.includes('sunstone'));
  assert.equal(apply(s,'时间：推进一季','时间：+1季').seasonReports.length,1);assert.equal(s.time.totalSeasons,1);
  apply(s,'部队变更|名称:红雾|人数:-88\n财务:-999999999');assert.ok(!s.armies[0].units.includes(u));assert.equal(s.player.treasury,-50000);
  for(const [alias,id] of [['赛薇拉','sevira'],['希尔德加德','hildegard'],['丽塞特','lisette'],['赛蕾妮娅','serenia']]) assert.equal(D.HERO_NAME_MAP.get(alias),id);
  const blocks=extractProtocolBlocks(text('a')+text('b')+'<裁决>DC：12</裁决><史诗播报>类型:英雄</史诗播报><BATTLE_DATA>[ARMY:PLAYER]\nHERO:领主</BATTLE_DATA><DUEL_DATA>我方:领主</DUEL_DATA>');
  assert.deepEqual(blocks.stateUpdates,['\na\n','\nb\n']);assert.equal(blocks.verdicts[0].DC,'12');assert.equal(blocks.epics[0].类型,'英雄');
  assert.equal(blocks.battles[0].armies.PLAYER[0].value,'领主');assert.equal(blocks.duels[0].我方,'领主');
});
await test(7,'极端存档摘要 ≤1500、D0 ≤200、事件注入与置顶清理',async()=>{
  const m=await mock();await m.ai(1,0);
  await m.a.commitPanelAction(s=>{
    for(const id of [...D.COUNTIES_BY_ID.keys()].slice(0,15))grant(s,id);
    for(const h of [...D.CANONICAL_HEROES_BY_ID.values()].slice(0,12))apply(s,'+英雄|姓名:'+h.id+'|阵营:玩家');
    s.livingWorld.crowReports=Array.from({length:10},()=>({headline:'战报',brief:'动态'.repeat(400)}));
    s.livingWorld.pinnedForMain=[0,1].map(i=>({id:String(i),source:'letter',text:'密信',createdAtMsgIndex:i}));
  });
  const status=m.vars.elo_status_text;assert.ok(status.length<=1500);assert.ok(status.includes('【d20预计算修正速查】'));
  for(const label of ['帝国政情','财政','军事','工程','医务','内政','情报','外交','学术','社交(爵+声)','直辖领地','军团与伤俘','核心英雄','外部世界','置顶剧情'])assert.ok(status.includes(label),label);
  const rolls=rollPool();assert.ok(rolls.length===10 && rolls.every(n=>n>=1 && n<=20));assert.ok(buildDicePoolPrompt(Array(10).fill(20)).length<=200);
  await m.emit('GENERATION_AFTER_COMMANDS');assert.deepEqual(m.calls,[['remove',['elohia_dice_pool']],['add',{once:true}]]);
  assert.equal(m.prompts[0].depth,0);assert.equal(m.prompts[0].role,'system');assert.ok(m.prompts[0].content.length<=200);
  assert.deepEqual(m.a.getSave().livingWorld.pinnedForMain.map(p=>p.id),['1']);
  for (const [r,mod,out] of [[1,50,'crit_fail'],[20,-50,'crit_success'],[17,0,'great_success'],[12,0,'success'],[8,0,'fail'],[7,0,'great_fail']])
    assert.equal(resolveD20Check({dc:12,mod,rawRoll:r}).outcome,out);
});
await test(8,'内阁 8 席 × 6 档、军费减免、兼任四维与代理',()=>{
  const s=campaign();for(const role of Object.keys(s.cabinet))for(const tier of TIERS){
    s.cabinet[role].baseTier=tier;assert.ok(Object.values(E.cabinetBonus(s,role)).every(Number.isFinite));
    assert.equal(E.getEffectiveCabinetTier(s,role),tier);
  }
  s.cabinet.military.baseTier='mediocre';const before=E.recalculateFinance(s).armyUpkeepMonthly;
  apply(s,'+英雄|姓名:维多利亚|阵营:玩家');E.appointMinister(s,'military','victoria');
  assert.equal(computeD20Modifiers(s).military,4);assert.equal(E.cabinetBonus(s,'military').armyUpkeepDiscountPct,25);
  assert.equal(E.recalculateFinance(s).armyUpkeepMonthly,Math.round(before*0.75));
  for(const k of STATS)assert.equal(E.getHeroEffectiveStats(s,'victoria')[k],Math.round(s.heroes.victoria.stats[k]*0.9));
  s.cabinet.military.useDeputy=true;assert.equal(E.getEffectiveCabinetTier(s,'military'),'mediocre');
  for(const k of STATS)assert.equal(E.getHeroEffectiveStats(s,'victoria')[k],s.heroes.victoria.stats[k]);
});
await test(9,'直辖超限按郡扣 15%，税收与征兵同减，飞地豁免',()=>{
  const s=campaign({countyId:home}), ids=[...D.COUNTIES_BY_ID.keys()].slice(1,5);
  assert.equal(E.domain(s).directDomainCount,0);
  ids.forEach(id=>grant(s,id));const f=E.recalculateFinance(s);
  assert.deepEqual([f.directDomainCount,f.directDomainCap,f.overDomainPenaltyPct],[4,2,30]);
  const base=ids.reduce((n,id)=>n+D.COUNTIES_BY_ID.get(id).monthlyTax,0);
  assert.equal(f.directTaxMonthly,Math.round(base*0.7));const cap=E.recruitmentCap(s,ids[0]);
  s.tech.unlockedCiv.push('civ_central_provinces');assert.equal(E.domain(s).overDomainPenaltyPct,0);assert.equal(cap,Math.floor(E.recruitmentCap(s,ids[0])*0.7));
});
await test(10,'四路分封、抗税、征召口粮、本土消退与总督撤换',()=>{
  const s=campaign({starterId:'starter_lyra',countyId:home}), ids=[...D.COUNTIES_BY_ID.keys()].slice(0,5);
  ids.forEach(id=>grant(s,id));const h=s.heroes.starter_lyra;
  const v=E.enfeoffCounty(s,{countyId:ids[0],mode:'canonical',heroId:h.id});assert.deepEqual([h.affection,h.loyalty,v.tributeRate],[67,95,0.18]);
  E.enfeoffCounty(s,{countyId:ids[1],mode:'canonical',heroId:h.id});assert.equal(v.countyIds.length,2);assert.ok(s.armies[0].heroIds.includes(h.id));
  s.territories[ids[2]].separatism=55;const native=E.enfeoffCounty(s,{countyId:ids[2],mode:'native'});
  assert.equal(native.loyalty,55);assert.equal(s.territories[ids[2]].separatism,35);
  const promoted=E.enfeoffCounty(s,{countyId:ids[3],mode:'promoted'});assert.equal(promoted.tributeRate,0.2);assert.equal(promoted.loyalty,75);
  const levy=E.callVassalLevy(s,promoted.id);assert.equal(levy.isVassalLevy,true);assert.equal(promoted.levyPool,0);
  E.advanceSeason(s);assert.equal(s.territories[ids[2]].separatism,29);
  const f1=E.recalculateFinance(s).armyUpkeepMonthly;E.advanceSeason(s);assert.equal(promoted.loyalty,70);
  assert.ok(Math.abs(E.recalculateFinance(s).armyUpkeepMonthly-f1-levy.count*0.3)<1e-8);
  E.dismissLevy(s,promoted.id);assert.equal(promoted.levyPool,levy.count);
  assert.throws(()=>E.enfeoffCounty(s,{countyId:ids[4],mode:'governor'}));s.player.titleTier='duke';
  const governor=E.enfeoffCounty(s,{countyId:ids[4],mode:'governor'});assert.deepEqual([governor.tributeRate,governor.loyalty,governor.levyPool],[0.7,100,0]);
  native.loyalty=34;const tax=()=>s.vassals.reduce((sum,v)=>sum+v.countyIds.reduce((n,id)=>n+E.countyTax(id,s.territories[id])*v.tributeRate*(v.loyalty<35?0.5:1),0),0);
  assert.equal(E.recalculateFinance(s).vassalTributeMonthly,tax());E.dismissGovernor(s,ids[4]);assert.equal(s.territories[ids[4]].controllerType,'direct');
});
await test(11,'建筑槽位、43 项效果、季结算挂点及 F→B 完整训练链',()=>{
  const s=campaign({countyId:home}), c=grant(s);c.tier='village';s.player.treasury=1e7;
  assert.throws(()=>E.queueBuilding(s,home,'mil_war_academy'),/等级/);
  s.cabinet.engineering.baseTier='mythic';s.captives.laborAssigned=400;
  assert.equal(E.queueBuilding(s,home,'com_market').paidGold,600);assert.throws(()=>E.queueBuilding(s,home,'com_market'),/队列/);
  E.queueBuilding(s,home,'mil_grounds');assert.throws(()=>E.queueBuilding(s,home,'mil_walls'),/槽位/);
  const order=[], originalHooks={...E.seasonHooks};E.seasonHooks.settleCaptivesAndRecovery=()=>order.push(6);E.seasonHooks.settleDiplomacyAndTrade=()=>order.push(7);
  try{const r=E.advanceSeason(s);assert.equal(r.completedBuildings.length,2);assert.deepEqual(order,[6,7]);}finally{Object.assign(E.seasonHooks,originalHooks);}
  assert.equal(c.constructionQueue.length,0);E.queueBuilding(s,home,'com_market');E.advanceSeason(s);assert.equal(E.level(c,'com_market'),2);
  c.tier='metropolis';c.buildings=[...D.BUILDINGS_BY_ID.values()].map(b=>building(b.id,b.maxLv));
  const effects=E.aggregateCountyEffects(c);assert.equal(Object.keys(effects).length,43);assert.equal(effects.unlockTrain.size,4);
  for(const key of Object.keys(effects)){
    const values=[...D.BUILDINGS_BY_ID.values()].filter(b=>Object.hasOwn(b.effects,key)).map(b=>Array.isArray(b.effects[key])?b.effects[key][b.maxLv-1]:b.effects[key]);
    if(key==='unlockTrain')assert.deepEqual(effects[key],new Set(values));else if(key==='stableOre')assert.equal(effects[key],true);
    else assert.equal(effects[key],['aeFacilityTier','unlockSiegeTier'].includes(key)?Math.max(...values):values.reduce((a,b)=>a+b,0));
  }
  const recruit=(id,count=5)=>E.recruitStandardUnit(s,{countyId:home,templateId:id,count});
  for(const id of ['com_b_heavy',reg,royal,'obs_f_levy'])assert.throws(()=>recruit(id));
  assert.throws(()=>recruit('com_e_light',-5));
  const u=recruit('com_f_levy');s.cabinet.military.baseTier='legendary';
  for (const target of ['com_e_light','com_d_heavy','com_c_heavy','com_b_heavy']) {
    const rule=D.troopFormula.trainingRules[u.tier+'_to_'+D.TROOPS_BY_ID.get(target).tier],before=s.player.treasury;
    E.startUnitTraining(s,{countyId:home,unitId:u.id,targetTemplateId:target});assert.equal(before-s.player.treasury,rule.costPerSoldier*u.count);
    for(let i=0;i<rule.seasons;i++) E.advanceSeason(s);
    assert.equal(u.templateId,target);assert.equal(u.training,undefined);assert.deepEqual(u.stats,D.TROOPS_BY_ID.get(target).stats);
  }
  s.time.season=4;s.time.seasonSeedBoostUsed=true;s.tech.seasonLock='ae';
  const year=s.time.year;E.advanceSeason(s);assert.deepEqual([s.time.year,s.time.season,s.tech.seasonLock,s.time.seasonSeedBoostUsed],[year+1,1,null,false]);
  // The quarterly treasury excludes trade income reserved for Ticket 2B.
  s.diplomacy.tradeRoutes.push({id:'test',name:'季报测试',fromCountyId:home,toFactionId:'sunstone',active:true,baseProfit:600,riskDc:10});
  c.separatism=100;c.publicOrder=70;u.isBattleEvolved=true;u.seasonsIdleWithoutSeed=2;
  const before=E.recalculateFinance(s),report=E.advanceSeason(s,{d20:()=>1,d100:()=>5});
  assert.ok(before.tradeMonthly>0);assert.equal(report.operatingIncome,Math.round((before.netMonthly-before.tradeMonthly)*3));
  assert.equal(c.publicOrder,55);assert.ok(report.rebellionEvents.length>0);assert.ok(report.exhaustionWarnings.includes(u.name));
});
await test(12,'地域 A 兵：23 支直招、冻结晋升链、四场景与季度限额',()=>{
  const s=campaign({countyId:home}), training=grant(s);training.buildings=[building('mil_elite_camp',2)];s.player.treasury=1e7;
  const flags=()=>{const a=E.checkRegionalUnitAccess(s,reg,home);return [a.canPromote,a.canDirectRecruit];};
  assert.deepEqual(flags(),[false,false]);s.player.titleTier='count';s.player.overlordFactionId='sunstone';assert.deepEqual(flags(),[true,false]);
  s.player.overlordFactionId=null;s.player.overlordCountyId=city;assert.deepEqual(flags(),[true,false]);s.player.overlordCountyId=null;
  const c=grant(s,city);c.separatism=45;assert.deepEqual(flags(),[true,false]);c.separatism=20;c.buildings=[building('mil_elite_camp')];assert.deepEqual(flags(),[true,true]);
  for(const u of D.REGIONAL_UNITS_BY_ID.values()){
    const land=grant(s,u.countyId);land.buildings=[building('mil_elite_camp',2)];
    const a=E.checkRegionalUnitAccess(s,u.id,u.countyId), sources=D.REGIONAL_SOURCES.get(u.id);
    assert.equal(a.canDirectRecruit,true);
    assert.equal(a.canPromote,sources.length>0);
    assert.ok(sources.every(id=>D.TROOPS_BY_ID.get(id)?.tier==='B'));
  }
  assert.equal([...D.REGIONAL_SOURCES.values()].filter(ids=>ids.length===0).length,3);
  const u=unit(s,'sun_b_hcav'), gold=s.player.treasury;
  E.startUnitTraining(s,{countyId:home,unitId:u.id,targetTemplateId:reg});assert.equal(gold-s.player.treasury,130*u.count);
  const cap=D.REGIONAL_UNITS_BY_ID.get(reg).seasonCap;
  E.recruitSpecialUnit(s,{countyId:home,templateId:reg,count:cap});assert.equal(E.checkRegionalUnitAccess(s,reg,home).remainingSeasonCap,0);
  assert.throws(()=>E.recruitSpecialUnit(s,{countyId:home,templateId:reg,count:1}));assert.equal(s.player.treasury,gold-130*u.count-cap*180);
  E.advanceSeason(s);assert.deepEqual(s.time.seasonRecruitUsed,{});assert.equal(u.training.seasonsLeft,1);E.advanceSeason(s);assert.equal(u.templateId,reg);
});
await test(13,'八国王室 S 兵四场景、独占隔离、慢训直招及亲卫',()=>{
  const s=campaign({countyId:home}), c=grant(s);c.buildings=[building('mil_war_academy',2)];s.player.treasury=1e7;
  const flags=()=>{const a=E.checkNobleSUnitAccess(s,royal,home);return [a.canPromote,a.canDirectRecruit];};
  s.player.titleTier='count';s.player.overlordFactionId='sunstone';assert.deepEqual(flags(),[false,false]);
  s.player.titleTier='duke';assert.deepEqual(flags(),[true,false]);
  const u=unit(s,reg), wrong=unit(s,'reg_obs_despair'), before=s.player.treasury;
  assert.throws(()=>E.startUnitTraining(s,{countyId:home,unitId:wrong.id,targetTemplateId:royal}));
  E.startUnitTraining(s,{countyId:home,unitId:u.id,targetTemplateId:royal});assert.equal(before-s.player.treasury,220*u.count);
  apply(s,'+英雄|姓名:维多利亚|阵营:玩家');assert.deepEqual(s.diplomacy.subjugatedFactions,['sunstone']);assert.deepEqual(flags(),[true,true]);
  for(const [fid,n] of D.NOBLE_S_UNITS_BY_FACTION) if(fid!=='sunstone'){
    const a=E.checkNobleSUnitAccess(s,n.id,home);assert.equal(a.canPromote,false);assert.equal(a.canDirectRecruit,false);
  }
  E.recruitSpecialUnit(s,{countyId:home,templateId:royal,count:120});assert.equal(s.player.treasury,before-220*u.count-350*120);
  assert.deepEqual(flags(),[true,false]);assert.throws(()=>E.recruitSpecialUnit(s,{countyId:home,templateId:royal,count:1}));
  for(let i=0;i<3;i++)E.advanceSeason(s);assert.equal(u.templateId,royal);assert.deepEqual(flags(),[true,true]);
  const guard={slot:1,name:'铁卫',archetype:'重步兵',bodyType:'战姬型',count:500};
  const g=E.recruitRoyalGuard(s,guard);assert.equal(g.tier,'A');assert.equal(g.quality,'王牌');assert.ok(Math.abs(total(g.stats)-312)<=5);
  assert.throws(()=>E.recruitRoyalGuard(s,{...guard,count:1}));E.renameUnit(s,'main',g.id,'金盾近卫');assert.equal(g.name,'金盾近卫');
  assert.throws(()=>E.recruitRoyalGuard(s,{...guard,slot:2}));E.advanceSeason(s);assert.equal(E.recruitRoyalGuard(s,{...guard,count:1}).count,501);
});
await test(14,'伤俘 30/70 守恒、共用疗养额度、劳役减费、收编索赎及君主劝降',()=>{
  const s=campaign({countyId:home,starterId:'starter_lyra'}),land=grant(s),c=s.captives;
  const row={unitName:'边境旅',archetype:'轻步兵',tier:'A',quality:'精锐',count:103};
  const enemy={...row,originFactionId:'sunstone'};
  const report=C.ingestBattleCasualties(s,{allyLost:[row],enemyLost:[enemy],capturedHeroIds:['victoria','victoria','alicia']});
  assert.deepEqual(report,{allyIntact:30,allyBroken:73,enemyIntact:30,enemyBroken:73});
  assert.deepEqual([c.woundedAllies[0].count,c.woundedAlliesBroken,c.enemyIntact[0].count,c.enemyBroken],[30,73,30,73]);
  assert.equal(c.woundedAllies[0].seasonsLeft,2);assert.equal(c.vipHeroes.length,2);
  const initial=structuredClone(c);
  assert.throws(()=>C.ingestBattleCasualties(s,{allyLost:[row],enemyLost:[{...enemy,count:-1}]}));
  assert.deepEqual(c,initial);
  C.ingestBattleCasualties(s,{enemyLost:[{...enemy,count:1000}]});assert.equal(c.enemyIntact.length,1);
  assert.equal(c.enemyIntact[0].count,330);assert.equal(c.enemyBroken,773);
  const previous=s.armies[0].units.reduce((n,u)=>n+u.count,0);
  assert.equal(C.runSanatoriumRecovery(s,{pool:'ally_broken'}).count,73);
  assert.equal(s.armies[0].units.reduce((n,u)=>n+u.count,0)-previous,73);
  assert.equal(C.runSanatoriumRecovery(s,{pool:'enemy_broken'}).count,27);
  assert.throws(()=>C.runSanatoriumRecovery(s,{pool:'enemy_broken'}),/额度/);
  assert.equal(C.runSanatoriumRecovery(s,{pool:'enemy_broken',usePlayerSeed:true}).count,50);
  assert.equal(c.enemyIntact.at(-1).count,77);assert.equal(c.enemyIntact.at(-1).tier,'E');
  assert.equal(c.enemyBroken,696);assert.equal(s.time.seasonSeedBoostUsed,true);
  assert.throws(()=>C.runSanatoriumRecovery(s,{pool:'enemy_broken',usePlayerSeed:true}),/已使用/);
  assert.ok(s.livingWorld.pinnedForMain.some(x=>x.source==='sanatorium'));
  C.assignLaborCamp(s,400);assert.equal(E.buildingQuote(s,home,'com_market').paidGold,900);
  C.assignLaborCamp(s,-200);assert.equal(E.buildingQuote(s,home,'com_market').paidGold,950);
  assert.deepEqual([c.laborAssigned,c.enemyBroken],[200,496]);assert.throws(()=>C.assignLaborCamp(s,-201));
  const converted=C.convertCaptives(s,{source:'enemy_intact',index:0,count:100,targetArmyId:'main'});
  assert.deepEqual([converted.enlisted,converted.remaining,c.enemyIntact[0].count,c.enemyBroken],[25,75,230,571]);
  assert.equal(s.armies[0].units.at(-1).quality,'普通');assert.equal(s.armies[0].units.at(-1).count,25);
  C.convertCaptives(s,{source:'enemy_broken',count:40});assert.equal(c.enemyBroken,561);
  assert.throws(()=>C.convertCaptives(s,{source:'enemy_intact',index:0,count:231}));
  const gold=s.player.treasury;
  C.ransomCaptives(s,{kind:'enemy_intact',indexOrHeroId:0,count:10});C.ransomCaptives(s,{kind:'enemy_broken',count:2});
  C.ransomCaptives(s,{kind:'vip',indexOrHeroId:'alicia'});assert.equal(s.player.treasury-gold,4500+20+30000);
  assert.equal(s.heroes.alicia.status,'active');assert.equal(s.heroes.alicia.factionId,'sunstone');assert.equal(s.diplomacy.relations.sunstone.score,10);
  const injured=s.heroes.starter_lyra;Object.assign(injured,{status:'wounded',recoverSeasonsLeft:2,staminaPct:0});
  land.buildings=[building('elo_sanatorium',2),building('mil_war_academy',2)];
  assert.equal(E.advanceSeason(s).captives.returned,0);assert.equal(c.vipHeroes[0].recoverSeasonsLeft,1);
  assert.equal(injured.status,'active');assert.equal(injured.staminaPct,100);
  assert.equal(C.recoveryQuota(s).used,0);assert.equal(C.recoveryCapacity(s),200);assert.equal(s.time.seasonSeedBoostUsed,false);
  assert.equal(E.advanceSeason(s).captives.returned,30);assert.equal(c.woundedAllies.length,0);
  assert.equal(s.armies[0].units.at(-1).tier,'A');
  c.woundedAlliesBroken=5;c.enemyBroken=800;
  assert.equal(C.runSanatoriumRecovery(s,{pool:'ally_broken',usePlayerSeed:true}).count,5);
  assert.equal(C.runSanatoriumRecovery(s,{pool:'enemy_broken'}).count,295);
  assert.deepEqual(C.recoveryQuota(s),{used:300,capacity:300,remaining:0});
  assert.equal(E.checkNobleSUnitAccess(s,royal,home).canDirectRecruit,false);
  assert.equal(C.persuadeVipHero(s,'victoria',1).progress,0);assert.equal(C.persuadeVipHero(s,'victoria',20).progress,50);
  assert.equal(C.persuadeVipHero(s,'victoria',20).joined,true);assert.equal(c.vipHeroes.length,0);
  assert.deepEqual([s.heroes.victoria.factionId,s.heroes.victoria.loyalty,s.heroes.victoria.affection],['player',65,45]);
  assert.ok(s.diplomacy.subjugatedFactions.includes('sunstone'));assert.equal(E.checkNobleSUnitAccess(s,royal,home).canDirectRecruit,true);
  assert.throws(()=>C.ransomCaptives(s,{kind:'vip',indexOrHeroId:'victoria'}));
});
await test(15,'圣契资格、0/4/8 季冷却、裸骰 15/16 与 19/20、四维与冻结觉醒池',()=>{
  const s=campaign({starterId:'starter_lyra'}),id='starter_lyra',h=s.heroes[id],p=h.holyPact;
  assert.equal(createHash('sha256').update(JSON.stringify(H.HOLY_PACT_PASSIVES_BY_CLASS)).digest('hex'),
    'b73e483c2142dea12de4bb4a26373c71a468e24ad6167a9a9a815a8bb54314ee');
  s.player.isFatedSeed=false;assert.throws(()=>H.executeHolyPact(s,id));s.player.isFatedSeed=true;
  for(const [key,value] of [['status','wounded'],['factionId','sunstone'],['grade','NONE']]){
    const old=h[key];h[key]=value;assert.equal(H.getHolyPactStatus(s,id).eligible,false);h[key]=old;
  }
  function promote(expected,roll,cooldown){
    const stats={...h.stats}, affection=h.affection, loyalty=h.loyalty;
    const result=H.executeHolyPact(s,id,roll);
    assert.equal(h.grade,expected);assert.equal(p.nextEligibleSeason,s.time.totalSeasons+cooldown);
    assert.equal(total(h.stats),D.wildHeroRules.statBudgets[expected].default);
    assert.ok(STATS.every(k=>h.stats[k]>stats[k] && h.stats[k]%10===0));
    assert.deepEqual([h.affection,h.loyalty],[Math.min(100,affection+10),Math.min(100,loyalty+10)]);return result;
  }
  assert.equal(promote('C',undefined,0).check,null);promote('B',undefined,4);
  assert.equal(H.getHolyPactStatus(s,id).waitSeasons,4);assert.throws(()=>H.executeHolyPact(s,id));
  s.time.totalSeasons=4;promote('A',undefined,8);s.time.totalSeasons=11;assert.throws(()=>H.executeHolyPact(s,id,20));
  s.time.totalSeasons=12;assert.equal(H.executeHolyPact(s,id,15).passed,false);assert.equal(p.lastPactSeason,12);
  assert.equal(p.nextEligibleSeason,16);assert.throws(()=>H.executeHolyPact(s,id,16));
  s.time.totalSeasons=16;assert.equal(promote('S',16,4).check.mod,0);
  s.time.totalSeasons=20;assert.equal(H.executeHolyPact(s,id,19).passed,false);assert.equal(h.grade,'S');
  s.time.totalSeasons=24;const final=promote('SS',20,4);assert.equal(p.pactCount,7);
  assert.ok(H.HOLY_PACT_PASSIVES_BY_CLASS[h.class].includes(final.awakened));assert.deepEqual(p.awakenedPassives,[final.awakened]);
  assert.ok(s.chronicle.at(-1).summary.includes(final.awakened));s.time.totalSeasons=100;assert.match(H.getHolyPactStatus(s,id).reason,/剧情/);
  assert.throws(()=>H.executeHolyPact(s,id,20));assert.equal(p.pactCount,7);
});
await test(16,'三槽互斥、换装卸装、七档默认加值及装备与出征乘算',()=>{
  const s=campaign({starterId:'starter_gerda'}),h=s.heroes.starter_gerda;
  apply(s,'+英雄|姓名:维多利亚|阵营:玩家');
  const v=s.heroes.victoria;
  for(const [rarity,pct] of [['普通',3],['标准',6],['卓越',10],['大师',15],['史诗',22],['传说',30],['神话',40]]){
    assert.deepEqual(A.itemBonuses({rarity,slot:'武器'}),{atkPct:pct});
    assert.deepEqual(A.itemBonuses({rarity,slot:'甲胄'}),{defPct:pct});
    assert.deepEqual(A.itemBonuses({rarity,slot:'饰品',bonuses:{advBonus:1}}),{advBonus:1,spdPct:pct/2,covPct:pct/2});
  }
  const item=(id,slot,bonuses)=>({id,name:id,slot,bonuses,rarity:'卓越',equippedByHeroId:null});
  const blade=item('剑','武器',{atkPct:17,advBonus:2}), ring=item('环','饰品',{}), armor=item('铠','甲胄',{defPct:13});
  s.inventory.items.push(blade,ring,armor,item('酒','消耗品'));
  assert.throws(()=>A.equipItem(s,'酒',h.id));A.equipItem(s,'剑',h.id);A.equipItem(s,'环',h.id);A.equipItem(s,'铠',h.id);
  assert.equal(s.inventory.items[0].equippedByHeroId,null);E.appointMinister(s,'engineering',h.id);
  const st=E.getHeroEffectiveStats(s,h.id);assert.deepEqual(st.equipmentBonuses,{atkPct:17,defPct:13,spdPct:5,covPct:5,advBonus:2});
  assert.equal(st.advBonus,2);assert.ok(st.campaignPenaltyApplied);
  for (const k of STATS) assert.equal(st[k],Math.round(h.stats[k]*(1+st.equipmentBonuses[k+'Pct']/100)*0.9));
  A.equipItem(s,blade.id,v.id);assert.equal(h.equipment.weapon,null);assert.equal(v.equipment.weapon,blade.id);assert.equal(blade.equippedByHeroId,v.id);
  assert.equal(A.getHeroEffectiveStats(s,h.id).advBonus,0);assert.equal(A.getHeroEffectiveStats(s,v.id).advBonus,2);
  s.cabinet.engineering.useDeputy=true;assert.equal(E.getHeroEffectiveStats(s,h.id).def,Math.round(h.stats.def*1.13));
  A.unequipItem(s,v.id,'weapon');assert.equal(blade.equippedByHeroId,null);assert.equal(v.equipment.weapon,null);
  A.unequipItem(s,v.id,'weapon');assert.equal(A.getHeroEffectiveStats(s,v.id).atk,v.stats.atk);
});
await test(17,'条约、背盟、迷雾、港口与贸易加成、商路配额及季度风险入账',()=>{
  const s=campaign({countyId:home}), c=grant(s), r=s.diplomacy.relations.sunstone;
  s.player.treasury=20000;
  const open=(id='sunstone')=>Dip.openTradeRoute(s,{fromCountyId:home,toFactionId:id,investGold:1000});
  assert.throws(()=>Dip.signTreaty(s,'sunstone','alliance'));r.score=-2;assert.throws(()=>Dip.signTreaty(s,'sunstone','trade'));r.score=0;
  assert.throws(()=>Dip.openTradeRoute(s,{fromCountyId:home,toFactionId:'sunstone',investGold:-1}));
  const base=open();assert.equal(base.baseProfit,280);assert.equal(s.player.treasury,19000);assert.throws(()=>open(),/槽位/);
  c.buildings.push(building('com_guildhall',3));assert.equal(Dip.tradeSlots(s),4);
  Dip.signTreaty(s,'sunstone','trade',2);assert.throws(()=>Dip.signTreaty(s,'sunstone','trade'));assert.equal(open().baseProfit,350);
  c.buildings.push(building('com_harbor'));assert.equal(open('obsidian').baseProfit,350);assert.equal(open().baseProfit,350);
  r.score=40;Dip.signTreaty(s,'sunstone','alliance',1);assert.equal(r.stance,'ally');
  Dip.signTreaty(s,'sunstone','access',2);Dip.signTreaty(s,'sunstone','nap',1);
  s.cabinet.diplomacy.baseTier='good';s.cabinet.intel.baseTier='excellent';c.buildings.push(building('elo_spy_cell',2));
  assert.equal(Dip.recalculateIntelErrors(s),10);assert.equal(r.intelErrorPct,10);
  s.cabinet.intel.baseTier='mythic';assert.equal(Dip.recalculateIntelErrors(s),5);
  const gold=s.player.treasury,score=r.score,rolls=[20,12,8,1];
  const report=E.advanceSeason(s,{d20:()=>rolls.shift()});
  const multiplier=1.5; // 商会 Lv3 +45%，良好外交 +5%
  const profits=[280*multiplier*1.5,350*multiplier,350*multiplier*0.4,0].map(Math.round);
  assert.deepEqual(report.trade.routes.map(x=>x.income),profits);assert.deepEqual(rolls,[]);
  assert.ok(report.trade.routes.every(x=>x.check.dc===9));assert.equal(report.trade.income,profits.reduce((a,b)=>a+b,0));
  assert.equal(s.player.treasury-gold,report.operatingIncome+report.trade.income);assert.equal(r.score,score+1);
  assert.equal(r.stance,'neutral');assert.deepEqual(r.treaties.map(x=>x.type),['trade','access']);
  assert.ok(s.chronicle.some(x=>x.title==='商队遇袭'));assert.equal(Dip.declareWar(s,'sunstone').breached,false);
  assert.ok(s.diplomacy.tradeRoutes.every(x=>x.toFactionId!=='sunstone'));assert.equal(r.treaties.length,0);
  assert.throws(()=>open());assert.throws(()=>Dip.signTreaty(s,'sunstone','nap'));
  const warScore=r.score;E.advanceSeason(s,{d20:()=>10});assert.equal(r.score,warScore);
  Dip.makePeace(s,'sunstone',4);assert.equal(r.truceUntilSeason,s.time.totalSeasons+4);
  for (const [tier,repLoss,otherLoss] of [['good',50,10],['legendary',25,5]]) {
    s.cabinet.diplomacy.baseTier=tier;s.player.reputation=100;
    const scores=Object.fromEntries(Object.entries(s.diplomacy.relations).map(([id,r])=>[id,r.score]));
    assert.ok(Dip.declareWar(s,'sunstone').breached);assert.equal(s.player.reputation,100-repLoss);assert.ok(r.score<=-80);
    for (const [id,rel] of Object.entries(s.diplomacy.relations)) if(id!=='sunstone') assert.equal(rel.score,Math.max(-100,scores[id]-otherLoss));
    Dip.makePeace(s,'sunstone');
  }
  const fractional=Dip.openTradeRoute(s,{fromCountyId:home,toFactionId:'sunstone',investGold:102});
  assert.equal(fractional.baseProfit,36.25);
});
await test(18,'单文件 IIFE、语法、依赖、冻结数据白名单与密钥检查',async()=>{
  const root=new URL('../',import.meta.url), source=await readFile(new URL('dist/elohia_panel.bundle.js',root),'utf8');
  assert.ok(source.length>0);assert.doesNotThrow(()=>new Script(source));assert.match(source,/var ElohiaPanelBundle\s*=/);
  assert.doesNotMatch(source,/(?:sk-(?:proj-)?[A-Za-z0-9_-]{16,}|(?:api[_-]?key|authorization)\s*[:=]\s*["'][^"']+["']|YOUR_API_KEY|BEGIN [A-Z ]*PRIVATE KEY)/i);
  assert.deepEqual(await readdir(new URL('dist/',root)),['elohia_panel.bundle.js']);
  assert.deepEqual((await readdir(new URL('src/data/',root))).sort(),['battle_cards.json','factions_and_geo.json','heroes_and_starters.json','living_world_prompts.json','tech_tree.json','troops_and_buildings.json']);
  const pkg=JSON.parse(await readFile(new URL('package.json',root),'utf8'));assert.deepEqual(Object.keys(pkg.devDependencies),['esbuild']);assert.equal(pkg.dependencies,undefined);
  const m=await mock();await m.ai(1,100);await m.ai(2,200);
  const exported=JSON.parse(m.a.exportSave());
  assert.deepEqual(exported,m.a.getSave());
  const bad=structuredClone(exported);bad.captives.enemyBroken=-1;
  await assert.rejects(m.a.importSave(bad),/伤俘库存/);
  await assert.rejects(m.a.importSave('not json'));await assert.rejects(m.a.importSave('{}'));
  assert.deepEqual(m.a.getSave(),exported);assert.equal(m.vars.external,'preserve');
  await m.a.resetCampaign();assert.equal(m.vars.elo_save_v2.meta.initialized,false);assert.equal(m.vars.elo_status_text,'');
  assert.equal(m.messages.length,3);assert.deepEqual(m.a.getSave().snapshots.checkpoints,{});
  await m.a.importSave(JSON.stringify(exported));assert.deepEqual(Object.keys(m.a.getSave().snapshots.checkpoints),['2']);
  assert.equal(m.vars.elo_status_text,buildStatusText(m.a.getSave()));
  await m.ai(3,50);await m.ai(3,70,1);assert.equal(m.vars.elo_save_v2.player.treasury,exported.player.treasury+70);
  m.messages.splice(3);await m.emit('MESSAGE_DELETED',3);
  assert.equal(m.vars.elo_save_v2.player.treasury,exported.player.treasury);
});
await test(19,'40 省 / 198 郡确定性切块、共享墨线、深炉双入口与地产落点',()=>{
  const macro=Geo.buildMacroGeometry(), all=[...macro.values()];
  assert.equal(macro.size,40);assert.deepEqual(macro,Geo.MACRO_GEOMETRY);
  assert.deepEqual(Geo.clipPolygonHalfPlane([[0,0],[2,0],[2,2],[0,2]],1,0,1),[[0,0],[1,0],[1,2],[0,2]]);
  const land=all.filter(p=>p.kind==='mainland');
  assert.equal(land.length,36);assert.equal(macro.get('sha_isles').outlines.length,4);
  assert.deepEqual(new Set(skins),new Set([...D.PROVINCES_BY_ID.values()].map(p=>p.biomeSkin)));
  const chunks=poly=>poly.map((v,i)=>[v,poly[(i+1)%poly.length]]);
  const orient=(a,b,c)=>(b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]);
  const onEdge=(p,[a,b])=>Math.abs(orient(a,b,p))<.002 && p.every((v,i)=>v>=Math.min(a[i],b[i])-.00001 && v<=Math.max(a[i],b[i])+.00001);
  function valid(poly) {
    assert.ok(poly.length>=3 && Geo.area(poly)>0 && poly.flat().every(Number.isFinite));
    const edges=chunks(poly);assert.equal(new Set(poly.map(String)).size,poly.length);
    for(const [a,b] of edges) for(const [c,d] of edges) {
      assert.ok(!(orient(a,b,c)*orient(a,b,d)<-1e-12 && orient(c,d,a)*orient(c,d,b)<-1e-12),'边界自交');
    }
  }
  function coverage(parts,outlines) {
    const boundary=outlines.flatMap(chunks), seen=new Map();
    for(const poly of parts) for(const [a,b] of chunks(poly)){
      const key=[String(a),String(b)].sort().join('/');
      if(!seen.has(key)) seen.set(key,[]);
      seen.get(key).push([a,b]);
    }
    for(const edges of seen.values()) {
      const [a,b]=edges[0];
      if(edges.length===1) assert.ok(boundary.some(e=>onEdge(a,e) && onEdge(b,e)),'内部边缺少反向邻边 '+a+' / '+b);
      else {assert.equal(edges.length,2);assert.deepEqual(edges[1],[b,a]);}
    }
    const sum=ps=>ps.reduce((v,p)=>v+Geo.area(p),0);
    assert.ok(Math.abs(sum(parts)-sum(outlines))<.01);
  }
  coverage(land.map(p=>p.outline),[Geo.CONTINENT_POLYGON]);
  for(const p of land) assert.ok(Geo.inside(D.PROVINCES_BY_ID.get(p.id).center,p.outline));
  for(const id of Geo.DEEP_IDS){valid(Geo.DEEPFORGE_INSET[id]);assert.ok(macro.get(id).inset);}
  assert.notDeepEqual(macro.get('dep_surface').outline,Geo.DEEPFORGE_INSET.dep_surface);
  const ids=new Set();
  for(const p of all) {
    p.outlines.forEach(valid);assert.ok(Geo.inside(p.labelPos,p.outline));
    const m=Geo.getProvinceMicroGeometry(p.id);
    assert.deepEqual(m,Geo.buildProvinceMicroGeometry(p.id));
    assert.equal(m.neighborPortals.length,D.PROVINCES_BY_ID.get(p.id).neighbors.length);
    coverage(m.counties.flatMap(c=>c.polygons),m.outlines);
    for(const c of m.counties){
      ids.add(c.id);c.polygons.forEach(valid);
      for(const h of c.holdingAnchors) assert.ok(Geo.inside(h.point,c.polygon));
      for(const xNorm of [.15,.32,.50,.68,.85]) for(const yNorm of [.15,.32,.50,.68,.85])
        assert.ok(Geo.inside(Geo.customHoldingPoint(c,{xNorm,yNorm}),c.polygon),c.id);
    }
  }
  assert.deepEqual(ids,new Set(D.COUNTIES_BY_ID.keys()));
  assert.equal(ids.size,198);
});
await test(20,'整省首府与过半阈值、飞地斜纹和五重战略图层',()=>{
  const s=campaign(), pid='sun_sunbeam', rows=D.PROVINCES_BY_ID.get(pid).counties;
  const province=()=>MapEngine.resolveProvinceVisual(s,pid);
  const id=rows[1].id, t=s.territories[id]=makeCounty(D.COUNTIES_BY_ID.get(id));
  t.holdingsOwned.push(rows[1].holdings[0]);
  assert.equal(MapEngine.resolveCountyVisual(s,id).baseColor,D.FACTIONS_BY_ID.get('sunstone').color);
  assert.equal(MapEngine.resolveCountyVisual(s,id).stripeColor,s.player.factionColor);
  assert.equal(province().fillMode,'enclave');t.holdingsOwned=[];t.customHoldings=[{ownerFactionId:'player'}];
  assert.equal(MapEngine.resolveCountyVisual(s,id).fillMode,'enclave');
  t.customHoldings[0].ownerFactionId='obsidian';assert.equal(province().fillMode,'solid');
  for(const c of rows.slice(1,4)) grant(s,c.id);
  assert.equal(province().playerFullCount,3);assert.equal(province().fillMode,'enclave');
  grant(s,rows[4].id);assert.equal(province().fillMode,'solid');assert.equal(province().fillColor,s.player.factionColor);
  for(const [i,owner] of ['sunstone','obsidian','obsidian','everlove','everlove','skyfree'].entries())
    s.territories[rows[i].id]={...makeCounty(D.COUNTIES_BY_ID.get(rows[i].id)),ownerFactionId:owner};
  assert.equal(province().ownerFactionId,'sunstone');
  s.territories={};grant(s,home);assert.equal(province().fillColor,s.player.factionColor);
  const political=MapEngine.computeLayerOverlay(s,'political');
  assert.equal(Object.keys(political.counties).length,198);assert.equal(Object.keys(political.provinces).length,40);
  assert.equal(political.capitals.length,8);assert.deepEqual(political.player,s.player.location);
  s.territories[home].separatism=41;
  for(const [i,source] of ['canonical','promoted','native','governor'].entries()){
    const id=rows[i+1].id,t=grant(s,id);t.controllerType=source==='governor'?'governor':'vassal';t.vassalId=id;s.vassals.push({id,source});
  }
  const v=MapEngine.computeLayerOverlay(s,'vassals');assert.ok(v.counties[home].warning && v.provinces[pid].warning);
  assert.deepEqual(rows.slice(0,5).map(c=>v.counties[c.id].fillColor),['#d4a024','#2e7d5b','#d97706','#d97706','#60a5fa']);
  const w=MapEngine.computeLayerOverlay(s,'wonders');assert.equal(w.wonders.length,9);assert.equal(w.hotspots.length,4);
  assert.equal(w.wonders.find(w=>w.countyId===home).controller,'player');
  s.diplomacy.tradeRoutes=[{active:true,fromCountyId:home,toFactionId:'obsidian'},{active:false}];
  for(const season of [1,2,3,4]){
    s.time.season=season;const routes=MapEngine.computeLayerOverlay(s,'routes');
    assert.equal(routes.tradeRoutes.length,1);assert.equal(routes.tradeRoutes[0].to,'obs_core');
    assert.equal(new Set(routes.roads.map(r=>[r.from,r.to].sort().join(':'))).size,routes.roads.length);
    for(const r of routes.roads){
      const ends=[r.from,r.to].map(id=>D.PROVINCES_BY_ID.get(id));
      const ice=ends.some(p=>p.id==='dep_surface' || ['skyfree','obsidian'].includes(p.factionId));
      const marsh=ends.some(p=>p.factionId==='shatterfang');
      assert.equal(r.seasonFactor,season===4 && ice?1.6:[2,3].includes(season) && marsh?1.4:1);
    }
  }
  const m=MapEngine.computeLayerOverlay(s,'military');assert.equal(m.armies.length,1);assert.equal(m.fog[pid].opacity,0);
  assert.equal(m.fog.sun_westpass.opacity,0);assert.ok(m.fog.dep_core.opacity>0);
  s.territories[home].buildings=[building('elo_spy_cell',2)];assert.ok(MapEngine.computeLayerOverlay(s,'military').radius>m.radius);
});
await test(21,'BFS 最短省路径、季节与军速、90 日推进及抵达',()=>{
  const s=campaign(), army=s.armies[0];
  const start=pid=>{army.location={provinceId:pid,countyId:D.PROVINCES_BY_ID.get(pid).counties[0].id};};
  const estimate=id=>MapEngine.estimateMarch(s,army.id,id);
  start('sun_sunbeam');assert.equal(estimate('sun_sunbeam_2').distanceKm,120);
  const target='dep_core_1', trip=estimate(target);
  const levels=new Map([['sun_sunbeam',0]]);
  for(const [id,n] of levels) for(const neighbor of D.PROVINCES_BY_ID.get(id).neighbors) if(!levels.has(neighbor)) levels.set(neighbor,n+1);
  assert.equal(trip.provincePath.length-1,levels.get('dep_core'));
  let km=0;
  for(let i=1;i<trip.provincePath.length;i++){
    const a=D.PROVINCES_BY_ID.get(trip.provincePath[i-1]),b=D.PROVINCES_BY_ID.get(trip.provincePath[i]);
    assert.ok(a.neighbors.includes(b.id));km+=a.id.startsWith('dep_') && b.id.startsWith('dep_')?180:Math.hypot(a.center[0]-b.center[0],a.center[1]-b.center[1])*5;
  }
  assert.equal(km,trip.distanceKm);
  s.time.season=4;assert.equal(estimate('obs_core_1').seasonFactor,1.6);assert.equal(estimate('sky_azurecliff_1').seasonFactor,1.6);
  start('dep_shallow');assert.equal(estimate('dep_surface_1').seasonFactor,1.6);assert.equal(estimate(target).distanceKm,360);
  start('sun_eastdawn');for(const season of [2,3]){s.time.season=season;assert.equal(estimate('sha_swamp_1').seasonFactor,1.4);}
  army.units=[];const u=unit(s,'com_d_pike',30);
  assert.equal(estimate(target).speedPerDay,22);u.archetype='轻骑兵';assert.equal(estimate(target).speedPerDay,55);
  unit(s,'com_d_pike',30);const mixed=estimate(target);assert.ok(mixed.speedPerDay>22 && mixed.speedPerDay<55);
  assert.equal(mixed.daysTotal,Math.round(mixed.distanceKm/mixed.speedPerDay*mixed.seasonFactor));
  grant(s,home).buildings=[building('com_posthouse')];assert.ok(estimate(target).speedPerDay>mixed.speedPerDay);
  start('sha_isles');army.units=[];s.time.season=4;
  const order=MapEngine.orderArmyMarch(s,army.id,target);
  assert.equal(army.status,'marching');assert.equal(order.daysLeft,order.daysTotal);assert.ok(order.daysTotal>90);
  assert.deepEqual(migrateSave(structuredClone(s)).armies[0].marchTarget,order);
  const legacy=structuredClone(s);delete legacy.armies[0].marchTarget;
  assert.equal(migrateSave(legacy).armies[0].status,'idle');
  const invalid=structuredClone(s);invalid.armies[0].marchTarget.countyId='missing';assert.throws(()=>migrateSave(invalid),/行军目标/);
  invalid.armies[0].marchTarget={...order,daysLeft:-1};assert.throws(()=>migrateSave(invalid),/剩余日数/);
  const before=structuredClone(army);assert.throws(()=>MapEngine.orderArmyMarch(s,'absent',home));assert.throws(()=>MapEngine.orderArmyMarch(s,army.id,'absent'));assert.deepEqual(army,before);
  assert.equal(MapEngine.computeLayerOverlay(s,'military').armies[0].target.countyId,target);
  E.advanceSeason(s);assert.equal(army.marchTarget.daysLeft,order.daysTotal-90);assert.deepEqual(army.location,before.location);
  for(let i=1;i<Math.ceil(order.daysTotal/90);i++) E.advanceSeason(s);
  assert.equal(army.status,'idle');assert.equal(army.marchTarget,undefined);assert.deepEqual(army.location,{provinceId:'dep_core',countyId:target});
});
await test(22,'20 张本地 WebP、立绘优先级、12 款 SVG 纹章与体积预算',async()=>{
  assert.equal(D.CANONICAL_HEROES_BY_ID.size,20);
  for(const h of D.CANONICAL_HEROES_BY_ID.values()){
    const file='assets/portraits/'+h.portraitSlug+'.webp';
    const bytes=await readFile(new URL('../'+file,import.meta.url));
    assert.ok(bytes.length>12 && bytes.length<=200000);assert.equal(bytes.toString('ascii',0,4),'RIFF');assert.equal(bytes.toString('ascii',8,12),'WEBP');
    assert.equal(resolvePortraitAsset({id:h.id}),'./'+file);
    assert.equal(resolvePortraitAsset({...h,customPortraitUrl:'https://example.org/custom.webp'}),'https://example.org/custom.webp');
  }
  const crests=new Set();
  for(const fallbackSlot of D.wildHeroRules.fallbackPortraitSlots){
    const h={id:'wild',grade:'C',fallbackSlot};const markup=resolvePortraitAsset(h);
    assert.match(markup,/^<svg [\s\S]+<path [\s\S]+<\/svg>$/);assert.equal(markup,portraitHeraldry(h));crests.add(markup);
  }
  assert.equal(crests.size,12);
  const bundle=await readFile(new URL('../dist/elohia_panel.bundle.js',import.meta.url));
  assert.ok(bundle.length-381069<90000,'相对第 2 步验收产物的增量须小于 90 KB');
});
await test(23,'70 节点冻结表、无环前置图、奇观与解锁兵种跨表一致',async()=>{
  const local=await readFile(new URL('../src/data/tech_tree.json',import.meta.url));
  assert.deepEqual(local,await readFile(new URL('../../docs/specs/data/tech_tree.json',import.meta.url)));
  assert.equal(createHash('sha256').update(local).digest('hex'),'57a76e01d7a66c5433f64d82bd2c4e972142e9ac5c474af870e35eb99a195bbd');
  assert.deepEqual([D.CIV_TECH_NODES.length,D.AE_TECH_NODES.length,D.TECH_NODES_BY_ID.size],[42,28,70]);
  assert.throws(()=>D.TECH_NODES_BY_ID.clear());assert.ok(Object.isFrozen(D.CIV_TECH_NODES[0].effects));
  const done=new Set(),path=new Set();
  function visit(id) {
    if(done.has(id)) return;
    const n=D.TECH_NODES_BY_ID.get(id);assert.ok(n,id);assert.ok(!path.has(id),'循环前置 '+id);
    path.add(id);n.prereqs.forEach(visit);path.delete(id);done.add(id);
    for(const unitId of n.effects.unlockUnitIds || []) assert.ok(D.TROOPS_BY_ID.has(unitId));
  }
  for(const n of D.TECH_NODES_BY_ID.values()) visit(n.id);
  assert.equal(done.size,70);
  assert.deepEqual(new Set(Object.keys(D.TECH_RULES.wonderSpecialties)),new Set(D.WONDERS_BY_ID.keys()));
  for(const b of Object.values(D.TECH_RULES.wonderSpecialties)) assert.ok(D.AE_BRANCHES.some(row=>row.id===b));
});
await test(24,'双轨季锁、前置、主持、双倍经费、补研保底与放弃',()=>{
  const s=campaign({starterId:'starter_lyra'}),nodeId='civ_curved_plow',ae='ae_field_sanatorium',hostHeroId='starter_lyra';
  s.player.treasury=500000;grant(s,home).buildings=[building('sci_ae_workshop')];
  const quote=(options={})=>Tech.getTechNodeStatus(s,nodeId,options);
  assert.equal(Tech.getTechNodeStatus(s,'civ_three_field').state,'locked');
  const checkAtomic=(fn,re)=>{const before=structuredClone(s);assert.throws(fn,re);assert.deepEqual(s,before);};
  checkAtomic(()=>Tech.attemptTechResearch(s,{nodeId,hostHeroId:'absent'}),/主持/);
  checkAtomic(()=>Tech.attemptTechResearch(s,{nodeId,forcedRoll:30}),/骰值/);
  s.player.treasury=0;checkAtomic(()=>Tech.attemptTechResearch(s,{nodeId}),/金库/);s.player.treasury=500000;
  const h=s.heroes[hostHeroId];h.status='wounded';checkAtomic(()=>Tech.attemptTechResearch(s,{nodeId,hostHeroId}),/主持/);
  h.status='active';h.grade='A';h.cabinetRole='academic';assert.equal(Tech.hostHeroBonus(h),4);
  const opts={nodeId,hostHeroId,doubleFunded:true,forcedRoll:1},first=quote(opts),gold=s.player.treasury;
  assert.equal(first.totalMod-quote().totalMod,7);assert.equal(first.quote.initialCost,2*first.quote.baseCost);
  let r=Tech.attemptTechResearch(s,opts);assert.ok(!r.check.passed);assert.equal(s.player.treasury,gold-first.quote.initialCost);
  assert.equal(s.tech.seasonLock,'civ');assert.equal(s.tech.activeProject.failStreak,1);assert.equal(s.tech.activeProject.hostHeroId,hostHeroId);
  assert.equal(s.tech.activeProject.doubleFunded,true);assert.equal(quote().state,'active');
  assert.equal(quote().totalMod,first.totalMod-7+2);
  assert.equal(quote().quote.retryCost,Math.round(first.quote.baseCost*.35));
  assert.equal(quote(opts).quote.retryCost,Math.round(first.quote.baseCost*.35*1.5));
  checkAtomic(()=>Tech.attemptTechResearch(s,{nodeId:ae}),/另一轨道/);
  checkAtomic(()=>Tech.attemptTechResearch(s,{nodeId:'civ_chainmail'}),/已有在研/);
  const charge=quote().quote.retryCost;r=Tech.attemptTechResearch(s,{nodeId,forcedRoll:1});assert.equal(r.paidGold,charge);
  s.cabinet.academic.baseTier='legendary';const last=quote(opts);
  assert.equal(last.quote.retryCost,Math.round(last.quote.baseCost*.20*1.5));
  for(let i=0;i<3;i++) Tech.attemptTechResearch(s,opts);
  assert.equal(quote().modBreakdown.find(x=>x.label==='失败保底').value,6);
  r=Tech.attemptTechResearch(s,{...opts,forcedRoll:20});assert.ok(r.check.passed);assert.equal(r.paidGold,last.quote.retryCost);
  assert.equal(s.tech.activeProject,null);assert.equal(quote().state,'unlocked');assert.equal(Tech.getTechNodeStatus(s,'civ_three_field').state,'available');
  checkAtomic(()=>Tech.attemptTechResearch(s,{nodeId,forcedRoll:20}),/已掌握/);
  E.advanceSeason(s);assert.equal(s.tech.seasonLock,null);assert.equal(Tech.getTechNodeStatus(s,ae).state,'available');
  Tech.attemptTechResearch(s,{nodeId:ae,forcedRoll:1});const left=s.player.treasury;
  Tech.abandonActiveProject(s);assert.equal(s.tech.seasonLock,'ae');assert.equal(s.tech.activeProject,null);assert.equal(s.player.treasury,left);
});
await test(25,'9 座奇观实时控制与盟借、四档折扣、设施门槛及 AE 精度',()=>{
  const s=campaign(),nodeId='ae_resonance_tower',n=D.TECH_NODES_BY_ID.get(nodeId),q=()=>Tech.getTechNodeStatus(s,nodeId);
  s.player.treasury=1000000;s.tech.unlockedAe.push(...n.prereqs);s.tech.aeLevel=4.5;
  grant(s,'sun_sunbeam_2').buildings=[building('sci_academy')];assert.ok(q().reasons.some(r=>r.includes('AE 4.6')));
  s.tech.aeLevel=4.6-1e-8;assert.equal(q().state,'locked');assert.ok(q().reasons.some(r=>r.includes('奇观')));
  s.diplomacy.relations.westmarch.stance='ally';assert.equal(q().state,'available');assert.equal(q().wonderSpecialtyBonus,1);
  assert.equal(Tech.getWonderAccess(s).costDiscountPct,0);
  s.territories.sun_sunbeam_2.controllerType='vassal';assert.ok(q().reasons.some(r=>r.includes('设施')));
  s.territories.sun_sunbeam_2.controllerType='direct';
  const w=D.WONDERS_BY_ID.get('wonder_azuretide_tower'), t=grant(s,w.countyId);t.ownerFactionId='obsidian';t.controllerType='foreign';
  assert.equal(q().wonderSpecialtyBonus,0);assert.equal(Tech.getWonderAccess(s).hasAnyWonder,false);
  s.diplomacy.relations.obsidian.stance='vassal';assert.equal(q().wonderSpecialtyBonus,1);
  const ids=[w.id,'wonder_core_forge','wonder_sanctum_nexus','wonder_worldtree_field','wonder_sky_observatory'];
  for(const [i,id] of ids.entries()){
    const land=grant(s,D.WONDERS_BY_ID.get(id).countyId);land.controllerType=i%2?'governor':'vassal';
    const access=Tech.getWonderAccess(s);assert.equal(access.ownedCount,i+1);
    assert.equal(access.costDiscountPct,[0,30,50,60,60][i]);assert.equal(q().wonderSpecialtyBonus,[2,2,3,4,4][i]);
    assert.equal(q().quote.baseCost,Math.round(n.cost*(1-access.costDiscountPct/100)));
    assert.equal(Tech.getTechNodeStatus(s,'civ_chainmail').quote.totalDiscountPct,10);
  }
  s.cabinet.academic.baseTier='mythic';s.tech.unlockedAe.push('ae_density_surveyor');
  s.territories.sun_sunbeam_2.buildings.push(building('sci_foundry',3),building('sci_academy',3));
  assert.equal(q().quote.totalDiscountPct,70);assert.equal(q().modBreakdown.find(x=>x.label==='科研建筑').value,4);
  const expected=Math.round((s.tech.aeLevel+n.aeGrant)*10)/10;
  Tech.attemptTechResearch(s,{nodeId,forcedRoll:20});assert.equal(s.tech.aeLevel,expected);
  assert.equal(s.diplomacy.relations.obsidian.intelErrorPct,Dip.intelErrorPct(s));
});
await test(26,'科技贯穿税贡、军费、征训、贸易、迷雾、疗养与自由研发',async()=>{
  const s=campaign(),c=grant(s,home);s.player.treasury=1000000;
  const unlock=(...ids)=>{for(const id of ids){const n=D.TECH_NODES_BY_ID.get(id);(n.track==='ae'?s.tech.unlockedAe:s.tech.unlockedCiv).push(id);}};
  const cap=E.domain(s).directDomainCap;unlock('civ_central_provinces','ae_empress_divinity_legacy');assert.equal(E.domain(s).directDomainCap,cap+5);
  c.buildings=[building('mil_barracks'),building('mil_elite_camp')];const args={countyId:home,templateId:'tech_b_musket',count:1};
  assert.throws(()=>E.recruitStandardUnit(s,args));unlock('civ_musket_tercio','civ_musket_tercio');
  assert.equal(Tech.aggregateTechEffects(s).unlockUnitIds.size,1);assert.equal(E.recruitStandardUnit(s,args).templateId,'tech_b_musket');
  c.buildings.shift();assert.throws(()=>E.recruitStandardUnit(s,args));
  const u=unit(s,'com_d_pike',5);s.cabinet.military.baseTier='excellent';
  const beforeCap=E.recruitmentCap(s,home);unlock('civ_royal_academies');
  assert.ok(E.recruitmentCap(s,home)>beforeCap);assert.equal(E.startUnitTraining(s,{countyId:home,unitId:u.id,targetTemplateId:'com_c_pike'}).seasonsLeft,1);
  const upkeep=E.recalculateFinance(s).armyUpkeepMonthly;
  unlock('civ_standing_pay');assert.ok(E.recalculateFinance(s).armyUpkeepMonthly<upkeep);
  const dipMod=computeD20Modifiers(s).diplomacy;unlock('civ_embassies');assert.equal(computeD20Modifiers(s).diplomacy,dipMod+2);
  assert.ok(buildStatusText(s).includes('外交+'+(dipMod+2)));
  const slots=Dip.tradeSlots(s);unlock('civ_guild_charter');assert.equal(Dip.tradeSlots(s),slots+1);
  const march=()=>MapEngine.estimateMarch(s,s.armies[0].id,'obs_core_1').speedPerDay, speed=march(),mult=Dip.tradeMultiplier(s);
  unlock('civ_golden_roads');assert.equal(march(),speed*1.3);assert.ok(Math.abs(Dip.tradeMultiplier(s)-mult-.25)<1e-9);
  const capacity=C.recoveryCapacity(s);unlock('ae_field_sanatorium');assert.equal(C.recoveryCapacity(s),Math.round(capacity*1.3));
  const radius=MapEngine.computeLayerOverlay(s,'military').radius,error=Dip.intelErrorPct(s);
  unlock('civ_spy_network');assert.equal(MapEngine.computeLayerOverlay(s,'military').radius,radius+1);assert.equal(Dip.recalculateIntelErrors(s),Math.max(5,error-10));
  unlock('civ_bills_exchange','civ_caravan_insurance');assert.equal(Dip.checkTradeRisk(s,{riskDc:14},()=>12,{tradeRiskReduce:5}).dc,8);
  const treasury=s.player.treasury, draft={name:'跨郡邮运规程',track:'ae',tierId:'breakthrough',effectDesc:'登记驿站换马次序'};
  const rural=campaign();rural.territories={};const village=grant(rural,home);
  Object.assign(village,{population:100000,development:40,publicOrder:70,separatism:30});
  const control=structuredClone(rural),oldQuote=E.buildingQuote(rural,home,'com_market');
  rural.tech.unlockedCiv.push('civ_three_field','civ_curved_plow','civ_written_law','civ_imperial_canals','civ_trip_hammer','civ_stone_towers');
  const ledger=E.recalculateFinance(rural);
  assert.equal(ledger.directTaxMonthly,Math.round(E.countyTax(home,village,10)*1.16));
  assert.equal(village.fortLevel,1);assert.equal(village.publicOrder,70);
  assert.equal(E.buildingQuote(rural,home,'com_market').paidGold,Math.round(oldQuote.paidGold*.94));
  E.advanceSeason(control);E.advanceSeason(rural);assert.equal(village.population,100625);assert.equal(control.territories[home].population,100500);
  assert.equal(village.development-control.territories[home].development,2);
  assert.equal(control.territories[home].separatism-village.separatism,2);
  village.controllerType='vassal';village.vassalId='v';rural.vassals=[{id:'v',source:'native',tributeRate:.2,loyalty:60,countyIds:[home]}];
  const tribute=E.recalculateFinance(rural).vassalTributeMonthly;rural.tech.unlockedCiv.push('civ_feudal_contract');
  assert.equal(E.recalculateFinance(rural).vassalTributeMonthly,tribute*1.2);
  s.heroes.patient={status:'wounded',factionId:'player',recoverSeasonsLeft:3};unlock('ae_worldtree_pollen');
  C.settleCaptivesAndRecovery(s);assert.equal(s.heroes.patient.recoverSeasonsLeft,1);delete s.heroes.patient;
  s.captives.enemyBroken=100;s.cabinet.domestic.baseTier='mythic';unlock('ae_taming_protocol','ae_submission_sigil');
  assert.equal(C.convertCaptives(s,{source:'enemy_broken',count:100}).enlisted,90);
  const ae=s.tech.aeLevel;let r=Tech.attemptCustomResearch(s,{...draft,forcedRoll:1});assert.ok(!r.check.passed);
  assert.equal(s.tech.activeProject.customName,draft.name);assert.equal(s.tech.seasonLock,'ae');assert.ok(s.player.treasury<treasury);
  assert.throws(()=>Tech.attemptCustomResearch(s,{...draft,name:'另一课题',forcedRoll:20}),/已有在研/);
  const retry=Tech.getCustomResearchStatus(s,draft);assert.equal(retry.failStreak,1);
  r=Tech.attemptCustomResearch(s,{...draft,forcedRoll:20});assert.equal(r.paidGold,retry.quote.retryCost);
  const item=s.tech.customUnlocked[0];assert.deepEqual(item,{id:item.id,name:draft.name,effectDesc:draft.effectDesc});
  assert.ok(item.id);assert.equal(s.tech.activeProject,null);assert.equal(s.tech.aeLevel,Math.round((ae+.1)*10)/10);
  assert.equal(s.chronicle.at(-1).category,'tech');assert.ok(s.chronicle.at(-1).title.includes(draft.name));
  assert.deepEqual(migrateSave(s).tech,s.tech);assert.deepEqual(Object.keys(s).sort(),Object.keys(emptySave()).sort());
  const all=campaign();
  all.tech.unlockedCiv=D.CIV_TECH_NODES.map(n=>n.id);all.tech.unlockedAe=D.AE_TECH_NODES.map(n=>n.id);
  const totals=Tech.aggregateTechEffects(all), expected={};
  for(const n of D.TECH_NODES_BY_ID.values()) for(const [k,v] of Object.entries(n.effects)) if(typeof v==='number')expected[k]=(expected[k] || 0)+v;
  for(const [k,v] of Object.entries(expected)) assert.equal(totals[k],v,k);
  all.territories={};const capital=grant(all,home);
  all.cabinet.engineering.baseTier='mythic';all.captives.laborAssigned=1000;
  assert.equal(E.buildingQuote(all,home,'com_market').paidGold,Math.round(D.BUILDINGS_BY_ID.get('com_market').costs[0]*.35));
  all.cabinet.military.baseTier='mythic';all.armies[0].units=[];unit(all,'com_d_pike',100);
  capital.buildings=[building('mil_elite_camp',3)];grant(all,city).buildings=[building('mil_elite_camp',3)];
  assert.equal(E.recalculateFinance(all).armyUpkeepMonthly,100*D.troopFormula.costPerSoldier.D.upkeep*.4);
  const bundle=await readFile(new URL('../dist/elohia_panel.bundle.js',import.meta.url));assert.ok(bundle.length-438194<60000);
});
const enemyCompany={units:['轻步兵 | E | 100'],heroes:['victoria']};
const fixed=()=>.27;
await test(27,'77 张冻结卡牌、双版本正文、军力换算、金卡光环与满编牌库',async()=>{
  const file=await readFile(new URL('../src/data/battle_cards.json',import.meta.url));
  assert.equal(createHash('sha256').update(file).digest('hex'),'a346bdf1b24adc2fc7a30f76e83bdaaccfa4f0c5181d2b483b8274e6d75a174f');
  assert.deepEqual(Object.keys(D.HERO_GOLD_CARDS).sort(),[...D.CANONICAL_HEROES_BY_ID.keys()].sort());
  assert.deepEqual(Object.keys(D.GENERIC_HERO_GOLD).sort(),Object.keys(D.wildHeroRules.classStatWeights).sort());
  assert.deepEqual([D.ARMY_CARDS.length,D.ARMY_CARDS_BY_ID.size,D.STRATAGEMS.length,D.STRATAGEMS_BY_ID.size,Object.values(D.DUEL_DECKS).flat().length],[22,22,12,12,15]);
  assert.ok(Object.isFrozen(D.HERO_GOLD_CARDS.victoria.aura));assert.throws(()=>D.ARMY_CARDS_BY_ID.clear());
  const s=campaign({starterId:'starter_lyra'});apply(s,'+英雄 | 姓名: victoria | 阵营: 玩家');
  const inputs=D.troopFormula.archetypes.map((a,i)=>({name:a,archetype:a,count:10+i*2,tier:'E'}));
  const b=War.createArmyBattle(s,{mode:'SIEGE',advantage:3,playerUnits:inputs,playerHeroes:['victoria','starter_lyra'],lordPresent:true});
  assert.equal(b.deck.filter(c=>c.isGold).length,2);assert.equal(b.deck.find(c=>c.heroId==='victoria').name,D.HERO_GOLD_CARDS.victoria.cardName);
  assert.equal(b.player.aura.physPct,12);assert.equal(b.ap,4);
  s.tech.unlockedCiv.push('civ_trebuchet');
  const siege=War.createArmyBattle(s,{mode:'SIEGE',playerUnits:inputs,playerHeroes:['victoria','starter_lyra'],lordPresent:true});
  assert.equal(siege.deck.length,18);
  assert.equal(siege.deck.filter(c=>c.archetype==='攻城器械').length,2);
  assert.equal(siege.deck.filter(c=>c.archetype==='领主').length,2);
  const ordered=inputs.toReversed(), normal=siege.deck.filter(c=>!c.isGold);
  for(const [i,u] of ordered.entries()) assert.equal(normal.filter(c=>c.archetype===u.archetype).length,i<3?2:1);
  const raw='<BATTLE_DATA>\n[ARMY:PLAYER]\nMODE: SIEGE_ATK\nADVANTAGE: 7\nSIEGE_ENGINES: 试验机:3:0.1\nSIEGE_CAP: 0.80\nHERO: starter_lyra\nUNIT: 临时先锋 | 重骑兵 | B级 | 7 | 45 | 25 | 20 | 10\n[ARMY:ENEMY]\nMODE: SIEGE_DEF\nADVANTAGE: 4\nHERO: 守军试将 | 弓箭手 | C级 | 30 | 20 | 40 | 10\nUNIT: 长枪兵 | E | 30\n</BATTLE_DATA>';
  const config=extractProtocolBlocks(raw).battles[0],legacy=War.createArmyBattle(s,config,fixed), stats=A.getHeroEffectiveStats(s,'starter_lyra');
  assert.equal(config.mode,'SIEGE');assert.equal(legacy.advantage,3);assert.equal(legacy.player.units[0].unitId,undefined);
  assert.equal(legacy.player.unitPower,700);assert.equal(legacy.player.heroPower,2*STATS.reduce((n,k)=>n+stats[k],0));assert.equal(legacy.enemy.heroPower,200);
  assert.equal(legacy.player.maxHp,Math.max(200,Math.round((700+legacy.player.heroPower)/25*1.08)));
  assert.equal(legacy.player.baseAtk,Math.max(30,Math.round(legacy.player.maxHp*.14)));
  assert.equal(legacy.deck.filter(c=>c.isGold).length,1);assert.equal(legacy.deck.filter(c=>c.archetype==='领主').length,0);
  assert.equal(legacy.deck.length,10);assert.ok(Math.abs(legacy.playerSiegeFactor-.65)<1e-9);
  assert.ok((await readFile(new URL('../dist/elohia_panel.bundle.js',import.meta.url))).length-381614<90000);
});
await test(28,'崩心沙盘意图、1.5 倍穿透、双轮奇策、即时胜负与自动速算',()=>{
  const s=campaign(), make=()=>War.createArmyBattle(s,{enemy:enemyCompany},fixed);
  for(const id of ['ac_lcav_raid','ac_skirm_harass']) for(const line of [0,100]) {
    const b=make(),c=D.ARMY_CARDS_BY_ID.get(id);b.hand=[c];b.enemy.frontline=line;
    const before=b.enemy.hp;War.playArmyCard(b,0);
    assert.equal(before-b.enemy.hp,Math.round(b.player.baseAtk*c.effects.physMult*(line?1:1.5)));
    assert.equal(b.ap,3-c.cost);
  }
  const b=make();b.player.maxHp=b.player.hp=100000;b.player.maxMorale=b.player.morale=1000;b.enemy.baseAtk=10;
  for(let round=1;round<=6;round++){
    assert.equal(b.round,round);
    if([3,5].includes(round)){
      assert.equal(new Set(b.pendingStratagems.map(c=>c.id)).size,3);assert.throws(()=>War.endArmyTurn(b),/奇策/);
      const c=b.pendingStratagems[0], before=structuredClone(b);War.chooseStratagem(b,c.id);
      assert.equal(b.pendingStratagems.length,0);assert.throws(()=>War.chooseStratagem(b,c.id));
      const e=c.effects;assert.equal(b.enemy.morale,Math.max(0,before.enemy.morale-(e.enemyMoraleDrop || 0)));
      assert.equal(b.ap,before.ap+(e.apGain || 0));assert.equal(b.mods.playerPhysBuffPct || 0,(before.mods.playerPhysBuffPct || 0)+(e.playerPhysBuffPct || 0));
    } else assert.deepEqual(b.pendingStratagems,[]);
    War.endArmyTurn(b,fixed);
  }
  assert.ok(Object.hasOwn(War.armyOutcomes,b.outcome));
  const c=make();c.enemy.morale=1;c.hand=[D.ARMY_CARDS_BY_ID.get('ac_lord_seed_pressure')];War.playArmyCard(c,0);
  assert.equal(c.outcome,'morale_victory');assert.throws(()=>War.endArmyTurn(c));
  for(const r of [()=>0,()=>.99,undefined]){
    const fight=make();War.autoResolveArmyBattle(fight,r);assert.ok(fight.round<=6 && Object.hasOwn(War.armyOutcomes,fight.outcome));
  }
  const retreat=make();War.retreatArmyBattle(retreat);assert.equal(retreat.outcome,'retreat');assert.throws(()=>War.playArmyCard(retreat,0));
});
await test(29,'战损与伤俘守恒、防重、VIP、两路 AE 进化与 S 级封顶',()=>{
  const run=(outcome,roll=100,heroes=[])=>{
    const s=campaign(),army=s.armies[0];army.units=[];
    const u=unit(s,'com_e_light',100),wild=unit(s,'com_e_pike',100),royalUnit=unit(s,royal,100);
    wild.templateId=null;wild.name='银枪';const levy=unit(s,'com_f_levy',100);
    const b=War.createArmyBattle(s,{playerHeroes:heroes,enemy:enemyCompany},fixed);
    b.player.hp=b.player.maxHp*.5;b.enemy.hp=b.enemy.maxHp*.5;b.outcome=outcome;
    const stale=structuredClone(b), keys=Object.keys(s);
    War.settleArmyBattle(s,b,{forcedD100:roll});
    assert.throws(()=>War.settleArmyBattle(s,b),/已结算/);assert.throws(()=>War.settleArmyBattle(s,stale),/已结算/);
    assert.deepEqual(Object.keys(s),keys);assert.equal(s.chronicle.filter(e=>e.category==='war').length,1);assert.ok(b.reportText.length<=300);
    return {s,b,u,wild,royalUnit,levy};
  };
  const normal=run('narrow_victory'), victory=run('morale_victory',1), rout=run('retreat');
  assert.deepEqual(normal.b.result.totals,{allyIntact:60,allyBroken:140,enemyIntact:15,enemyBroken:35});
  assert.deepEqual(victory.b.result.totals,{allyIntact:36,allyBroken:84,enemyIntact:45,enemyBroken:55});
  assert.equal(victory.s.captives.enemyIntact[0].count+victory.s.captives.enemyBroken,100);
  assert.deepEqual(victory.s.captives.vipHeroes.map(v=>v.heroId),['victoria']);assert.equal(normal.s.captives.vipHeroes.length,0);
  assert.equal(run('narrow_victory',100,['pandora']).b.result.totals.enemyIntact,27);
  assert.equal(rout.u.count,35);assert.equal(rout.s.captives.enemyBroken,0);assert.deepEqual(rout.s.captives.enemyIntact,[]);
  const expected=D.TROOPS_BY_ID.get('com_d_heavy');assert.equal(victory.u.templateId,expected.id);
  assert.equal(victory.u.name,expected.name);assert.deepEqual(victory.u.stats,expected.stats);
  assert.equal(victory.wild.tier,'D');assert.ok(victory.wild.name.startsWith('银枪·'));assert.equal(victory.wild.templateId,null);
  assert.ok(Object.values(victory.wild.stats).every(n=>n%5===0));assert.equal(victory.wild.battlesSinceEvolve,0);
  assert.equal(victory.royalUnit.tier,'S');assert.equal(victory.levy.tier,'F');assert.equal(normal.u.battlesSinceEvolve,1);
  const s=campaign();s.armies[0].units=[];const deployed=unit(s,'com_e_light',100), reserve=unit(s,'com_d_pike',100);
  const partial=War.createArmyBattle(s,{playerUnits:[{...deployed,count:30},'临时营 | 轻骑兵 | E | 100'],enemy:enemyCompany});
  partial.outcome='narrow_victory';partial.player.hp=partial.player.maxHp/2;War.settleArmyBattle(s,partial,{forcedD100:1});
  assert.equal(deployed.count,70);assert.equal(deployed.tier,'E');assert.equal(reserve.count,100);assert.equal(reserve.battlesSinceEvolve,0);
  assert.equal(s.armies[0].units.find(u=>u.templateId===expected.id).count,15);assert.equal(partial.result.tempLoss,50);
  assert.equal(partial.result.totals.allyIntact+partial.result.totals.allyBroken,15);
});
await test(30,'三体态斗将、破防反击、AE 必杀、失神活捉、切磋与叫阵联动',()=>{
  const s=campaign({starterId:'starter_lyra'});
  for(const body of Object.keys(D.DUEL_DECKS)){
    const d=Duel.createDuel(s,{我方:'试将 | C级 | 轻骑兵 | '+body+' | 300/420/90/140',敌方:'victoria'},fixed);
    assert.deepEqual(d.player.deck,D.DUEL_DECKS[body]);assert.equal(d.player.deck.length,5);assert.equal(d.player.maxHp,126);
    assert.equal(d.player.baseAtk,22);assert.equal(new Set(d.hand.map(c=>c.id)).size,3);
    const guard=d.enemy.deck.find(c=>c.type==='guard');d.intent=guard;d.enemy.guard=guard;
    const br=d.player.deck.find(c=>c.type==='break');d.hand=[br];
    const hp=d.enemy.hp;Duel.playDuelCard(d,br.id);assert.equal(hp-d.enemy.hp,Math.round(22*br.effects.hpMult*1.8));
    assert.equal(d.enemy.morale,100-br.effects.moraleDmg-15);assert.equal(d.ap,1);
    const strike=d.player.deck.find(c=>c.type==='strike');d.hand=[strike];const hp2=d.enemy.hp;
    Duel.playDuelCard(d,strike.id);assert.equal(hp2-d.enemy.hp,Math.round(22*strike.effects.hpMult*(1-guard.effects.blockPct/100)));
    assert.equal(d.player.maxHp-d.player.hp,Math.min(d.player.maxHp,Math.round(d.enemy.baseAtk*guard.effects.counterMult)));
  }
  const d=Duel.createDuel(s,{playerHero:'starter_lyra',enemyHero:'victoria'}), charge=d.player.deck.find(c=>c.type==='charge');
  d.hand=[charge];d.player.ae=40;Duel.playDuelCard(d,charge.id);
  const ult=d.hand.find(c=>c.type==='ultimate');assert.ok(ult);assert.throws(()=>Duel.playDuelCard(d,ult.id),/不足/);
  d.ap=2;d.enemy.morale=1;const ae=d.player.ae;Duel.playDuelCard(d,ult.id);assert.equal(d.player.ae,ae-70);assert.equal(d.player.nextDmgBuffPct,0);
  assert.equal(d.outcome,'morale_capture');Duel.settleDuel(s,d);assert.equal(s.captives.vipHeroes[0].heroId,'victoria');assert.ok(d.reportText.length<=220);
  assert.throws(()=>Duel.settleDuel(s,d),/已结算/);
  const practice=Duel.createDuel(s,{playerHero:'starter_lyra',enemyHero:'sevira',practice:true});practice.outcome='morale_capture';Duel.settleDuel(s,practice);
  assert.equal(s.captives.vipHeroes.length,1);const wounded=Duel.createDuel(s,{playerHero:'starter_lyra',enemyHero:'sevira',practice:true});
  wounded.player.hp=0;wounded.outcome='defeat';Duel.settleDuel(s,wounded);assert.equal(s.heroes.starter_lyra.status,'active');
  const real=Duel.createDuel(s,{playerHero:'starter_lyra',enemyHero:'sevira'});real.player.hp=0;real.outcome='defeat';Duel.settleDuel(s,real);
  assert.equal(s.heroes.starter_lyra.status,'wounded');assert.equal(s.heroes.starter_lyra.recoverSeasonsLeft,1);
  const b=War.createArmyBattle(s), p=b.player.morale,e=b.enemy.morale;War.applyMidBattleDuelOutcome(b,d.outcome);
  assert.equal(b.player.morale,p+15);assert.equal(b.enemy.morale,e-28);assert.throws(()=>War.applyMidBattleDuelOutcome(b,d.outcome));
  const lost=War.createArmyBattle(s);War.applyMidBattleDuelOutcome(lost,'defeat');assert.equal(lost.player.morale,p-20);
});
const subConfig={apiKey:'sk-elohia-secret-999',model:'elohia-test-model',baseUrl:'https://subapi.invalid/v1'};
const CROW=[{factionId:'sunstone',region:'碎骨关北线',headline:'日石重骑加强北盾关防巡逻',brief:'维多利亚下令增调南穗粮车驰援碎骨关，黄金平原各郡征召农税如期入库，北线对峙趋紧。',impactHint:'北境军粮市价微涨'},{factionId:'obsidian',region:'绝境城与黑矿镇',headline:'黑曜霸权启动新一轮地热扩铸',brief:'塞薇拉签署冬季战备令，北壁矿区延长炉火轮班，铁幕要塞重步兵换装加厚冷钢盾。',impactHint:'黑曜北境战备提升'},{factionId:'everlove',region:'花缘圈棘冠防线',headline:'棘冠堡再度截获圣座潜行斥候',brief:'薇洛涅尔亲自封锁暮光湾外围林道，而花之乡内春宴依旧，安瑟菈率传教队赴旧道散发花露。',impactHint:'爱领与圣座边境暗流涌动'}];
const completion=data=>Response.json({choices:[{message:{content:'```json\n'+JSON.stringify(data)+'\n```'}}]});
await test(31,'副 API 模型列表、旧配置迁移、密钥隔离、JSON 提取、兼容重试及上下文清洗',async()=>{
  const memory=new Map(),store={getItem:k=>memory.get(k) ?? null,setItem:(k,v)=>memory.set(k,v),removeItem:k=>memory.delete(k)};
  assert.deepEqual(Api.loadSubApiConfig(store),{baseUrl:'',apiKey:'',model:''});
  const legacy={...subConfig,temperature:.72,timeoutMs:1};
  store.setItem(Api.SUBAPI_STORAGE_KEY,JSON.stringify(legacy));
  assert.deepEqual(Api.loadSubApiConfig(store),subConfig);
  assert.deepEqual(JSON.parse(store.getItem(Api.SUBAPI_STORAGE_KEY)),subConfig);
  Api.saveSubApiConfig({...legacy,ignored:true},store);assert.deepEqual([...memory.keys()],['elohia_subapi_cfg_v2']);
  assert.deepEqual(JSON.parse(store.getItem(Api.SUBAPI_STORAGE_KEY)),subConfig);
  const c=Api.loadSubApiConfig(store);assert.deepEqual(c,subConfig);
  assert.equal(Api.normalizeApiUrl(c.baseUrl+'/'),c.baseUrl+'/chat/completions');
  assert.equal(Api.normalizeApiUrl(c.baseUrl+'/chat/completions/'),c.baseUrl+'/chat/completions');
  for(const x of ['javascript:alert(1)','file:///tmp/any','not a URL']) assert.throws(()=>Api.normalizeApiUrl(x));
  for(const suffix of ['/','/chat/completions/','/models']) {
    const draft={baseUrl:c.baseUrl+suffix+'?version=2#config',apiKey:c.apiKey};
    const ids=await Api.listSubApiModels(draft,async(url,init)=>{
      assert.equal(url,c.baseUrl+'/models?version=2');assert.equal(init.method,'GET');assert.equal(init.body,undefined);
      assert.equal(init.headers.get('Authorization'),'Bearer '+c.apiKey);assert.equal(init.redirect,'error');assert.equal(init.credentials,'omit');
      return Response.json({data:[{id:'zeta'},{id:' alpha '},{id:'zeta'},null,{id:7},{id:''}]});
    });
    assert.deepEqual(ids,['alpha','zeta']);
  }
  const neverFetch=()=>assert.fail('无效配置不应触发请求');
  await assert.rejects(Api.listSubApiModels({...c,baseUrl:'file:///models'},neverFetch),/HTTP/);
  await assert.rejects(Api.listSubApiModels({...c,apiKey:''},neverFetch),/API Key/);
  assert.deepEqual(await Api.listSubApiModels(c,async()=>Response.json({data:[]})),[]);
  await assert.rejects(Api.listSubApiModels(c,async()=>new Response(c.apiKey,{status:401})),/HTTP 401/);
  for(const response of [Response.json({data:{}}),new Response('bad JSON')]) {
    await assert.rejects(Api.listSubApiModels(c,async()=>response),/格式/);
  }
  await assert.rejects(Api.listSubApiModels(c,async()=>{throw Error('offline');}),/网络/);
  const obj={literal:'quote " and brace } \\',nested:{array:[1,2]}};
  for(const raw of ['```json\n'+JSON.stringify(obj)+'\n```','回函如下 '+JSON.stringify(obj)+' 印毕。']) assert.deepEqual(Api.extractJsonObject(raw),{ok:true,data:obj});
  for(const raw of ['[]','null','无正文','{"x":"}']) assert.deepEqual(Api.extractJsonObject(raw),{ok:false,reason:'invalid_json',rawText:raw});
  const bodies=[],opts={config:legacy,systemPrompt:'编剧',userPrompt:'书信',fetchImpl:async(url,init)=>{
    assert.equal(url,c.baseUrl+'/chat/completions');assert.equal(init.headers.get('Authorization'),'Bearer '+c.apiKey);
    const body=JSON.parse(init.body);assert.equal(body.model,c.model);
    assert.ok(!Object.hasOwn(body,'temperature') && !Object.hasOwn(body,'timeoutMs'));bodies.push(body);
    return bodies.length===1?new Response('unsupported response_format',{status:400}):completion({ok:true});
  }};
  assert.deepEqual(await Api.callSubApiJson(opts),{ok:true,data:{ok:true}});
  assert.equal(bodies.length,2);assert.deepEqual(bodies[0].response_format,{type:'json_object'});assert.equal(bodies[1].response_format,undefined);
  let n=0;const fail=await Api.callSubApiJson({...opts,fetchImpl:async()=>{n++;return new Response('invalid model',{status:400});}});
  assert.equal(n,1);assert.equal(fail.reason,'http_400');
  assert.equal((await Api.callSubApiJson({...opts,config:{}})).reason,'unconfigured');
  const slow=await Api.callSubApiJson({...opts,fetchImpl:async()=>{
    await new Promise(resolve=>setTimeout(resolve,15));return completion({ok:true});
  }});
  assert.deepEqual(slow,{ok:true,data:{ok:true}});
  assert.equal((await Api.callSubApiJson({...opts,fetchImpl:async()=>{throw Error('offline');}})).reason,'network_error');
  assert.ok((await Api.testSubApiConnection(c,async()=>completion({ok:true}))).ok);
  const protocol=['状态更新','BATTLE_DATA','DUEL_DATA','裁决','史诗播报'].map(t=>'<'+t+'>隐藏字段</'+t+'>').join('');
  const messages=[{role:'system',message:'内部'},{role:'user',message:'过期楼'},...Array.from({length:5},(_,i)=>({role:'assistant',message:protocol+'<b>正文'+i+'</b>'+('文'.repeat(400))}))];
  const brief=Context.extractRecentChatBrief(messages);assert.doesNotMatch(brief,/隐藏字段|<|内部|过期楼/);
  assert.equal(brief.split('\n').length,5);assert.ok(brief.length<=1200 && brief.split('\n').every(x=>x.length<=220));
  assert.ok(Context.extractRecentChatBrief(messages,3,100).length<=100);
  const m=await mock();await m.ai(1,1);
  const read=await m.a.readRecentMessages(1);assert.equal(read.length,1);read[0].message='changed';assert.notEqual(m.messages[1].message,'changed');
  assert.deepEqual(await m.a.getLatestFloor(),{latestFloor:1,latestIsUser:false});
  await m.a.commitPanelAction(async s=>{s.meta.subApiEnabled=true;return World.generateCrowReport(s,{subApiConfig:c,fetchImpl:async()=>completion({items:CROW})});});
  const stores=[JSON.stringify(m.vars),m.a.exportSave(),JSON.stringify(m.a.getSave().snapshots),m.vars.elo_status_text];
  for(const saved of stores) for(const secret of [c.baseUrl,c.model,c.apiKey,'apiKey','timeoutMs','subApiConfig','temperature','baseUrl']) assert.ok(!saved.includes(secret));
  assert.equal(m.a.getSave().livingWorld.crowReports.length,3);
  Api.clearSubApiConfig(store);assert.equal(memory.size,0);assert.equal(Api.loadSubApiConfig(store).apiKey,'');
  assert.equal(Object.keys(D.HERO_VOICES).length,28);assert.equal(D.INDEPENDENT_ORGS.length,4);assert.ok(Object.isFrozen(D.BLUEPRINT_RULES.allowedEffects.fortLevel));
});
await test(32,'无独立 API 时五项玩法拒绝且不改档；黑市四槽与五类入库、外域风土志及铭文归档',async()=>{
  const s=campaign({starterId:'starter_lyra'});s.player.treasury=200000;
  let calls=0,answer;const off={subApiConfig:subConfig,fetchImpl:async()=>{calls++;throw Error('不应联网');}};
  const h=s.heroes.starter_lyra,h0=h.affection,gold0=s.player.treasury,entry0=s.chronicle.at(-1);
  for(const run of [()=>World.generateCrowReport(s,off),()=>World.sendSealedLetter(s,h.id,'守好城门。',off),()=>World.refreshTavernAndMarket(s,off),
    ()=>World.engraveChronicleEntry(s,entry0.id,off),()=>World.exploreCountyLore(s,'obs_core_2',off),()=>World.appraiseCustomBlueprint(s,{name:'城堡药圃',desc:'为伤员栽种草药'},off)])
    await assert.rejects(run(),/独立 API/);
  assert.equal(calls,0);assert.equal(s.livingWorld.crowReports.length,0);assert.equal(h.affection,h0);assert.equal(s.player.treasury,gold0);
  assert.ok(!entry0.epicLine);assert.ok(!s.territories.obs_core_2?.localLoreOverride);assert.equal(s.tech.customBlueprints.length,0);
  assert.equal(D.OFFLINE_TEMPLATES,undefined);
  s.meta.subApiEnabled=true;
  const opts={subApiConfig:subConfig,fetchImpl:async()=>{calls++;return completion(answer);}};
  answer={salutation:'领主',body:'守好城门。'.repeat(80),signoff:'教官',summaryForMain:'莉拉回信',affectionDelta:1};
  const letter=await World.sendSealedLetter(s,h.id,'守好城门。'.repeat(100),opts);
  assert.equal(letter.mode,'subapi');assert.equal(h.affection,h0+1);assert.ok(s.livingWorld.letters[h.id][0].body.length<=300);
  assert.deepEqual(s.livingWorld.letters[h.id].map(m=>m.sender),['player','hero']);
  await assert.rejects(World.sendSealedLetter(s,'unknown','来信',opts));await assert.rejects(World.sendSealedLetter(s,h.id,' ',opts));
  answer={rumors:[1,2,3].map(n=>({text:'流言'+n}))};
  const seen=new Set();let previous;
  for(let i=0;i<5;i++){
    const gold=s.player.treasury,r=await World.refreshTavernAndMarket(s,opts);
    assert.equal(r.mode,'subapi');assert.equal(s.player.treasury,gold-(i?300:0));assert.equal(r.listings.length,4);
    assert.equal(r.rumors.length,3);assert.equal(r.listings.filter(l=>l.kind==='item').length,2);
    if(previous) assert.throws(()=>World.buyBlackMarketListing(s,previous));previous=r.listings[0].id;
    for(const l of r.listings) {
      const price=l.price,g=s.player.treasury,inv=s.inventory,army=s.armies[0],before=army.units.reduce((a,u)=>a+u.count,0);
      const seeds=structuredClone(inv.seedBottles),materials=structuredClone(inv.holyMaterials),errors=Object.values(s.diplomacy.relations).map(r=>r.intelErrorPct);
      if(l.kind==='mercenary') {assert.throws(()=>World.buyBlackMarketListing(s,l.id,{armyId:'missing'}));assert.equal(s.player.treasury,g);}
      World.buyBlackMarketListing(s,l.id,{armyId:army.id});seen.add(l.kind);assert.equal(g-s.player.treasury,price);assert.ok(l.sold);
      assert.throws(()=>World.buyBlackMarketListing(s,l.id),/售出/);assert.equal(s.chronicle.at(-1).category,'world');
      if(l.kind==='item') {assert.equal(inv.items.at(-1).source,'black_market');assert.deepEqual(inv.items.at(-1).bonuses,l.payload.bonuses);}
      if(l.kind==='mercenary') assert.equal(army.units.reduce((a,u)=>a+u.count,0)-before,l.payload.count);
      if(l.kind==='seedBottle') assert.equal(inv.seedBottles[l.payload.bottleTier]-seeds[l.payload.bottleTier],l.payload.qty);
      if(l.kind==='holyMaterial') assert.equal(inv.holyMaterials[l.payload.materialKey]-materials[l.payload.materialKey],l.payload.qty);
      if(l.kind==='intel') assert.deepEqual(Object.values(s.diplomacy.relations).map(r=>r.intelErrorPct),errors.map(n=>Math.max(5,n-l.payload.intelDropPct)));
    }
  }
  assert.equal(seen.size,5);assert.equal(s.livingWorld.tavernRumors.length,8);
  s.time.totalSeasons++;assert.equal((await World.refreshTavernAndMarket(s,opts)).fee,0);
  const entry=s.chronicle.at(-1);entry.countyId='obs_core_2';answer={epicLine:'千后之年，黑曜石上记下盟誓。'};
  const engraved=await World.engraveChronicleEntry(s,entry.id,opts);await World.engraveChronicleEntry(s,entry.id,opts);
  assert.equal(entry.epicLine,engraved.epicLine);assert.ok(entry.epicLine.length<=80);assert.deepEqual(s.territories[entry.countyId].localChronicle,[entry.epicLine]);
  answer={localLore:'驿路旁的摊贩把特产写在木牌上，往来旅人常在此停步打听消息。'.repeat(4)};
  for(const id of ['obs_core_2','sun_northshield_2']){
    const c=D.COUNTIES_BY_ID.get(id),prior=Context.ownerOf(s,c),controller=s.territories[id]?.controllerType || 'foreign';
    const {localLore}=await World.exploreCountyLore(s,id,opts),land=s.territories[id];assert.equal(land.localLoreOverride,localLore);
    assert.ok(localLore.length<=220,id);assert.equal(land.ownerFactionId,prior);assert.equal(land.controllerType,controller);
  }
  assert.equal(migrateSave(s).territories.obs_core_2.localLoreOverride,s.territories.obs_core_2.localLoreOverride);
  const legacy=structuredClone(s);legacy.tech.customBlueprints=[{id:'old_precinct',name:'旧市集',cost:5200,seasons:2,upkeep:20,effects:{publicOrder:8}}];
  const migrated=migrateSave(legacy);assert.deepEqual(migrated.tech.customBlueprints[0].costs,[5200]);assert.deepEqual(migrated.tech.customBlueprints[0].seasons,[2]);
  const none=s.livingWorld.blackMarket,before=calls; s.player.treasury=299;
  await assert.rejects(World.refreshTavernAndMarket(s,opts),/打点费/);assert.equal(s.livingWorld.blackMarket,none);assert.equal(s.player.treasury,299);
  answer={bogus:true};s.player.treasury=200000;const g=s.player.treasury;
  await assert.rejects(World.refreshTavernAndMarket(s,opts),/独立 API/);assert.equal(s.player.treasury,g);assert.equal(s.livingWorld.blackMarket,none);
  assert.ok(calls>before);assert.deepEqual(s.livingWorld.advisorBriefs,[]);
});
await test(33,'Mock 副 API 双向闭环、八国首都与玩家领土保护、蓝图核价至竣工',async()=>{
  const s=campaign({starterId:'starter_lyra'});s.meta.subApiEnabled=true;s.player.treasury=200000;
  const c=grant(s,home);c.buildings=[];c.tier='metropolis';
  let answer,calls=0,facts;const options={subApiConfig:subConfig,recentMessages:[{role:'user',message:'驿道上有商队。'}],fetchImpl:async(_,init)=>{
    calls++;const body=JSON.parse(init.body);assert.ok(body.messages[0].content.startsWith(D.LIVING_WORLD_PROMPTS.systemPromptBase+'\n\n'));
    facts=JSON.parse(body.messages[1].content);return completion(typeof answer==='function'?answer(facts):answer);
  }};
  const news=countyId=>({items:[{factionId:'player',headline:'无效',brief:'无效'},...CROW],borderShift:{countyId,newOwnerFactionId:'westmarch',reason:'边境条约'}});
  answer=news('sun_northshield_2');const report=await World.generateCrowReport(s,options);assert.equal(report.mode,'subapi');
  assert.equal(facts.realms.length,8);assert.equal(facts.organizations.length,4);assert.equal(facts.hotspots.length,4);assert.ok(report.items.every(x=>x.factionId!=='player'));
  World.applyBorderShift(s,report.borderShift);assert.equal(s.territories.sun_northshield_2.ownerFactionId,'westmarch');assert.ok(report.items.some(i=>i.applied));
  assert.throws(()=>World.applyBorderShift(s,structuredClone(report.borderShift)));
  s.player.overlordFactionId='sunstone';s.meta.autoApplyWorldEvents=true;answer=news('sun_northshield_3');await World.generateCrowReport(s,options);
  assert.equal(facts.realms.length,7);assert.ok(facts.realms.every(f=>f.id!=='sunstone'));assert.equal(s.territories.sun_northshield_3.ownerFactionId,'westmarch');
  const parcel='sun_sunbeam_2';grant(s,parcel);
  for(const id of [parcel,...Context.kingdoms.map(Context.capitalCounty)]) {
    answer=news(id);assert.equal((await World.generateCrowReport(s,options)).borderShift,null);
  }
  assert.equal(s.livingWorld.crowReports.length,16);
  s.meta.autoApplyWorldEvents=false;answer=news('sun_northshield_4');const stale=(await World.generateCrowReport(s,options)).borderShift;
  grant(s,stale.countyId);assert.throws(()=>World.applyBorderShift(s,stale));
  for(const [delta,want] of [[150,5],[-99,-3]]) {
    const h=s.heroes.starter_lyra,before=h.affection;
    answer={salutation:'领主',body:'粮车将至。'.repeat(24),signoff:'教官',summaryForMain:'黎明在西门接粮。'.repeat(10),affectionDelta:delta};
    const r=await World.sendSealedLetter(s,h.id,'禀报粮情',options);assert.equal(r.mode,'subapi');assert.equal(h.affection-before,want);
    assert.deepEqual(facts.voice,D.HERO_VOICES[h.id]);assert.equal(facts.history.length,delta>0?0:2);assert.ok(!('realms' in facts));
    assert.equal(r.reply.summaryForMain.length,55);assert.ok(buildStatusText(s).includes('黎明在西门接粮'));
  }
  answer=f=>({rumors:[1,2,3].map(n=>({text:'流言'+n})),marketBlurbs:[{listingId:f.listings[0].id,flavor:'盐港旧藏',price:1,payload:{count:10000}}]});
  const market=await World.refreshTavernAndMarket(s,options);assert.equal(market.mode,'subapi');assert.equal(market.listings[0].flavor,'盐港旧藏');
  assert.equal(market.listings[0].price,D.BLACK_MARKET_CATALOG.items.find(x=>x.name===market.listings[0].name).price);
  const entry=s.chronicle[0];answer={epicLine:'青铜印记见证盟誓。'};assert.equal((await World.engraveChronicleEntry(s,entry.id,options)).mode,'subapi');assert.ok(!('recent' in facts));
  answer={localLore:'市集的钟声沿河而下。'.repeat(15)};assert.equal((await World.exploreCountyLore(s,'obs_core_4',options)).mode,'subapi');
  const beforeCalls=calls;
  for(const name of ['核电站','高铁站','聚灵阵']) assert.equal((await World.appraiseCustomBlueprint(s,{name,desc:'试建一座'},options)).approved,false);
  assert.equal(calls,beforeCalls);
  const idea={name:'白鸽情报钟楼',desc:'供驿站传递信件、收取过路税。'};
  answer={approved:true,name:'新钟楼',desc:'钟楼之下暗藏核电站',effects:{fortLevel:1}};
  assert.equal((await World.appraiseCustomBlueprint(s,idea,options)).approved,false);assert.equal(s.tech.customBlueprints.length,0);
  answer={approved:true,...idea,category:'civic',minTier:'town',price:1,upkeep:0,seasons:[0],effects:{bogus:9000,flatMonthlyTax:10000,popGrowthPct:.24,fortLevel:2}};
  const {blueprint:bp}=await World.appraiseCustomBlueprint(s,idea,options);assert.deepEqual(bp.effects,{flatMonthlyTax:420,popGrowthPct:.2});
  assert.deepEqual(bp.costs,[9300]);assert.deepEqual(bp.upkeep,[74]);assert.deepEqual(bp.seasons,[2]);assert.ok(!('recent' in facts));
  const tax=E.countyTax(home,c),originalUpkeep=E.recalculateFinance(s).buildingUpkeepMonthly,gold=s.player.treasury;
  const q=E.queueBuilding(s,home,bp.id);assert.equal(q.paidGold,9300);assert.equal(s.player.treasury,gold-9300);
  assert.equal(q.customName,bp.name);assert.deepEqual(q.customEffects,bp.effects);assert.equal(q.customUpkeep,74);assert.ok(buildStatusText(s).includes(bp.name));
  assert.throws(()=>E.queueBuilding(s,home,bp.id),/队列/);
  E.advanceSeason(s);const seasons=E.advanceSeason(s);assert.ok(seasons.completedBuildings.some(n=>n.includes(bp.name)));
  assert.deepEqual(c.buildings[0],{buildingId:bp.id,lv:1,customEffects:bp.effects,customName:bp.name,customUpkeep:74});
  assert.equal(E.aggregateCountyEffects(c).flatMonthlyTax,420);assert.equal(E.recalculateFinance(s).buildingUpkeepMonthly-originalUpkeep,74);
  assert.ok(E.countyTax(home,c)>tax);assert.ok(buildStatusText(s).includes(bp.name));assert.throws(()=>E.queueBuilding(s,home,bp.id),/最高/);
  answer={bogus:true};const n0=s.livingWorld.crowReports.length;await assert.rejects(World.generateCrowReport(s,options),/返回格式无效/);assert.equal(s.livingWorld.crowReports.length,n0);
  answer={approved:true,name:'公所',effects:{unknown:100}};const defaultPlan=(await World.appraiseCustomBlueprint(s,idea,options)).blueprint;
  assert.deepEqual(defaultPlan.effects,{publicOrder:6});
  while(s.tech.customBlueprints.length<12) await World.appraiseCustomBlueprint(s,idea,options);
  const limitCalls=calls;await assert.rejects(World.appraiseCustomBlueprint(s,idea,options),/已满/);assert.equal(calls,limitCalls);
});
await test(34,'≤450 字世界回流、≤1500 字完整快照与真实单轮置顶生命周期',async()=>{
  const m=await mock();await m.ai(1,0);
  const first=await m.a.commitPanelAction(async s=>{
    for(const c of [...D.COUNTIES_BY_ID.values()].slice(0,12)) grant(s,c.id);
    s.meta.subApiEnabled=true;
    const any={items:CROW,salutation:'领主',body:'城防公文已阅，北线粮道暂安。'.repeat(6),signoff:'维多利亚',summaryForMain:'维多利亚回信：北线粮道暂安。',affectionDelta:0,rumors:[1,2,3].map(n=>({text:'港口流言'+n}))};
    const o={subApiConfig:subConfig,fetchImpl:async()=>completion(any)};
    for(let i=0;i<6;i++) await World.generateCrowReport(s,o);
    for(let i=0;i<8;i++) await World.sendSealedLetter(s,'victoria','城防公文',o);
    await World.refreshTavernAndMarket(s,o);
    const floor=await m.a.getLatestFloor();assert.deepEqual(floor,{latestFloor:1,latestIsUser:false});
    for(let i=0;i<5;i++) World.pinForMain(s,{source:'crow',title:'季报'+i,text:'长'.repeat(160)+'\n',...floor});
    const p=World.pinForMain(s,{source:'crow',title:'季报4',text:'替'.repeat(160),...floor});
    assert.equal(s.livingWorld.pinnedForMain.length,3);return p;
  });
  assert.equal(first.createdAtMsgIndex,2);
  function budgets(){
    const status=m.vars.elo_status_text,world=status.slice(status.indexOf('【外部世界动态与密信】'));
    assert.ok(status.length<=1500 && world.length<=450);
    for(const p of m.a.getSave().livingWorld.pinnedForMain) {assert.equal(p.text.length,120);assert.ok(world.includes(p.text));}
    for(const k of ['帝国政情','d20预计算','直辖领地','军团与伤俘','核心英雄','外交与商路','外部世界','本轮置顶']) assert.ok(status.includes(k));
  }
  budgets();m.messages.push({message_id:2,role:'user',message:'启程。'});assert.deepEqual(await m.a.getLatestFloor(),{latestFloor:2,latestIsUser:true});
  await m.emit('GENERATION_AFTER_COMMANDS');budgets();
  await m.a.commitPanelAction(async s=>{const p=World.pinForMain(s,{source:'letter',title:'回信',text:'已阅',...await m.a.getLatestFloor()});
    assert.equal(p.createdAtMsgIndex,2);World.unpinForMain(s,p.id);});
  await m.ai(3,1);assert.ok(m.a.getSave().livingWorld.pinnedForMain.length);
  m.messages.push({message_id:4,role:'user',message:'往西门去。'});await m.emit('GENERATION_AFTER_COMMANDS');
  assert.deepEqual(m.a.getSave().livingWorld.pinnedForMain,[]);assert.ok(!m.vars.elo_status_text.includes('本轮置顶剧情提示'));
  let entered,release;
  const started=new Promise(resolve=>entered=resolve),gate=new Promise(resolve=>release=resolve);
  const treasury=m.a.getSave().player.treasury;
  const pending=m.a.commitPanelAction(async d=>{entered();await gate;d.player.treasury+=300;});
  await started;m.messages[1]={...m.messages[1],swipe_id:3};release();
  await assert.rejects(pending,/楼层/);assert.equal(m.a.getSave().player.treasury,treasury);
  const bundle=await readFile(new URL('../dist/elohia_panel.bundle.js',import.meta.url));
  assert.ok(bundle.length<=500000 && bundle.length-441707<65000);
});
await test(35,'面板手动更新、精确提交与镜像回退、强制重拉及在线加载器刷新',async()=>{
  const code=(await readFile(new URL('../dist/elohia_panel.bundle.js',import.meta.url),'utf8')).replace(/\r\n/g,'\n');
  const stamp=/ELOHIA_RELEASE\/([\d.]+)\/[a-f0-9]{8}/;
  const current=code.match(stamp)[0],template=code.replace(stamp,'ELOHIA_RELEASE/$1/________').replace('var ElohiaPanelBundle=','var ElohiaPanelBundle= ');
  const next=template.replace('/________','/'+bundleChecksum(template)),nextId=next.match(stamp)[0];
  const cache='elohia_war_panel_bundle_cache_v2',sha='e'.repeat(40);
  const memory=new Map([[cache,code],['elo_save_v2','campaign'],['elohia_subapi_cfg_v2','private']]);
  let denyWrites=false,writes=0,reloads=0,remote=code,index=true;const requests=[];
  const store={getItem:key=>memory.get(key) ?? null,setItem(key,value){
    if(key===cache){if(denyWrites)throw Error('quota');writes++;}memory.set(key,value);
  }};
  const fetchImpl=async(url,opts)=>{
    requests.push(url);assert.equal(opts.credentials,'omit');assert.equal(opts.cache,'no-store');assert.equal(opts.redirect,'error');
    if(url.startsWith('https://api.github.com/'))return index?Response.json({sha}):new Response('',{status:403});
    if(url.startsWith('https://cdn.jsdelivr.net/')) return new Response('bad mirror');
    return new Response(remote);
  };
  const options={online:true,current,storage:()=>store,reloadHost:()=>reloads++,fetchImpl};
  const u=createPanelUpdater(options),job=u.check();assert.ok(u.info().busy);await u.check(true);await job;
  assert.equal(requests.length,3);assert.ok(requests[2].includes('@'+sha+'/dist/'));assert.equal(u.info().last.lastStatus,'latest');
  assert.equal(writes,0);assert.ok(!u.info().pending);
  await u.check(true);assert.equal(writes,1);assert.equal(u.info().last.lastStatus,'forced');assert.ok(u.info().pending);
  remote=next;index=false;await u.check();assert.ok(requests.at(-1).startsWith('https://raw.githubusercontent.com/'));
  assert.equal(store.getItem(cache),next);assert.equal(u.info().cached,nextId);assert.equal(u.info().last.lastStatus,'updated');
  memory.set(cache,code);u.apply();assert.equal(reloads,1);assert.equal(store.getItem(cache),next);
  const loader=JSON.parse(await readFile(new URL('../loader/酒馆助手脚本-艾洛希亚2.0-在线秒开版.json',import.meta.url),'utf8'));
  let booted;const host={localStorage:store};host.parent=host;
  await new Script(loader.content).runInNewContext({window:host,document:{head:{appendChild:s=>booted=s.textContent},createElement:()=>({})},
    fetch:async()=>{throw Error('offline');},AbortController,setTimeout,clearTimeout});
  assert.equal(booted,next);
  const refreshed=createPanelUpdater({...options,current:nextId});assert.equal(refreshed.info().pending,false);
  remote=next.replace('var ElohiaPanelBundle= ','var ElohiaPanelBundle=  ');await refreshed.check(true);
  assert.equal(refreshed.info().last.lastStatus,'error');assert.ok(refreshed.info().attempts.some(a=>a.includes('校验失败')));
  assert.equal(store.getItem(cache),next);
  const mirrors=[];
  const mirrorCheck=createPanelUpdater({...options,online:false,fetchImpl:async url=>{
    const host=new URL(url).hostname;mirrors.push(host);
    if(host==='api.github.com' || host==='raw.githubusercontent.com') return new Response('',{status:503});
    return new Response(host==='cdn.jsdelivr.net'?code:next);
  }});
  await mirrorCheck.check();
  assert.deepEqual(mirrors,['api.github.com','raw.githubusercontent.com','cdn.jsdelivr.net','fastly.jsdelivr.net']);
  assert.ok(mirrorCheck.info().message.includes(nextId.slice(-8)));
  denyWrites=true;remote=code;await refreshed.check(true);assert.match(refreshed.info().message,/存储权限/);assert.equal(store.getItem(cache),next);
  const preview=createPanelUpdater({...options,online:false});await preview.check();preview.apply();assert.equal(reloads,1);
  assert.equal(store.getItem(cache),next);assert.equal(store.getItem('elo_save_v2'),'campaign');assert.equal(store.getItem('elohia_subapi_cfg_v2'),'private');
});
assert.equal(passed,35);
console.log(passed+'/35 组通过');
