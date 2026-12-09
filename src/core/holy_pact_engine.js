import { wildHeroRules } from './static_data.js';
import { chronicle, GRADES, requireRule, STATS } from './model.js';
import { rollDie, rollD20, resolveD20Check } from './dice.js';

export const HOLY_PACT_PASSIVES_BY_CLASS = {
  "重骑兵": ["炽阳破阵锋芒（重骑首轮冲击+20%）", "铁蹄震魂光环（冲锋额外压低敌军崩心值）"],
  "轻骑兵": ["疾影断粮绝技（侧翼绕后伤害+20%）", "追亡逐北敏锐（战后俘获完好率+10%）"],
  "弓骑兵": ["游射流星连弦（远程机动闪避+15%）", "掠风裂阵箭雨（对轻甲与阵线穿透+18%）"],
  "重步兵": ["不屈圣盾壁垒（受击崩心损耗-25%）", "铁山反震重击（格挡成功反伤+20%）"],
  "轻步兵": ["炽刃连环踏步（近战多段斩击+15%）", "陷阵血誓鼓舞（同军团士气损耗-20%）"],
  "长枪兵": ["铁林拒马绝壁（反骑兵伤害+30%）", "枪阵锁链协防（前排护盾承伤+15%）"],
  "散兵":   ["诡影绝息刺杀（暴击与破绽伤害+25%）", "暗网魅影迷踪（先手与闪避概率+15%）"],
  "弓箭手": ["穿云贯甲重矢（无视目标25%防御）", "齐射压制弹幕（命中后削减敌军行动力）"]
};
Object.values(HOLY_PACT_PASSIVES_BY_CLASS).forEach(Object.freeze);
Object.freeze(HOLY_PACT_PASSIVES_BY_CLASS);

export function getHolyPactStatus(save,id) {
  const h=save.heroes[id];
  const rank=GRADES.indexOf(h?.grade);
  const nextGrade=rank>=0?GRADES[rank+1]:null;
  const rule=wildHeroRules.holyPactCooldownSeasons[h?.grade+'_to_'+nextGrade];
  const waitSeasons=Math.max(0,(h?.holyPact?.nextEligibleSeason || 0)-save.time.totalSeasons);
  let reason='';
  if (!h || h.factionId!=='player') reason='需要麾下英雄';
  else if (h.status!=='active') reason='英雄须处于活跃状态';
  else if (!save.player.isFatedSeed) reason='领主未持有命定之种';
  else if (rule?.loreOnly) reason='此阶位仅可通过剧情突破';
  else if (!rule) reason=h.grade==='NONE'?'非战斗英雄无法破阶':'已达最高阶';
  else if (waitSeasons) reason='圣契冷却尚余 '+waitSeasons+' 季';
  return {eligible:!reason,reason,waitSeasons,nextGrade,rule};
}
function promotedStats(hero,nextGrade) {
  const budget=wildHeroRules.statBudgets[nextGrade].default;
  const total=STATS.reduce((sum,k)=>sum+hero.stats[k],0);
  const shares=STATS.map(k=>budget/10*(total?hero.stats[k]/total:wildHeroRules.classStatWeights[hero.class][k]));
  const tens=shares.map((n,i)=>Math.max(Math.floor(n),Math.floor(hero.stats[STATS[i]]/10)+1));
  const remaining=budget/10-tens.reduce((a,b)=>a+b,0);
  const order=STATS.map((_,i)=>i).sort((a,b)=>(shares[b]-tens[b])-(shares[a]-tens[a]));
  for (const i of order.slice(0,Math.max(0,remaining))) tens[i]++;
  return Object.fromEntries(STATS.map((k,i)=>[k,10*tens[i]]));
}
export function executeHolyPact(save,id,forcedRoll) {
  const status=getHolyPactStatus(save,id);
  requireRule(status.eligible,status.reason);
  const {rule,nextGrade}=status, h=save.heroes[id], pact=h.holyPact, grade=h.grade;
  const rawRoll=rule.guaranteed?null:(forcedRoll ?? rollD20());
  requireRule(rule.guaranteed || (Number.isInteger(rawRoll) && rawRoll>=1 && rawRoll<=20),'d20 骰值无效');
  const check=rule.guaranteed?null:resolveD20Check({dc:rule.dc,rawRoll});
  const passed=rule.guaranteed || rawRoll>=rule.dc;
  let awakened=null;
  pact.lastPactSeason=save.time.totalSeasons;
  pact.nextEligibleSeason=save.time.totalSeasons+rule.cooldownSeasons;
  pact.pactCount++;
  if (passed) {
    h.stats=promotedStats(h,nextGrade);
    h.grade=nextGrade;h.affection=Math.min(100,h.affection+10);h.loyalty=Math.min(100,h.loyalty+10);
    if (rawRoll===20) {
      const pool=(HOLY_PACT_PASSIVES_BY_CLASS[h.class] || []).filter(p=>!pact.awakenedPassives.includes(p));
      if (pool.length) {awakened=pool[rollDie(pool.length)-1];pact.awakenedPassives.push(awakened);}
    }
    chronicle(save,'hero',h.name+' · 圣契破阶',grade+' → '+nextGrade+(awakened?'，觉醒 '+awakened:''));
  }
  return {passed,grade,nextGrade,check,awakened,nextEligibleSeason:pact.nextEligibleSeason};
}
