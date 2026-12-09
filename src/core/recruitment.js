import { COUNTIES_BY_ID, TROOPS_BY_ID, REGIONAL_UNITS_BY_ID, REGIONAL_SOURCES, troopFormula as rules, wildHeroRules } from './static_data.js';
import { titleRank } from './schema.js';
import { aggregateTechEffects } from '../tech/tech_effects.js';
import { requireRule, makeUnit, addUnit, troopStats, direct, getArmy, playerArmies, TIERS, GRADES, BODY_TYPES } from './model.js';
import { level, cabinetBonus, domain, getEffectiveCabinetTier, aggregateCountyEffects, isFactionSubjugated } from './government.js';

const tierAtLeast = (s,title) => titleRank(s.player.titleTier) >= titleRank(title);
const remaining = (s,key,cap) => Math.max(0,cap-(s.time.seasonRecruitUsed[key] || 0));
function pay(save,cost) {
  requireRule(Number.isSafeInteger(cost) && cost >= 0 && save.player.treasury >= cost,'辉银不足');
  save.player.treasury -= cost;
}
function enlist(save,army,template,count,price,key,cap) {
  requireRule(Number.isSafeInteger(count) && count>0,'人数须为正整数');
  requireRule(count <= remaining(save,key,cap),'超过本季余量');
  const unit = makeUnit(template,count);
  pay(save,Math.round(price*count));
  save.time.seasonRecruitUsed[key] = (save.time.seasonRecruitUsed[key] || 0) + count;
  return addUnit(army,unit);
}
export function recruitmentCap(save,countyId) {
  const c = save.territories[countyId];
  if (!direct(c)) return 0;
  const bonus = cabinetBonus(save,'military').recruitCapBonusPct + aggregateCountyEffects(c).recruitBonusPct + aggregateTechEffects(save).recruitCapBonusPct;
  return Math.floor(Math.max(80,Math.min(8000,Math.round(c.population*0.0025))) *
    (1+bonus/100)*(1-domain(save).overDomainPenaltyPct/100));
}
export function standardAvailable(save,countyId,u) {
  const c = save.territories[countyId];
  if (!direct(c) || !u) return false;
  if (aggregateTechEffects(save).unlockUnitIds.has(u.id)) return level(c,'mil_barracks')>=1;
  if (u.techReq || !['common',COUNTIES_BY_ID.get(countyId)?.factionId,save.player.overlordFactionId].includes(u.factionId)) return false;
  return ['F','E'].includes(u.tier) || (u.tier==='D' && (level(c,'mil_barracks')>0 || level(c,'mil_elite_camp')>0)) ||
    (u.tier==='C' && level(c,'mil_elite_camp')>0);
}
export function recruitStandardUnit(save,{countyId,templateId,count,armyId}) {
  const u = TROOPS_BY_ID.get(templateId);
  requireRule(standardAvailable(save,countyId,u),'本地兵营或势力权限不足');
  const discount = u.archetype.includes('骑') ? aggregateCountyEffects(save.territories[countyId]).cavRecruitDiscountPct : 0;
  return enlist(save,getArmy(save,armyId),u,count,rules.costPerSoldier[u.tier].recruit*(1-discount/100),'standard:'+countyId,recruitmentCap(save,countyId));
}
function access(promote, directRecruit, cap) {
  const promoteReason = promote.find(([ok])=>!ok)?.[1] || '';
  const directReason = directRecruit.find(([ok])=>!ok)?.[1] || (cap<=0?'本季配额已满':'');
  return {canPromote:!promoteReason,promoteReason:promoteReason||'可慢训晋升',
    canDirectRecruit:!directReason,directReason:directReason||'可直接招募',remainingSeasonCap:cap};
}
const hasSchool = (save,cid,rule) => direct(save.territories[cid]) && level(save.territories[cid],rule.buildingId)>=rule.buildingLv;
export function checkRegionalUnitAccess(save,id,targetCountyId) {
  const u = REGIONAL_UNITS_BY_ID.get(id);
  requireRule(u,'未知地域兵');
  const home = save.territories[u.countyId], local = direct(home);
  const r = rules.regionalRecruitRules;
  const liege = save.player.overlordCountyId === u.countyId || (u.factionOrigin!=='wasteland' && save.player.overlordFactionId===u.factionOrigin);
  return access([[REGIONAL_SOURCES.get(id).length>0,'冻结表缺少 B 级来源'],
    [local || (liege && tierAtLeast(save,'count')),'需实控名城或效忠当地领主并达伯爵'],
    [hasSchool(save,targetCountyId,r.promote_B_to_A),'训练郡需精锐训练营 Lv2']],
    [[local,'需直辖名城'],[home?.separatism<=r.directRecruit.maxSeparatism,'分离主义须≤30'],
      [level(home,r.directRecruit.requireBuildingId)>=r.directRecruit.requireBuildingLv,'名城需精锐训练营 Lv1']],remaining(save,id,u.seasonCap));
}
export function checkNobleSUnitAccess(save,id,cid) {
  const u = TROOPS_BY_ID.get(id);
  requireRule(u?.tier==='S' && u.factionId,'未知王室兵');
  const r = rules.noblePromotionRules, annexed = isFactionSubjugated(save,u.factionId);
  const school = [hasSchool(save,cid,r.promote_A_to_S),'直辖训练郡需王级军事学院 Lv2'];
  return access([[annexed || (save.player.overlordFactionId===u.factionId && tierAtLeast(save,'duke')),'需公爵封臣或该国归附'],school],
    [[annexed,'需该国女王归附或吞并'],school],remaining(save,id,r.directRecruit.seasonCapPerFaction));
}
export function recruitSpecialUnit(save,{countyId,templateId,count,armyId}) {
  const regional = REGIONAL_UNITS_BY_ID.has(templateId);
  const data = (regional?checkRegionalUnitAccess:checkNobleSUnitAccess)(save,templateId,countyId);
  requireRule(data.canDirectRecruit,data.directReason);
  const u = TROOPS_BY_ID.get(templateId), cap = regional?u.seasonCap:rules.noblePromotionRules.directRecruit.seasonCapPerFaction;
  return enlist(save,getArmy(save,armyId),u,count,rules.costPerSoldier[u.tier].recruit,templateId,cap);
}
export function startUnitTraining(save,{countyId,armyId,unitId,targetTemplateId}) {
  const army = getArmy(save,armyId), unit = army.units.find(u=>u.id===unitId);
  const from = TROOPS_BY_ID.get(unit?.templateId), to = TROOPS_BY_ID.get(targetTemplateId);
  requireRule(unit && from && to && !unit.training && !unit.isVassalLevy,'编制不可训练');
  let rule = rules.trainingRules[from.tier+'_to_'+to.tier];
  if (rule) {
    requireRule(from.upgradesTo.includes(to.id),'不在本兵种晋升链');
    requireRule(hasSchool(save,countyId,rule),'训练建筑或等级不足');
    const cap = aggregateCountyEffects(save.territories[countyId]).trainCap * cabinetBonus(save,'military').trainCapMult;
    requireRule(unit.count<=cap,'训练人数超出容量');
    if (rule.instructor !== 'none') {
      const [tier,grade] = rule.instructor.split('_or_');
      requireRule(TIERS.indexOf(getEffectiveCabinetTier(save,'military')) >= TIERS.indexOf(tier) ||
        Object.values(save.heroes).some(h=>h.factionId==='player' && h.status==='active' && GRADES.indexOf(h.grade)>=GRADES.indexOf(grade)),'教官资历不足');
    }
  } else {
    const regional = REGIONAL_UNITS_BY_ID.has(to.id);
    requireRule(regional ? from.tier==='B' && REGIONAL_SOURCES.get(to.id).includes(from.id) :
      from.tier==='A' && to.tier==='S' && to.noblePromotesFrom?.includes(from.id),'高阶兵种血统链不匹配');
    const state = (regional?checkRegionalUnitAccess:checkNobleSUnitAccess)(save,to.id,countyId);
    requireRule(state.canPromote,state.promoteReason);
    rule = regional?rules.regionalRecruitRules.promote_B_to_A:rules.noblePromotionRules.promote_A_to_S;
  }
  const paidGold = rule.costPerSoldier*unit.count;
  pay(save,paidGold);
  unit.training = {targetTemplateId,targetTier:to.tier,seasonsLeft:Math.max(1,rule.seasons-aggregateTechEffects(save).trainSeasonCut),paidGold};
  return unit.training;
}
export function recruitRoyalGuard(save,{slot=0,name,archetype,bodyType,count,armyId}) {
  const rank = save.player.titleTier, spec = rules.royalGuardSlots[rank];
  requireRule(spec && Number.isInteger(slot) && slot>=0 && slot<spec.slotCount,'爵位未解锁此亲卫槽');
  requireRule(Object.hasOwn(wildHeroRules.classStatWeights,archetype) && BODY_TYPES.includes(bodyType),'亲卫职能或体态无效');
  const guardId = 'guard:'+rank+':'+slot, army = getArmy(save,armyId);
  const existing = playerArmies(save).flatMap(a=>a.units).find(u=>u.id===guardId);
  requireRule(!existing || army.units.includes(existing),'亲卫已在其他军团');
  requireRule(typeof name==='string' && name.trim(),'请填写亲卫名称');
  const {tier,quality} = spec;
  if (existing) requireRule(existing.archetype===archetype && existing.bodyType===bodyType,'该槽已绑定其他亲卫');
  const key = 'guard:'+rank;
  requireRule(Number.isSafeInteger(count) && count>0 && count<=remaining(save,key,spec.seasonCap),'亲卫人数或本季余量不足');
  const unit = existing || makeUnit({name:name.trim(),archetype,bodyType,tier,quality,stats:troopStats(tier,quality,archetype)},0);
  pay(save,Math.round(count*rules.costPerSoldier[tier].recruit*spec.costMult));
  save.time.seasonRecruitUsed[key] = (save.time.seasonRecruitUsed[key] || 0)+count;
  unit.count += count;
  if (!existing) { unit.id=guardId; army.units.push(unit); }
  return unit;
}
export function renameUnit(save,armyId,unitId,newName) {
  const unit = getArmy(save,armyId).units.find(u=>u.id===unitId);
  requireRule(unit && typeof newName==='string' && newName.trim(),'编制或名称无效');
  unit.name = newName.trim().slice(0,80);
}
