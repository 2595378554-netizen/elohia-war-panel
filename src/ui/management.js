import * as E from '../core/economy_engine.js';
import { ROLES, BODY_TYPES, direct, playerArmies } from '../core/model.js';
import { COUNTIES_BY_ID as counties, BUILDINGS_BY_ID as buildings, BLUEPRINT_RULES, TROOPS_BY_ID as troops, REGIONAL_UNITS_BY_ID as regional,
  NOBLE_S_UNITS_BY_FACTION as nobles, FACTIONS_BY_ID as factions, CANONICAL_HEROES_BY_ID, REGIONAL_SOURCES, troopFormula,wildHeroRules } from '../core/static_data.js';
import { badge,box,btn,check,el,field,getUnlocks,icon,input,lockCard,meterBar,note,pills,row,rowB,section,select,statsPills,tierLabel,tierName } from './dom.js';
import { renderHeroPortrait,heroCountyId } from './portraits.js';

const mine=s=>Object.entries(s.territories).filter(([,c])=>direct(c));
const heroes=s=>Object.values(s.heroes).filter(h=>h.factionId==='player');
const choices=rows=>rows.map(r=>[r.id,r.name]);
const none=(name,ic='scroll')=>el('div',{class:'empty-state'},el('span',{class:'empty-ico'},icon(ic)),el('p',{},name));

export function cabinetPage(s,act) {
  if (!getUnlocks(s).cabinet) {
    return section('帝国内阁',lockCard('帝国内阁 · 未解锁',
      '当前尚未拥有整郡直辖领地，暂未建立领主幕府。'+(heroes(s).length?'随行英雄暂以幕僚身份伴行，建府后即可正式入阁掌权。':''),
      '拥有至少 1 座整郡直辖领地'));
  }
  const labels={taxAndTradeBonusPct:'税贸收入 %',armyUpkeepDiscountPct:'军费减免 %',recruitCapBonusPct:'征兵增额 %',trainCapMult:'训练容量 ×',
    buildCostDiscountPct:'造价减免 %',buildSeasonCut:'工期缩短',globalFortBonus:'城防加成',woundedRecoverMult:'伤员恢复 ×',heroRecoverCutPct:'休养缩短 %',
    directDomainCapBonus:'直辖上限',separatismDecayBonus:'分离消退',captiveConvertBonusPct:'收编加成 %',baseIntelErrorPct:'情报误差 %',
    relationDriftPerSeason:'季关系修复',tradeProfitBonusPct:'商路利润 %',techCostDiscountPct:'研发减费 %',techDcBonus:'研发修正'};
  const seats=Object.entries(ROLES).map(([role,label])=>{
    const seat=s.cabinet[role],tier=E.getEffectiveCabinetTier(s,role),holder=seat.heroId?s.heroes[seat.heroId]:null;
    const picker=select([['','常任官员（默认平庸）'],...choices(heroes(s).filter(h=>h.status==='active'))],seat.heroId || '',id=>act(d=>E.appointMinister(d,role,id)));
    const tags=Object.entries(E.cabinetBonus(s,role)).map(([k,v])=>el('span',{class:'bonus-tag'},(labels[k] || k)+' '+v));
    const avatar=holder?renderHeroPortrait(holder,{size:'sm'}):el('div',{class:'crest-dot'},icon('crown'));
    return box(
      el('div',{class:'seat-head'},avatar,
        el('div',{class:'seat-meta'},
          rowB(el('h4',{},label+'大臣'),badge(tierLabel(tier),tier==='legendary' || tier==='mythic'?'royal':tier==='excellent'?'ok':'')),
          note(holder?holder.name+' · '+holder.title:'暂由常任官员代理'))),
      el('div',{class:'bonus-tags'},tags),
      field('任命人选',picker),
      seat.deployedOnCampaign && !seat.useDeputy?el('p',{class:'alert'},'兼任出征 · 战场四维 −10%'):null,
      seat.heroId?row(btn(seat.useDeputy?'恢复亲任':'切为代理',()=>act(d=>{d.cabinet[role].useDeputy=!seat.useDeputy;}),{class:'sm'})):null);
  });
  return section('帝国内阁',el('div',{class:'grid'},seats));
}

