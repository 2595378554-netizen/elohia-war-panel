import theme from './theme.css';
import { el,btn,field,box,row,rowB,note,section,select,icon,pills,getTheme,setTheme,applyHostTheme,getUnlocks } from './dom.js';
import { createWizard,flagSvg } from './wizard.js';
import { cabinetPage,landPage,armiesPage,heroesPage } from './management.js';
import { advanceSeason } from '../core/economy_engine.js';
import { getHolyPactStatus } from '../core/holy_pact_engine.js';
import { ORIGINS,displayTitle } from '../core/schema.js';
import { COUNTIES_BY_ID,PROVINCES_BY_ID,FACTIONS_BY_ID } from '../core/static_data.js';
import { playerArmies,ROLES } from '../core/model.js';
import { captivesPage,holyPactPage,armoryPage,diplomacyPage } from './specialist_pages.js';
import { showDiceModal } from './dice_modal.js';
import { locateMap,mapPage } from '../map/map_view.js';
import { locateTech,techPage } from '../tech/tech_view.js';
import { battlePage,duelPage,enterEncounter } from '../battle/battle_view.js';
import { livingWorldPage,subApiSettings } from '../subapi/living_world_view.js';
import { panelUpdateCard } from './panel_update_view.js';

export const ticket2BTabs={captives:captivesPage,holyPact:holyPactPage,armory:armoryPage,diplomacy:diplomacyPage};
const ALL_TABS=new Set(['home','cabinet','land','armies','heroes','settings','captives','holyPact','armory','diplomacy','map','tech','battle','duel','livingWorld']);
const DOCK_GROUPS=[
  {id:'gov',label:'朝政',ic:'crown',tabs:[['home','总览'],['cabinet','内阁'],['land','领地'],['tech','科技']]},
  {id:'mil',label:'军务',ic:'sword',tabs:[['armies','军团'],['captives','伤俘'],['armory','武器库'],['battle','会战'],['duel','斗将']]},
  {id:'her',label:'群芳',ic:'heart',tabs:[['heroes','图鉴'],['holyPact','圣契']]},
  {id:'map',label:'舆图',ic:'map',tabs:[['map','舆图']]},
  {id:'wld',label:'天下',ic:'globe',tabs:[['livingWorld','活世界'],['diplomacy','外交商路']]}
];
const GROUP_BY_TAB=Object.fromEntries(DOCK_GROUPS.flatMap(g=>g.tabs.map(([id])=>[id,g.id])));

