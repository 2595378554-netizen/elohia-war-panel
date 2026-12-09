import { TECH_RULES as rules,TECH_NODES_BY_ID as nodes,WONDERS_BY_ID } from '../core/static_data.js';
import { aggregateEmpireEffects,cabinetBonus,getEffectiveCabinetTier } from '../core/government.js';
import { recalculateFinance } from '../core/economy_engine.js';
import { recalculateIntelErrors } from '../core/diplomacy_engine.js';
import { resolveD20Check,rollD20 } from '../core/dice.js';
import { chronicle,requireRule,uid } from '../core/model.js';
import { aggregateTechEffects } from './tech_effects.js';
export { aggregateTechEffects };

export function getWonderAccess(save) {
  const ownedWonders=[],alliedWonders=[],wonders=[];
  for(const w of WONDERS_BY_ID.values()) {
    const owner=save.territories[w.countyId]?.ownerFactionId ?? w.ownerFactionId;
    const owned=owner==='player', allied=!owned && ['ally','vassal'].includes(save.diplomacy.relations[owner]?.stance);
    const entry={...w,ownerFactionId:owner,branch:rules.wonderSpecialties[w.id],access:owned?'owned':allied?'allied':'foreign'};
    wonders.push(entry);
    if(owned) ownedWonders.push(entry);
    if(allied) alliedWonders.push(entry);
  }
  const count=ownedWonders.length, discount=rules.wonderMultiDiscount[Math.min(4,count)];
  return {wonders,ownedWonders,alliedWonders,ownedCount:count,hasAnyWonder:!!(count+alliedWonders.length),
    costDiscountPct:discount?.costDiscountPct ?? 0,specialtyDcBonus:discount?.specialtyDcBonus ?? 0};
}
export function hostHeroBonus(hero) {
  return hero?(rules.hostHeroGradeBonus[hero.grade] || 0)+(hero.cabinetRole==='academic'?rules.academicRoleExtraBonus:0):0;
}
function researchContext(save) {
  return {buildings:aggregateEmpireEffects(save),effects:aggregateTechEffects(save),academic:cabinetBonus(save,'academic'),
    academicTier:getEffectiveCabinetTier(save,'academic'),wonders:getWonderAccess(save),
    unlocked:new Set([...save.tech.unlockedCiv,...save.tech.unlockedAe])};
}
const retryBonus=count=>Math.min(rules.retryRules.maxFailStreakBonus,count*rules.retryRules.failStreakBonusPerFail);
const sum=rows=>rows.reduce((n,row)=>n+row.value,0);
function status(save,node,options,ctx) {
  const active=save.tech.activeProject, custom=!!node.custom;
  const legacyCustom=custom && active?.track==='custom' && !active.nodeId && active.dc===node.dc;
  const same=active && (active.nodeId===node.id || legacyCustom) && (!custom || active.customName===node.name);
  const failStreak=same?active.failStreak:0, doubleFunded=options.doubleFunded ?? false;
  const host=options.hostHeroId?save.heroes[options.hostHeroId]:null;
  const {buildings,effects,academic,wonders,unlocked}=ctx, ae=node.track==='ae', reasons=[];
  if(options.hostHeroId && !(host?.factionId==='player' && host.status==='active')) reasons.push('主持须为在役麾下英雄');
  if(active && !same) reasons.push('已有在研项目，请先完成验收或放弃');
  if(save.tech.seasonLock && save.tech.seasonLock!==node.track) reasons.push('本季已专注另一轨道，过季自动解锁');
  for(const id of node.prereqs) if(!unlocked.has(id)) reasons.push('前置未完成 · '+nodes.get(id).name);
  if(ae && !custom){
    const tier=rules.aeFacilityByTarget.find(t=>node.aeReq<=t.maxAe);
    if(save.tech.aeLevel+1e-6<node.aeReq) reasons.push('需要 AE '+node.aeReq.toFixed(1));
    if(buildings.aeFacilityTier<tier.minFacilityTier) reasons.push('直辖郡 AE 设施须达 '+tier.minFacilityTier+' 阶');
    if((node.wonderReq || tier.requireWonder) && !wonders.hasAnyWonder) reasons.push('须掌控或借用大陆级奇观');
  }
  const discountBreakdown=[
    {label:'学术大臣',value:academic.techCostDiscountPct},{label:'科研建筑',value:buildings.techCostDiscountPct+(ae?0:buildings.civTechDiscountPct)},
    {label:'已掌握科技',value:effects.techCostDiscountPct},{label:'实控奇观',value:ae?wonders.costDiscountPct:0}];
  const totalDiscountPct=Math.min(70,sum(discountBreakdown));
  const baseCost=Math.round(node.cost*(1-totalDiscountPct/100));
  const retryRatio=['legendary','mythic'].includes(ctx.academicTier)?rules.retryRules.legendaryAcademicRetryCostRatio:rules.retryRules.defaultRetryCostRatio;
  const initialCost=Math.round(baseCost*(doubleFunded?rules.doubleFunding.costMult:1));
  const retryCost=Math.round(baseCost*retryRatio*(doubleFunded?1.5:1));
  let specialty=0;
  if(ae && node.branch) {
    if(wonders.ownedWonders.some(w=>w.branch===node.branch)) specialty=wonders.specialtyDcBonus;
    else if(!wonders.ownedCount && wonders.alliedWonders.some(w=>w.branch===node.branch)) specialty=1;
  }
  const modBreakdown=[
    {label:'学术大臣',value:academic.techDcBonus},{label:'科研建筑',value:Math.min(4,buildings.techDcBonus+(ae?0:buildings.civTechDcBonus))},
    {label:'已掌握科技',value:effects.techDcBonus},{label:'奇观专精',value:specialty},{label:'主持英雄',value:hostHeroBonus(host)},
    {label:'双倍经费',value:doubleFunded?rules.doubleFunding.dcRollBonus:0},{label:'失败保底',value:retryBonus(failStreak)}];
  const state=unlocked.has(node.id)?'unlocked':same?'active':reasons.length?'locked':'available';
  const quote={baseCost,initialCost,retryCost,retryRatio,totalDiscountPct,discountBreakdown,paidGold:failStreak?retryCost:initialCost};
  return {node,state,reasons,quote,failStreak,modBreakdown,totalMod:sum(modBreakdown),wonderSpecialtyBonus:specialty};
}
function lookup(id) {
  const n=nodes.get(id);requireRule(n,'未知科技节点');return n;
}
export function getTechNodeStatus(save,nodeId,options={}) {
  return status(save,lookup(nodeId),options,researchContext(save));
}
export function getResearchOverview(save,options={}) {
  const ctx=researchContext(save);
  return {wonders:ctx.wonders,facilityTier:ctx.buildings.aeFacilityTier,
    statuses:new Map([...nodes.values()].map(n=>[n.id,status(save,n,options,ctx)]))};
}
function customNode({name,track,tierId,effectDesc}) {
  const tier=rules.customResearchTiers.find(t=>t.id===tierId);
  requireRule(tier && ['civ','ae'].includes(track),'请选择有效的自研轨道及难度');
  return {id:'custom:'+track+':'+tier.id,custom:true,name:typeof name==='string'?name.trim():'',
    track,cost:tier.cost,dc:tier.dc,aeGrant:tier.aeDelta,prereqs:[],effects:{},desc:typeof effectDesc==='string'?effectDesc.trim():''};
}
export function getCustomResearchStatus(save,options) {
  return status(save,customNode(options),options,researchContext(save));
}
function attempt(save,node,options) {
  const info=status(save,node,options,researchContext(save));
  requireRule(info.state!=='unlocked','已掌握该科技');
  requireRule(!info.reasons.length,info.reasons.join('；'));
  if(node.custom) requireRule(node.name && node.desc,'请填写课题名称与效果简述');
  const {paidGold}=info.quote;
  requireRule(save.player.treasury>=paidGold,'金库不足，需 '+paidGold+' 辉银');
  const rawRoll=options.forcedRoll ?? rollD20();
  requireRule(Number.isInteger(rawRoll) && rawRoll>=1 && rawRoll<=20,'d20 骰值无效');
  const check=resolveD20Check({dc:node.dc,mod:info.totalMod,rawRoll});
  const investedGold=(save.tech.activeProject?.investedGold || 0)+paidGold;
  save.player.treasury-=paidGold;save.tech.seasonLock=node.track;
  if(check.passed){
    if(node.custom) save.tech.customUnlocked.push({id:uid(),name:node.name,effectDesc:node.desc});
    else (node.track==='civ'?save.tech.unlockedCiv:save.tech.unlockedAe).push(node.id);
    if(node.track==='ae' && node.aeGrant>0) save.tech.aeLevel=Math.round((save.tech.aeLevel+node.aeGrant)*10)/10;
    save.tech.activeProject=null;
    chronicle(save,'tech','研发完成 · '+node.name,node.desc);
    recalculateFinance(save);recalculateIntelErrors(save);
  } else {
    save.tech.activeProject={track:node.custom?'custom':node.track,nodeId:node.id,dc:node.dc,
      investedGold,failStreak:info.failStreak+1,hostHeroId:options.hostHeroId || null,doubleFunded:!!options.doubleFunded};
    if(node.custom) save.tech.activeProject.customName=node.name;
    chronicle(save,'tech','研发受挫 · '+node.name,node.custom?node.desc:'已累计投入 '+investedGold+' 辉银，下次验收保底 +'+retryBonus(info.failStreak+1));
  }
  return {check,paidGold,investedGold,failStreak:save.tech.activeProject?.failStreak || 0,
    nextFailBonus:retryBonus(save.tech.activeProject?.failStreak || 0)};
}
export function attemptTechResearch(save,options) {return attempt(save,lookup(options.nodeId),options);}
export function attemptCustomResearch(save,options) {return attempt(save,customNode(options),options);}
export function abandonActiveProject(save) {
  const p=save.tech.activeProject;requireRule(p,'当前没有在研项目');
  save.tech.activeProject=null;
  chronicle(save,'tech','中止研发 · '+(p.customName || nodes.get(p.nodeId)?.name || '未知项目'),'累计投入 '+p.investedGold+' 辉银。');
  return p;
}