export function landPage(s,ctx) {
  const {act,update,state}=ctx, ids=Object.keys(s.territories), u=getUnlocks(s);
  if (!u.land) {
    return section('领地总览',lockCard('领地治理 · 未解锁',
      '你当前尚未拥有任何庄园飞地或直辖郡。可在舆图游历探索各地风土，待剧情受封或攻占领地后开启领地治理。',
      '通过剧情获得首处飞地或直辖领地',
      btn('打开双层舆图',()=>ctx.openTab('map',s.player.location.countyId),{class:'primary sm'})));
  }
  const id=state.land || ids[0] || s.player.location.countyId, c=s.territories[id], info=counties.get(id);
  if (!info) return none('未找到目标郡');
  const picker=select([...new Set([...ids,id])].map(k=>[k,counties.get(k).name]),id,v=>{state.land=v;update();});
  const headCard=box(
    rowB(el('h4',{},info.name),badge(tierName(c?.tier || info.tier),direct(c)?'ok':'')),
    note(info.lore),
    rowB(note('人口 '+(c?.population || info.basePopulation).toLocaleString()+' · '+info.specialty),
      btn('地图定位',()=>ctx.openTab('map',id),{class:'sm'})));
  if (state.target===id) {headCard.classList.add('selected');headCard.dataset.focus='1';headCard.tabIndex=-1;}
  const page=section('领地总览',field('切换查看郡',picker),headCard);
  if (!c) return page;

  page.append(el('div',{class:'kpi-grid'},
    el('div',{class:'kpi-card'},el('small',{},'发展度'),el('b',{},String(c.development)),meterBar(c.development,100,'gold')),
    el('div',{class:'kpi-card'+(c.publicOrder<40?' warn':'')},el('small',{},'治安'),el('b',{},String(c.publicOrder)),meterBar(c.publicOrder,100,c.publicOrder<40?'crimson':'green')),
    el('div',{class:'kpi-card'+(c.separatism>30?' warn':'')},el('small',{},'分离度'),el('b',{},c.separatism+'%'),meterBar(c.separatism,100,'crimson')),
    el('div',{class:'kpi-card'},el('small',{},'城防等级'),el('b',{},'Lv '+c.fortLevel),meterBar(c.fortLevel,6,'purple'))));

  if (c.holdingsOwned.length) page.append(box(el('h4',{},'持有飞地'),note(c.holdingsOwned.join('、'))));
  if (direct(c)) {
    const cap=E.SLOT_CAP_BY_TIER[c.tier];
    const building=select(choices([...buildings.values()]));
    const plans=s.tech.customBlueprints.filter(bp=>!c.buildings.some(b=>b.buildingId===bp.id) && !c.constructionQueue.some(q=>q.buildingId===bp.id));
    if(plans.length) building.append(el('optgroup',{label:'工程院自定义蓝图'},plans.map(bp=>el('option',{value:bp.id},bp.name))));
    building.value=state.building || 'mil_grounds';if(!building.value) building.selectedIndex=0;
    const quote=note(''), queue=btn('列入建造队列',()=>act(d=>E.queueBuilding(d,id,building.value)),{class:'primary'});
    function pricing() {
      state.building=building.value;
      try {const q=E.buildingQuote(s,id,building.value);quote.textContent='Lv'+q.targetLv+' · '+q.paidGold+' 辉银 · '+q.seasonsLeft+' 季'+
        (q.customEffects?' · 月维护 '+q.customUpkeep+' · '+Object.entries(q.customEffects).map(([k,v])=>(BLUEPRINT_RULES.allowedEffects[k]?.label ?? k)+' +'+v).join('、'):'');queue.disabled=q.paidGold>s.player.treasury;}
      catch(e){quote.textContent=e.message;queue.disabled=true;}
    }
    building.onchange=pricing;pricing();
    page.append(section('郡内建设 · '+c.buildings.length+'/'+cap+' 槽',box(
      meterBar(c.buildings.length,cap,'gold'),
      el('div',{class:'bonus-tags'},c.buildings.length?c.buildings.map(x=>badge(E.buildingName(x)+' Lv'+x.lv,'ok')):[note('尚无已建成建筑')]),
      c.constructionQueue.length?note('在建：'+c.constructionQueue.map(x=>E.buildingName(x)+'（余'+x.seasonsLeft+'季）').join('、')):null,
      row(field('新建或升级',building),queue),quote)));

    const mode=select([['canonical','册封麾下英雄'],['promoted','提拔军中女将'],['native','册封本土贵族'],['governor','委任总督']]);
    const hero=select(choices(heroes(s))), name=input('',{placeholder:'可留空自动命名',maxLength:48});
    const rate=input('0.18',{type:'number',min:0.10,max:0.30,step:0.01});
    const change=()=>{hero.disabled=mode.value!=='canonical';name.disabled=mode.value==='canonical';
      rate.disabled=mode.value==='governor';rate.value=mode.value==='promoted'?'0.20':mode.value==='governor'?'0.70':'0.18';};
    mode.onchange=change;change();
    page.append(section('分封与委任',box(el('details',{class:'fold-ops'},
      el('summary',{},'▾ 展开分封封臣或委任总督操作'),
      el('div',{class:'grid'},field('方式',mode),field('麾下英雄',hero),field('姓名',name),field('纳贡比例',rate)),
      row(btn('颁布任命',()=>act(d=>E.enfeoffCounty(d,{countyId:id,mode:mode.value,heroId:hero.value,customName:name.value,tributeRate:Number(rate.value)})),{class:'primary sm'}))))));
  } else if (!c.vassalId) {
    page.append(section('郡级建设与分封',lockCard('郡级建设与分封 · 未解锁',
      '当前仅持有本郡村镇飞地，尚非整郡领主，暂不可兴建郡级设施或册封封臣。',
      '拥有至少 1 座整郡直辖领地')));
  }
  if (c.vassalId) {
    const v=s.vassals.find(x=>x.id===c.vassalId);
    if(v) page.append(section('驻郡封臣 · '+v.name,box(
      rowB(el('h4',{},v.name+' · '+v.title),badge('纳贡 '+Math.round(v.tributeRate*100)+'%')),
      note('忠诚 '+v.loyalty+' / 100 · 可征召 '+v.levyPool+' 人'),
      meterBar(v.loyalty,100,v.loyalty<35?'crimson':'green'),
      v.loyalty<35?el('p',{class:'alert'},'抗税/跋扈 · 纳贡减半'):null,
      v.source==='governor'?btn('撤换总督',()=>act(d=>E.dismissGovernor(d,id)),{class:'sm'}):
      row(btn('征召至主力军团',()=>act(d=>E.callVassalLevy(d,v.id)),{class:'primary sm',disabled:v.levyPool<=0}),
        btn('遣返征召兵',()=>act(d=>E.dismissLevy(d,v.id)),{class:'sm'})))));
  }
  if (c.customHoldings.length) page.append(box(el('h4',{},'新建据点'),note(c.customHoldings.map(h=>h.name).join('、'))));
  if (c.localChronicle.length) page.append(section('本郡纪事',box(...c.localChronicle.slice(-5).map(note))));
  return page;
}

