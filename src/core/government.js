import { BUILDINGS_BY_ID, COUNTIES_BY_ID, FACTIONS_BY_ID, PROVINCES_BY_ID } from './static_data.js';
import { TIERS, direct, playerArmies, requireRule } from './model.js';
import { TITLE_DOMAIN_CAP } from './schema.js';
import { aggregateTechEffects } from '../tech/tech_effects.js';

const powers = {
  finance:{taxAndTradeBonusPct:[-10,0,8,18,30,45]},
  military:{armyUpkeepDiscountPct:[0,0,5,10,18,25],recruitCapBonusPct:[-10,0,10,20,30,40],trainCapMult:[0.8,1,1.2,1.4,1.7,2]},
  engineering:{buildCostDiscountPct:[0,0,6,12,20,30],buildSeasonCut:[0,0,0,0,1,1],globalFortBonus:[0,0,0,1,2,3]},
  medical:{woundedRecoverMult:[0.8,1,1.25,1.5,2,2.5],heroRecoverCutPct:[0,0,15,25,40,50]},
  domestic:{directDomainCapBonus:[0,0,1,1,2,3],separatismDecayBonus:[0,1,2,4,6,9],captiveConvertBonusPct:[0,0,6,14,24,35]},
  intel:{baseIntelErrorPct:[50,40,30,20,10,5]},
  diplomacy:{relationDriftPerSeason:[-1,0,1,2,3,5],tradeProfitBonusPct:[0,0,5,12,20,30]},
  academic:{techCostDiscountPct:[0,0,6,12,20,30],techDcBonus:[0,0,1,2,4,6]}
};
export function getEffectiveCabinetTier(save, role) {
  const seat = save.cabinet[role], hero = save.heroes[seat.heroId];
  return hero?.status === 'active' && !seat.useDeputy ? hero.cabinetTier : seat.baseTier;
}
export function cabinetBonus(save,role) {
  const rank = TIERS.indexOf(getEffectiveCabinetTier(save,role));
  return Object.fromEntries(Object.entries(powers[role]).map(([key,values])=>[key,values[rank]]));
}
export function syncCampaign(save) {
  const roster = new Set(playerArmies(save).flatMap(a=>a.heroIds));
  for (const seat of Object.values(save.cabinet)) seat.deployedOnCampaign = !!seat.heroId && roster.has(seat.heroId);
}
export function appointMinister(save,role,id) {
  requireRule(Object.hasOwn(powers,role),'未知内阁席位');
  requireRule(!id || (save.heroes[id]?.factionId === 'player' && save.heroes[id].status === 'active'),'须选择活跃的己方英雄');
  Object.assign(save.cabinet[role],{heroId:id || null,useDeputy:false});
  syncCampaign(save);
}
export { getHeroEffectiveStats } from './armory_engine.js';
export function domain(save) {
  const directDomainCount = Object.values(save.territories).filter(direct).length;
  const directDomainCap = TITLE_DOMAIN_CAP[save.player.titleTier] + cabinetBonus(save,'domestic').directDomainCapBonus +
    aggregateTechEffects(save).directDomainCapBonus;
  const overDomainCount = Math.max(0,directDomainCount-directDomainCap);
  return {directDomainCount,directDomainCap,overDomainCount,overDomainPenaltyPct:Math.min(75,15*overDomainCount)};
}
export const level = (county,id) => county?.buildings.find(b=>b.buildingId===id)?.lv || 0;
const effectKeys = [...new Set([...BUILDINGS_BY_ID.values()].flatMap(b=>Object.keys(b.effects)))];
function emptyEffects() {
  return {...Object.fromEntries(effectKeys.map(k=>[k,0])),unlockTrain:new Set(),stableOre:false};
}
function accumulate(result,key,value) {
  if (key === 'unlockTrain') {
    for (const train of typeof value === 'string' ? [value] : value) result.unlockTrain.add(train);
  } else if (key === 'stableOre') result[key] ||= value;
  else if (key === 'aeFacilityTier' || key === 'unlockSiegeTier') result[key] = Math.max(result[key],value);
  else result[key] += value;
}
export function aggregateCountyEffects(county) {
  const result = emptyEffects();
  for (const {buildingId,lv,customEffects} of county?.buildings || []) {
    for (const [key,levels] of Object.entries(BUILDINGS_BY_ID.get(buildingId)?.effects || customEffects || {}))
      accumulate(result,key,Array.isArray(levels) ? levels[lv-1] : levels);
  }
  return result;
}
export function aggregateEmpireEffects(save) {
  const result = emptyEffects();
  for (const county of Object.values(save.territories).filter(direct))
    for (const [key,value] of Object.entries(aggregateCountyEffects(county))) accumulate(result,key,value);
  for (const key of effectKeys.filter(k=>k.endsWith('DiscountPct'))) result[key] = Math.min(75,result[key]);
  return result;
}
export function isFactionSubjugated(save,id) {
  const ruler = FACTIONS_BY_ID.get(id)?.rulerHeroId;
  return save.diplomacy.subjugatedFactions.includes(id) || save.diplomacy.relations[id]?.stance === 'vassal' ||
    !!(ruler && save.heroes[ruler]?.factionId === 'player');
}
export function syncSubjugatedFactions(save) {
  const ids = new Set(save.diplomacy.subjugatedFactions);
  for (const f of FACTIONS_BY_ID.values()) {
    if (f.id === 'wasteland') continue;
    const controlsCapital = PROVINCES_BY_ID.get(f.capitalProvinceId).counties.every(c=>direct(save.territories[c.id]));
    const annexed = controlsCapital && ![...COUNTIES_BY_ID.values()].some(c=>
      (save.territories[c.id]?.ownerFactionId ?? c.factionId) === f.id);
    if (annexed || isFactionSubjugated(save,f.id)) ids.add(f.id);
  }
  save.diplomacy.subjugatedFactions = [...ids];
}
