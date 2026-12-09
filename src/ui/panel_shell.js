import theme from './theme.css';
import { el,btn,field,box,row,note,section,select } from './dom.js';
import { createWizard } from './wizard.js';
import { cabinetPage,landPage,armiesPage,heroesPage } from './management.js';
import { advanceSeason } from '../core/economy_engine.js';
import { displayTitle } from '../core/schema.js';
import { captivesPage,holyPactPage,armoryPage,diplomacyPage } from './specialist_pages.js';
import { showDiceModal } from './dice_modal.js';
import { locateMap,mapPage } from '../map/map_view.js';
import { locateTech,techPage } from '../tech/tech_view.js';
import { battlePage,duelPage,enterEncounter } from '../battle/battle_view.js';
import { livingWorldPage,subApiSettings } from '../subapi/living_world_view.js';

export const ticket2BTabs={captives:captivesPage,holyPact:holyPactPage,armory:armoryPage,diplomacy:diplomacyPage};
const tabs={cabinet:'内政',land:'领地',armies:'军团与征训',heroes:'英雄',settings:'设置',
  captives:'伤俘',holyPact:'圣契',armory:'武器库',diplomacy:'外交商路',map:'地图',tech:'科技',battle:'会战',duel:'斗将',livingWorld:'活世界'};