function trainingRows(s,army,cid,act) {
  return army.units.map(u=>{
    const from=troops.get(u.templateId);
    const next=[...new Set([...(from?.upgradesTo || []),...(from?.regionalUpgradesTo || []),...(from?.nobleUpgradesTo || []),
      ...[...regional.values()].filter(x=>REGIONAL_SOURCES.get(x.id).includes(u.templateId)).map(x=>x.id),
      ...[...nobles.values()].filter(x=>x.noblePromotesFrom.includes(u.templateId)).map(x=>x.id)])].filter(id=>troops.has(id));
    const name=input(u.name,{maxLength:80,'aria-label':'编制新名称'}), target=select(next.map(id=>[id,troops.get(id).name]));
    return box(
      rowB(el('h4',{},u.name),badge(u.tier+'级 · '+u.quality,u.tier==='S'?'royal':u.tier==='A'?'ok':'')),
      rowB(note('人数 '+u.count.toLocaleString()+' 人'),u.training?badge('训练中 · 余'+u.training.seasonsLeft+'季','ok'):null),
      statsPills(u.stats),
      u.training?note('晋升目标：'+troops.get(u.training.targetTemplateId).name):null,
      el('details',{class:'fold-ops'},el('summary',{},'▾ 赐名 / 晋升训练'),
        row(name,btn('赐名',()=>act(d=>E.renameUnit(d,army.id,u.id,name.value)),{class:'sm'})),
        !u.training && next.length?row(field('晋升目标',target),btn('开始训练',()=>act(d=>E.startUnitTraining(d,{armyId:army.id,unitId:u.id,targetTemplateId:target.value,countyId:cid})),{class:'primary sm'})):
        (!u.training?note('当前编制已达本线路顶阶。'):null)));
  });
}