function fmtGold(n) {
  const x=Math.round(Number(n)||0),a=Math.abs(x),sg=x<0?'-':'';
  return a>=100000?sg+(a/10000).toFixed(1).replace(/\.0$/,'')+'万':sg+a.toLocaleString();
}
function homePage(s,ctx,seasonFn) {
  const p=s.player,f=p.financeCache,seasonLabel='春夏秋冬'[s.time.season-1],u=getUnlocks(s);
  const county=COUNTIES_BY_ID.get(p.location.countyId),prov=PROVINCES_BY_ID.get(p.location.provinceId);
  const fac=FACTIONS_BY_ID.get(prov?.factionId)?.name || '无主之地';
  const origin=ORIGINS[p.originId]?.name || '自定义';
  const armies=playerArmies(s),totalTroops=armies.reduce((n,a)=>n+a.units.reduce((m,u)=>m+u.count,0),0);
  const owned=Object.values(s.heroes).filter(h=>h.factionId==='player');
  const activeHeroes=owned.filter(h=>h.status==='active').length,woundedHeroes=owned.filter(h=>h.status==='wounded').length;

  const banner=el('div',{class:'hero-banner'},
    el('div',{class:'banner-top'},
      el('div',{class:'banner-crest'},flagSvg(p.bannerIcon,p.factionColor)),
      el('div',{class:'mast-title'},
        el('h2',{},p.name+' · '+displayTitle(p)),
        note('千后 '+s.time.year+' 年 · '+seasonLabel+'季 · '+fac+' · '+(county?.name || '')+' · '+p.location.holdingName))),
    el('div',{class:'banner-meta'},
      el('span',{class:'banner-tag'},origin+'出身'),
      el('span',{class:'banner-tag'},p.heroClass),
      el('span',{class:'banner-tag'},p.seedTier+'精元'),
      el('span',{class:'banner-tag'},'声望 '+p.reputation),
      el('span',{class:'banner-tag'},'AE '+s.tech.aeLevel.toFixed(1))),
    el('div',{class:'banner-ops'},
      btn([icon('pin'),'定位驻地'],()=>ctx.openTab('map',p.location.countyId)),
      btn([icon('quill'),'暗鸦与密信'],()=>ctx.openTab('livingWorld','crow')),
      btn([icon('scroll'),'编年史'],()=>ctx.openTab('livingWorld','chronicle'))));

  const kpis=el('div',{class:'kpi-grid'},
    btn([el('small',{},'国库辉银'),el('b',{},fmtGold(p.treasury)),el('span',{},'月净 '+(f.netMonthly>=0?'+':'')+fmtGold(f.netMonthly))],
      ()=>ctx.openTab('settings'),{class:'kpi-card '+(f.netMonthly>=0?'pos':'neg')}),
    u.hasAnyLand?
      btn([el('small',{},'直辖领地'),el('b',{},f.directDomainCount+' / '+f.directDomainCap),
        el('span',{},f.overDomainPenaltyPct?'超限 −'+f.overDomainPenaltyPct+'%':(u.hasDirectCounty?'共 '+Object.keys(s.territories).length+' 郡':'村镇飞地 · 待谋整郡'))],
        ()=>ctx.openTab('land'),{class:'kpi-card'+(f.overDomainPenaltyPct?' warn':'')}):
      btn([el('small',{},'领主阶位'),el('b',{},displayTitle(p)),el('span',{},'游历起家 · 尚无领地')],
        ()=>ctx.openTab('map',p.location.countyId),{class:'kpi-card'}),
    btn([el('small',{},'麾下兵力'),el('b',{},totalTroops.toLocaleString()),el('span',{},totalTroops?armies.length+' 支现役军团':'孤身游历')],
      ()=>ctx.openTab('armies'),{class:'kpi-card'}),
    btn([el('small',{},'麾下群芳'),el('b',{},activeHeroes+' / '+owned.length),el('span',{},woundedHeroes?woundedHeroes+' 人休养中':'二十正史图鉴')],
      ()=>ctx.openTab('heroes'),{class:'kpi-card'}));

  const todos=[];
  if (ctx.state.battle && !ctx.state.battle.settled) todos.push(['sword','崩心沙盘有未结算会战','返回战局','battle',true]);
  if (ctx.state.duel && !ctx.state.duel.settled) todos.push(['sword','阵前斗将尚未结算','继续斗将','duel',true]);
  if (f.overDomainPenaltyPct) todos.push(['alert','直辖领地超限，税收罚 −'+f.overDomainPenaltyPct+'%','前往分封','land',true]);
  if (!u.hasDirectCounty) todos.push(['target','阶段目标：谋取首座整郡直辖领地，解锁内阁、建设、科研与国交','查看舆图','map',false]);
  if (s.captives.vipHeroes.length) todos.push(['crown','当前有 '+s.captives.vipHeroes.length+' 位贵宾在押待处置','劝降 / 索赎','captives',false]);
  const pactReady=owned.filter(h=>getHolyPactStatus(s,h.id).eligible).length;
  if (pactReady) todos.push(['star',pactReady+' 位麾下英雄满足圣契破阶条件','前往破阶','holyPact',false]);
  const emptySeats=Object.keys(ROLES).filter(r=>!s.cabinet[r]?.heroId).length;
  const appointedIds=new Set(Object.values(s.cabinet).map(c=>c.heroId).filter(Boolean));
  if (u.cabinet && emptySeats && owned.some(h=>h.status==='active' && !appointedIds.has(h.id))) {
    todos.push(['users','内阁尚有 '+emptySeats+' 席空缺，有闲置英雄可任命','任命大臣','cabinet',false]);
  }
  if (s.livingWorld.pinnedForMain.length) {
    todos.push(['flag','本轮已置顶 '+s.livingWorld.pinnedForMain.length+' / 3 条活世界动态将送入主线','管理置顶','livingWorld',false]);
  }
  const todoBox=section('御前奏报',todos.length?el('div',{class:'todo-strip'},todos.slice(0,5).map(([ic,txt,actLabel,target,urgent])=>
    btn([el('span',{class:'todo-ico'},icon(ic)),el('span',{class:'todo-txt'},txt),el('small',{},actLabel+' ›')],()=>ctx.openTab(target),{class:'todo-item'+(urgent?' urgent':'')}))):
    el('p',{class:'todo-calm'},'四境安宁，暂无急务。'));

  const recent=s.chronicle.slice(-3).reverse();
  const chronicleSec=section('近期帝国纪事',
    ...(recent.length?recent.map(e=>box(
      rowB(el('h4',{},e.title),el('small',{},'千后 '+e.year+'年·'+'春夏秋冬'[e.season-1])),
      note(e.location || ''),el('p',{},e.summary),e.epicLine?el('blockquote',{},e.epicLine):null)):[note('踏入艾洛希亚后的重要事件将铭刻于此。')]),
    btn('前往编年史铭刻与活世界 ›',()=>ctx.openTab('livingWorld','chronicle'),{class:'sm'}));

  return el('div',{class:'home'},banner,kpis,el('div',{class:'home-cols'},todoBox,chronicleSec));
}

