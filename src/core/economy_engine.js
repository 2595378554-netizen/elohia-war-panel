import { COUNTIES_BY_ID, FACTIONS_BY_ID, BUILDINGS_BY_ID, TROOPS_BY_ID, troopFormula, CANONICAL_HEROES_BY_ID } from './static_data.js';
import { titleRank } from './schema.js';
import { requireRule, direct, getArmy, makeUnit, clamp, chronicle, playerArmies, uid } from './model.js';
import { cabinetBonus, syncCampaign, level, aggregateCountyEffects, aggregateEmpireEffects, domain } from './government.js';
import { rollD20, rollD100, resolveD20Check } from './dice.js';
import { laborDiscountPct, settleCaptivesAndRecovery } from './captives_engine.js';
import { settleDiplomacyAndTrade, tradeMultiplier } from './diplomacy_engine.js';
import { advanceMarches } from '../map/map_engine.js';
import { aggregateTechEffects } from '../tech/tech_effects.js';
export * from './government.js';
export * from './recruitment.js';

export const SLOT_CAP_BY_TIER = {village:2,town:4,city:6,metropolis:9};
export const TIER_RANK = {village:1,town:2,city:3,metropolis:4};
export const buildingName=b=>BUILDINGS_BY_ID.get(b.buildingId)?.name || b.customName || b.buildingId;
export function buildingQuote(save,countyId,buildingId) {
  const county=save.territories[countyId],preset=BUILDINGS_BY_ID.get(buildingId);
  const b=preset || save.tech.customBlueprints.find(x=>x.id===buildingId);
  requireRule(direct(county) && b,'请在直辖郡选择可用建筑');
  requireRule(TIER_RANK[county.tier]>=TIER_RANK[b.minTier],'据点等级不足');
  requireRule(!county.constructionQueue.some(q=>q.buildingId===buildingId),'该建筑已在队列中');
  const targetLv = level(county,buildingId)+1;
  requireRule(targetLv<=b.maxLv,'已达最高等级');
  const occupied = county.buildings.length + county.constructionQueue.filter(q=>q.targetLv===1).length;
  requireRule(targetLv>1 || occupied<SLOT_CAP_BY_TIER[county.tier],'建筑槽位已满');
  const eng = cabinetBonus(save,'engineering'), effects = aggregateEmpireEffects(save);
  const labor = laborDiscountPct(save,effects);
  const discount = Math.min(65,eng.buildCostDiscountPct+labor+aggregateTechEffects(save).buildCostDiscountPct);
  return {buildingId,targetLv,seasonsLeft:Math.max(1,b.seasons[targetLv-1]-eng.buildSeasonCut),
    paidGold:Math.round(b.costs[targetLv-1]*(1-discount/100)),
    ...(preset?{}:{customName:b.name,customEffects:{...b.effects},customUpkeep:b.upkeep[targetLv-1]})};
}
export function queueBuilding(save,countyId,buildingId) {
  const job = {...buildingQuote(save,countyId,buildingId),id:uid()};
  requireRule(save.player.treasury>=job.paidGold,'辉银不足');
  save.player.treasury -= job.paidGold;
  save.territories[countyId].constructionQueue.push(job);
  return job;
}
export function enfeoffCounty(save,{countyId,mode,heroId,customName,tributeRate}) {
  const county = save.territories[countyId], info = COUNTIES_BY_ID.get(countyId);
  requireRule(direct(county),'仅可分封直辖郡');
  requireRule(['canonical','promoted','native','governor'].includes(mode),'未知分封方式');
  const governor = mode==='governor', hero = save.heroes[heroId];
  requireRule(!governor || titleRank(save.player.titleTier)>=titleRank('duke') || save.tech.unlockedCiv.includes('civ_central_provinces'),'总督制需公爵或中央行省制');
  requireRule(mode!=='canonical' || hero?.factionId==='player','须选择已入册的己方英雄');
  const rate = governor?0.70:(tributeRate ?? (mode==='promoted'?0.2:0.18));
  requireRule(governor || (Number.isFinite(rate) && rate>=0.1 && rate<=0.3),'纳贡比例须为 10%～30%');
  let v = mode==='canonical' && save.vassals.find(x=>x.heroId===heroId);
  if (!v) {
    const names = [...CANONICAL_HEROES_BY_ID.values()].filter(h=>h.factionId===info.factionId);
    const root = names[save.vassals.length % (names.length || 1)]?.name.slice(0,1) || info.canonicalHolding.slice(0,1);
    const name = mode==='canonical'?hero.name:(customName?.trim() || (governor?info.canonicalHolding+'总督':root+'·'+info.canonicalHolding));
    v = {id:uid(),name,title:governor?'总督':'女男爵',source:mode,heroId:mode==='canonical'?heroId:null,
      countyIds:[],loyalty:governor?100:mode==='native'?55:mode==='canonical'?hero.loyalty:75,
      tributeRate:rate,levyPool:0,levyActiveSeasons:0,trait:mode==='native'?'本土亲善（分离主义消退+6/季）':''};
    save.vassals.push(v);
  }
  if (mode==='canonical') {
    hero.affection = Math.min(100,hero.affection+12);
    hero.loyalty = v.loyalty = Math.min(100,hero.loyalty+15);
  }
  if (mode==='native') county.separatism = Math.max(0,county.separatism-20);
  v.countyIds.push(countyId);
  if (!governor) v.levyPool += clamp(Math.round(county.population*0.0025),80,8000);
  Object.assign(county,{controllerType:governor?'governor':'vassal',vassalId:v.id});
  return v;
}
export function releaseCounty(save,countyId) {
  const county = save.territories[countyId], v = save.vassals.find(x=>x.id===county?.vassalId);
  if (v) {
    v.countyIds = v.countyIds.filter(id=>id!==countyId);
    if (!v.countyIds.length) {
      for (const army of playerArmies(save)) army.units = army.units.filter(u=>u.vassalId!==v.id);
      save.vassals = save.vassals.filter(x=>x!==v);
    }
  }
  if (county) county.vassalId=null;
}
export function dismissGovernor(save,id) {
  requireRule(save.territories[id]?.controllerType==='governor','该郡未任命总督');
  releaseCounty(save,id);
  save.territories[id].controllerType='direct';
}
export function callVassalLevy(save,vassalId,armyId) {
  const v = save.vassals.find(x=>x.id===vassalId), army = getArmy(save,armyId);
  requireRule(v && v.source!=='governor' && v.levyPool>0,'没有可征召的封臣兵');
  const template = TROOPS_BY_ID.get('com_d_pike');
  const unit = makeUnit({...template,quality:'普通',stats:Object.fromEntries(Object.entries(template.stats).map(([k,n])=>[k,Math.round(n*0.9/5)*5]))},v.levyPool,v.name+'征召兵');
  Object.assign(unit,{isVassalLevy:true,vassalId});
  army.units.push(unit);
  v.levyPool=0;
  return unit;
}
export function dismissLevy(save,vassalId) {
  const v = save.vassals.find(x=>x.id===vassalId);
  requireRule(v,'未知封臣');
  for (const army of playerArmies(save)) {
    for (const u of army.units.filter(u=>u.vassalId===vassalId)) v.levyPool+=u.count;
    army.units = army.units.filter(u=>u.vassalId!==vassalId);
  }
  v.levyActiveSeasons=0;
}
export function countyTax(id,c,publicOrderBonus=0) {
  const e = aggregateCountyEffects(c), base = COUNTIES_BY_ID.get(id).monthlyTax*(0.6+c.development/100);
  const effectiveOrder=Math.min(100,c.publicOrder+publicOrderBonus);
  const order = effectiveOrder<40?0.75:effectiveOrder>=80?1.1:1;
  return Math.round((base*(1+e.localTaxPct/100)+e.flatMonthlyTax)*Math.max(0.25,1-c.separatism*0.008)*order);
}
export function recalculateFinance(save) {
  syncCampaign(save);
  const e = aggregateEmpireEffects(save), limits = domain(save), p = save.player;
  const tech=aggregateTechEffects(save);
  const finance = cabinetBonus(save,'finance'), military = cabinetBonus(save,'military');
  let directTax=0, tribute=0, buildingUpkeepMonthly=0, upkeep=0, rations=0;
  for (const [id,c] of Object.entries(save.territories)) {
    c.fortLevel = clamp(aggregateCountyEffects(c).fortLevel+(direct(c)?cabinetBonus(save,'engineering').globalFortBonus+tech.fortLevelBonus:0),0,10);
    if (direct(c)) {
      directTax+=countyTax(id,c,tech.publicOrderBonus);
      for (const b of c.buildings) buildingUpkeepMonthly+=BUILDINGS_BY_ID.get(b.buildingId)?.upkeep[b.lv-1] ?? b.customUpkeep ?? 0;
    } else if (c.ownerFactionId==='player' && c.vassalId) {
      const v = save.vassals.find(v=>v.id===c.vassalId);
      if (v) tribute+=countyTax(id,c,tech.publicOrderBonus)*v.tributeRate*(v.source!=='governor' && v.loyalty<35?0.5:1);
    }
  }
  for (const u of playerArmies(save).flatMap(a=>a.units)) {
    upkeep+=u.count*troopFormula.costPerSoldier[u.tier].upkeep;
    if (u.isVassalLevy && save.vassals.find(v=>v.id===u.vassalId)?.levyActiveSeasons>1) rations+=0.3*u.count;
  }
  const armyUpkeepMonthly = upkeep*(1-Math.min(60,military.armyUpkeepDiscountPct+e.armyUpkeepDiscountPct+tech.armyUpkeepDiscountPct)/100)+rations;
  const directTaxMonthly = Math.round(directTax*(1-limits.overDomainPenaltyPct/100)*(1+(finance.taxAndTradeBonusPct+tech.directTaxPct)/100));
  const vassalTributeMonthly = tribute*(1+(e.vassalTributeBonusPct+tech.vassalTributeBonusPct)/100);
  const tradeProfit = save.diplomacy.tradeRoutes.filter(r=>r.active).reduce((a,r)=>a+r.baseProfit,0);
  const tradeMonthly = tradeProfit*tradeMultiplier(save,e)/3;
  const overlordTributeMonthly = p.overlordFactionId?Math.round((directTaxMonthly+tradeMonthly)*(p.tributeRate || 0.15)):0;
  const netMonthly = directTaxMonthly+vassalTributeMonthly+tradeMonthly-armyUpkeepMonthly-buildingUpkeepMonthly-overlordTributeMonthly;
  return p.financeCache = {directTaxMonthly,vassalTributeMonthly,tradeMonthly,armyUpkeepMonthly,buildingUpkeepMonthly,
    overlordTributeMonthly,netMonthly,directDomainCount:limits.directDomainCount,directDomainCap:limits.directDomainCap,overDomainPenaltyPct:limits.overDomainPenaltyPct};
}
export const seasonHooks = {settleCaptivesAndRecovery,settleDiplomacyAndTrade};
export function advanceSeason(save,{source='panel',d20=rollD20,d100=rollD100}={}) {
  const t = save.time;
  if (++t.season>4) { t.season=1; t.year++; }
  t.totalSeasons++; t.seasonRecruitUsed={}; t.seasonSeedBoostUsed=false; save.tech.seasonLock=null;
  const openingGold=save.player.treasury, f = recalculateFinance(save);
  // Keep monthly components exact; only the actual treasury transfer is in whole silver.
  const report = {year:t.year,season:t.season,source,operatingIncome:Math.round((f.netMonthly-f.tradeMonthly)*3),
    completedBuildings:[],completedTraining:[],rebellionEvents:[],exhaustionWarnings:[],captives:null,trade:null};
  save.player.treasury+=report.operatingIncome;
  report.arrivals=advanceMarches(save);
  const tech=aggregateTechEffects(save);
  const armies = playerArmies(save);
  for (const [id,c] of Object.entries(save.territories).filter(([,c])=>direct(c))) {
    for (const job of c.constructionQueue) {
      if (--job.seasonsLeft>0) continue;
      const b = c.buildings.find(b=>b.buildingId===job.buildingId);
      if (b) b.lv=job.targetLv;
      else c.buildings.push({buildingId:job.buildingId,lv:job.targetLv,...(job.customName?
        {customName:job.customName,customEffects:{...job.customEffects},customUpkeep:job.customUpkeep}:{})});
      report.completedBuildings.push(COUNTIES_BY_ID.get(id).name+' · '+buildingName(job)+' Lv'+job.targetLv);
    }
    c.constructionQueue=c.constructionQueue.filter(q=>q.seasonsLeft>0);
    const e = aggregateCountyEffects(c);
    c.development=Math.min(100,c.development+1+e.devGrowthPerSeason+tech.devGrowthBonus);
    const growthRate=(0.5+e.popGrowthPct)*(1+tech.popGrowthPct/100);
    c.population=Math.round(c.population*(1+growthRate/100));
    const garrison=armies.some(a=>a.location.countyId===id && a.status!=='marching' && a.units.some(u=>u.count>0));
    c.separatism=Math.max(0,c.separatism-3-cabinetBonus(save,'domestic').separatismDecayBonus-e.separatismDecay-tech.separatismDecayBonus-(garrison?4:0));
    if (c.separatism>60 && !resolveD20Check({dc:12,rawRoll:d20()}).passed) {
      c.publicOrder=Math.max(0,c.publicOrder-15);
      const loss=Math.round(countyTax(id,c,tech.publicOrderBonus)*0.25);
      save.player.treasury-=loss;
      report.rebellionEvents.push(COUNTIES_BY_ID.get(id).name+' 损失 '+loss+' 辉银');
    }
  }
  for (const unit of armies.flatMap(a=>a.units)) {
    if (unit.training && --unit.training.seasonsLeft<=0) {
      const u=TROOPS_BY_ID.get(unit.training.targetTemplateId);
      Object.assign(unit,{templateId:u.id,name:u.name,tier:u.tier,quality:u.quality,archetype:u.archetype,bodyType:u.bodyType,stats:{...u.stats}});
      delete unit.training;
      report.completedTraining.push(unit.name);
    }
    if (unit.isBattleEvolved && ++unit.seasonsIdleWithoutSeed>=3 && d100()<=5) report.exhaustionWarnings.push(unit.name);
  }
  for (const v of save.vassals) {
    if (v.source==='native') for (const id of v.countyIds) {
      const c=save.territories[id]; c.separatism=Math.max(0,c.separatism-6);
    }
    if (armies.some(a=>a.units.some(u=>u.vassalId===v.id)) && ++v.levyActiveSeasons>1) v.loyalty=Math.max(0,v.loyalty-5);
  }
  report.captives=seasonHooks.settleCaptivesAndRecovery?.(save) ?? null;
  report.trade=seasonHooks.settleDiplomacyAndTrade?.(save,{d20}) ?? null;
  recalculateFinance(save);
  report.goldDelta=save.player.treasury-openingGold;
  chronicle(save,'season','千后'+t.year+'年 · '+'春夏秋冬'[t.season-1]+'季报','金库变动 '+report.goldDelta+'，竣工 '+report.completedBuildings.length+'，结训 '+report.completedTraining.length);
  return report;
}