export function armiesPage(s,ctx) {
  const {act,update,state}=ctx, armies=playerArmies(s), lands=mine(s);
  const army=armies.find(a=>a.id===state.army) || armies[0];
  if (!army) return none('尚无军团');
  const cid=lands.find(([id])=>id===state.training)?.[0] || lands[0]?.[0];
  const sub=state.armyTab || 'units';
  const num=input(String(state.count || 10),{type:'number',min:1,step:1,oninput:e=>state.count=e.target.value});
  const params=id=>({countyId:cid,armyId:army.id,templateId:id,count:Number(num.value)});
  const totalCount=army.units.reduce((n,u)=>n+u.count,0);

  const controls=box(
    el('div',{class:'grid'},
      field('目标军团（'+totalCount+'人）',select(choices(armies),army.id,id=>{state.army=id;update();})),
      lands.length?field('征训直辖郡',select(lands.map(([id])=>[id,counties.get(id).name]),cid,id=>{state.training=id;update();})):null,
      sub!=='units'?field('招募人数',num):null));

  const switcher=pills([
    ['units','当前编制',army.units.length],
    ['standard','常规征召'],
    ['special','地域与王室'],
    ['guard','领主亲卫']
  ],sub,id=>{state.armyTab=id;update();});

  const page=el('div',{},controls,el('div',{style:'margin:10px 0'},switcher));

  if (sub==='units') {
    page.append(section('现役编制 · '+army.name,...trainingRows(s,army,cid,act),army.units.length?null:none('军团尚无部队，可切至「常规征召」募兵。')));
  } else if (sub==='standard') {
    if (!cid) {
      page.append(section('常规兵营招募（F → B）',lockCard('常规兵营招募 · 未解锁',
        '无直辖领地无法设立兵营征训常规部队。游历期可在「活世界 · 酒馆与黑市」雇佣佣兵或通过剧情招兵。',
        '拥有至少 1 座整郡直辖领地',btn('前往酒馆与黑市',()=>ctx.openTab('livingWorld','market'),{class:'sm'}))));
    } else {
      const used=s.time.seasonRecruitUsed['standard:'+cid] || 0, cap=E.recruitmentCap(s,cid);
      const available=[...troops.values()].filter(u=>E.standardAvailable(s,cid,u)), standard=select(available.map(u=>[u.id,u.tier+'级 · '+u.name]));
      page.append(section('常规兵营招募（F → B）',box(
        note('直招 F / E，兵营开放 D，精锐训练营开放 C。沿编制晋升链最高训至 B。'),
        rowB(note('本郡本季征兵：'+used+' / '+cap),badge('余 '+Math.max(0,cap-used)+' 人',used<cap?'ok':'warn')),
        meterBar(used,Math.max(1,cap),'gold'),
        row(field('招募兵种',standard),btn('招募入列',()=>act(d=>E.recruitStandardUnit(d,params(standard.value))),{class:'primary'})))));
    }
  } else if (sub==='special') {
    const kind=state.specialKind || 'regional', onlyOpen=!!state.specialOnlyOpen;
    const list=kind==='royal'?[...nobles.values()]:[...regional.values()];
    const entries=list.map(u=>({u,access:(kind==='royal'?E.checkNobleSUnitAccess:E.checkRegionalUnitAccess)(s,u.id,cid)}))
      .filter(x=>!onlyOpen || x.access.canPromote || x.access.canDirectRecruit);
    const cards=entries.map(({u,access})=>{
      const isRoyal=kind==='royal', cap=isRoyal?troopFormula.noblePromotionRules.directRecruit.seasonCapPerFaction:u.seasonCap;
      return box(
        rowB(el('h4',{},u.name),badge(isRoyal?'S 级王室':'A 级地域',isRoyal?'royal':'')),
        note((isRoyal?factions.get(u.factionId).name:u.landmarkName)+' · '+u.archetype),
        row(badge(access.canPromote?(isRoyal?'可 A→S 晋升':'可 B→A 晋升'):'慢训锁 · '+access.promoteReason,access.canPromote?'ok':''),
          badge(access.canDirectRecruit?'可直招 · 余 '+access.remainingSeasonCap+'/'+cap:'直招锁 · '+access.directReason,access.canDirectRecruit?'ok':'')),
        note('晋升来源：'+((REGIONAL_SOURCES.get(u.id) || u.noblePromotesFrom).map(id=>troops.get(id).name).join('、') || '待指定')),
        btn('直接招募',()=>act(d=>E.recruitSpecialUnit(d,params(u.id))),{class:access.canDirectRecruit?'primary sm':'sm',disabled:!access.canDirectRecruit}));
    });
    page.append(section('精锐特色兵种',
      rowB(pills([['regional','名城地域兵 A',23],['royal','八国王室兵 S',8]],kind,v=>{state.specialKind=v;update();}),
        check('仅看可招/可晋升',onlyOpen,v=>{state.specialOnlyOpen=v;update();})),
      cards.length?el('div',{class:'grid'},cards):none('当前条件下暂无已解锁精锐兵种，取消勾选可查阅全图鉴解锁条件。')));
  } else {
    const guard=troopFormula.royalGuardSlots[s.player.titleTier];
    if (!guard) page.append(section('领主亲卫定制槽',lockCard('领主亲卫定制槽 · 未解锁','受封大贵族或称王建号后，方可编练直属领主的精英亲卫部队。','爵位晋升至伯爵及以上')));
    else {
      const slot=select(Array.from({length:guard.slotCount},(_,i)=>[i,'亲卫槽 '+(i+1)])), name=input(guard.name), job=select(Object.keys(wildHeroRules.classStatWeights)), body=select(BODY_TYPES);
      page.append(section('领主亲卫定制槽',box(
        rowB(badge(guard.tier+'级 · '+guard.quality,'royal'),note('本季 '+(s.time.seasonRecruitUsed['guard:'+s.player.titleTier] || 0)+' / '+guard.seasonCap)),
        el('div',{class:'grid'},field('槽位',slot),field('亲卫名',name),field('职业',job),field('体态',body)),
        btn('组建 / 补充亲卫',()=>act(d=>E.recruitRoyalGuard(d,{...params(null),slot:Number(slot.value),name:name.value,archetype:job.value,bodyType:body.value})),{class:'primary'}))));
    }
  }
  return page;
}