export function mountPanel(doc,adapter,hooks,sendOpening,sendReport,updater) {
  const updateCard=panelUpdateCard(updater);
  const host=doc.createElement('div');host.id='elohia-panel-host';
  let currentTheme=getTheme();
  applyHostTheme(host,currentTheme);
  const shadow=host.attachShadow({mode:'open'}), style=el('style',{},theme);
  const ball=btn('',()=>{if(!dragged) openPanel(); dragged=false;},{class:'ball','aria-label':'打开艾洛希亚面板'});
  const panel=el('div',{class:'panel',role:'region','aria-label':'艾洛希亚领主管理'}), view=el('div',{class:'content'});
  view.addEventListener('scroll',()=>{const y=view.scrollTop;if(y>64)panel.classList.add('scrolled');else if(y<12)panel.classList.remove('scrolled');},{passive:true});
  const toast=el('div',{class:'toast',role:'status',hidden:true});
  const scrim=el('div',{class:'scrim',hidden:true,'aria-hidden':'true',onclick:()=>close()});
  shadow.append(style,ball,scrim,panel,toast);doc.body.append(host);
  let tab='home', lastTab='', opened=false, wizard=null, wasInitialized=null, current=null, dragged=false, scroll=0, toastTimer=null;
  const state={};
  const lastGroupTab={gov:'home',mil:'armies',her:'heroes',map:'map',wld:'livingWorld'};

  hooks.openMap=target=>openTab('map',target);
  hooks.openTech=target=>openTab('tech',target);
  hooks.openLivingWorld=target=>openTab('livingWorld',target);
  for(const [key,hook] of [['battle','openBattle'],['duel','openDuel']]) hooks[hook]=(data,mode)=>
    data?enterEncounter(current || adapter.getSave(),context(),key,data,mode):openTab(key);

  function notify(text) {
    clearTimeout(toastTimer);
    toast.textContent=text || '';
    toast.hidden=!text;
    if (text) toastTimer=setTimeout(()=>{toast.hidden=true;},3000);
  }
  function showStamp(text) {
    if (!text) return;
    const s=el('div',{class:'seal-stamp','aria-hidden':'true'},text);
    shadow.append(s);
    setTimeout(()=>s.remove(),960);
  }
  function close() {opened=false;panel.classList.remove('opening');panel.hidden=true;scrim.hidden=true;ball.hidden=false;ball.focus();}
  function openPanel() {
    const fresh=!opened;
    opened=true;render();
    if (fresh) {panel.classList.remove('opening');void panel.offsetWidth;panel.classList.add('opening');}
    panel.querySelector('button')?.focus({preventScroll:true});
  }
  function toggleTheme() {
    currentTheme=setTheme(currentTheme==='dark'?'light':'dark');
    applyHostTheme(host,currentTheme);
    doc.dispatchEvent(new CustomEvent('elohia-theme-change',{detail:currentTheme}));
    render();
  }
  function openTab(id,target) {
    if (!ALL_TABS.has(id)) return;
    tab=id;scroll=0;
    const grp=GROUP_BY_TAB[id];
    if (grp) lastGroupTab[grp]=id;
    if (id==='map') locateMap(state,target);
    if (id==='tech') locateTech(state,target);
    if (id==='livingWorld' && ['crow','letters','market','blueprints','chronicle'].includes(target)) {
      state.world ??= {busy:new Set()};state.world.tab=target;
    }
    if (id==='heroes' && target) {state.hero=target;state.heroMode='all';state.heroFaction='';}
    if (id==='armory' && current?.heroes[target]) state.equipHero=target;
    if (id==='land' && target) state.land=target;
    if (id==='armies' && target) state.army=target;
    if (id==='diplomacy' && target) state.diplo=target;
    state.target=target;openPanel();
    view.querySelector('[data-focus]')?.scrollIntoView({block:'nearest'});
    if (target) view.querySelector('[data-focus]')?.focus({preventScroll:true});
  }
  const act=async fn=>{
    try {return await adapter.commitPanelAction(fn);}
    catch(error){notify(error.message);}
  };
  function modal(title,lines) {
    const dialog=el('dialog',{'aria-label':title},el('h3',{},title),...lines.map(line=>el('p',{},line)),
      rowB(btn('合上季报',()=>dialog.close(),{class:'primary'})));
    dialog.addEventListener('close',()=>dialog.remove(),{once:true});
    shadow.append(dialog);dialog.showModal();
  }
  function showSheet(title,nodes) {
    const dialog=el('dialog',{'aria-label':title},...nodes);
    dialog.addEventListener('close',()=>dialog.remove(),{once:true});
    shadow.append(dialog);dialog.showModal();
    return dialog;
  }
  function confirmChange(title,description) {
    return new Promise(resolve=>{
      const dialog=el('dialog',{'aria-label':title},el('h3',{},title),el('p',{},description),
        rowB(btn('取消',()=>dialog.close()),btn('确认',()=>dialog.close('confirm'),{class:'primary'})));
      dialog.addEventListener('close',()=>{resolve(dialog.returnValue==='confirm');dialog.remove();},{once:true});
      shadow.append(dialog);dialog.showModal();
    });
  }
  function exportBackup() {
    const url=URL.createObjectURL(new Blob([adapter.exportSave()],{type:'application/json'}));
    const link=el('a',{href:url,download:'艾洛希亚-'+current.time.year+'年-'+current.time.season+'季.json'});
    shadow.append(link);link.click();link.remove();
    setTimeout(()=>URL.revokeObjectURL(url),30000);
  }
  function backupControls(initialized=true) {
    const file=el('input',{type:'file',accept:'.json,application/json',hidden:true,'aria-label':'选择艾洛希亚存档'});
    file.onchange=async()=>{
      const selected=file.files[0];if (!selected) return;
      try {
        const json=await selected.text();
        if (!file.isConnected) return;
        if (await confirmChange('导入存档 JSON？',selected.name+' 将替换本聊天的战役进度，并以当前楼层建立新的回溯基线。')) {
          await adapter.importSave(json);notify('存档已导入。');
        }
      } catch(error){notify('导入失败 · '+error.message);}finally{file.value='';}
    };
    const importButton=btn('导入存档',()=>file.click(),{class:'sm'});
    if (!initialized) return row(file,importButton);
    return row(file,btn('导出存档 JSON',exportBackup,{class:'sm'}),importButton,
      btn('重置开局向导',async()=>{
        if (!await confirmChange('重新开局？','当前战役和楼层快照将清空，聊天消息会保留。')) return;
        try {await adapter.resetCampaign();}catch(error){notify(error.message);}
      },{class:'sm'}));
  }
  function seasonReport(report) {
    const sl='春夏秋冬'[report.season-1], title='千后'+report.year+'年 · '+sl+'季报';
    const sign=n=>(n>=0?'+':'−')+fmtGold(Math.abs(Number(n)||0));
    const tr=report.trade || {}, cap=report.captives || {};
    const line=(ic,text,tone='')=>el('li',{class:'rep-line'+(tone?' '+tone:'')},icon(ic),el('span',{},text));
    const stat=(ic,label,value,tone='')=>el('li',{class:'rep-row'+(tone?' '+tone:'')},icon(ic),el('span',{},label),el('b',{},value));
    const block=(name,rows)=>rows.length?el('div',{class:'rep-sec'},el('h4',{},name),el('ul',{},rows)):null;
    const works=[
      ...report.completedBuildings.map(n=>line('hammer','竣工 · '+n,'ok')),
      ...report.completedTraining.map(n=>line('sword','结训 · '+n,'ok')),
      ...(cap.returned?[line('med','伤员归队 '+cap.returned+' 人','ok')]:[]),
      ...(cap.returnedHeroes || []).map(n=>line('heart',n+' 已康复归队','ok'))];
    const events=[...report.arrivals.map(t=>line('flag',t)),...report.rebellionEvents.map(t=>line('alert',t,'bad')),
      ...report.exhaustionWarnings.map(u=>line('alert',u+' · 精元衰竭预警','bad'))];
    const trade=[...(tr.routes || []).map(r=>stat(r.check?.passed===false?'close':'check',r.name+'　检定 '+r.check.rawRoll+(r.check.mod?(r.check.mod>0?'+':'')+r.check.mod:'')+' / 难度 '+r.check.dc,'+'+fmtGold(r.income),r.check?.passed===false?'bad':'ok')),
      ...(tr.expired || []).map(n=>line('close',n+' 商约到期'))];
    let dlg;
    const done=btn('合上季报',()=>dlg.close(),{class:'primary'});
    dlg=showSheet(title,[
      el('div',{class:'rep-head'},el('div',{class:'rep-seal'},sl),el('div',{},el('small',{},'御前季报 · 呈阅'),el('h3',{},title))),
      el('div',{class:'rep-hero'},
        el('div',{class:report.goldDelta>=0?'pos':'neg'},el('small',{},'金库变动'),el('b',{},sign(report.goldDelta)),el('span',{},'辉银')),
        el('div',{class:report.operatingIncome>=0?'pos':'neg'},el('small',{},'本季营收净额'),el('b',{},sign(report.operatingIncome)),el('span',{},'辉银')),
        el('div',{},el('small',{},'商路入账'),el('b',{},sign(tr.income || 0)),el('span',{},(tr.routes || []).length+' 条商路'))),
      block('工事与军务',works),block('天下动静',events),block('商路账目',trade),
      !works.length && !events.length && !trade.length?el('p',{class:'note rep-calm'},'本季四境无事，诸务平稳。'):null,
      el('div',{class:'rep-foot'},done)]);
    dlg.classList.add('report-sheet');
    done.focus();
  }
  async function season() {
    const report=await act(d=>advanceSeason(d));
    if(report) {
      showStamp('千后'+report.year+' · '+'春夏秋冬'[report.season-1]+'季');
      setTimeout(()=>seasonReport(report),520);
    }
    return report;
  }
  function context() {
    return {state,act,update:()=>{scroll=view.scrollTop;render();},openTab,notify,confirm:confirmChange,showSheet,sendReport,
      readRecentMessages:adapter.readRecentMessages,getLatestFloor:adapter.getLatestFloor,
      dice:(title,check,detail)=>showDiceModal(shadow,title,check,detail)};
  }
  function render() {
    const s=current || adapter.getSave(), f=s.player.financeCache, seasonLabel='春夏秋冬'[s.time.season-1];
    if (wasInitialized!==s.meta.initialized) {wizard=null;wasInitialized=s.meta.initialized;}
    ball.replaceChildren(el('span',{class:'ball-crest'},flagSvg(s.player.bannerIcon,s.player.factionColor)),el('small',{},seasonLabel));
    ball.title='艾洛希亚 · 千后'+s.time.year+'年'+seasonLabel+'季';ball.hidden=opened;panel.hidden=!opened;scrim.hidden=!opened;
    if (!opened) return;
    panel.classList.toggle('is-wizard',!s.meta.initialized);
    panel.classList.toggle('map-active',tab==='map' && s.meta.initialized);
    panel.classList.toggle('map-wide',panel.classList.contains('map-active') && !!state.map?.wide);
    panel.classList.toggle('tech-wide',tab==='tech' && s.meta.initialized && !!state.tech?.wide);

    const themeBtn=btn(icon(currentTheme==='dark'?'sun':'moon'),toggleTheme,{class:'icon-btn',title:currentTheme==='dark'?'切暖羊皮纸日间主题':'切暗夜黑金主题','aria-label':'切换主题'});
    const closeBtn=btn(icon('close'),close,{class:'icon-btn',title:'收起面板','aria-label':'收起面板'});

    if (!s.meta.initialized) {
      const top=el('div',{class:'topbar'},el('div',{class:'mast'},
        el('div',{class:'mast-id'},el('div',{class:'crest-dot'},flagSvg(s.player.bannerIcon,s.player.factionColor)),
          el('div',{class:'mast-title'},el('strong',{class:'brand'},'艾洛希亚 2.0'),el('small',{},'自定义开局向导'))),
        el('div',{class:'mast-ops'},backupControls(false),themeBtn,closeBtn)));
      wizard ??= createWizard(async(options,send)=>{await adapter.initialize(options);
        if (send) try {await sendOpening(options);} catch(error){notify('开局已保存，发送指令失败 · '+error.message);}});
      panel.replaceChildren(top,...wizard);
      return;
    }

    const u=getUnlocks(s);
    const ledger='直辖税 '+f.directTaxMonthly+' / 纳贡 '+f.vassalTributeMonthly+' / 贸易 '+f.tradeMonthly+
      ' / 军费 '+f.armyUpkeepMonthly+' / 建筑 '+f.buildingUpkeepMonthly+' / 上缴 '+f.overlordTributeMonthly;
    const setBtn=btn(icon('gear'),()=>openTab(tab==='settings'?'home':'settings'),{class:'icon-btn','aria-pressed':tab==='settings',title:'设置与存档','aria-label':'设置与存档'});
    const top=el('div',{class:'topbar'},
      el('div',{class:'mast'},
        el('div',{class:'mast-id'},
          el('div',{class:'crest-dot'},flagSvg(s.player.bannerIcon,s.player.factionColor)),
          el('div',{class:'mast-title'},
            el('strong',{class:'brand'},s.player.name),
            el('small',{},displayTitle(s.player)+' · 千后'+s.time.year+'年 '+seasonLabel+'季'))),
        el('div',{class:'mast-ops'},themeBtn,setBtn,closeBtn)),
      el('div',{class:'econ-strip'},
        el('span',{class:'econ-chip',title:ledger},'辉银 ',el('b',{},fmtGold(s.player.treasury))),
        el('span',{class:'econ-chip '+(f.netMonthly>=0?'pos':'neg')},'月净 ',el('b',{},(f.netMonthly>=0?'+':'')+fmtGold(f.netMonthly))),
        u.hasAnyLand?el('span',{class:'econ-chip'+(f.overDomainPenaltyPct?' over':''),title:'直辖领地：当前 / 上限'},'直辖 ',el('b',{},f.directDomainCount+'/'+f.directDomainCap)):
          el('span',{class:'econ-chip'},'声望 ',el('b',{},String(s.player.reputation))),
        btn([icon('hourglass'),'推进一季'],season,{class:'primary season-btn'})));

    const activeGroup=GROUP_BY_TAB[tab];
    const groupObj=DOCK_GROUPS.find(g=>g.id===activeGroup);
    const lockMap={cabinet:!u.cabinet,land:!u.land,tech:!u.tech,captives:!u.captives,holyPact:!u.holyPact,diplomacy:!u.diplomacyAct};
    let subnav=null;
    if (groupObj && groupObj.tabs.length>1) {
      const visibleTabs=groupObj.tabs.filter(([id])=>{
        if (id==='battle') return !!state.battle || tab==='battle';
        if (id==='duel') return !!state.duel || tab==='duel';
        return true;
      }).map(([id,label])=>[id,lockMap[id]?[icon('lock','ic ic-xs'),label]:label]);
      subnav=el('div',{class:'subnav-bar'},pills(visibleTabs,tab,id=>openTab(id)));
    } else if (tab==='settings') {
      subnav=el('div',{class:'subnav-bar'},rowB(el('strong',{class:'subnav-title'},icon('gear'),'系统设置与存档'),btn('返回总览',()=>openTab('home'),{class:'sm'})));
    }

    const ctx=context();
    const pages={home:(sv,c)=>homePage(sv,c,season),cabinet:cabinetPage,land:landPage,armies:armiesPage,heroes:heroesPage,
      map:mapPage,tech:techPage,battle:battlePage,duel:duelPage,livingWorld:livingWorldPage,...ticket2BTabs};
    let page;
    if (tab==='cabinet') page=cabinetPage(s,act);
    else if (pages[tab]) page=pages[tab](s,ctx);
    else if (tab==='settings') page=section('战役设置与存档',
      box(field('战役难度',select([['story','故事模式'],['realistic','写实模式'],['ironman','铁人模式']],s.meta.difficulty,v=>act(d=>{d.meta.difficulty=v;}))),
        rowB(el('span',{class:'note'},'界面主题：'+(currentTheme==='dark'?'暗夜黑金':'暖羊皮纸鎏金')),btn(currentTheme==='dark'?'切为暖羊皮纸':'切为暗夜黑金',toggleTheme,{class:'sm'}))),
      box(el('h4',{},'当前聊天存档'),note('版本 '+s.meta.schemaVersion+' · 已保留 '+Object.keys(s.snapshots.checkpoints).length+' 个楼层快照'),backupControls()),
      subApiSettings(s,ctx),
      updateCard(),
      box(el('h4',{},'月度收支明细'),note(ledger)));
    if (page && tab!==lastTab && tab!=='map') page.classList.add('page-enter');
    lastTab=tab;
    view.replaceChildren(page);

    const milDot=(state.battle && !state.battle.settled?1:0)+(state.duel && !state.duel.settled?1:0)+s.captives.vipHeroes.length;
    const wldDot=s.livingWorld.pinnedForMain.length;
    const brand=el('div',{class:'dock-brand'},el('span',{class:'crest-dot'},flagSvg(s.player.bannerIcon,s.player.factionColor)),
      el('span',{},el('b',{},'艾洛希亚'),el('small',{},'御案 · 千后'+s.time.year+'年')));
    const dock=el('nav',{class:'dock','aria-label':'主导航'},brand,DOCK_GROUPS.map(g=>{
      const badgeCount=g.id==='mil'?milDot:g.id==='wld'?wldDot:0;
      const nextTab=(lastGroupTab[g.id]==='battle' && !state.battle) || (lastGroupTab[g.id]==='duel' && !state.duel)?'armies':lastGroupTab[g.id];
      return btn([icon(g.ic),el('span',{},g.label),badgeCount?el('span',{class:'dock-dot'},String(badgeCount)):null],
        ()=>openTab(activeGroup===g.id?g.tabs[0][0]:nextTab),{'aria-pressed':activeGroup===g.id});
    }));

    panel.replaceChildren(...[top,subnav,view,dock].filter(Boolean));
    view.scrollTop=scroll;
  }

  let drag=null;
  ball.addEventListener('pointerdown',e=>{
    if (e.button!==0) return;
    const r=ball.getBoundingClientRect();drag={x:e.clientX,y:e.clientY,left:r.left,top:r.top};dragged=false;
    ball.setPointerCapture(e.pointerId);
  });
  ball.addEventListener('pointermove',e=>{
    if (!drag) return;
    const dx=e.clientX-drag.x,dy=e.clientY-drag.y;
    if (!dragged && Math.hypot(dx,dy)<5) return;
    dragged=true;
    Object.assign(ball.style,{right:'auto',bottom:'auto',left:Math.max(0,Math.min(doc.documentElement.clientWidth-ball.offsetWidth,drag.left+dx))+'px',
      top:Math.max(0,Math.min(doc.documentElement.clientHeight-ball.offsetHeight,drag.top+dy))+'px'});
  });
  ball.addEventListener('lostpointercapture',()=>drag=null);
  panel.addEventListener('keydown',e=>{if(e.key==='Escape'){close();e.stopPropagation();}});
  return {openPanel,openTab,advanceSeason:season,notify,backupControls,
    destroy:()=>{clearTimeout(toastTimer);host.remove();},
    setActive:on=>{host.hidden=!on;if(!on && opened) close();},
    clearEncounters:()=>{delete state.battle;delete state.duel;},
    update:s=>{scroll=view.scrollTop;current=s;render();},resetView:()=>{
      wasInitialized=null;wizard=null;tab='home';lastTab='';toast.hidden=true;view.scrollTop=0;
      for (const dialog of shadow.querySelectorAll('dialog')) dialog.close();
      Object.keys(state).forEach(k=>delete state[k]);
    }};
}
