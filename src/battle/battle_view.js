import { box,el,btn,row,rowB,section,note,lockCard } from '../ui/dom.js';
import { renderHeroPortrait } from '../ui/portraits.js';
import { createArmyBattle,playArmyCard,endArmyTurn,chooseStratagem,retreatArmyBattle,autoResolveArmyBattle,
  applyMidBattleDuelOutcome,settleArmyBattle,armyOutcomes } from './army_battle_engine.js';
import { createDuel,playDuelCard,endDuelTurn,settleDuel,autoResolveDuel,duelOutcomes } from './duel_engine.js';

const typeNames={strike:'攻',guard:'防',break:'破',charge:'蓄',ultimate:'必杀'};
const labels={battle:armyOutcomes,duel:duelOutcomes};
const kindOf=key=>key==='battle'?'war':'duel';
function archived(save,id,key) {
  const entry=save.chronicle.find(e=>e.id===id);
  return entry && {id,settled:true,outcome:Object.keys(labels[key]).find(k=>labels[key][k]===entry.title),reportText:entry.summary};
}
export async function enterEncounter(save,ctx,key,config={},mode='play') {
  try {
    const id=config.sourceKey && kindOf(key)+':'+config.sourceKey, current=ctx.state[key];
    if(!save.meta.initialized) throw Error('请先完成开局');
    if(current && !current.settled && current.id!==id) {ctx.openTab(key);throw Error('请先结束当前战局');}
    if(key==='duel' && current?.parentId===ctx.state.battle?.id && ctx.state.battle?.duelPending && current?.id!==id) throw Error('请先携叫阵结果返回沙盘');
    const s=current && current.id===id?current:(id && archived(save,id,key)) ||
      (key==='battle'?createArmyBattle(save,config):createDuel(save,config));
    ctx.state[key]=s;
    if(config.parentId) s.parentId=config.parentId;
    ctx.openTab(key);
    if(mode==='auto' && !s.settled) await action(ctx,key,key==='battle'?autoResolveArmyBattle:autoResolveDuel);
  } catch(error){ctx.notify(error.message);}
}
async function action(ctx,key,fn) {
  const s=ctx.state[key];
  if(!s || s.busy || s.settled) return;
  try {
    if(!s.outcome) fn(s);
    if(s.outcome) {
      s.busy=true;ctx.update();
      const draft=structuredClone(s);
      const result=await ctx.act(save=>{
        if(ctx.state[key]!==s) throw Error('战局已随聊天回溯，请从当前正文重新进入');
        return (key==='battle'?settleArmyBattle:settleDuel)(save,draft);
      });
      if(result && ctx.state[key]===s) Object.assign(s,result);
    }
  } catch(error){ctx.notify(error.message);}
  finally {s.busy=false;ctx.update();}
}
const combatButton=(label,fn,primary=false)=>btn(label,fn,primary?{class:'primary'}:{});
function meter(name,value,max,kind) {
  return el('div',{class:'combat-meter'},row(el('span',{},name),el('b',{},Math.round(value)+' / '+max)),
    el('progress',{class:kind,value,max,'aria-label':name}));
}
function handCard(name,badge,desc,handler,disabled=false,gold=false) {
  return el('button',{type:'button',class:'battle-card'+(gold?' gold':''),onclick:handler,disabled},
    el('small',{},badge),el('strong',{},name),el('span',{},desc));
}
function logs(s) {
  return el('details',{class:'combat-log',open:true},el('summary',{},'交锋记录'),el('ol',{},s.log.slice(-6).reverse().map(l=>el('li',{},l))));
}
function report(ctx,key,s) {
  const result=el('div',{class:'after-action'},el('h4',{},labels[key][s.outcome] || '结算战果'));
  if(!s.settled) {
    result.append(s.busy?note('正在归档…'):btn('重新结算',()=>action(ctx,key,()=>{})));return result;
  }
  result.append(el('p',{},s.reportText));
  if(s.result?.captured.length) result.append(note('贵宾俘虏　'+s.result.captured.join('、')));
  if(s.result?.evolutions.length) result.append(el('ul',{},s.result.evolutions.map(name=>el('li',{},name))));
  const actions=row(btn('复制呈报',async()=>{
    try {await navigator.clipboard.writeText(s.reportText);ctx.notify('呈报已复制');}
    catch {const area=el('textarea',{readOnly:true,value:s.reportText,'aria-label':'手动复制呈报'});result.append(area);area.select();}
  }),btn('发给主线 AI',async event=>{
    const b=event.currentTarget;b.disabled=true;
    try {await ctx.sendReport(s.reportText);ctx.notify('呈报已回传主线');}
    catch(error){ctx.notify(error.message);}finally{b.disabled=false;}
  }));
  if(s.parentId && ctx.state.battle?.id===s.parentId && ctx.state.battle.duelPending) {
    actions.append(combatButton('携战果返回沙盘',async()=>{
      await action(ctx,'battle',b=>applyMidBattleDuelOutcome(b,s.outcome));ctx.openTab('battle');
    },true));
  } else actions.append(btn('归档并返回军务',()=>{delete ctx.state[key];ctx.openTab('armies');}));
  result.append(actions);return result;
}
function historyCards(save,type) {
  const rows=save.chronicle.filter(e=>e.type===type).slice(-5).reverse();
  if(!rows.length) return null;
  return section(type==='war'?'过往会战纪要':'过往斗将纪要',
    ...rows.map(e=>box(rowB(el('h4',{},e.title),el('small',{},'千后 '+e.year+'年·'+'春夏秋冬'[e.season-1])),note(e.summary))));
}
function standbyView(save,key) {
  const isWar=key==='battle';
  return el('div',{},
    section(isWar?'崩心沙盘':'阵前斗将',lockCard(
      isWar?'崩心沙盘 · 待命':'阵前斗将 · 待命',
      isWar?'军团会战须在主线剧情中真实触发交战，待正文生成战报卡后点击进入沙盘指挥。':'单挑决斗须在主线剧情触发决斗，或于军团会战中发起「阵前叫阵」进入。',
      isWar?'主线剧情触发 <BATTLE_DATA> 战报卡':'主线触发 <DUEL_DATA> 或会战阵前叫阵')),
    historyCards(save,kindOf(key)));
}
function forceSide(p) {
  return el('div',{class:'combat-side'},el('h4',{},p.name),meter('军力',p.hp,p.maxHp,'hp'),meter('精神防线',p.morale,p.maxMorale,'morale'),
    meter('前排阵线',p.frontline,100,'line'),note('护盾 '+p.shield+'　·　参战 '+p.units.reduce((n,u)=>n+u.count,0)+' 人'),
    p.heroes.map(h=>{const c=p.gold.find(c=>c.heroId===h.id);return row(renderHeroPortrait(h,{size:'sm'}),el('span',{},h.name,
      el('small',{},c?.auraName || c?.cardName || '')));}));
}
function issueChallenge(save,ctx,s) {
  const player=s.player.heroes.find(h=>h.id!=='lord' && h.grade!=='NONE') || (s.lord?s.player.heroes.find(h=>h.id==='lord') || '领主':null);
  if(!player) return ctx.notify('无可应战的随军英雄');
  const enemy=s.enemy.heroes.find(h=>h.grade!=='NONE') || '敌方旗手';
  s.duelPending=true;
  return enterEncounter(save,ctx,'duel',{playerHero:player,enemyHero:enemy,parentId:s.id,sourceKey:'mid:'+s.id,scene:'军团阵前叫阵'})
    .finally(()=>{if(ctx.state.duel?.parentId!==s.id) {s.duelPending=false;ctx.update();}});
}
export function battlePage(save,ctx) {
  const s=ctx.state.battle;
  if(!s) return standbyView(save,'battle');
  if(s.outcome) return section('战役呈报',report(ctx,'battle',s),s.log?logs(s):null);
  const act=fn=>action(ctx,'battle',fn);
  const status=row(el('b',{},'R'+s.round+' / 6'),el('span',{class:'badge'},s.mode==='SIEGE'?'SIEGE · 攻城战':'FIELD · 野战'),
    el('span',{class:'badge'},'优势 '+(s.advantage>=0?'+':'')+s.advantage));
  const toolbar=row(btn(s.duelPending?'返回阵前叫阵':'阵前叫阵',()=>s.duelPending?ctx.openTab('duel'):issueChallenge(save,ctx,s),
    {disabled:s.duelResolved || (!s.lord && !s.player.heroes.some(h=>h.grade!=='NONE'))}),
    btn('一键自动速算',()=>act(autoResolveArmyBattle),{disabled:s.duelPending}),btn('鸣金撤退',()=>act(retreatArmyBattle),{disabled:s.duelPending}));
  const intent=el('aside',{class:'enemy-intent'},el('strong',{},'敌意图 · '+s.intent.name),
    el('span',{},'预计物理 '+s.intent.phys+'　崩心 '+s.intent.morale+(s.intent.isCavalry?'　骑兵冲击':'')+(s.intent.pierces?'　穿透 ×1.5':'')+
      (s.intent.type==='fortify'?'　下轮获得护盾':'')));
  const strat=s.pendingStratagems.length?el('div',{class:'strat-backdrop'},el('section',{class:'strat-sheet',role:'dialog','aria-modal':true,'aria-label':'战场奇策三选一'},
    el('h4',{},'战场奇策 · 三选一'),el('div',{class:'combat-hand'},s.pendingStratagems.map(c=>
      handCard(c.name,'奇策',c.desc,()=>act(b=>chooseStratagem(b,c.id)),s.duelPending,true))),
    row(btn('一键自动速算',()=>act(autoResolveArmyBattle)),btn('鸣金撤退',()=>act(retreatArmyBattle))))):null;
  if(strat) {
    const buttons=[...strat.querySelectorAll('button')];
    queueMicrotask(()=>{if(strat.isConnected) buttons[0].focus({preventScroll:true});});
    strat.onkeydown=event=>{
      if(event.key!=='Tab') return;
      const next=event.shiftKey?-1:1,i=buttons.indexOf(event.target)+next;
      if(i<0 || i===buttons.length) {event.preventDefault();buttons.at(i<0?-1:0).focus();}
    };
  }
  const hand=s.hand.map((c,i)=>handCard(c.name,(c.isGold?'王牌':'战术')+' · '+c.cost+' AP',c.desc,()=>act(b=>playArmyCard(b,i)),
    c.cost>s.ap || s.duelPending || !!strat,c.isGold));
  return section('崩心沙盘',status,toolbar,el('div',{class:'combat-pair'},forceSide(s.player),forceSide(s.enemy)),intent,
    el('h4',{},'手牌　◆ '+s.ap+' AP'),el('div',{class:'combat-hand'},hand),btn('结束回合',()=>act(endArmyTurn),{disabled:s.duelPending || !!strat}),logs(s),strat);
}
function duelSide(p) {
  return el('div',{class:'combat-side duelist'},renderHeroPortrait(p),el('h4',{},p.name),note(p.bodyType+' · '+p.class+' · '+p.grade),
    meter('体力',p.hp,p.maxHp,'hp'),meter('精神防线',p.morale,p.maxMorale,'morale'),meter('AE 能量',p.ae,100,'energy'));
}
export function duelPage(save,ctx) {
  const s=ctx.state.duel;
  if(!s) return standbyView(save,'duel');
  if(s.outcome) return section('斗将呈报',report(ctx,'duel',s),s.log?logs(s):null);
  const act=fn=>action(ctx,'duel',fn);
  return section('阵前斗将',row(el('b',{},s.scene+'　R'+s.round+' / 6'),s.stakes?note('赌注 · '+s.stakes):null,btn('自动速算',()=>act(autoResolveDuel))),
    el('div',{class:'combat-pair'},duelSide(s.player),duelSide(s.enemy)),
    el('aside',{class:'enemy-intent'},el('strong',{},'敌将意图 · '+typeNames[s.intent.type]),el('span',{},s.intent.name+'　'+s.intent.desc)),
    el('h4',{},'招式　◆ '+s.ap+' AP'),el('div',{class:'combat-hand'},s.hand.map(c=>handCard(c.name,
      typeNames[c.type]+' · '+c.cost+' AP'+(c.aeCost?' · '+c.aeCost+' AE':''),c.desc,()=>act(d=>playDuelCard(d,c.id)),s.ap<c.cost,c.type==='ultimate'))),
    btn('结束回合',()=>act(endDuelTurn)),logs(s));
}