function openHeroDetail(s,ctx,h) {
  const known=s.heroes[h.id], army=playerArmies(s).find(a=>a.heroIds.includes(h.id)), county=counties.get(heroCountyId(s,h));
  const faction=factions.get(h.factionId), owned=h.factionId==='player';
  const statusMap={active:'在役',wounded:'养伤',captured:'被俘',dead:'阵亡'};
  let dlg;
  const closeAnd=fn=>()=>{dlg?.close();fn();};
  const nodes=[
    el('div',{class:'hero-sheet-head'},
      renderHeroPortrait(h,{size:'md'}),
      el('div',{class:'hero-sheet-info'},
        rowB(el('h3',{},h.name),badge(h.grade,h.grade==='S'||h.grade?.startsWith('SS')?'royal':h.grade==='A'?'ok':'')),
        note(h.title),
        row(badge(h.bodyType),badge(h.class)),
        note((faction?.name || (owned?s.player.name:'无主之地'))+(county?' · '+county.name:'')),
        known?badge((owned?'麾下 · ':'已入册 · ')+(statusMap[h.status] || h.status),owned?'ok':''):badge('正史档案'))),
    el('p',{class:'note'},h.brief || CANONICAL_HEROES_BY_ID.get(h.id)?.brief || '')
  ];
  if (known) {
    nodes.push(
      box(rowB(el('span',{class:'note'},'好感 '+h.affection),el('span',{class:'note'},'忠诚 '+h.loyalty+' · 内阁'+tierLabel(h.cabinetTier))),
        meterBar(h.affection,100,'crimson'),
        statsPills(E.getHeroEffectiveStats(s,h.id)),
        note('穿戴：'+(Object.values(h.equipment).map(id=>s.inventory.items.find(i=>i.id===id)?.name).filter(Boolean).join('、') || '无'))));
    if (h.facts?.length) nodes.push(box(el('h4',{},'羁绊与事实记忆'),...h.facts.map(note)));
    if (h.auditFlag) nodes.push(badge('野生高阶 · 待审计','warn'));
  }
  const ops=el('div',{class:'row'});
  if (county) ops.append(btn('定位驻地',closeAnd(()=>ctx.openTab('map',county.id)),{class:'sm'}));
  if (known && owned) {
    ops.append(btn('武器配装',closeAnd(()=>ctx.openTab('armory',h.id)),{class:'sm'}),
      btn('圣契破阶',closeAnd(()=>ctx.openTab('holyPact',h.id)),{class:'sm'}));
    if (h.status==='active' && h.grade!=='NONE') {
      ops.append(btn(army?'撤离随军':'加入主力军团',async()=>{
        await ctx.act(d=>{
          if(army){const a=d.armies.find(x=>x.id===army.id);a.heroIds=a.heroIds.filter(id=>id!==h.id);}
          else {const armies=playerArmies(d);if(armies.flatMap(a=>a.heroIds).length>=6) throw Error('随军英雄已满6人');armies[0].heroIds.push(h.id);}
        });
        dlg?.close();
      },{class:'primary sm'}));
    }
  }
  ops.append(btn('关闭',()=>dlg?.close(),{class:'sm'}));
  nodes.push(ops);
  dlg=ctx.showSheet(h.name,nodes);
}

