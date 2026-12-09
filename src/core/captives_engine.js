import { CANONICAL_HEROES_BY_ID, FACTIONS_BY_ID, TROOPS_BY_ID, TROOP_NAME_MAP, troopFormula } from './static_data.js';
import { addUnit, chronicle, clamp, getArmy, makeHero, makeUnit, requireRule, troopStats, uid } from './model.js';
import { aggregateEmpireEffects, cabinetBonus, syncSubjugatedFactions } from './government.js';
import { computeD20Modifiers, resolveD20Check, rollD20 } from './dice.js';
import { aggregateTechEffects } from '../tech/tech_effects.js';

export const RANSOM_BY_TIER=Object.freeze({F:10,E:25,D:55,C:110,B:220,A:450,S:900});
export const VIP_RANSOM=Object.freeze({D:1500,C:4000,B:10000,A:30000,S:80000,SS:150000,SSS:300000});
const vipDc={NONE:12,D:12,C:12,B:14,A:16,S:18,SS:18,SSS:18};
const qualityOrder=Object.keys(troopFormula.qualityMultiplier);
function positiveCount(n,available) {
  requireRule(Number.isSafeInteger(n) && n>0 && n<=available,'人数须为正整数且不能超过库存');
}
function splitCasualty(entry,enemy,intactPct=30) {
  const {unitName,archetype,tier,quality,count}=entry;
  requireRule(typeof unitName==='string' && unitName.trim() && troopFormula.archetypes.includes(archetype) &&
    Object.hasOwn(RANSOM_BY_TIER,tier) && qualityOrder.includes(quality),'伤亡编制无效');
  requireRule(Number.isSafeInteger(count) && count>=0,'伤亡人数无效');
  const intact=Math.floor(count*intactPct/100);
  const group={unitName,archetype,tier,quality,count:intact};
  if (enemy) {
    requireRule(!entry.originFactionId || FACTIONS_BY_ID.has(entry.originFactionId),'伤俘来源势力无效');
    group.originFactionId=entry.originFactionId || 'wasteland';
  } else group.seasonsLeft=['A','S'].includes(tier)?2:1;
  return {group,broken:count-intact};
}
function mergeGroup(list,group) {
  if (!group.count) return;
  const found=list.find(g=>Object.keys(group).every(k=>k==='count' || g[k]===group[k]));
  if (found) found.count+=group.count;
  else list.push(group);
}
export function ingestBattleCasualties(save,{allyLost=[],enemyLost=[],capturedHeroIds=[],enemyIntactPct=30}) {
  requireRule(Number.isFinite(enemyIntactPct) && enemyIntactPct>=30 && enemyIntactPct<=60,'俘虏分流比例无效');
  const allies=allyLost.map(row=>splitCasualty(row,false)), enemies=enemyLost.map(row=>splitCasualty(row,true,enemyIntactPct));
  const c=save.captives;
  // Validate the whole report before moving its first soldier.
  const captured=[...new Set(capturedHeroIds)].filter(id=>!c.vipHeroes.some(v=>v.heroId===id)).map(id=>{
    const row=CANONICAL_HEROES_BY_ID.get(id);
    const hero=save.heroes[id] || (row && makeHero(row,'canonical',row.factionId));
    requireRule(hero && hero.factionId!=='player' && hero.status!=='dead' && Object.hasOwn(vipDc,hero.grade),'被俘敌将无效');
    return hero;
  });
  const totals={allyIntact:0,allyBroken:0,enemyIntact:0,enemyBroken:0};
  for (const {group,broken} of allies) {
    mergeGroup(c.woundedAllies,group);c.woundedAlliesBroken+=broken;
    totals.allyIntact+=group.count;totals.allyBroken+=broken;
  }
  for (const {group,broken} of enemies) {
    mergeGroup(c.enemyIntact,group);c.enemyBroken+=broken;
    totals.enemyIntact+=group.count;totals.enemyBroken+=broken;
  }
  for (const h of captured) {
    save.heroes[h.id]=h;h.status='captured';
    c.vipHeroes.push({heroId:h.id,capturedAtSeason:save.time.totalSeasons,recoverSeasonsLeft:2,
      ransomValue:VIP_RANSOM[h.grade] ?? VIP_RANSOM.D,persuadeProgress:0});
  }
  return totals;
}
function fieldUnit(group,count,quality=group.quality) {
  const {unitName,archetype,tier}=group;
  const template=TROOPS_BY_ID.get(TROOP_NAME_MAP.get(unitName));
  if (template?.archetype===archetype && template.tier===tier && template.quality===quality) return makeUnit(template,count);
  return makeUnit({name:unitName,archetype,tier,quality,bodyType:template?.bodyType || '战姬型',stats:troopStats(tier,quality,archetype)},count);
}
const recoveredGroup=()=>({unitName:TROOPS_BY_ID.get('com_e_light').name,archetype:'轻步兵',tier:'E',quality:'普通',originFactionId:'wasteland'});
export function recoveryCapacity(save) {
  return Math.round((100+aggregateEmpireEffects(save).woundedRecoverPct*2)*cabinetBonus(save,'medical').woundedRecoverMult*
    (1+aggregateTechEffects(save).woundedRecoverPct/100));
}
export function recoveryQuota(save,boost=false) {
  const used=save.time.seasonRecruitUsed['sanatorium:recovered'] || 0;
  const capacity=Math.round(recoveryCapacity(save)*(boost || save.time.seasonSeedBoostUsed?1.5:1));
  return {used,capacity,remaining:Math.max(0,capacity-used)};
}
export function runSanatoriumRecovery(save,{pool,usePlayerSeed=false}) {
  const ally=pool==='ally_broken', c=save.captives;
  requireRule(ally || pool==='enemy_broken','未知疗养来源');
  requireRule(!usePlayerSeed || !save.time.seasonSeedBoostUsed,'本季滋养加速已使用');
  const key=ally?'woundedAlliesBroken':'enemyBroken';
  const {used,capacity,remaining}=recoveryQuota(save,usePlayerSeed);
  requireRule(remaining>0,'本季共用疗养额度已满');
  const count=Math.min(remaining,c[key]);
  requireRule(count>0,'当前没有可疗养的伤俘');
  const group=recoveredGroup(), army=ally?getArmy(save):null;
  if (ally) addUnit(army,fieldUnit(group,count));
  else mergeGroup(c.enemyIntact,{...group,count});
  c[key]-=count;
  save.time.seasonRecruitUsed['sanatorium:recovered']=used+count;
  if (usePlayerSeed) {
    save.time.seasonSeedBoostUsed=true;
    const text='领主亲赴疗养院，'+count+' 名'+(ally?'己方伤员归队':'战俘恢复')+'。';
    chronicle(save,'world','疗养院 · 领主滋养',text);
    save.livingWorld.pinnedForMain.push({id:uid(),source:'sanatorium',text,
      createdAtMsgIndex:Math.max(0,...Object.keys(save.snapshots.checkpoints).map(Number))});
  }
  return {count,capacity,boosted:usePlayerSeed};
}
export function laborDiscountPct(save,effects=aggregateEmpireEffects(save)) {
  return Math.min(25,Math.floor(save.captives.laborAssigned/200)*5+Math.min(15,Math.floor(effects.laborDiscountPct/2)));
}
export function assignLaborCamp(save,delta) {
  const c=save.captives;
  requireRule(Number.isSafeInteger(delta) && delta!==0 && delta<=c.enemyBroken && -delta<=c.laborAssigned,'劳役调配人数无效');
  c.laborAssigned+=delta;c.enemyBroken-=delta;
  return {assigned:c.laborAssigned,discount:laborDiscountPct(save)};
}
function selectPrisoners(c,kind,index,count) {
  if (kind==='enemy_broken') {
    positiveCount(count,c.enemyBroken);
    return {unitName:'收编征召兵',archetype:'征召兵',tier:'F',quality:'残兵'};
  }
  requireRule(kind==='enemy_intact' && Number.isInteger(index) && c.enemyIntact[index],'未找到完好战俘编制');
  const group=c.enemyIntact[index];positiveCount(count,group.count);
  return group;
}
function withdraw(c,kind,index,count) {
  if (kind==='enemy_broken') c.enemyBroken-=count;
  else if ((c.enemyIntact[index].count-=count)===0) c.enemyIntact.splice(index,1);
}
export function convertCaptives(save,{source,index,count,targetArmyId}) {
  const c=save.captives, group=selectPrisoners(c,source,index,count), army=getArmy(save,targetArmyId);
  const rate=Math.min(0.90,0.25+(cabinetBonus(save,'domestic').captiveConvertBonusPct+aggregateEmpireEffects(save).captiveConvertPct+aggregateTechEffects(save).captiveConvertPct)/100);
  const enlisted=Math.max(1,Math.round(count*rate)), remaining=count-enlisted;
  const quality=qualityOrder[Math.max(0,qualityOrder.indexOf(group.quality)-1)];
  const unit=fieldUnit(group,enlisted,quality);
  withdraw(c,source,index,count);c.enemyBroken+=remaining;addUnit(army,unit);
  return {enlisted,remaining,rate};
}
function vipEntry(save,id) {
  const vip=save.captives.vipHeroes.find(v=>v.heroId===id), hero=save.heroes[id];
  requireRule(vip && hero?.status==='captured','未找到在押贵宾');
  return {vip,hero};
}
function freeVip(save,hero) {
  save.captives.vipHeroes=save.captives.vipHeroes.filter(v=>v.heroId!==hero.id);
  hero.status='active';hero.recoverSeasonsLeft=0;
}
export function ransomCaptives(save,{kind,indexOrHeroId,count}) {
  let gold,origin;
  if (kind==='vip') {
    const {vip,hero}=vipEntry(save,indexOrHeroId);
    gold=vip.ransomValue;origin=hero.factionId;
    freeVip(save,hero);
  } else {
    const c=save.captives, group=selectPrisoners(c,kind,indexOrHeroId,count);
    gold=RANSOM_BY_TIER[group.tier]*count;origin=group.originFactionId;
    withdraw(c,kind,indexOrHeroId,count);
  }
  const relation=save.diplomacy.relations[origin];
  if (relation) relation.score=clamp(relation.score+(kind==='vip'?8:2),-100,100);
  save.player.treasury+=gold;
  return {gold};
}
export function persuadeVipHero(save,id,forcedRoll) {
  const {vip,hero}=vipEntry(save,id), mods=computeD20Modifiers(save);
  const rawRoll=forcedRoll ?? rollD20();
  requireRule(Number.isInteger(rawRoll) && rawRoll>=1 && rawRoll<=20,'d20 骰值无效');
  const check=resolveD20Check({dc:vipDc[hero.grade],mod:Math.max(mods.social,mods.diplomacy),rawRoll});
  const gain={crit_success:50,great_success:50,success:25,fail:5,great_fail:-10,crit_fail:-10}[check.outcome];
  vip.persuadeProgress=clamp(vip.persuadeProgress+gain,0,100);
  const joined=vip.persuadeProgress===100;
  if (joined) {
    freeVip(save,hero);Object.assign(hero,{factionId:'player',loyalty:65,affection:Math.max(hero.affection,45)});
    syncSubjugatedFactions(save);chronicle(save,'hero',hero.name+'归附','贵宾劝降达成，加入领主麾下。');
  }
  return {check,gain,progress:vip.persuadeProgress,joined};
}
export function settleCaptivesAndRecovery(save) {
  const c=save.captives, returnedHeroes=[];
  const army=c.woundedAllies.some(g=>g.seasonsLeft<=1)?getArmy(save):null;
  let returned=0;
  for (const group of c.woundedAllies) if (--group.seasonsLeft<=0) {
    const formation=army.units.find(u=>!u.training && !u.isVassalLevy && u.name===group.unitName &&
      u.tier===group.tier && u.archetype===group.archetype && u.quality===group.quality);
    if (formation) formation.count+=group.count;
    else addUnit(army,fieldUnit(group,group.count));
    returned+=group.count;
  }
  c.woundedAllies=c.woundedAllies.filter(g=>g.seasonsLeft>0);
  const recovery=Math.max(1,1+aggregateEmpireEffects(save).heroRecoverCutSeasons+aggregateTechEffects(save).heroRecoverCutSeasons);
  for (const h of Object.values(save.heroes)) if (h.factionId==='player' && h.status==='wounded') {
    h.recoverSeasonsLeft=Math.max(0,h.recoverSeasonsLeft-recovery);
    if (h.recoverSeasonsLeft===0) {h.status='active';h.staminaPct=100;returnedHeroes.push(h.name);}
  }
  for (const v of c.vipHeroes) v.recoverSeasonsLeft=Math.max(0,v.recoverSeasonsLeft-1);
  return {returned,returnedHeroes};
}
