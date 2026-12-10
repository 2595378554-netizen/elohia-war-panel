import * as C from '../core/captives_engine.js';
import * as D from '../core/diplomacy_engine.js';
import { executeHolyPact,getHolyPactStatus } from '../core/holy_pact_engine.js';
import { EQUIPMENT_SLOTS,equipItem,unequipItem,getHeroEffectiveStats,itemBonuses } from '../core/armory_engine.js';
import { COUNTIES_BY_ID,FACTIONS_BY_ID } from '../core/static_data.js';
import { direct,playerArmies } from '../core/model.js';
import { badge,box,btn,check,el,field,getUnlocks,input,lockCard,meterBar,note,row,rowB,section,select,statsPills } from './dom.js';
import { renderHeroPortrait } from './portraits.js';

const owned=s=>Object.values(s.heroes).filter(h=>h.factionId==='player');
const choices=list=>list.map(x=>[x.id,x.name]);
const num=(value,min=1)=>input(value,{type:'number',min,step:1});
const stanceNames={ally:'同盟',war:'交战',vassal:'臣属',neutral:'中立',hostile:'敌对'};
function action(label,run,disabled=false,primary=false) {
  return btn(label,async e=>{
    const button=e.currentTarget;button.disabled=true;
    try {await run();} finally {button.disabled=disabled;}
  },{disabled,class:primary?'primary sm':'sm'});
}
function prisonerCard(s,ctx,group,kind,army) {
  const broken=kind==='enemy_broken';
  const amount=num(1);amount.max=broken?s.captives.enemyBroken:group.count;
  const match=g=>['unitName','archetype','tier','quality','originFactionId'].every(k=>g[k]===group[k]);
  const index=d=>broken?null:d.captives.enemyIntact.findIndex(match);
  const disabled=Number(amount.max)===0;
  return box(
    rowB(el('h4',{},broken?'崩溃战俘':group.unitName),badge(amount.max+' 人',amount.max?'':'warn')),
    note((broken?'F 级':group.tier+' 级 · '+group.quality+' · '+(FACTIONS_BY_ID.get(group.originFactionId)?.name || '来源未详'))+
      ' · 赎金 '+C.RANSOM_BY_TIER[broken?'F':group.tier]+'/人'),
    row(field('处置人数',amount),action('驯化收编',async()=>{
      const result=await ctx.act(d=>C.convertCaptives(d,{source:kind,index:index(d),count:Number(amount.value),targetArmyId:army.value}));
      if (result) ctx.notify('已入列 '+result.enlisted+' 人，余下 '+result.remaining+' 人转入崩溃战俘池。');
    },disabled,true),action('索赎',async()=>{
      const result=await ctx.act(d=>C.ransomCaptives(d,{kind,indexOrHeroId:index(d),count:Number(amount.value)}));
      if (result) ctx.notify('赎金入库 '+result.gold+' 辉银。');
    },disabled)));
}
export function captivesPage(s,ctx) {
  const u=getUnlocks(s);
  if (!u.captives) {
    return section('伤俘与疗养',lockCard('精元疗养院与俘虏营 · 未解锁',
      '当前尚无直辖领地修建疗养院与劳役营，军中也无在押战俘或伤员。',
      '拥有至少 1 座整郡直辖领地，或在战后俘获敌军'));
  }
  const c=s.captives, q=C.recoveryQuota(s);
  const pool=select([['ally_broken','己方崩溃伤员 · '+c.woundedAlliesBroken+' 人'],['enemy_broken','敌方崩溃战俘 · '+c.enemyBroken+' 人']],c.woundedAlliesBroken?'ally_broken':'enemy_broken');
  let boosted=false;
  const boost=check('玩家亲身滋养 · 每季一次',false,v=>boosted=v);
  boost.querySelector('input').disabled=s.time.seasonSeedBoostUsed;
  const labor=num(1), army=select(choices(playerArmies(s)));
  const vip=c.vipHeroes.map(v=>{
    const h=s.heroes[v.heroId];
    return box(
      el('div',{class:'seat-head'},renderHeroPortrait(h,{size:'sm'}),
        el('div',{class:'seat-meta'},
          rowB(el('h4',{},h.name),badge(h.grade,'royal')),
          note('休养余 '+v.recoverSeasonsLeft+' 季 · 赎金 '+v.ransomValue+' 辉银'))),
      note('劝降进度 '+v.persuadeProgress+' / 100'),
      meterBar(v.persuadeProgress,100,'purple'),
      row(action('劝降',async()=>{
        const r=await ctx.act(d=>C.persuadeVipHero(d,h.id));
        if (r) ctx.dice('劝降 · '+h.name,r.check,r.joined?'英雄已归顺':'当前劝降进度 '+r.progress+'/100');
      },false,true),action('收取贵宾赎金',async()=>{
        const r=await ctx.act(d=>C.ransomCaptives(d,{kind:'vip',indexOrHeroId:h.id}));
        if (r) ctx.notify(h.name+' 已获释，赎金 '+r.gold+' 辉银入库。');
      })));
  });
  return el('div',{},
    u.hasDirectCounty?section('精元疗养院',box(
      rowB(note('本季已康复 '+q.used+' / '+q.capacity+' 人'),badge(s.time.seasonSeedBoostUsed?'已精元加速':'可亲身滋养',s.time.seasonSeedBoostUsed?'ok':'')),
      meterBar(q.used,Math.max(1,q.capacity),'green'),
      row(field('疗养来源',pool),boost,action('执行疗养',async()=>{
        const r=await ctx.act(d=>C.runSanatoriumRecovery(d,{pool:pool.value,usePlayerSeed:boosted}));
        if (r) ctx.notify('本次康复 '+r.count+' 人。');
      },false,true)),
      ...c.woundedAllies.map(g=>note(g.unitName+' · '+g.count+' 名完好伤员，'+g.seasonsLeft+' 季后归队')),
      ...owned(s).filter(h=>h.status==='wounded').map(h=>note(h.name+' · 重伤休养余 '+h.recoverSeasonsLeft+' 季')))):
      section('精元疗养院与劳役营',lockCard('领地疗养与劳役设施 · 未解锁','无直辖领地暂无法启用疗养院与劳役营；下方可继续处理战地俘虏与贵宾。','拥有至少 1 座整郡直辖领地')),
    u.hasDirectCounty?section('劳役营',box(
      rowB(note('在营 '+c.laborAssigned+' 人'),badge('建筑折扣 '+C.laborDiscountPct(s)+'%','ok')),
      row(field('调配人数',labor),...[[1,'编入'],[-1,'释放']].map(([sign,label])=>action(label,()=>ctx.act(d=>{
        const count=Number(labor.value);if (!Number.isSafeInteger(count) || count<=0) throw Error('请输入正整数人数');
        return C.assignLaborCamp(d,count*sign);
      })))))):null,
    section('在押贵宾',...(vip.length?[el('div',{class:'grid'},vip)]:[note('当前没有在押贵宾。')])),
    section('战俘处置',field('收编目标军团',army),el('div',{class:'grid'},prisonerCard(s,ctx,null,'enemy_broken',army),
      ...c.enemyIntact.map(g=>prisonerCard(s,ctx,g,'enemy_intact',army)))));
}
export function holyPactPage(s,ctx) {
  if (!getUnlocks(s).holyPact) {
    return section('圣契破阶台',lockCard('圣契破阶台 · 待开启',
      '孤身游历期间尚无可缔结圣契的麾下英雄。招揽首位麾下英雄后，可在此查阅破阶冷却与《命定之种》晋升仪式。',
      '招揽至少 1 位麾下英雄'));
  }
  const cards=owned(s).map(h=>{
    const status=getHolyPactStatus(s,h.id),p=h.holyPact;
    const desc=status.reason || (status.rule.guaranteed?'确定晋升':'裸骰 d20 ≥ '+status.rule.dc);
    const card=box(
      el('div',{class:'seat-head'},renderHeroPortrait(h,{size:'sm'}),
        el('div',{class:'seat-meta'},
          rowB(el('h4',{},h.name),badge(h.grade+(status.nextGrade?' → '+status.nextGrade:''),status.eligible?'ok':'')),
          note(desc+' · 已缔结 '+p.pactCount+' 次'))),
      statsPills(h.stats),
      p.awakenedPassives.length?el('div',{class:'bonus-tags'},p.awakenedPassives.map(x=>badge(x,'royal'))):null,
      action('缔结圣契',async()=>{
        const r=await ctx.act(d=>executeHolyPact(d,h.id));if (!r) return;
        const info=(r.passed?h.name+' 升至 '+r.nextGrade+' 级':'本次未破阶')+(r.awakened?' · '+r.awakened:'');
        if (r.check) ctx.dice('圣契破阶 · '+h.name,r.check,info);else ctx.notify(info);
      },!status.eligible,status.eligible));
    if(h.id===ctx.state.target){card.dataset.focus='1';card.tabIndex=-1;card.classList.add('selected');}
    return card;
  });
  return section('圣契破阶台',cards.length?el('div',{class:'grid'},cards):note('招揽英雄后可在此查阅圣契资格。'));
}
const bonusNames={atkPct:'攻',defPct:'防',spdPct:'速',covPct:'掩',advBonus:'优势'};
function bonusText(b) {
  return Object.entries(b).filter(([,n])=>n).map(([k,n])=>bonusNames[k]+' '+(n>=0?'+':'')+n+(k==='advBonus'?'':'%')).join(' · ') || '无数值词条';
}
export function armoryPage(s,ctx) {
  const people=owned(s), target=s.inventory.items.find(i=>i.id===ctx.state.target);
  const h=people.find(h=>h.id===ctx.state.equipHero) || people[0];
  const picker=select(choices(people),h?.id,id=>{ctx.state.equipHero=id;ctx.update();});
  const page=section('武器库配装台',field('配装英雄',picker));
  if (h) {
    const stats=getHeroEffectiveStats(s,h.id);
    page.append(box(
      el('div',{class:'seat-head'},renderHeroPortrait(h,{size:'sm'}),
        el('div',{class:'seat-meta'},el('h4',{},h.name+' · 有效四维'),note(bonusText(stats.equipmentBonuses)+(stats.campaignPenaltyApplied?' · 兼任出征 −10%':'')))),
      statsPills(stats),
      el('div',{class:'equip-slots'},...Object.entries(EQUIPMENT_SLOTS).map(([label,key])=>{
        const item=s.inventory.items.find(i=>i.id===h.equipment[key]);
        return el('div',{class:'equip-slot'+(item?' filled':'')},el('small',{},label),el('b',{},item?.name || '空槽'),
          item?action('卸下',()=>ctx.act(d=>unequipItem(d,h.id,key))):el('span',{class:'equip-hint'},'从下方库存穿戴'));
      }))));
  }
  const items=s.inventory.items.map(i=>{
    const owner=s.heroes[i.equippedByHeroId],wearable=Object.hasOwn(EQUIPMENT_SLOTS,i.slot);
    const card=box(
      rowB(el('h4',{},i.name),badge(i.rarity+' · '+i.slot)),
      note(owner?'持有者：'+owner.name:'当前在库'),
      i.affixes?note(i.affixes):null,
      wearable?note(bonusText(itemBonuses(i))):null,
      wearable?action(owner && owner!==h?'转交并穿戴':'穿戴',()=>ctx.act(d=>equipItem(d,i.id,h.id)),!h || owner?.id===h?.id,true):null);
    if (i===target) {card.dataset.focus='1';card.tabIndex=-1;card.classList.add('selected');}
    return card;
  });
  page.append(section('装备库存',items.length?el('div',{class:'grid'},items):note('尚无入库物品。')));
  return page;
}
export function diplomacyPage(s,ctx) {
  const relations=s.diplomacy.relations, ids=Object.keys(relations);
  const id=Object.hasOwn(relations,ctx.state.diplo)?ctx.state.diplo:ids[0],r=relations[id];
  const picker=select(ids.map(id=>[id,FACTIONS_BY_ID.get(id).name]),id,v=>{ctx.state.diplo=v;ctx.update();});
  const type=select(Object.entries(D.treatyNames)),period=num(8), truce=Math.max(0,r.truceUntilSeason-s.time.totalSeasons);
  const directCounties=Object.keys(s.territories).filter(k=>direct(s.territories[k]));
  const origin=select(directCounties.map(k=>[k,COUNTIES_BY_ID.get(k).name])),invest=num(1000);
  const routes=s.diplomacy.tradeRoutes.filter(t=>t.active);
  const confirmWar=async()=>{
    if (await ctx.confirm('对'+FACTIONS_BY_ID.get(id).name+'宣战？','现有条约及通往该国的商路将解除。'+(truce?'停战期内宣战将损失声望与他国关系。':'')))
      await ctx.act(d=>D.declareWar(d,id));
  };
  const stanceTone=r.stance==='ally'?'ok':r.stance==='war' || r.stance==='hostile'?'warn':'';
  const overview=box(
    rowB(el('h4',{},FACTIONS_BY_ID.get(id).name),badge(stanceNames[r.stance]+' · 关系 '+r.score,stanceTone)),
    meterBar(r.score+100,200,r.score>=20?'green':r.score<=-20?'crimson':'gold'),
    note('情报误差 ±'+r.intelErrorPct+'% · '+(truce?'停战余 '+truce+' 季':'当前无停战期限')),
    r.treaties.length?el('div',{class:'bonus-tags'},r.treaties.map(t=>badge(D.treatyNames[t.type]+' · 余'+Math.max(0,t.expiresAtSeason-s.time.totalSeasons)+'季','ok'))):null);
  if (ctx.state.target===id) {overview.dataset.focus='1';overview.tabIndex=-1;overview.classList.add('selected');}
  if (!getUnlocks(s).diplomacyAct) {
    return el('div',{},
      section('八国态势情报（只读）',field('查阅势力',picker),overview),
      section('国交签约与常设商路',lockCard('国交与跨国商路 · 未解锁',
        '当前尚非整郡领主，无法以一方诸侯身份与八大王国签署国交条约、宣战议和或开辟常设跨国商路。',
        '拥有至少 1 座整郡直辖领地')));
  }
  return el('div',{},section('外交总署',field('目标势力',picker),overview,
    box(row(field('条约类型',type),field('季数',period)),
      row(action('签署条约',()=>ctx.act(d=>D.signTreaty(d,id,type.value,Number(period.value))),r.stance==='war',true),
        r.stance==='war'?action('缔结和平',()=>ctx.act(d=>D.makePeace(d,id,Number(period.value))),false,true):action('宣战',confirmWar)))),
    section('常设商路 · '+routes.length+'/'+D.tradeSlots(s)+' 槽',
      box(note('投资的 28% 为季度基础利润。出发郡有港口或目的国有贸易协定，加成 25%。'),
        row(field('出发郡',origin),field('投资辉银',invest)),
        action('开辟往 '+FACTIONS_BY_ID.get(id).name+' 的商路',async()=>{
          const route=await ctx.act(d=>D.openTradeRoute(d,{fromCountyId:origin.value,toFactionId:id,investGold:Number(invest.value)}));
          if(route) ctx.notify('商路已开辟 · '+route.name);
        },!directCounties.length || r.stance==='war' || routes.length>=D.tradeSlots(s),true)),
      routes.length?el('div',{class:'grid'},routes.map(route=>box(
        rowB(el('h4',{},route.name),badge('DC '+route.riskDc)),
        note('投资 '+route.investGold+' · 季度基础利润 '+route.baseProfit),
        action('试摇风险骰',()=>ctx.dice('商路风险 · 试摇',D.checkTradeRisk(s,route),'试摇仅预览风险，季度结算单独投骰入账。'))))):null));
}
