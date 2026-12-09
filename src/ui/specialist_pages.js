import * as C from '../core/captives_engine.js';
import * as D from '../core/diplomacy_engine.js';
import { executeHolyPact,getHolyPactStatus } from '../core/holy_pact_engine.js';
import { EQUIPMENT_SLOTS,equipItem,unequipItem,getHeroEffectiveStats,itemBonuses } from '../core/armory_engine.js';
import { COUNTIES_BY_ID,FACTIONS_BY_ID } from '../core/static_data.js';
import { direct,playerArmies } from '../core/model.js';
import { box,btn,check,el,field,input,note,row,section,select,statsText } from './dom.js';

const owned=s=>Object.values(s.heroes).filter(h=>h.factionId==='player');
const choices=list=>list.map(x=>[x.id,x.name]);
const num=(value,min=1)=>input(value,{type:'number',min,step:1});
const stanceNames={ally:'同盟',war:'交战',vassal:'臣属',neutral:'中立',hostile:'敌对'};
function action(label,run,disabled=false) {
  return btn(label,async e=>{
    const button=e.currentTarget;button.disabled=true;
    try {await run();} finally {button.disabled=disabled;}
  },{disabled});
}
function prisonerCard(s,ctx,group,kind,army) {
  const broken=kind==='enemy_broken';
  const amount=num(1);amount.max=broken?s.captives.enemyBroken:group.count;
  const match=g=>['unitName','archetype','tier','quality','originFactionId'].every(k=>g[k]===group[k]);
  const index=d=>broken?null:d.captives.enemyIntact.findIndex(match);
  const disabled=Number(amount.max)===0;
  return box(el('h4',{},broken?'崩溃战俘':group.unitName),note((broken?'F 级':group.tier+' 级 · '+group.quality+' · '+(FACTIONS_BY_ID.get(group.originFactionId)?.name || '来源未详'))+
    ' · '+amount.max+' 人 · 每人赎金 '+C.RANSOM_BY_TIER[broken?'F':group.tier]),
    row(field('处置人数',amount),action('驯化收编',async()=>{
      const result=await ctx.act(d=>C.convertCaptives(d,{source:kind,index:index(d),count:Number(amount.value),targetArmyId:army.value}));
      if (result) ctx.notify('已入列 '+result.enlisted+' 人，余下 '+result.remaining+' 人转入崩溃战俘池。');
    },disabled),action('索赎',async()=>{
      const result=await ctx.act(d=>C.ransomCaptives(d,{kind,indexOrHeroId:index(d),count:Number(amount.value)}));
      if (result) ctx.notify('赎金入库 '+result.gold+' 辉银。');
    },disabled)));
}
export function captivesPage(s,ctx) {
  const c=s.captives, q=C.recoveryQuota(s);
  const pool=select([['ally_broken','己方崩溃伤员 · '+c.woundedAlliesBroken+' 人'],['enemy_broken','敌方崩溃战俘 · '+c.enemyBroken+' 人']],c.woundedAlliesBroken?'ally_broken':'enemy_broken');
  let boosted=false;
  const boost=check('玩家亲身滋养 · 每季一次',false,v=>boosted=v);
  boost.querySelector('input').disabled=s.time.seasonSeedBoostUsed;
  const labor=num(1), army=select(choices(playerArmies(s)));
  const vip=c.vipHeroes.map(v=>{
    const h=s.heroes[v.heroId];
    return box(el('h4',{},h.name+' · '+h.grade),note('休养余 '+v.recoverSeasonsLeft+' 季 · 劝降 '+v.persuadeProgress+'/100 · 赎金 '+v.ransomValue),
      row(action('劝降',async()=>{
        const r=await ctx.act(d=>C.persuadeVipHero(d,h.id));
        if (r) ctx.dice('劝降 · '+h.name,r.check,r.joined?'英雄已归顺':'当前劝降进度 '+r.progress+'/100');
      }),action('收取贵宾赎金',async()=>{
        const r=await ctx.act(d=>C.ransomCaptives(d,{kind:'vip',indexOrHeroId:h.id}));
        if (r) ctx.notify(h.name+' 已获释，赎金 '+r.gold+' 辉银入库。');
      })));
  });
  return el('div',{},section('精元疗养院',note('本季已康复 '+q.used+' / '+q.capacity+' 人 · 双方共用额度'+(s.time.seasonSeedBoostUsed?' · 已加速':'')),
    row(field('疗养来源',pool),boost,action('执行疗养',async()=>{
      const r=await ctx.act(d=>C.runSanatoriumRecovery(d,{pool:pool.value,usePlayerSeed:boosted}));
      if (r) ctx.notify('本次康复 '+r.count+' 人。');
    })),...c.woundedAllies.map(g=>note(g.unitName+' · '+g.count+' 名完好伤员，'+g.seasonsLeft+' 季后归队')),
    ...owned(s).filter(h=>h.status==='wounded').map(h=>note(h.name+' · 重伤休养余 '+h.recoverSeasonsLeft+' 季'))),
    section('劳役营',note('在营 '+c.laborAssigned+' 人 · 当前建筑劳役折扣 '+C.laborDiscountPct(s)+'%'),
      row(field('调配人数',labor),...[[1,'编入'],[-1,'释放']].map(([sign,label])=>action(label,()=>ctx.act(d=>{
        const count=Number(labor.value);if (!Number.isSafeInteger(count) || count<=0) throw Error('请输入正整数人数');
        return C.assignLaborCamp(d,count*sign);
      }))))),
    section('战俘处置',field('收编目标军团',army),prisonerCard(s,ctx,null,'enemy_broken',army),
      ...c.enemyIntact.map(g=>prisonerCard(s,ctx,g,'enemy_intact',army))),
    section('在押贵宾',...(vip.length?vip:[note('当前没有在押贵宾。')])));
}
export function holyPactPage(s,ctx) {
  const cards=owned(s).map(h=>{
    const status=getHolyPactStatus(s,h.id),p=h.holyPact;
    const desc=status.reason || (status.rule.guaranteed?'确定晋升':'裸骰 d20 ≥ '+status.rule.dc);
    const card=box(el('h4',{},h.name+' · '+h.grade+(status.nextGrade?' → '+status.nextGrade:'')),
      note(desc+' · 已缔结 '+p.pactCount+' 次'),el('p',{},statsText(h.stats)),
      ...p.awakenedPassives.map(x=>el('p',{class:'badge royal'},x)),
      action('缔结圣契',async()=>{
        const r=await ctx.act(d=>executeHolyPact(d,h.id));if (!r) return;
        const info=(r.passed?h.name+' 升至 '+r.nextGrade+' 级':'本次未破阶')+(r.awakened?' · '+r.awakened:'');
        if (r.check) ctx.dice('圣契破阶 · '+h.name,r.check,info);else ctx.notify(info);
      },!status.eligible));
    if(h.id===ctx.state.target){card.dataset.focus='1';card.tabIndex=-1;card.classList.add('selected');}
    return card;
  });
  return section('圣契破阶台',...(cards.length?cards:[note('招揽英雄后可在此查阅圣契资格。')]));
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
    page.append(box(el('h4',{},h.name+' · 有效四维'),el('p',{},statsText(stats)),note(bonusText(stats.equipmentBonuses)+(stats.campaignPenaltyApplied?' · 兼任出征 −10%':'')),
      ...Object.entries(EQUIPMENT_SLOTS).map(([label,key])=>{
        const item=s.inventory.items.find(i=>i.id===h.equipment[key]);
        return row(note(label+'　'+(item?.name || '空')),item?action('卸下'+label,()=>ctx.act(d=>unequipItem(d,h.id,key))):null);
      })));
  }
  const items=s.inventory.items.map(i=>{
    const owner=s.heroes[i.equippedByHeroId],wearable=Object.hasOwn(EQUIPMENT_SLOTS,i.slot);
    const card=box(el('h4',{},i.name),note(i.rarity+' · '+i.slot+' · '+(owner?'持有者 '+owner.name:'在库')),note(i.affixes || ''),wearable?note(bonusText(itemBonuses(i))):null,
      wearable?action(owner && owner!==h?'转交并穿戴':'穿戴',()=>ctx.act(d=>equipItem(d,i.id,h.id)),!h || owner?.id===h?.id):null);
    if (i===target) {card.dataset.focus='1';card.tabIndex=-1;card.classList.add('selected');}
    return card;
  });
  page.append(section('库存',...(items.length?items:[note('尚无入库物品。')])));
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
  const overview=box(el('h4',{},FACTIONS_BY_ID.get(id).name),el('p',{},stanceNames[r.stance]+' · 关系 '+r.score+' · 情报误差 ±'+r.intelErrorPct+'%'),
    note(truce?'停战余 '+truce+' 季':'当前无停战期限'),...r.treaties.map(t=>note(D.treatyNames[t.type]+' · 余 '+Math.max(0,t.expiresAtSeason-s.time.totalSeasons)+' 季')));
  if (ctx.state.target===id) {overview.dataset.focus='1';overview.tabIndex=-1;overview.classList.add('selected');}
  return el('div',{},section('外交总署',field('目标势力',picker),overview,
    row(field('条约',type),field('条约 / 停战季数',period),
      action('签署条约',()=>ctx.act(d=>D.signTreaty(d,id,type.value,Number(period.value))),r.stance==='war'),
      r.stance==='war'?action('缔结和平',()=>ctx.act(d=>D.makePeace(d,id,Number(period.value)))):action('宣战',confirmWar))),
    section('常设商路 · '+routes.length+'/'+D.tradeSlots(s)+' 槽',note('投资的 28% 为季度基础利润。出发郡有港口或目的国有贸易协定，加成 25%。'),
      row(field('出发郡',origin),field('投资辉银',invest),action('开往'+FACTIONS_BY_ID.get(id).name,async()=>{
        const route=await ctx.act(d=>D.openTradeRoute(d,{fromCountyId:origin.value,toFactionId:id,investGold:Number(invest.value)}));
        if(route) ctx.notify('商路已开辟 · '+route.name);
      },!directCounties.length || r.stance==='war' || routes.length>=D.tradeSlots(s))),
      ...routes.map(route=>box(el('h4',{},route.name),note('投资 '+route.investGold+' · 季度基础利润 '+route.baseProfit+' · 基础 DC '+route.riskDc),
        action('试摇风险骰',()=>ctx.dice('商路风险 · 试摇',D.checkTradeRisk(s,route),'试摇仅预览风险，季度结算单独投骰入账。'))))));
}
