import { ARMY_CARDS, BATTLE_RULES as R, HERO_GOLD_CARDS, GENERIC_HERO_GOLD, STRATAGEMS,
  TROOPS_BY_ID, TROOP_NAME_MAP, FACTION_NAME_MAP, troopFormula } from '../core/static_data.js';
import { STATS, clamp, requireRule, getArmy, troopStats, uid } from '../core/model.js';
import { aggregateEmpireEffects, aggregateCountyEffects } from '../core/government.js';
import { aggregateTechEffects } from '../tech/tech_effects.js';
import { rollD100 } from '../core/dice.js';
import { ingestBattleCasualties } from '../core/captives_engine.js';
import { resolveHero, parts, readStats, shuffled, score, encounterId, eligibleVip, assertUnsettled, recordResult } from './combatants.js';

const tiers=['F','E','D','C','B','A','S'];
const factor=p=>1+(p || 0)/100;
const sumStats=s=>STATS.reduce((n,k)=>n+s[k],0);
const armyFields=(rows=[])=>{
  const result={};
  for(const {key,value} of rows) (result[key.toUpperCase()]??=[]).push(value);
  return result;
};
function unitSpec(input) {
  const t=typeof input==='string'?parts(input):[], obj=typeof input==='object'?input:{};
  const key=obj.templateId || obj.name || t[0], template=TROOPS_BY_ID.get(TROOP_NAME_MAP.get(key));
  const grade=t.map(s=>s.replace(/级$/,'')).find(s=>tiers.includes(s));
  const tier=obj.tier || grade || template?.tier || 'E';
  const archetype=obj.archetype || t.find(s=>troopFormula.archetypes.includes(s)) || template?.archetype || '轻步兵';
  const quality=obj.quality || t.find(s=>Object.hasOwn(troopFormula.qualityMultiplier,s)) || template?.quality || '普通';
  const count=Number(obj.count ?? t.find(s=>/^\d+人?$/.test(s))?.replace('人',''));
  requireRule(tiers.includes(tier) && troopFormula.archetypes.includes(archetype) && Object.hasOwn(troopFormula.qualityMultiplier,quality),'编制阶位、职能或品质无效');
  requireRule(Number.isSafeInteger(count) && count>0,'参战人数须为正整数');
  const stats=obj.stats || t.map(readStats).find(Boolean) || (t.length===8 && readStats(t.slice(-4).join('/'))) ||
    (template?.tier===tier && template.quality===quality?template.stats:troopStats(tier,quality,archetype));
  requireRule(STATS.every(k=>Number.isFinite(stats[k]) && stats[k]>=0),'编制四维无效');
  return {name:obj.name || template?.name || key || archetype,templateId:template?.id,count,tier,archetype,quality,stats:{...stats},requestedId:obj.id};
}
// Bind only deployed heads. A protocol unit can span multiple real formations and a temporary remainder.
function roster(inputs,army) {
  if (!inputs) return (army?.units || []).filter(u=>u.count>0).map(u=>({...unitSpec(u),unitId:u.id}));
  const available=new Map(army?.units.map(u=>[u.id,u.count])), result=[];
  for(const input of inputs) {
    const spec=unitSpec(input);let left=spec.count;
    for(const u of army?.units || []) {
      if (u.tier!==spec.tier || !(spec.requestedId?u.id===spec.requestedId:
          u.name===spec.name || (spec.templateId && u.templateId===spec.templateId) || (spec.name===spec.archetype && u.archetype===spec.archetype))) continue;
      const n=Math.min(left,available.get(u.id));
      if(n) {result.push({...unitSpec(u),unitId:u.id,count:n});available.set(u.id,available.get(u.id)-n);left-=n;}
      if(!left) break;
    }
    if(left) result.push({...spec,count:left});
  }
  return result;
}
function side(name,units,heroes,baseMorale,tech={},defending=false) {
  const aura={},gold=[];
  for(const h of heroes) {
    if(h.id==='lord') continue;
    const card=HERO_GOLD_CARDS[h.id] || GENERIC_HERO_GOLD[h.class];
    if(!card?.effects) continue;
    gold.push({...card,id:'gold_'+h.id,heroId:h.id,name:card.cardName,archetype:h.class,isGold:true});
    for(const [key,value] of Object.entries(card.aura)) aura[key]=(aura[key] || 0)+value;
  }
  const unitPower=units.reduce((n,u)=>n+u.count*sumStats(u.stats),0);
  const heroPower=heroes.reduce((n,h)=>n+2*sumStats(h.stats),0);
  const maxHp=Math.max(200,Math.round((unitPower+heroPower)/25*factor((aura.defPct || 0)+(tech.armyDefBonusPct || 0)+(defending?tech.siegeDefBonusPct || 0:0))));
  const baseAtk=Math.max(30,Math.round(maxHp*.14*factor((aura.physPct || 0)+(tech.armyAtkBonusPct || 0))));
  const morale=clamp(Math.round((baseMorale ?? 80)+(aura.startMoraleBonus || 0)),40,120);
  return {name,units,heroes,gold,aura,unitPower,heroPower,baseAtk,maxHp,hp:maxHp,morale,maxMorale:Math.max(100,morale),
    frontline:100,shield:0,moraleDmg:(aura.moraleDmgPct || 0)+(tech.battleMoraleDmgPct || 0),
    moraleDef:(aura.moraleDefPct || 0)+(tech.battleMoraleDefPct || 0)};
}
function buildDeck(player,siege,lord,lordClass) {
  const counts=new Map();
  for(const u of player.units) counts.set(u.archetype,(counts.get(u.archetype)||0)+u.count);
  const tactics=[...counts].sort((a,b)=>b[1]-a[1]).map(([type])=>ARMY_CARDS.filter(c=>c.archetype===type));
  const deck=[...player.gold,...ARMY_CARDS.filter(c=>(lord && c.archetype==='领主') || (siege && c.archetype==='攻城器械'))];
  for(const i of [0,1]) for(const pair of tactics) if(deck.length<18) deck.push(pair[i]);
  // Undersized forces drill the same maneuvers. Never duplicate a hero, lord or siege card.
  const filler=tactics.flat();
  if(!filler.length) {
    const classes=new Set([...player.heroes.map(h=>h.class),...(lord?[lordClass]:[])]);
    filler.push(...ARMY_CARDS.filter(c=>classes.has(c.archetype)));
    if(!filler.length) filler.push(...ARMY_CARDS.filter(c=>c.archetype==='散兵'));
  }
  for(let i=0;deck.length<10;i++) deck.push(filler[i%filler.length]);
  return deck;
}
function hasEngines(value) {
  return value?.some(v=>typeof v==='string'?parts(v).some(entry=>{
    const [name,count]=entry.split(':');
    return !/^(?:0|无|none|-|否)$/i.test(name.trim()) && (count===undefined || Number(count)>0);
  }):v && (v.count===undefined || v.count>0));
}
// Legacy attack blocks describe capped siege effectiveness per engine. Apply it only to that side.
function legacySiegeFactor(fields) {
  if(fields.MODE?.[0]?.toUpperCase()!=='SIEGE_ATK') return 1;
  const engines=(fields.SIEGE_ENGINES || []).flatMap(parts);
  const bonus=engines.reduce((sum,spec)=>{
    const [,n,m]=spec.split(':');
    return sum+Math.max(0,Number(n)||0)*clamp(Number(m)||.03,0,.15);
  },0);
  return Math.min(clamp(Number(fields.SIEGE_CAP?.[0]) || .70,.35,.95),.35+bonus);
}
export function createArmyBattle(save,config={},rng) {
  const own=armyFields(config.armies?.PLAYER), foe=armyFields(config.armies?.ENEMY), headers=config.headers || {};
  const army=getArmy(save,config.armyId || save.armies.find(a=>[a.id,a.name].includes(own.NAME?.[0]) && a.ownerFactionId==='player')?.id);
  const tech=aggregateTechEffects(save), buildings=aggregateEmpireEffects(save);
  const mode=(config.mode || headers.MODE || '').toUpperCase()==='SIEGE'?'SIEGE':'FIELD';
  const defending=mode==='SIEGE' && (config.defender || headers.DEFENDER)==='PLAYER';
  const county=save.territories[config.countyId || army.location.countyId];
  const fortAdv=mode==='SIEGE'?aggregateCountyEffects(county).siegeDefAdv || 0:0;
  const ownIds=own.HERO || config.playerHeroes || army.heroIds.filter(id=>save.heroes[id]?.status==='active');
  const heroes=(inputs,isPlayer)=>[...new Map(inputs.map(v=>resolveHero(save,v,isPlayer)).map(h=>[h.id,h])).values()];
  const ownHeroes=heroes(ownIds,true);
  const commanders=ownHeroes.slice(0,R.maxHeroesPerSide+tech.duelHeroCapBonus);
  const namedLord=commanders.some(h=>h.id==='lord');
  const lord=own.HERO?namedLord:config.lordPresent ?? (namedLord || army.location.countyId===save.player.location.countyId);
  const enemy=config.enemy || {};
  const player=side(own.NAME?.[0] || army.name,roster(own.UNIT || config.playerUnits,army),
    commanders,army.morale,tech,defending);
  const enemySide=side(foe.NAME?.[0] || enemy.name || '边境军团',roster(foe.UNIT || enemy.units || ['轻步兵 | E | 80']),
    heroes(foe.HERO || enemy.heroes || [],false).slice(0,R.maxHeroesPerSide),enemy.morale);
  requireRule(player.units.length || player.heroes.length || lord,'己方没有参战编制或英雄');
  const advantage=Number(config.advantage ?? headers.ADVANTAGE ?? 0)+player.heroes.reduce((n,h)=>n+h.advBonus,0)+
    (defending?fortAdv:mode==='SIEGE' && county?.ownerFactionId!=='player'?-fortAdv:0);
  requireRule(Number.isFinite(advantage),'优势差无效');
  const engines=own.SIEGE_ENGINES || headers.SIEGE_ENGINES?.split(/[,|]/) || army.siegeEngines;
  const siege=hasEngines(engines) || (mode==='SIEGE' && tech.siegePowerBonus>0);
  const deck=buildDeck(player,siege,lord,save.player.heroClass);
  const enemyFaction=FACTION_NAME_MAP.get(foe.FACTION?.[0] || enemy.factionId) || enemySide.heroes.find(h=>h.factionId && h.factionId!=='player')?.factionId || 'wasteland';
  requireRule(enemyFaction!=='player','敌军不能使用玩家阵营');
  const s={id:encounterId('war',config.sourceKey),armyId:army.id,mode,advantage,player,enemy:enemySide,tech,deck,lord,
    playerSiegeFactor:legacySiegeFactor(own),enemySiegeFactor:legacySiegeFactor(foe),
    enemyFaction,
    evolveBase:(buildings.evolveBonusPct || 0)+tech.battleEvolveRateBonus+(lord?R.seedPressureBonusByTier[save.player.seedTier] || 0:0),
    drawPile:shuffled(deck,rng),hand:[],discard:[],played:[],round:0,mods:{},log:[],settled:false,outcome:null};
  startRound(s,rng);
  return s;
}
const addMorale=(side,n)=>side.morale=clamp(side.morale+n,0,side.maxMorale);
function draw(s,n,rng) {
  while(n-->0) {
    if(!s.drawPile.length) {s.drawPile=shuffled(s.discard,rng);s.discard=[];}
    if(!s.drawPile.length) break;
    s.hand.push(s.drawPile.pop());
  }
}
const intentTypes={assault:['强攻',1.25,9],cav_charge:['骑兵冲锋',1.65,10],morale_raid:['崩心袭扰',.65,20],fortify:['固守结盾',0,0]};
function startRound(s,rng) {
  s.round++;
  const a=s.player.aura;
  s.ap=R.baseApPerRound+(a.startApBonus || 0)+(s.round===1 && s.advantage>=3?1:0);
  for(const side of [s.player,s.enemy]) side.shield=s.round===1?Math.round(side.maxHp*(side.aura.startShieldPct || 0)/100):0;
  s.discard.push(...s.played,...s.hand);s.played=[];s.hand=[];
  draw(s,R.baseHandSize+(a.startHandBonus || 0)+s.tech.battleStartHandBonus,rng);
  const types=Object.keys(intentTypes).filter(k=>k!=='cav_charge' || s.enemy.units.some(u=>u.archetype.includes('骑')));
  s.intentType=shuffled(types,rng)[0];
  s.nextDebuff=0;s.pendingStratagems=R.stratagemRounds.includes(s.round)?shuffled(STRATAGEMS,rng).slice(0,3):[];
  forecast(s);
}
function advantageFactor(value) {return 1+Math.min(.45,Math.max(0,value)*.06);}
function moraleDamage(raw,from,to) {return Math.round(raw*factor(from.moraleDmg)*Math.max(0,1-to.moraleDef/100));}
function forecast(s) {
  const [name,physical,mental]=intentTypes[s.intentType], cavalry=s.intentType==='cav_charge';
  const pierces=s.player.frontline===0 && (cavalry || (s.intentType==='morale_raid' && s.enemy.units.some(u=>u.archetype==='散兵')));
  const mult=advantageFactor(-s.advantage)*s.enemySiegeFactor*Math.max(0,1-((s.mods.enemyAtkDebuffPct || 0)+s.nextDebuff)/100);
  s.intent={type:s.intentType,name,isCavalry:cavalry,pierces,phys:Math.round(s.enemy.baseAtk*physical*mult*(pierces?R.backlineBreakCritMult:1)),
    morale:moraleDamage(mental*mult,s.enemy,s.player)};
}
function hit(side,power,bypass=0,lineBonus=0) {
  const block=Math.min(side.shield,Math.round(power*(1-clamp(bypass,0,100)/100)));
  side.shield-=block;side.hp=Math.max(0,side.hp-power+block);
  side.frontline=Math.max(0,side.frontline-Math.round(100*(power-block)/side.maxHp)-lineBonus);
  return power-block;
}
function checkOutcome(s) {
  if(s.enemy.morale<=0) s.outcome='morale_victory';
  else if(s.enemy.hp<=0) s.outcome='annihilation_victory';
  else if(s.player.hp<=0 || s.player.morale<=0) s.outcome='defeat';
  return s.outcome;
}
function canCommand(s,requireChoice=true) {
  requireRule(!s.outcome && !s.duelPending,'当前无法下令');
  if(requireChoice) requireRule(!s.pendingStratagems.length,'请先选定战场奇策');
}
export function playArmyCard(s,index,rng) {
  canCommand(s);
  const c=s.hand[index];requireRule(Number.isInteger(index) && c && s.ap>=c.cost,'手牌或 AP 不足');
  const e=c.effects,p=s.player,t=s.enemy,m=s.mods;
  s.ap+= (e.apGain || 0)-c.cost;s.hand.splice(index,1);s.played.push(c);
  const ranged=['弓箭手','弓骑兵'].includes(c.archetype);
  const technique=(ranged?p.aura.rangedPct || 0:0)+(c.archetype==='重骑兵'?s.tech.heavyCavChargeBonus:0)+
    (s.intent.isCavalry && c.archetype==='长枪兵'?s.tech.pikeAntiCavBonus:0);
  const pierces=e.pierceBackline && t.frontline===0;
  const siege=c.archetype==='攻城器械' && s.mode==='SIEGE';
  const power=Math.round(p.baseAtk*(e.physMult || 0)*s.playerSiegeFactor*advantageFactor(s.advantage)*factor(technique+(m.playerPhysBuffPct || 0))*
    (1+(s.intent.isCavalry?e.antiCavBonus || 0:0))*(siege?factor(s.tech.siegePowerBonus)*(1+(e.siegeBonus || 0)):1)*(pierces?R.backlineBreakCritMult:1));
  const damage=hit(t,power,(e.ignoreShieldPct || 0)+(m.ignoreShieldAll || 0)+(ranged?s.tech.rangedPierceBonus:0),e.frontlineDmgBonus);
  const mental=moraleDamage(10*(e.moraleMult || 0)*factor(m.playerMoraleDmgBuffPct)*advantageFactor(s.advantage),p,t);
  addMorale(t,-mental);addMorale(p,e.selfMoraleRestore || 0);
  p.shield+=Math.round(p.baseAtk*(e.shieldMult || 0));p.frontline=Math.min(100,p.frontline+(e.frontlineRepair || 0));
  s.nextDebuff=Math.min(100,s.nextDebuff+(e.reduceEnemyNextAtkPct || 0));
  m.evolveBonusThisBattle=(m.evolveBonusThisBattle || 0)+(e.evolveBonusThisBattle || 0);
  draw(s,e.draw || 0,rng);forecast(s);checkOutcome(s);
  s.log.push(c.name+' · 杀伤 '+damage+' / 崩心 '+mental+(pierces?' · 穿透 ×1.5':''));
  return s;
}
export function chooseStratagem(s,id,rng) {
  canCommand(s,false);
  const card=s.pendingStratagems.find(c=>c.id===id);requireRule(card,'奇策不在本轮备选');
  const e=card.effects;
  for(const k of ['enemyAtkDebuffPct','playerPhysBuffPct','playerMoraleDmgBuffPct','ignoreShieldAll','casualtyCutPct','evolveBonusThisBattle'])
    if(e[k]) s.mods[k]=(s.mods[k] || 0)+e[k];
  s.enemy.hp=Math.max(0,s.enemy.hp-Math.round(s.enemy.maxHp*(e.instantEnemyHpPct || 0)/100));
  addMorale(s.enemy,-(e.enemyMoraleDrop || 0));addMorale(s.player,e.selfMoraleRestore || 0);
  s.enemy.frontline=Math.max(0,s.enemy.frontline-(e.enemyFrontlineDrop || 0));
  s.player.frontline=Math.min(100,s.player.frontline+(e.frontlineRepair || 0));
  s.player.shield+=Math.round(s.player.maxHp*(e.instantShieldPct || 0)/100);
  s.ap+=e.apGain || 0;draw(s,e.draw || 0,rng);s.pendingStratagems=[];forecast(s);checkOutcome(s);s.log.push('奇策 · '+card.name);return s;
}
export function endArmyTurn(s,rng) {
  canCommand(s);
  addMorale(s.enemy,-(s.player.aura.endTurnEnemyMoraleBurn || 0));
  if(checkOutcome(s)) return s;
  forecast(s);
  const i=s.intent, damage=hit(s.player,i.phys);addMorale(s.player,-i.morale-(s.enemy.aura.endTurnEnemyMoraleBurn || 0));
  s.log.push('R'+s.round+' '+i.name+' · 我方损失军力 '+damage+' / 崩心 '+i.morale);
  if(!checkOutcome(s)) {
    if(s.round>=R.maxArmyRounds) s.outcome=score(s.player)>score(s.enemy)?'narrow_victory':'defeat';
    else {
      startRound(s,rng);
      if(i.type==='fortify') s.enemy.shield=Math.round(s.enemy.baseAtk*1.4);
    }
  }
  return s;
}
export function autoResolveArmyBattle(s,rng) {
  while(!s.outcome) {
    canCommand(s,false);
    if(s.pendingStratagems.length) chooseStratagem(s,s.pendingStratagems[0].id,rng);
    if(s.outcome) break;
    const value=c=>{const e=c.effects;return (c.isGold?5:0)+((e.physMult || 0)+(e.moraleMult || 0)+
      (s.intent.phys>s.player.shield?(e.shieldMult || 0):0)+(e.apGain || 0))/(c.cost || .5);};
    const options=s.hand.filter(c=>c.cost<=s.ap).sort((a,b)=>value(b)-value(a));
    if(options.length) playArmyCard(s,s.hand.indexOf(options[0]),rng);
    else endArmyTurn(s,rng);
  }
  return s;
}
export function retreatArmyBattle(s) {canCommand(s,false);s.outcome='retreat';return s;}
export function applyMidBattleDuelOutcome(s,outcome) {
  requireRule(!s.duelResolved && !s.outcome && ['morale_capture','ko_victory','points_victory','defeat'].includes(outcome),'叫阵结果无效或已结算');
  if(outcome==='defeat') addMorale(s.player,-20);
  else {addMorale(s.enemy,-28);addMorale(s.player,15);}
  s.duelPending=false;s.duelResolved=true;checkOutcome(s);s.log.push(outcome==='defeat'?'阵前失利 · 我方士气 −20':'叫阵得胜 · 敌方士气 −28，我方 +15');return s;
}

