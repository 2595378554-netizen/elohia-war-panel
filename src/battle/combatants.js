import { BATTLE_RULES, CANONICAL_HEROES_BY_ID as canon, HERO_NAME_MAP, STARTERS_BY_ID, wildHeroRules } from '../core/static_data.js';
import { BODY_TYPES, STATS, clamp, requireRule, chronicle, uid } from '../core/model.js';
import { getHeroEffectiveStats } from '../core/armory_engine.js';
import { rollDie } from '../core/dice.js';

export const parts=value=>String(value).split(/[|｜,，]/).map(s=>s.trim()).filter(Boolean);
export function readStats(token) {
  if (typeof token!=='string' || !/^\d+\s*\/\s*\d+\s*\/\s*\d+\s*\/\s*\d+$/.test(token)) return;
  return Object.fromEntries(STATS.map((k,i)=>[k,Number(token.split('/')[i])]));
}
export function resolveHero(save,input,playerSide) {
  const tokens=typeof input==='string'?parts(input):[], spec=typeof input==='object'?input:{};
  const key=spec.id || tokens[0] || spec.name;
  requireRule(typeof key==='string' && key,'缺少参战英雄姓名');
  const lord=playerSide && ['lord','领主',save.player.name].includes(key);
  const id=lord?'lord':HERO_NAME_MAP.get(key) || Object.values(save.heroes).find(h=>h.name===key)?.id || key;
  const saved=Object.hasOwn(save.heroes,id)?save.heroes[id]:null;
  const base=saved || canon.get(id) || STARTERS_BY_ID.get(id) || {};
  const grade=(lord?save.player.heroGrade:null) || base.grade || spec.grade || tokens.find(t=>/^(?:SSS|SS|[SABCD])级?$/.test(t))?.replace('级','') || 'D';
  const job=(lord?save.player.heroClass:null) || base.class || spec.class || tokens.find(t=>Object.hasOwn(wildHeroRules.classStatWeights,t)) || '散兵';
  const bodyType=base.bodyType || spec.bodyType || tokens.find(t=>BODY_TYPES.includes(t)) || '战姬型';
  const explicit=spec.stats || tokens.map(readStats).find(Boolean) || (tokens.length===7 && readStats(tokens.slice(-4).join('/')));
  const effective=playerSide && saved?getHeroEffectiveStats(save,id):null;
  const budget=wildHeroRules.statBudgets[grade]?.default || 0;
  const stats=effective || explicit || base.stats || Object.fromEntries(STATS.map(k=>[k,Math.round((wildHeroRules.classStatWeights[job]?.[k] || 0)*budget/10)*10]));
  requireRule(BODY_TYPES.includes(bodyType) && STATS.every(k=>Number.isFinite(stats[k]) && stats[k]>=0),'英雄体态或四维无效');
  return {id,name:lord?save.player.name:base.name || spec.name || key,grade,class:job,bodyType,
    stats:Object.fromEntries(STATS.map(k=>[k,stats[k]])),advBonus:effective?.advBonus || 0,
    customPortraitUrl:base.customPortraitUrl, factionId:base.factionId};
}
export function shuffled(items,rng) {
  const result=items.slice();
  for(let i=result.length-1;i>0;i--) {
    const j=rng?clamp(Math.floor(rng()*(i+1)),0,i):rollDie(i+1)-1;
    [result[i],result[j]]=[result[j],result[i]];
  }
  return result;
}
export const score=s=>s.hp/s.maxHp*.6+s.morale/s.maxMorale*.4;
export const encounterId=(kind,source)=>kind+':'+(source || uid());
export const eligibleVip=(save,h)=>{
  const row=Object.hasOwn(save.heroes,h.id)?save.heroes[h.id]:canon.get(h.id);
  return row && row.grade!=='NONE' && row.factionId!=='player' && !['dead','captured'].includes(row.status) &&
    !save.captives.vipHeroes.some(v=>v.heroId===h.id);
};
export function assertUnsettled(save,state) {
  requireRule(state.outcome,'战局尚未结束');
  requireRule(!state.settled && !save.chronicle.some(e=>e.id===state.id),'本场已结算');
}
export function recordResult(save,state,category,title,report) {
  chronicle(save,category,title,report);
  save.chronicle.at(-1).id=state.id;
  state.reportText=report;state.settled=true;
  return state;
}
export const duelRules=BATTLE_RULES.duel;
