import { COUNTIES_BY_ID, FACTIONS_BY_ID } from './static_data.js';
import { aggregateEmpireEffects, cabinetBonus, getEffectiveCabinetTier, level, syncSubjugatedFactions } from './government.js';
import { clamp, chronicle, direct, requireRule, uid } from './model.js';
import { resolveD20Check, rollD20 } from './dice.js';
import { aggregateTechEffects } from '../tech/tech_effects.js';

export { syncSubjugatedFactions };
export const treatyNames=Object.freeze({nap:'互不侵犯',alliance:'同盟',trade:'贸易',access:'通行'});
const treatyGain={nap:5,alliance:12,trade:8,access:5};
function relation(save,id) {
  const r=save.diplomacy.relations[id];
  requireRule(FACTIONS_BY_ID.has(id) && id!=='wasteland' && r,'请选择八国之一');
  return r;
}
function duration(n) {
  requireRule(Number.isSafeInteger(n) && n>0,'期限须为正整数季');
  return n;
}
export function signTreaty(save,id,type,durationSeasons=8) {
  const r=relation(save,id);
  requireRule(Object.hasOwn(treatyNames,type),'未知条约类别');
  requireRule(r.stance!=='war','交战期间须先媾和');
  requireRule(type!=='alliance' || r.score>=40,'结盟需要关系达到 40');
  requireRule(type!=='trade' || r.score>=0,'贸易协定需要关系达到 0');
  requireRule(!r.treaties.some(t=>t.type===type && t.expiresAtSeason>save.time.totalSeasons),'相同条约仍有效');
  const treaty={type,expiresAtSeason:save.time.totalSeasons+duration(durationSeasons)};
  r.treaties=r.treaties.filter(t=>t.type!==type);r.treaties.push(treaty);
  if (type==='alliance' && r.stance!=='vassal') r.stance='ally';
  r.score=clamp(r.score+treatyGain[type],-100,100);
  return treaty;
}
export function declareWar(save,id) {
  const r=relation(save,id);
  requireRule(r.stance!=='war','双方已经交战');
  const breached=r.truceUntilSeason>save.time.totalSeasons;
  if (breached) {
    const scale=['legendary','mythic'].includes(getEffectiveCabinetTier(save,'diplomacy'))?0.5:1;
    save.player.reputation=clamp(save.player.reputation-50*scale,0,999);
    for (const [fid,other] of Object.entries(save.diplomacy.relations))
      if (fid!==id) other.score=clamp(other.score-10*scale,-100,100);
  }
  r.stance='war';r.score=Math.min(-80,r.score);r.treaties=[];r.truceUntilSeason=0;
  save.diplomacy.tradeRoutes=save.diplomacy.tradeRoutes.filter(route=>route.toFactionId!==id);
  chronicle(save,'diplo','对'+FACTIONS_BY_ID.get(id).name+'宣战',breached?'在停战期内毁约开战。':'双方进入交战状态。');
  return {breached};
}
export function makePeace(save,id,truceSeasons=8) {
  const r=relation(save,id);
  requireRule(r.stance==='war','双方尚未交战');
  const until=save.time.totalSeasons+duration(truceSeasons);
  r.stance='neutral';r.truceUntilSeason=until;
  chronicle(save,'diplo','与'+FACTIONS_BY_ID.get(id).name+'媾和','停战 '+truceSeasons+' 季。');
  return {until};
}
export function intelErrorPct(save) {
  const e=aggregateEmpireEffects(save);
  return Math.max(5,cabinetBonus(save,'intel').baseIntelErrorPct-Math.min(20,e.intelAccuracyBonus+e.fogRevealRadius*5)-aggregateTechEffects(save).intelErrorReduce);
}
export function recalculateIntelErrors(save) {
  const error=intelErrorPct(save);
  for (const r of Object.values(save.diplomacy.relations)) r.intelErrorPct=error;
  return error;
}
export const tradeSlots=save=>1+aggregateEmpireEffects(save).tradeRouteSlots+aggregateTechEffects(save).tradeRouteSlots;
export function tradeMultiplier(save,e=aggregateEmpireEffects(save)) {
  return 1+(cabinetBonus(save,'finance').taxAndTradeBonusPct+cabinetBonus(save,'diplomacy').tradeProfitBonusPct+e.tradeProfitPct+aggregateTechEffects(save).tradeProfitPct)/100;
}
export function openTradeRoute(save,{fromCountyId,toFactionId,investGold}) {
  const county=COUNTIES_BY_ID.get(fromCountyId), r=relation(save,toFactionId);
  requireRule(county && direct(save.territories[fromCountyId]),'商路须从直辖郡出发');
  requireRule(r.stance!=='war','不能与交战国通商');
  requireRule(save.diplomacy.tradeRoutes.filter(x=>x.active).length<tradeSlots(save),'商路槽位已满');
  requireRule(Number.isSafeInteger(investGold) && investGold>0 && save.player.treasury>=investGold,'投资须为正整数且金库充足');
  const boosted=level(save.territories[fromCountyId],'com_harbor')>0 || r.treaties.some(t=>t.type==='trade' && t.expiresAtSeason>save.time.totalSeasons);
  const baseProfit=Math.round(investGold*0.28)*(boosted?1.25:1);
  const route={id:uid(),name:county.canonicalHolding+' → '+FACTIONS_BY_ID.get(toFactionId).name,
    fromCountyId,toFactionId,investGold,baseProfit,riskDc:r.stance==='ally'?8:r.stance==='hostile'?14:10,active:true};
  save.player.treasury-=investGold;save.diplomacy.tradeRoutes.push(route);
  return route;
}
export function checkTradeRisk(save,route,d20=rollD20,effects=aggregateEmpireEffects(save)) {
  const dc=Math.max(4,route.riskDc-Math.min(6,effects.tradeRiskReduce+aggregateTechEffects(save).tradeRiskReduce));
  return resolveD20Check({dc,rawRoll:d20()});
}
export function settleDiplomacyAndTrade(save,{d20=rollD20}={}) {
  const season=save.time.totalSeasons, e=aggregateEmpireEffects(save);
  const report={income:0,routes:[],expired:[]};
  const drift=cabinetBonus(save,'diplomacy').relationDriftPerSeason;
  for (const [fid,r] of Object.entries(save.diplomacy.relations)) {
    const expired=r.treaties.filter(t=>t.expiresAtSeason<=season);
    for (const t of expired) report.expired.push(FACTIONS_BY_ID.get(fid).name+' · '+treatyNames[t.type]);
    r.treaties=r.treaties.filter(t=>t.expiresAtSeason>season);
    if (r.stance==='ally' && expired.some(t=>t.type==='alliance') && !r.treaties.some(t=>t.type==='alliance')) r.stance='neutral';
    if (r.stance!=='war') r.score=clamp(r.score+drift,-100,100);
  }
  const multiplier=tradeMultiplier(save,e);
  for (const route of save.diplomacy.tradeRoutes) {
    if (!route.active || save.diplomacy.relations[route.toFactionId]?.stance==='war') continue;
    const check=checkTradeRisk(save,route,d20,e);
    const ratio=check.isNat1?0:check.isNat20?1.5:check.passed?1:0.4;
    const income=Math.round(route.baseProfit*multiplier*ratio);
    report.routes.push({id:route.id,name:route.name,check,income});report.income+=income;
    if (check.isNat1) chronicle(save,'diplo','商队遇袭',route.name+' 本季货物尽失。');
  }
  save.player.treasury+=report.income;
  recalculateIntelErrors(save);syncSubjugatedFactions(save);
  return report;
}