export const armyOutcomes={morale_victory:'崩心大捷',annihilation_victory:'歼灭胜利',narrow_victory:'险胜',defeat:'败北',retreat:'鸣金撤退'};
function casualty(u,count) {
  return {unitName:u.name,archetype:u.archetype,tier:u.tier,quality:u.quality,count};
}
function evolve(army,u,survivors,s,roll) {
  if(!survivors || u.archetype==='征召兵' || u.isVassalLevy || !tiers.includes(u.tier) || u.tier==='S') return;
  // A partial detachment earns its own experience. The garrison keeps its tier and training.
  if(survivors<u.count) {
    const detachment={...structuredClone(u),id:uid(),count:survivors};
    u.count-=survivors;army.units.push(detachment);u=detachment;
  }
  const battles=(u.battlesSinceEvolve || 0)+1;
  const pity=Math.max(0,battles-R.evolutionPityStartBattle+1)*R.evolutionPityPerBattlePct;
  const chance=Math.min(R.evolutionMaxChancePct,R.evolutionBaseChancePct[u.tier]+pity+s.evolveBase+
    (s.mods.evolveBonusThisBattle || 0)+(s.outcome==='morale_victory'?3:0));
  if(roll()>chance) {u.battlesSinceEvolve=battles;return;}
  const next=tiers[tiers.indexOf(u.tier)+1], target=TROOPS_BY_ID.get(TROOPS_BY_ID.get(u.templateId)?.upgradesTo?.[0]);
  const before=u.name;
  if(target?.tier===next) Object.assign(u,{templateId:target.id,name:target.name,archetype:target.archetype,
    bodyType:target.bodyType,quality:target.quality,stats:{...target.stats}});
  else Object.assign(u,{templateId:null,name:u.name+'·'+troopFormula.evolutionNamingRules.offlineSuffixByTier[next][0],
    stats:troopStats(next,u.quality,u.archetype)});
  Object.assign(u,{tier:next,isBattleEvolved:true,battlesSinceEvolve:0,seasonsIdleWithoutSeed:0});
  delete u.training;
  return before+'→'+u.name+'('+next+')';
}
export function settleArmyBattle(save,s,{forcedD100}={}) {
  assertUnsettled(save,s);
  requireRule(Object.hasOwn(armyOutcomes,s.outcome),'未知会战结果');
  requireRule(forcedD100===undefined || Number.isInteger(forcedD100) && forcedD100>=1 && forcedD100<=100,'d100 范围错误');
  const roll=()=>forcedD100 ?? rollD100(),army=getArmy(save,s.armyId);
  const collapse=s.outcome==='morale_victory',win=s.outcome.endsWith('_victory'),a=s.player.aura;
  let rate=clamp(1-s.player.hp/s.player.maxHp,.02,.85);
  if(collapse) rate*=1-R.moraleVictoryCasualtyCutPct/100;
  rate*=1-Math.min(65,(a.casualtyCutPct || 0)+(s.mods.casualtyCutPct || 0))/100;
  if(s.outcome==='retreat') rate+=R.retreatExtraCasualtyPct/100;
  const deployments=new Map(),allyLost=[],enemyLost=[],evolutions=[];
  let tempLoss=0;
  for(const u of s.player.units) {
    if(u.unitId) deployments.set(u.unitId,(deployments.get(u.unitId) || 0)+u.count);
    else tempLoss+=Math.round(u.count*rate);
  }
  const plans=[];
  for(const [id,n] of deployments) {
    const u=army.units.find(v=>v.id===id);if(!u) continue;
    const deployed=Math.min(n,u.count),lost=Math.round(deployed*rate);
    allyLost.push(casualty(u,lost));plans.push({u,lost,survivors:deployed-lost});
  }
  const enemyRate=collapse?1:clamp(1-s.enemy.hp/s.enemy.maxHp,0,1);
  for(const u of s.enemy.units) enemyLost.push({...casualty(u,Math.round(u.count*enemyRate)),originFactionId:s.enemyFaction});
  const captured=win?s.enemy.heroes.filter(h=>eligibleVip(save,h) && roll()<=(collapse?65:35)):[];
  const enemyIntactPct=collapse || a.intactCaptureBonusPct?Math.min(60,R.moraleVictoryIntactCapturePct+(a.intactCaptureBonusPct || 0)):30;
  const totals=ingestBattleCasualties(save,{allyLost,enemyLost:win?enemyLost:[],capturedHeroIds:captured.map(h=>h.id),enemyIntactPct});
  for(const {u,lost,survivors} of plans) {
    u.count-=lost;
    const change=evolve(army,u,survivors,s,roll);
    if(change) evolutions.push(change);
  }
  army.units=army.units.filter(u=>u.count>0);
  const sum=rows=>rows.reduce((n,u)=>n+u.count,0);
  s.result={allyLost,enemyLost,tempLoss,totals,captured:captured.map(h=>h.name),evolutions};
  const names=(list,max)=>(list.join('、') || '无').slice(0,max);
  const report='【战役呈报】'+armyOutcomes[s.outcome]+'。我损 '+(sum(allyLost)+tempLoss)+(tempLoss?'（含临时编制 '+tempLoss+'）':'')+
    '，敌损 '+sum(enemyLost)+'。伤员 '+totals.allyIntact+'、重伤 '+totals.allyBroken+'；完好俘虏 '+totals.enemyIntact+
    '、崩溃俘虏 '+totals.enemyBroken+'。活捉：'+names(s.result.captured,55)+'。进化：'+names(evolutions,110)+'。';
  return recordResult(save,s,'war',armyOutcomes[s.outcome],report.slice(0,300));
}
