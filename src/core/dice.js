import { aggregateEmpireEffects, getEffectiveCabinetTier } from './government.js';
import { TITLE_SOCIAL_MOD } from './schema.js';
import { ROLES, requireRule } from './model.js';
import { aggregateTechEffects } from '../tech/tech_effects.js';

export function rollDie(sides) {
  requireRule(Number.isSafeInteger(sides) && sides >= 1 && sides <= 0x100000000,'骰面范围错误');
  const limit = Math.floor(0x100000000 / sides) * sides, buffer = new Uint32Array(1);
  do { globalThis.crypto.getRandomValues(buffer); } while (buffer[0] >= limit);
  return buffer[0] % sides + 1;
}
export const rollD20 = () => rollDie(20);
export const rollD100 = () => rollDie(100);
export const rollPool = (n = 10) => Array.from({length:n},rollD20);
export function resolveD20Check({dc,mod=0,rawRoll=rollD20()}) {
  const total = rawRoll+mod, isNat20 = rawRoll===20, isNat1 = rawRoll===1;
  const outcome = isNat20?'crit_success':isNat1?'crit_fail':total>=dc+5?'great_success':
    total>=dc?'success':total<=dc-5?'great_fail':'fail';
  return {dc,mod,rawRoll,total,isNat20,isNat1,outcome,passed:isNat20 || (!isNat1 && total>=dc)};
}
export const CABINET_D20_MOD = {poor:-2,mediocre:0,good:1,excellent:2,legendary:3,mythic:4};
export function computeD20Modifiers(save) {
  const mods = Object.fromEntries(Object.keys(ROLES).map(role=>[role,CABINET_D20_MOD[getEffectiveCabinetTier(save,role)]]));
  const effects = aggregateEmpireEffects(save);
  mods.academic += Math.min(3,effects.techDcBonus);
  mods.intel += Math.min(3,Math.floor(effects.counterSpyBonus/2));
  mods.diplomacy += aggregateTechEffects(save).diploDcBonus;
  mods.social = TITLE_SOCIAL_MOD[save.player.titleTier]+Math.min(6,Math.floor(save.player.reputation/150));
  return mods;
}