export function mountPanel(doc,adapter,hooks,sendOpening,sendReport) {
  const host=doc.createElement('div');host.id='elohia-panel-host';
  const shadow=host.attachShadow({mode:'open'}), style=el('style',{},theme);
  const ball=btn('',()=>{if(!dragged) openPanel(); dragged=false;},{class:'ball','aria-label':'打开艾洛希亚面板'});
  const panel=el('div',{class:'panel',role:'region','aria-label':'艾洛希亚领主管理'}), view=el('div',{class:'content'});
  const toast=el('div',{class:'toast',role:'status',hidden:true});
  shadow.append(style,ball,panel);doc.body.append(host);
  let tab='cabinet', opened=false, wizard=null, wasInitialized=null, current=null, dragged=false, scroll=0;
  const state={};
  hooks.openMap=target=>openTab('map',target);
  hooks.openTech=target=>openTab('tech',target);
  hooks.openLivingWorld=target=>openTab('livingWorld',target);
  for(const [key,hook] of [['battle','openBattle'],['duel','openDuel']]) hooks[hook]=(data,mode)=>
    data?enterEncounter(current || adapter.getSave(),context(),key,data,mode):openTab(key);
  function notify(text) {toast.textContent=text;toast.hidden=!text;if(!opened) openPanel();}
  function close() {opened=false;panel.hidden=true;ball.hidden=false;ball.focus();}
  function openPanel() {opened=true;render();panel.querySelector('button')?.focus({preventScroll:true});}
  function openTab(id,target) {
    if (!Object.hasOwn(tabs,id)) return;
    tab=id;scroll=0;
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
    const dialog=el('dialog',{'aria-label':title},el('h3',{},title),...lines.map(line=>el('p',{},line)),btn('合上季报',()=>dialog.close()));
    dialog.addEventListener('close',()=>dialog.remove(),{once:true});
    shadow.append(dialog);dialog.showModal();
  }
  function confirmChange(title,description) {
    return new Promise(resolve=>{
      const dialog=el('dialog',{'aria-label':title},el('h3',{},title),el('p',{},description),
        row(btn('取消',()=>dialog.close()),btn('确认',()=>dialog.close('confirm'),{class:'primary'})));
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
    const importButton=btn('导入存档 JSON',()=>file.click());
    if (!initialized) return row(file,importButton);
    return row(file,btn('导出存档 JSON',exportBackup),importButton,
      btn('重置开局向导',async()=>{
        if (!await confirmChange('重新开局？','当前战役和楼层快照将清空，聊天消息会保留。')) return;
        try {await adapter.resetCampaign();}catch(error){notify(error.message);}
      }));
  }
  async function season() {
    const report=await act(d=>advanceSeason(d));
    if(report) modal('千后'+report.year+'年 · '+'春夏秋冬'[report.season-1]+'季报',[
      '金库变动　'+report.goldDelta.toLocaleString()+' 辉银','本季营收净额　'+report.operatingIncome.toLocaleString(),
      '竣工　'+(report.completedBuildings.join('、') || '无'),'结训　'+(report.completedTraining.join('、') || '无'),
      ...report.arrivals,...report.rebellionEvents,...report.exhaustionWarnings.map(u=>u+' · 精元衰竭预警'),
      '伤员归队　'+(report.captives?.returned || 0)+' 人',...(report.captives?.returnedHeroes || []).map(n=>n+' 已康复'),
      '商路入账　'+(report.trade?.income || 0)+' 辉银',...(report.trade?.routes || []).map(r=>r.name+'　d20 '+r.check.rawRoll+' / DC '+r.check.dc+'　+'+r.income),
      ...(report.trade?.expired || []).map(n=>n+' 到期')]);
    return report;
  }
  function context() {
    return {state,act,update:()=>{scroll=view.scrollTop;render();},openTab,notify,confirm:confirmChange,sendReport,
      readRecentMessages:adapter.readRecentMessages,getLatestFloor:adapter.getLatestFloor,
      dice:(title,check,detail)=>showDiceModal(shadow,title,check,detail)};
  }
  function render() {
    const s=current || adapter.getSave(), f=s.player.financeCache, seasonLabel='春夏秋冬'[s.time.season-1];
    if (wasInitialized!==s.meta.initialized) {wizard=null;wasInitialized=s.meta.initialized;}
    ball.replaceChildren('⚔️ 艾洛希亚',el('small',{},seasonLabel+'季'));ball.hidden=opened;panel.hidden=!opened;
    if (!opened) return;
    panel.classList.toggle('map-active',tab==='map' && s.meta.initialized);
    panel.classList.toggle('map-wide',panel.classList.contains('map-active') && !!state.map?.wide);
    panel.classList.toggle('tech-wide',tab==='tech' && s.meta.initialized && !!state.tech?.wide);
    const mast=el('div',{class:'mast'},el('strong',{class:'brand'},'艾洛希亚'),note(s.meta.initialized?s.player.name+' · '+displayTitle(s.player):'开局向导'),btn('收起',close));
    if (!s.meta.initialized) {
      mast.append(backupControls(false));
      wizard ??= createWizard(async(options,send)=>{await adapter.initialize(options);
        if (send) try {await sendOpening(options);} catch(error){notify('开局已保存，发送指令失败 · '+error.message);}});
      panel.replaceChildren(mast,toast,...wizard);
      return;
    }
    const ledger='直辖税 '+f.directTaxMonthly+' / 纳贡 '+f.vassalTributeMonthly+' / 贸易 '+f.tradeMonthly+
      ' / 军费 '+f.armyUpkeepMonthly+' / 建筑 '+f.buildingUpkeepMonthly+' / 上缴 '+f.overlordTributeMonthly;
    const status=el('div',{class:'status'},el('b',{},s.time.year+'年 · '+seasonLabel),el('span',{title:ledger,tabIndex:0},'辉银 '+s.player.treasury.toLocaleString()),
      el('span',{},'月净 '+(f.netMonthly>=0?'+':'')+f.netMonthly.toLocaleString()),el('span',{class:f.overDomainPenaltyPct?'over':''},'直辖 '+f.directDomainCount+'/'+f.directDomainCap),
      el('span',{},'声望 '+s.player.reputation),el('span',{},'AE '+s.tech.aeLevel.toFixed(1)),btn('⏭️ 推进一季',season));
    const nav=el('nav',{class:'tabs','aria-label':'管理页签'},Object.entries(tabs).map(([id,label])=>btn(label,()=>openTab(id),{'aria-pressed':id===tab})));
    const ctx=context();
    const pages={cabinet:cabinetPage,land:landPage,armies:armiesPage,heroes:heroesPage,map:mapPage,tech:techPage,battle:battlePage,duel:duelPage,livingWorld:livingWorldPage,...ticket2BTabs};
    let page;
    if (tab==='cabinet') page=cabinetPage(s,act);
    else if (pages[tab]) page=pages[tab](s,ctx);
    else if (tab==='settings') page=section('设置',field('难度',select([['story','故事'],['realistic','写实'],['ironman','铁人']],s.meta.difficulty,v=>act(d=>{d.meta.difficulty=v;}))),
      box(el('h4',{},'当前聊天存档'),note('版本 '+s.meta.schemaVersion+' · 已保留 '+Object.keys(s.snapshots.checkpoints).length+' 个楼层快照'),backupControls()),
      subApiSettings(s,ctx),box(el('h4',{},'月度收支'),note(ledger)));
    view.replaceChildren(page);
    panel.replaceChildren(mast,status,nav,toast,view);view.scrollTop=scroll;
    nav.querySelector('[aria-pressed=true]')?.scrollIntoView({block:'nearest',inline:'nearest'});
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
    clearEncounters:()=>{delete state.battle;delete state.duel;},
    update:s=>{scroll=view.scrollTop;current=s;render();},resetView:()=>{
      wasInitialized=null;wizard=null;tab='cabinet';toast.hidden=true;view.scrollTop=0;
      for (const dialog of shadow.querySelectorAll('dialog')) dialog.close();
      Object.keys(state).forEach(k=>delete state[k]);
    }};
}