export function heroesPage(s,ctx) {
  const {state,update}=ctx;
  const ownedCount=Object.values(s.heroes).filter(h=>h.factionId==='player').length;
  const mode=state.heroMode || (ownedCount?'roster':'canonical'), filter=state.heroFaction || '';
  const pool=new Map([...CANONICAL_HEROES_BY_ID,...Object.entries(s.heroes)]);
  const list=[...pool.values()].filter(h=>{
    if(mode==='roster' && h.factionId!=='player') return false;
    if(mode==='canonical' && !CANONICAL_HEROES_BY_ID.has(h.id)) return false;
    const fid=mode==='canonical'?CANONICAL_HEROES_BY_ID.get(h.id).factionId:h.factionId;
    return !filter || filter===fid;
  });
  const statusMap={active:'在役',wounded:'养伤',captured:'被俘',dead:'阵亡'};

  const cards=list.map(h=>{
    const known=s.heroes[h.id], army=playerArmies(s).find(a=>a.heroIds.includes(h.id));
    const faction=factions.get(h.factionId), owned=h.factionId==='player';
    const stateTag=known?(army?'随军':(owned?(statusMap[h.status]||'麾下'):'已入册')):'史册';
    const media=el('div',{class:'hcard-media'},
      renderHeroPortrait(h,{size:'md'}),
      el('span',{class:'hcard-grade g-'+h.grade},h.grade),
      el('span',{class:'hcard-state'+(owned?' owned':'')},stateTag),
      el('div',{class:'hcard-grad'},el('strong',{},h.name),el('small',{},h.title)));
    const body=el('div',{class:'hcard-body'},
      el('div',{class:'hcard-sub'},h.bodyType+' · '+h.class),
      el('div',{class:'hcard-sub'},faction?.name || (owned?s.player.name:'无主之地')),
      known?el('div',{class:'hcard-bars'},
        el('div',{class:'hcard-bar-row'},el('span',{},'好感'),meterBar(h.affection,100,'crimson')),
        el('div',{class:'hcard-bar-row'},el('span',{},'忠诚'),meterBar(h.loyalty,100,'gold'))):
      el('div',{class:'hcard-sub'},'点击查看史册详情 ›'));
    const card=el('button',{type:'button',class:'hcard','data-hero':h.id,onclick:()=>openHeroDetail(s,ctx,h)},media,body);
    card.style.borderTop='3px solid '+(faction?.color || s.player.factionColor);
    if(h.id===state.hero){card.classList.add('selected');card.dataset.focus='1';}
    return card;
  });

  const factionChips=[['','全部势力'],...(mode==='canonical'?[]:[['player','麾下']]),...choices([...factions.values()])];
  return section('群芳与英雄名册',
    pills([['roster','麾下',ownedCount],['canonical','正史二十芳',20],['all','全部',pool.size]],mode,id=>{state.heroMode=id;state.heroFaction='';update();}),
    pills(factionChips,filter,v=>{state.heroFaction=v;update();}),
    cards.length?el('div',{class:'hero-wall'},cards):none('暂无符合条件的英雄。'));
}
