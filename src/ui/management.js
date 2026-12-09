import * as E from '../core/economy_engine.js';
import { ROLES, BODY_TYPES, direct, playerArmies } from '../core/model.js';
import { COUNTIES_BY_ID as counties, BUILDINGS_BY_ID as buildings, BLUEPRINT_RULES, TROOPS_BY_ID as troops, REGIONAL_UNITS_BY_ID as regional,
  NOBLE_S_UNITS_BY_FACTION as nobles, FACTIONS_BY_ID as factions, CANONICAL_HEROES_BY_ID, REGIONAL_SOURCES, troopFormula,wildHeroRules } from '../core/static_data.js';
import { box,btn,el,field,input,note,row,section,select,statsText,tierLabel,tierName } from './dom.js';
import { renderHeroPortrait,heroCountyId } from './portraits.js';

const badge=(text,ok=false)=>el('span',{class:'badge'+(ok?' ok':'')},text);
const mine=s=>Object.entries(s.territories).filter(([,c])=>direct(c));
const heroes=s=>Object.values(s.heroes).filter(h=>h.factionId==='player');
const choices=rows=>rows.map(r=>[r.id,r.name]);
const none=name=>el('p',{class:'note'},name);
export function cabinetPage(s,act) {
  const seats=Object.entries(ROLES).map(([role,label])=>{
    const seat=s.cabinet[role],tier=E.getEffectiveCabinetTier(s,role);
    const picker=select([['','常任官员'],...choices(heroes(s).filter(h=>h.status==='active'))],seat.heroId || '',id=>act(d=>E.appointMinister(d,role,id)));
    const values=Object.entries(E.cabinetBonus(s,role)).map(([key,value])=>{
      const labels={taxAndTradeBonusPct:'税贸收入 %',armyUpkeepDiscountPct:'军费减免 %',recruitCapBonusPct:'征兵增额 %',trainCapMult:'训练容量 ×',
        buildCostDiscountPct:'造价减免 %',buildSeasonCut:'工期缩短',globalFortBonus:'城防加成',woundedRecoverMult:'伤员恢复 ×',heroRecoverCutPct:'休养缩短 %',
        directDomainCapBonus:'直辖上限加成',separatismDecayBonus:'分离消退',captiveConvertBonusPct:'收编加成 %',baseIntelErrorPct:'情报误差 %',
        relationDriftPerSeason:'每季关系修复',tradeProfitBonusPct:'商路利润 %',techCostDiscountPct:'研发减费 %',techDcBonus:'研发修正'};
      return labels[key]+' '+value;
    });
    return box(row(el('h4',{},label+'大臣'),badge(tierLabel(tier))),field('任命',picker),note(values.join(' · ')),
      seat.deployedOnCampaign && !seat.useDeputy?el('p',{class:'alert'},'兼任出征 · 战场四维 −10%'):null,
      seat.heroId?btn(seat.useDeputy?'恢复亲任':'切代理',()=>act(d=>{d.cabinet[role].useDeputy=!seat.useDeputy;})):null);
  });
  return section('内阁',el('div',{class:'grid'},seats));
}
export function landPage(s,ctx) {
  const {act,update,state}=ctx, ids=Object.keys(s.territories);
  const id=state.land || ids[0] || s.player.location.countyId, c=s.territories[id], info=counties.get(id);
  if (!info) return none('未找到目标郡');
  const picker=select([...new Set([...ids,id])].map(k=>[k,counties.get(k).name]),id,v=>{state.land=v;update();});
  const page=section('领地',field('查看郡',picker),box(el('h4',{},info.name),note(info.lore),note(tierName(c?.tier || info.tier)+' · 人口 '+(c?.population || info.basePopulation).toLocaleString()+' · '+info.specialty)));
  page.querySelector('.box').append(btn('🗺️ 地图定位',()=>ctx.openTab('map',id)));
  if (state.target===id) {
    const summary=page.querySelector('.box');
    summary.classList.add('selected');summary.dataset.focus='1';summary.tabIndex=-1;
  }
  if (!c) return page;
  page.append(note('发展 '+c.development+' · 治安 '+c.publicOrder+' · 分离 '+c.separatism+'% · 城防 '+c.fortLevel));
  if (c.holdingsOwned.length) page.append(note('持有飞地　'+c.holdingsOwned.join('、')));
  if (direct(c)) {
    const building=select(choices([...buildings.values()]));
    const plans=s.tech.customBlueprints.filter(bp=>!c.buildings.some(b=>b.buildingId===bp.id) && !c.constructionQueue.some(q=>q.buildingId===bp.id));
    if(plans.length) building.append(el('optgroup',{label:'📐 工程院自定义蓝图'},plans.map(bp=>el('option',{value:bp.id},bp.name))));
    building.value=state.building || 'mil_grounds';if(!building.value) building.selectedIndex=0;
    const quote=note(''), queue=btn('列入建造队列',()=>act(d=>E.queueBuilding(d,id,building.value)));
    function pricing() {
      state.building=building.value;
      try {const q=E.buildingQuote(s,id,building.value);quote.textContent='Lv'+q.targetLv+' · '+q.paidGold+' 辉银 · '+q.seasonsLeft+' 季'+
        (q.customEffects?' · 月维护 '+q.customUpkeep+' · '+Object.entries(q.customEffects).map(([k,v])=>(BLUEPRINT_RULES.allowedEffects[k]?.label ?? k)+' +'+v).join('、'):'');queue.disabled=q.paidGold>s.player.treasury;}
      catch(e){quote.textContent=e.message;queue.disabled=true;}
    }
    building.onchange=pricing;pricing();
    page.append(section('建筑　'+c.buildings.length+'/'+E.SLOT_CAP_BY_TIER[c.tier]+' 槽',box(
      note(c.buildings.map(x=>E.buildingName(x)+' Lv'+x.lv).join('、') || '尚无建筑'),
      note('在建　'+(c.constructionQueue.map(x=>E.buildingName(x)+' · 余'+x.seasonsLeft+'季').join('、') || '无')),
      row(field('新建或升级',building),queue),quote)));
    const mode=select([['canonical','册封麾下英雄'],['promoted','提拔军中女将'],['native','册封本土贵族'],['governor','委任总督']]);
    const hero=select(choices(heroes(s))), name=input('',{placeholder:'可留空',maxLength:48});
    const rate=input('0.18',{type:'number',min:0.10,max:0.30,step:0.01});
    const change=()=>{hero.disabled=mode.value!=='canonical';name.disabled=mode.value==='canonical';
      rate.disabled=mode.value==='governor';rate.value=mode.value==='promoted'?'0.20':mode.value==='governor'?'0.70':'0.18';};
    mode.onchange=change;change();
    page.append(section('分封与治理',row(field('方式',mode),field('麾下英雄',hero),field('姓名',name),field('纳贡比例',rate)),
      btn('颁布任命',()=>act(d=>E.enfeoffCounty(d,{countyId:id,mode:mode.value,heroId:hero.value,customName:name.value,tributeRate:Number(rate.value)})))));
  }
  if (c.vassalId) {
    const v=s.vassals.find(x=>x.id===c.vassalId);
    if(v) page.append(section(v.name+' · '+v.title,note('忠诚 '+v.loyalty+' · 纳贡 '+Math.round(v.tributeRate*100)+'% · 可征召 '+v.levyPool+' 人'),
      v.loyalty<35?el('p',{class:'alert'},'⚠ 抗税/跋扈 · 纳贡减半'):null,
      v.source==='governor'?btn('撤换总督',()=>act(d=>E.dismissGovernor(d,id))):
      row(btn('征召至主力军团',()=>act(d=>E.callVassalLevy(d,v.id)),{disabled:v.levyPool<=0}),
      btn('遣返征召兵',()=>act(d=>E.dismissLevy(d,v.id))))));
  }
  if (c.customHoldings.length) page.append(note('新据点　'+c.customHoldings.map(h=>h.name).join('、')));
  if (c.localChronicle.length) page.append(section('本郡纪事',...c.localChronicle.slice(-5).map(note)));
  return page;
}
function trainingRows(s,army,cid,act) {
  return army.units.map(u=>{
    const from=troops.get(u.templateId);
    const next=[...new Set([...(from?.upgradesTo || []),...(from?.regionalUpgradesTo || []),...(from?.nobleUpgradesTo || []),
      ...[...regional.values()].filter(x=>REGIONAL_SOURCES.get(x.id).includes(u.templateId)).map(x=>x.id),
      ...[...nobles.values()].filter(x=>x.noblePromotesFrom.includes(u.templateId)).map(x=>x.id)])].filter(id=>troops.has(id));
    const name=input(u.name,{maxLength:80,'aria-label':'编制新名称'}), target=select(next.map(id=>[id,troops.get(id).name]));
    return box(row(el('h4',{},u.name),badge(u.tier+'级 · '+u.quality),note(u.count+' 人')),note(statsText(u.stats)),
      row(name,btn('赐名',()=>act(d=>E.renameUnit(d,army.id,u.id,name.value)))),
      u.training?note('正在训练　'+troops.get(u.training.targetTemplateId).name+' · 余'+u.training.seasonsLeft+'季'):
      next.length?row(field('晋升目标',target),btn('开始训练',()=>act(d=>E.startUnitTraining(d,{armyId:army.id,unitId:u.id,targetTemplateId:target.value,countyId:cid})))):null);
  });
}
export function armiesPage(s,ctx) {
  const {act,update,state}=ctx, armies=playerArmies(s), lands=mine(s);
  const army=armies.find(a=>a.id===state.army) || armies[0];
  if (!army) return none('尚无军团');
  const cid=lands.find(([id])=>id===state.training)?.[0] || lands[0]?.[0];
  const num=input(String(state.count || 1),{type:'number',min:1,step:1,oninput:e=>state.count=e.target.value});
  const params=id=>({countyId:cid,armyId:army.id,templateId:id,count:Number(num.value)});
  const page=el('div',{},row(field('目标军团',select(choices(armies),army.id,id=>{state.army=id;update();})),
    field('训练 / 招募郡',select(lands.map(([id])=>[id,counties.get(id).name]),cid,id=>{state.training=id;update();})),field('招募人数',num)));
  page.append(section('我的军团编制',...trainingRows(s,army,cid,act),army.units.length?null:none('军团尚无部队')));
  const available=[...troops.values()].filter(u=>E.standardAvailable(s,cid,u)), standard=select(available.map(u=>[u.id,u.tier+' · '+u.name]));
  page.append(section('常规兵营招募（F → B）',note('直招 F / E，兵营开放 D，精锐训练营开放 C。沿编制晋升链最高训至 B。'),
    note('本郡季征兵　'+(s.time.seasonRecruitUsed['standard:'+cid] || 0)+' / '+E.recruitmentCap(s,cid)),
    available.length?row(field('兵种',standard),btn('招募入列',()=>act(d=>E.recruitStandardUnit(d,params(standard.value))))):none('取得直辖郡后可招募常规兵。')));
  function special(title,list,isRoyal) {
    const cards=list.map(u=>{
      const access=(isRoyal?E.checkNobleSUnitAccess:E.checkRegionalUnitAccess)(s,u.id,cid);
      const cap=isRoyal?troopFormula.noblePromotionRules.directRecruit.seasonCapPerFaction:u.seasonCap;
      return box(el('h4',{},u.name),note(isRoyal?factions.get(u.factionId).name+' · '+u.archetype:u.landmarkName+' · '+u.archetype),
        badge((access.canPromote?(isRoyal?'可 A→S 晋升':'可 B→A 晋升'):'慢训锁定 · '+access.promoteReason),access.canPromote),
        badge(access.canDirectRecruit?'已解锁直招 · 余 '+access.remainingSeasonCap+'/'+cap:'直招锁定 · '+access.directReason,access.canDirectRecruit),
        note('来源　'+((REGIONAL_SOURCES.get(u.id) || u.noblePromotesFrom).map(id=>troops.get(id).name).join('、') || '待指定')),
        btn('直接招募',()=>act(d=>E.recruitSpecialUnit(d,params(u.id))),{disabled:!access.canDirectRecruit}));
    });
    return section(title,el('div',{class:'grid'},cards));
  }
  page.append(special('名城要地 · A 级地域兵（23）',[...regional.values()],false),
    special('八大国 · S 级王室特色兵（8）',[...nobles.values()],true));
  const guard=troopFormula.royalGuardSlots[s.player.titleTier];
  if (!guard) page.append(section('玩家亲卫定制槽',none('伯爵起开放亲卫。')));
  else {
    const slot=select(Array.from({length:guard.slotCount},(_,i)=>[i,'亲卫 '+(i+1)])), name=input(guard.name), job=select(Object.keys(wildHeroRules.classStatWeights)), body=select(BODY_TYPES);
    page.append(section('玩家亲卫定制槽',note(guard.tier+'级 · '+guard.quality+' · 本季 '+(s.time.seasonRecruitUsed['guard:'+s.player.titleTier] || 0)+' / '+guard.seasonCap),
      row(field('槽位',slot),field('亲卫名',name),field('职业',job),field('体态',body)),
      btn('组建 / 补充亲卫',()=>act(d=>E.recruitRoyalGuard(d,{...params(null),slot:Number(slot.value),name:name.value,archetype:job.value,bodyType:body.value})))));
  }
  return page;
}
export function heroesPage(s,{state,act,openTab,update}) {
  const mode=state.heroMode || 'roster', filter=state.heroFaction || '';
  const modes={roster:'已入册麾下',canonical:'二十正史群芳图鉴（20）',all:'全部'};
  const pool=new Map([...CANONICAL_HEROES_BY_ID,...Object.entries(s.heroes)]);
  const list=[...pool.values()].filter(h=>{
    if(mode==='roster' && h.factionId!=='player') return false;
    if(mode==='canonical' && !CANONICAL_HEROES_BY_ID.has(h.id)) return false;
    const fid=mode==='canonical'?CANONICAL_HEROES_BY_ID.get(h.id).factionId:h.factionId;
    return !filter || filter===fid;
  });
  const cards=list.map(h=>{
    const known=s.heroes[h.id],army=playerArmies(s).find(a=>a.heroIds.includes(h.id)), county=counties.get(heroCountyId(s,h));
    const faction=factions.get(h.factionId), owned=h.factionId==='player';
    const card=el('article',{class:'hero-card','data-hero':h.id},
      renderHeroPortrait(h),el('div',{class:'hero-info'},note(known?(owned?'领主麾下':'已入册'):'史册档案'),
        el('h4',{},h.name),note(h.title),row(badge(h.grade),el('span',{},h.bodyType+' · '+h.class)),
        note(faction?.name || (owned?s.player.name:'无主之地')),
        county?btn('🗺️ 定位 · '+county.name,()=>openTab('map',county.id)):note('驻地未详')));
    card.style.borderTopColor=faction?.color || s.player.factionColor;
    card.append(el('p',{class:'hero-brief'},h.brief || CANONICAL_HEROES_BY_ID.get(h.id)?.brief || ''));
    if(known){
      card.append(note('好感 '+h.affection+' / 忠诚 '+h.loyalty+' · 内阁 '+tierLabel(h.cabinetTier)+' · '+({active:'在役',wounded:'养伤',captured:'被俘',dead:'阵亡'}[h.status] || h.status)),
        el('p',{},statsText(E.getHeroEffectiveStats(s,h.id))),note('穿戴　'+(Object.values(h.equipment).map(id=>s.inventory.items.find(i=>i.id===id)?.name).filter(Boolean).join('、') || '无')),
        ...h.facts.map(note));
      if(h.auditFlag) card.append(badge('野生高阶 · 待审计'));
      if(owned) card.append(row(btn('配装',()=>openTab('armory',h.id)),btn('圣契',()=>openTab('holyPact',h.id))));
      if(owned && h.status==='active' && h.grade!=='NONE') card.append(btn(army?'撤离随军':'加入主力军团',()=>act(d=>{
        if(army){const a=d.armies.find(x=>x.id===army.id);a.heroIds=a.heroIds.filter(id=>id!==h.id);}
        else {const armies=playerArmies(d);if(armies.flatMap(a=>a.heroIds).length>=6) throw Error('随军英雄已满6人');armies[0].heroIds.push(h.id);}
      })));
    }
    if(h.id===state.hero){card.classList.add('selected');card.dataset.focus='1';card.tabIndex=-1;}
    return card;
  });
  return section('英雄名册',row(...Object.entries(modes).map(([id,label])=>btn(label,()=>{state.heroMode=id;state.heroFaction='';update();},{'aria-pressed':id===mode}))),
    field(mode==='canonical'?'史册所属势力':'当前所属势力',select([['','所有势力'],...(mode==='canonical'?[]:[['player','领主麾下']]),...choices([...factions.values()])],filter,v=>{state.heroFaction=v;update();})),
    cards.length?el('div',{class:'hero-grid'},cards):none('暂无符合条件的英雄。'));
}
