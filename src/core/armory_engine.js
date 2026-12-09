import { requireRule, STATS } from './model.js';

export const EQUIPMENT_SLOTS = Object.freeze({武器:'weapon',甲胄:'armor',饰品:'accessory'});
const rarityPct = {普通:3,标准:6,卓越:10,大师:15,史诗:22,传说:30,神话:40};

export function itemBonuses(item) {
  const explicit = item.bonuses || {};
  const percent = STATS.map(stat=>stat+'Pct');
  const result = Object.fromEntries([...percent,'advBonus'].filter(key=>Number.isFinite(explicit[key])).map(key=>[key,explicit[key]]));
  if (percent.some(key=>Object.hasOwn(result,key))) return result;
  const pct = rarityPct[item.rarity] ?? 0;
  if (item.slot==='武器') result.atkPct=pct;
  if (item.slot==='甲胄') result.defPct=pct;
  if (item.slot==='饰品') Object.assign(result,{spdPct:pct/2,covPct:pct/2});
  return result;
}
function getHero(save,id) {
  const hero=save.heroes[id];
  requireRule(hero && Object.hasOwn(save.heroes,id),'英雄尚未入册');
  return hero;
}
export function unequipItem(save,heroId,slotKey) {
  requireRule(Object.values(EQUIPMENT_SLOTS).includes(slotKey),'未知装备栏');
  const hero=getHero(save,heroId), item=save.inventory.items.find(i=>i.id===hero.equipment[slotKey]);
  if (item?.equippedByHeroId===heroId) item.equippedByHeroId=null;
  hero.equipment[slotKey]=null;
  return item;
}
export function equipItem(save,itemId,heroId) {
  const hero=getHero(save,heroId), item=save.inventory.items.find(i=>i.id===itemId);
  requireRule(hero.factionId==='player','仅可为麾下英雄配装');
  requireRule(item && Object.hasOwn(EQUIPMENT_SLOTS,item.slot),'该物品无法穿戴');
  const slot=EQUIPMENT_SLOTS[item.slot];
  if (item.equippedByHeroId && save.heroes[item.equippedByHeroId]?.equipment[slot]===item.id)
    unequipItem(save,item.equippedByHeroId,slot);
  unequipItem(save,heroId,slot);
  hero.equipment[slot]=item.id;
  item.equippedByHeroId=heroId;
  return item;
}
export function getHeroEffectiveStats(save,heroId) {
  const hero=getHero(save,heroId), equipmentBonuses={atkPct:0,defPct:0,spdPct:0,covPct:0,advBonus:0};
  for (const item of save.inventory.items) {
    if (item.equippedByHeroId!==heroId || hero.equipment[EQUIPMENT_SLOTS[item.slot]]!==item.id) continue;
    for (const [key,value] of Object.entries(itemBonuses(item))) equipmentBonuses[key]+=value;
  }
  const campaignPenaltyApplied=Object.values(save.cabinet).some(s=>s.heroId===heroId && s.deployedOnCampaign && !s.useDeputy);
  const multiplier=campaignPenaltyApplied?0.9:1;
  const stats=Object.fromEntries(STATS.map(k=>[k,Math.round(hero.stats[k]*(1+equipmentBonuses[k+'Pct']/100)*multiplier)]));
  return {...stats,advBonus:equipmentBonuses.advBonus,campaignPenaltyApplied,equipmentBonuses};
}
