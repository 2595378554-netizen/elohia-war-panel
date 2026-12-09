import { DUEL_DECKS } from '../core/static_data.js';
import { requireRule, clamp } from '../core/model.js';
import { ingestBattleCasualties } from '../core/captives_engine.js';
import { syncCampaign } from '../core/government.js';
import { resolveHero, shuffled, duelRules as rules, score, encounterId, eligibleVip, assertUnsettled, recordResult } from './combatants.js';

function fighter(hero) {
  const {atk,def,spd}=hero.stats, maxHp=Math.max(120,Math.round((def*.65+atk*.35)/3));
  return {...hero,maxHp,hp:maxHp,baseAtk:Math.max(22,Math.round((atk*.75+spd*.25)/14)),
    morale:100,maxMorale:100,ae:20,guard:null,nextDmgBuffPct:0,deck:DUEL_DECKS[hero.bodyType]};
}
export function createDuel(save,config={},rng) {
  const player=fighter(resolveHero(save,config.我方 || config.playerHero || '领主',true));
  const enemy=fighter(resolveHero(save,config.敌方 || config.enemyHero || '边境旗手',false));
  requireRule(player.id!==enemy.id,'请选两位不同的参战者');
  const s={id:encounterId('duel',config.sourceKey),player,enemy,round:0,log:[],settled:false,outcome:null,
    scene:config.场景 || config.scene || '阵前',stakes:config.赌注 || config.stakes || '',practice:config.practice===true,
    parentId:config.parentId || null};
  startRound(s,rng);return s;
}
function showUltimate(s) {
  const ult=s.player.deck.find(c=>c.type==='ultimate');
  if(s.player.ae>=ult.aeCost && !s.hand.some(c=>c.id===ult.id)) s.hand.push(ult);
}
function startRound(s,rng) {
  s.round++;s.ap=rules.baseApPerRound;s.player.guard=null;
  s.hand=shuffled(s.player.deck.filter(c=>c.type!=='ultimate'),rng).slice(0,rules.handSize);
  showUltimate(s);
  s.intent=shuffled(s.enemy.deck.filter(c=>c.aeCost<=s.enemy.ae),rng)[0];
  s.enemy.guard=s.intent.type==='guard'?s.intent:null;
}
function outcome(s) {
  if(s.enemy.morale<=0) s.outcome='morale_capture';
  else if(s.enemy.hp<=0) s.outcome='ko_victory';
  else if(s.player.hp<=0 || s.player.morale<=0) s.outcome='defeat';
  return s.outcome;
}
function move(s,actor,target,card) {
  const e=card.effects;
  actor.ae=clamp(actor.ae-card.aeCost+card.aeGain,0,rules.maxAeEnergy);
  actor.morale=Math.min(actor.maxMorale,actor.morale+(e.moraleRestore || 0));
  let damage=0,counter=0,mental=e.moraleDmg || 0,detail='';
  if(card.type==='guard') actor.guard=card;
  if(card.type==='charge') actor.nextDmgBuffPct=e.nextDmgBuffPct;
  if(e.hpMult) {
    let power=actor.baseAtk*e.hpMult*(1+actor.nextDmgBuffPct/100);
    actor.nextDmgBuffPct=0;
    if(target.guard && card.type==='break') {
      power*=rules.breakVsGuardMult;mental+=15;detail=' · 破防 ×1.8';
    } else if(target.guard && ['strike','ultimate'].includes(card.type)) {
      power*=1-target.guard.effects.blockPct/100;
      counter=Math.round(target.baseAtk*target.guard.effects.counterMult);detail=' · 反击 '+counter;
    }
    damage=Math.round(power);
    target.hp=Math.max(0,target.hp-damage);actor.hp=Math.max(0,actor.hp-counter);
  }
  target.morale=Math.max(0,target.morale-mental);
  s.log.push(actor.name+' · '+card.name+'　体力 −'+damage+' / 精神 −'+mental+detail);
  outcome(s);
}
export function playDuelCard(s,id) {
  const index=s.hand.findIndex(c=>c.id===id), card=s.hand[index];
  requireRule(!s.outcome && card && s.ap>=card.cost && s.player.ae>=card.aeCost,'招式不可用或 AP / AE 不足');
  s.ap-=card.cost;s.hand.splice(index,1);move(s,s.player,s.enemy,card);
  if(!s.outcome) showUltimate(s);
  return s;
}
export function endDuelTurn(s,rng) {
  requireRule(!s.outcome,'斗将已经结束');
  move(s,s.enemy,s.player,s.intent);
  if(!s.outcome) {
    if(s.round>=rules.maxRounds) s.outcome=score(s.player)>score(s.enemy)?'points_victory':'defeat';
    else startRound(s,rng);
  }
  return s;
}
export function autoResolveDuel(s,rng) {
  while(!s.outcome) {
    const value=c=>c.type==='break' && s.enemy.guard?5:c.type==='ultimate'?4:
      c.type==='guard' && s.intent.effects.hpMult && s.intent.type!=='break'?2.5:(c.effects.hpMult || 0)+(c.effects.moraleDmg || 0)/20;
    const cards=s.hand.filter(c=>c.cost<=s.ap && c.aeCost<=s.player.ae).sort((a,b)=>value(b)-value(a));
    if(cards.length) playDuelCard(s,cards[0].id);
    else endDuelTurn(s,rng);
  }
  return s;
}
export const duelOutcomes={morale_capture:'当阵失神跪伏',ko_victory:'力克敌将',points_victory:'点数险胜',defeat:'斗将落败'};
export function settleDuel(save,s) {
  assertUnsettled(save,s);
  requireRule(Object.hasOwn(duelOutcomes,s.outcome),'未知斗将结果');
  let after='双方归阵';
  if(s.practice) after='切磋点到为止';
  else if(s.outcome==='morale_capture' && eligibleVip(save,s.enemy)) {
    ingestBattleCasualties(save,{capturedHeroIds:[s.enemy.id]});after='敌将已押入贵宾俘虏营';
  } else if(s.outcome==='defeat' && s.player.hp<=s.player.maxHp*.2 && save.meta.difficulty!=='story') {
    const hero=save.heroes[s.player.id];
    if(hero?.factionId==='player' && hero.status==='active') {
      hero.status='wounded';hero.recoverSeasonsLeft=1;
      for(const army of save.armies) army.heroIds=army.heroIds.filter(id=>id!==hero.id);
      syncCampaign(save);after='我方重伤，休养一季';
    }
  }
  const report='【斗将呈报】'+s.scene.slice(0,30)+'，'+s.player.name.slice(0,36)+' 对 '+s.enemy.name.slice(0,36)+
    '。第 '+s.round+' 回合，'+duelOutcomes[s.outcome]+'。'+after+'。'+(s.stakes?'赌注：'+s.stakes.slice(0,45)+'。':'');
  return recordResult(save,s,'duel',duelOutcomes[s.outcome],report.slice(0,220));
}
