import { TECH_NODES_BY_ID as nodes,CIV_BRANCHES,CIV_ERAS,AE_BRANCHES,TECH_RULES as rules,TROOPS_BY_ID } from '../core/static_data.js';
import { getResearchOverview,getCustomResearchStatus,hostHeroBonus,attemptTechResearch,attemptCustomResearch,abandonActiveProject } from './tech_engine.js';
import { el,btn,row,field,note,select,check,input,getUnlocks,lockCard,section,icon} from '../ui/dom.js';
const TECH_IC={agri:'wheat',metal:'hammer',fort:'castle',trade:'coin',gov:'crown',armaments:'bolt',vitality:'drop',leyline:'gem',valkyrie:'crown'};

const names={civ:'常规文明',ae:'AE 超自然',custom:'自由研发槽'};
const states={locked:'未解锁',available:'可立项',active:'研发中',unlocked:'已掌握'};
const labels={directTaxPct:'直辖税收',vassalTributeBonusPct:'封臣纳贡',armyUpkeepDiscountPct:'军费减免',buildCostDiscountPct:'建筑减费',
  fortLevelBonus:'城防',directDomainCapBonus:'直辖上限',separatismDecayBonus:'季度分离消退',publicOrderBonus:'有效治安',popGrowthPct:'人口增速',
  devGrowthBonus:'季度发展',recruitCapBonusPct:'征兵额度',trainSeasonCut:'训练缩短（季）',tradeProfitPct:'商路收益',tradeRouteSlots:'商路槽',
  tradeRiskReduce:'商路风险减免',intelErrorReduce:'情报误差减免',fogRevealRadius:'视野（跳）',diploDcBonus:'外交检定',woundedRecoverPct:'疗养额度',
  captiveConvertPct:'收编率',heroRecoverCutSeasons:'英雄康复加速（季）',marchSpeedPct:'行军速度',techCostDiscountPct:'研发减费',techDcBonus:'研发检定',
  armyAtkBonusPct:'军团攻击',armyDefBonusPct:'军团防御',heavyCavChargeBonus:'重骑冲锋',pikeAntiCavBonus:'长枪反骑',rangedPierceBonus:'远程穿甲',
  siegePowerBonus:'攻城威力',siegeDefBonusPct:'守城防御',battleStartHandBonus:'起手牌',battleMoraleDmgPct:'士气伤害',battleMoraleDefPct:'士气抗性',
  battleEvolveRateBonus:'战场进化',duelHeroCapBonus:'斗将名额',supplyDaysBonus:'补给天数',famineResistPct:'饥荒抵抗'};
const money=n=>n.toLocaleString();
const tag=(name,cls='')=>el('span',{class:'tech-chip '+cls},name);
function svg(tag,attrs) {
  const n=document.createElementNS('http://www.w3.org/2000/svg',tag);
  for(const [k,v] of Object.entries(attrs)) n.setAttribute(k,v);
  return n;
}
function uiState(state) {
  return state.tech ??= {track:'civ',id:null,scale:1,dual:false,wide:false,host:'',doubled:false,
    draft:{name:'',effectDesc:'',track:'civ',tierId:'minor'},left:0,top:0};
}
export function locateTech(state,target) {
  const ui=uiState(state),n=nodes.get(target);
  if(n) {ui.track=n.track;ui.id=n.id;ui.reveal=true;}
  else if(Object.hasOwn(names,target)){ui.track=target;ui.id=null;ui.left=ui.top=0;}
}
function resume(ui,s) {
  const active=s.tech.activeProject;
  if(active.track==='custom') {
    const [,savedTrack,savedTier]=String(active.nodeId).split(':');
    const track=savedTrack || s.tech.seasonLock || 'civ',tierId=savedTier || rules.customResearchTiers.find(t=>t.dc===active.dc)?.id || 'minor';
    const event=s.chronicle.findLast(e=>e.category==='tech' && e.title==='研发受挫 · '+active.customName);
    ui.track='custom';ui.draft={name:active.customName,track,tierId,effectDesc:event?.summary || ''};
  } else {ui.track=active.track;ui.id=active.nodeId;ui.reveal=true;}
  ui.doubled=active.doubleFunded;ui.host=active.hostHeroId || '';
}
function branchRows(track){return track==='ae'?AE_BRANCHES:CIV_BRANCHES;}
const CARD_W=158,CARD_H=90,COL=184,ROW=108,LEFT=108;
function layout(track,y) {
  const branches=branchRows(track), list=[...nodes.values()].filter(n=>n.track===track);
  const heads=track==='ae'?Array.from({length:7},(_,i)=>'阶梯 '+(i+1)):CIV_ERAS.map(e=>e.name);
  const positions=new Map(),headers=[];
  let x=LEFT;
  heads.forEach((title,index)=>{
    const inPhase=list.filter(n=>(n.era ?? n.tier)===index+1);
    const branchCells=branches.map(b=>inPhase.filter(n=>n.branch===b.id).sort((a,b)=>a.col-b.col));
    const columns=Math.max(...branchCells.map(c=>c.length));
    headers.push({title,x,y,width:COL*columns});
    branchCells.forEach((cells,r)=>cells.forEach((node,i)=>positions.set(node.id,{x:x+COL*i,y:y+40+r*ROW})));
    x+=COL*columns;
  });
  return {positions,headers,branches,y,width:x,height:40+branches.length*ROW};
}
function position(node,x,y,w) {
  Object.assign(node.style,{left:x+'px',top:y+'px',width:w+'px'});return node;
}
function canvas(ui,overview,choose) {
  const tracks=ui.dual?['civ','ae']:[ui.track],plans=[];let height=0;
  for(const track of tracks){const plan=layout(track,height);plans.push(plan);height+=plan.height;}
  const width=Math.max(...plans.map(p=>p.width)),positions=new Map(plans.flatMap(p=>[...p.positions]));
  const ink=svg('svg',{width,height,'aria-hidden':true,class:'tech-links'});
  const board=el('div',{class:'tech-board'},ink);
  Object.assign(board.style,{width:width+'px',height:height+'px',transform:'scale('+ui.scale+')'});
  for(const plan of plans){
    for(const head of plan.headers) board.append(position(el('div',{class:'tech-ruler'},head.title),head.x,head.y,head.width-8));
    plan.branches.forEach((b,i)=>board.append(position(el('div',{class:'tech-branch'},el('b',{},icon(TECH_IC[b.id] || 'flask')),b.name),8,plan.y+50+i*ROW,92)));
  }
  for(const [id,b] of positions){
    const {node,state,quote}=overview.statuses.get(id);
    for(const pre of node.prereqs){
      const a=positions.get(pre);if(!a) continue;
      const fromState=overview.statuses.get(pre).state, acquired=fromState==='unlocked';
      const ready=acquired && (state==='available' || state==='active');
      const color=acquired && state==='unlocked'?'#e2c078':ready?'#4aa87b':'#5c4e3d';
      let d;
      if(a.y===b.y && b.x-a.x>COL){
        const x1=a.x+CARD_W,x2=b.x,center=a.y+CARD_H/2,lane=a.y-7;
        d='M'+x1+' '+center+' C'+(x1+15)+' '+center+' '+x1+' '+lane+' '+(x1+15)+' '+lane+
          ' H'+(x2-15)+' C'+x2+' '+lane+' '+(x2-15)+' '+center+' '+x2+' '+center;
      } else if(a.y===b.y){
        const x1=a.x+CARD_W,x2=b.x,y1=a.y+CARD_H/2,mid=(x1+x2)/2;
        d='M'+x1+' '+y1+' C'+mid+' '+y1+' '+mid+' '+y1+' '+x2+' '+y1;
      } else {
        const x1=a.x+CARD_W/2,x2=b.x+CARD_W/2,y1=a.y+CARD_H,y2=b.y,mid=(y1+y2)/2;
        d='M'+x1+' '+y1+' C'+x1+' '+mid+' '+x2+' '+mid+' '+x2+' '+y2;
      }
      ink.append(svg('path',{d,fill:'none',stroke:color,'stroke-width':2,'stroke-dasharray':color==='#5c4e3d'?'5 4':'none'}));
    }
    const card=btn([el('small',{},states[state]+(node.wonderReq?'　◇ 4.6+ 奇观':'')),el('strong',{},node.name),
      el('span',{},money(quote.paidGold)+' 辉银 · DC '+node.dc+(node.track==='ae'?' · AE '+node.aeReq.toFixed(1):''))],
      ()=>choose(node),{class:'tech-node '+state+(ui.id===id?' picked':''),'data-tech-id':id,'aria-pressed':ui.id===id});
    board.append(position(card,b.x,b.y,CARD_W));
  }
  const surface=el('div',{class:'tech-surface'},board);
  Object.assign(surface.style,{width:width*ui.scale+'px',height:height*ui.scale+'px'});
  const view=el('div',{class:'tech-canvas',tabIndex:0,'aria-label':'科技树画布，可横向拖动'},surface);
  view.addEventListener('scroll',()=>{if(view.isConnected){ui.left=view.scrollLeft;ui.top=view.scrollTop;}},{passive:true});
  requestAnimationFrame(()=>{
    if(!view.isConnected) return;
    const b=positions.get(ui.id);
    if(ui.reveal && b){view.scrollLeft=(b.x+CARD_W/2)*ui.scale-view.clientWidth/2;view.scrollTop=(b.y+CARD_H/2)*ui.scale-view.clientHeight/2;}
    else {view.scrollLeft=ui.left;view.scrollTop=ui.top;}
    ui.reveal=false;
  });
  let drag,suppress=false;
  view.addEventListener('pointerdown',e=>{
    if(e.pointerType!=='mouse' || e.button!==0) return;
    suppress=false;drag={id:e.pointerId,x:e.clientX,y:e.clientY,left:view.scrollLeft,top:view.scrollTop};
  });
  view.addEventListener('pointermove',e=>{
    if(!drag || !e.buttons) return;
    const dx=e.clientX-drag.x,dy=e.clientY-drag.y;
    if(!suppress && Math.hypot(dx,dy)<5) return;
    suppress=true;view.setPointerCapture(drag.id);view.scrollLeft=drag.left-dx;view.scrollTop=drag.top-dy;
  });
  view.addEventListener('pointerup',()=>drag=null);
  view.addEventListener('pointercancel',()=>{drag=null;suppress=false;});
  view.addEventListener('click',e=>{if(suppress && e.detail){e.stopImmediatePropagation();e.preventDefault();suppress=false;}},true);
  return view;
}
function effectTags(node) {
  return Object.entries(node.effects).flatMap(([k,v])=>k==='unlockUnitIds'?v.map(id=>tag('招募 · '+TROOPS_BY_ID.get(id).name)):
    [tag((labels[k] || k)+' +'+v+(k.endsWith('Pct')?'%':''))]);
}
function ledger(title,rows,suffix) {
  return el('details',{class:'tech-ledger'},el('summary',{},title),
    ...rows.map(r=>row(el('span',{},r.label),el('b',{},(r.value>=0?'+':'')+r.value+suffix))));
}
export function techPage(s,ctx) {
  if (!getUnlocks(s).tech) {
    return section('帝国科技树',lockCard('帝国科研院 · 未解锁',
      '当前尚无直辖领地与学宫设施支撑长期文明与以太研发（当前个人以太认知：AE '+s.tech.aeLevel.toFixed(1)+'）。',
      '拥有至少 1 座整郡直辖领地'));
  }
  const ui=uiState(ctx.state),active=s.tech.activeProject;
  const hosts=Object.values(s.heroes).filter(h=>h.factionId==='player' && h.status==='active');
  if(!hosts.some(h=>h.id===ui.host)) ui.host='';
  const options={doubleFunded:ui.doubled,hostHeroId:ui.host || null};
  const overview=getResearchOverview(s,options),access=overview.wonders;
  const change=fn=>{fn();ctx.update();};
  function choose(n){
    ui.track=n.track;ui.id=n.id;ctx.update();
  }
  const current=nodes.get(ui.id);
  if(ui.track!=='custom' && current?.track!==ui.track) ui.id=[...nodes.values()].find(n=>n.track===ui.track).id;
  const isCustom=ui.track==='custom';
  const summary=el('details',{class:'tech-wonders',open:!!ui.showWonders},el('summary',{},'◇ 九座奇观 · 实控 '+access.ownedCount+' / 盟借 '+access.alliedWonders.length+'　AE 费用 −'+access.costDiscountPct+'%'),
    el('div',{class:'wonder-list'},access.wonders.map(w=>btn([el('b',{},w.name),el('small',{},
      ({owned:'实控',allied:'盟借',foreign:'未掌控'}[w.access])+' · '+AE_BRANCHES.find(b=>b.id===w.branch).name)],
      ()=>ctx.openTab('map',w.countyId),{class:'wonder '+w.access}))));
  summary.ontoggle=()=>{if(summary.isConnected) ui.showWonders=summary.open;};
  const top=el('div',{class:'tech-head'},el('h3',{},'帝国科技树'),row(tag('AE '+s.tech.aeLevel.toFixed(1)),
    tag('设施 '+overview.facilityTier+' 阶'),tag(s.tech.seasonLock?'本季已锁定 · '+names[s.tech.seasonLock]:'本季未锁定')),
    btn(ui.wide?'⛶ 还原':'⛶ 宽屏展开',()=>change(()=>ui.wide=!ui.wide)));
  const progress=track=>[...overview.statuses.values()].filter(x=>x.node.track===track && x.state==='unlocked').length;
  const tabs=el('nav',{class:'tech-tabs','aria-label':'研发轨道'},...Object.entries(names).map(([id,label])=>
    btn(({civ:'',ae:'',custom:''}[id])+label+(id==='custom'?'':'　'+progress(id)+' / '+(id==='ae'?28:42)),
      ()=>change(()=>{ui.track=id;ui.left=ui.top=0;}),{'aria-pressed':ui.track===id,'data-track':id})));
  if(active) {
    const title=active.customName || nodes.get(active.nodeId)?.name;
    if(title) tabs.append(btn('继续项目 · '+title,()=>change(()=>resume(ui,s))));
    tabs.append(btn('放弃当前项目',async()=>{
      if(!await ctx.confirm('放弃当前项目？','已投入的 '+money(active.investedGold)+' 辉银无法退还，本季研究轨道将继续锁定。')) return;
      await ctx.act(d=>{
        const pending=d.tech.activeProject;
        if(!pending || pending.nodeId!==active.nodeId || pending.customName!==active.customName) throw Error('在研项目已变更');
        return abandonActiveProject(d);
      });
    }));
  }
  const page=el('section',{class:'research'},top,summary,tabs);
  const consoleBox=el('section',{class:'tech-console','aria-label':'立项控制台'});
  let customForm;
  const info=()=>isCustom?getCustomResearchStatus(s,{...ui.draft,...options}):overview.statuses.get(ui.id);
  function drawConsole() {
    const data=info(),n=data.node,q=data.quote;
    const host=select([['','不指定主持'],...hosts.map(h=>[h.id,h.name+'　+'+hostHeroBonus(h)+'（'+h.grade+(h.cabinetRole==='academic'?' · 学术':'')+'）'])],ui.host,id=>change(()=>ui.host=id));
    const paid=q.paidGold,blocked=[...data.reasons];
    if(isCustom && !(n.name && n.desc)) blocked.push('请填写课题名称与效果简述');
    if(paid>s.player.treasury && data.state!=='unlocked') blocked.push('金库尚缺 '+money(paid-s.player.treasury)+' 辉银');
    const attempt=btn(data.failStreak?'追加补研重验':'立即立项验收',async()=>{
      attempt.disabled=true;
      const args=isCustom?{...ui.draft,...options}:{nodeId:n.id,...options};
      const result=await ctx.act(d=>isCustom?attemptCustomResearch(d,args):attemptTechResearch(d,args));
      if(result) ctx.dice(n.name+' · 研发验收',result.check,'本次投入 '+money(result.paidGold)+' 辉银 · '+(result.check.passed?'研发完成':'累计受挫 '+result.failStreak+' 次，下次保底 +'+result.nextFailBonus));
      else attempt.disabled=false;
    },{class:'primary',disabled:!!blocked.length || data.state==='unlocked'});
    const prereq=n.prereqs.map(id=>btn((overview.statuses.get(id).state==='unlocked'?'✓ ':'○ ')+nodes.get(id).name,
      ()=>change(()=>{locateTech(ctx.state,id);})));
    const branch=branchRows(n.track).find(b=>b.id===n.branch);
    consoleBox.replaceChildren(el('small',{},[names[n.track],branch?.name,states[data.state]].filter(Boolean).join('　/　')),el('h3',{},n.name || '自定义课题'),
      note(isCustom?rules.customResearchTiers.find(t=>t.id===ui.draft.tierId).desc:n.desc),
      ...(isCustom?[]:[el('h4',{},'前置科技'),prereq.length?row(...prereq):note('起始节点'),row(...effectTags(n))]),
      field('主持英雄',host),check('双倍经费（2×立项费，检定 +3）',ui.doubled,v=>change(()=>ui.doubled=v)),
      ledger('费用拆解 · 合计减免 '+q.totalDiscountPct+'%',q.discountBreakdown,'%'),
      note('定价 '+money(n.cost)+' → 折后 '+money(q.baseCost)+(data.failStreak?' · 补研 '+Math.round(q.retryRatio*100)+'%'+(ui.doubled?' ×1.5':''):'')),
      ledger('d20 修正明细 · 合计 +'+data.totalMod,data.modBreakdown,''),
      el('strong',{},'DC '+n.dc+'　／　本次 '+money(paid)+' 辉银'),
      ...blocked.map(note),attempt);
    if(data.state==='active') consoleBox.append(note('已投 '+money(active.investedGold)+' 辉银 · 受挫 '+active.failStreak+' 次'));
  }
  if(isCustom) {
    const update=(key,v)=>{ui.draft[key]=v;drawConsole();};
    customForm=el('div',{class:'tech-draft'},el('h3',{},'自由研发槽'),
      field('课题名称',input(ui.draft.name,{oninput:e=>update('name',e.target.value)})),
      field('轨道',select([['civ',names.civ],['ae',names.ae]],ui.draft.track,v=>update('track',v))),
      field('研发难度',select(rules.customResearchTiers.map(t=>[t.id,t.name+' · DC '+t.dc]),ui.draft.tierId,v=>update('tierId',v))),
      field('效果简述',el('textarea',{rows:3,value:ui.draft.effectDesc,oninput:e=>update('effectDesc',e.target.value)})),
      el('h4',{},'已发明 · '+s.tech.customUnlocked.length),...s.tech.customUnlocked.map(i=>el('p',{},el('b',{},i.name),'　'+i.effectDesc)));
  }
  drawConsole();
  if(!isCustom) page.append(row(check('双轨对照',ui.dual,v=>change(()=>{ui.dual=v;ui.reveal=true;})),
    btn('−',()=>change(()=>{ui.scale=Math.max(.6,ui.scale-.15);ui.reveal=true;}),{'aria-label':'缩小科技树',disabled:ui.scale<=.6}),
    el('span',{},Math.round(ui.scale*100)+'%'),btn('+',()=>change(()=>{ui.scale=Math.min(1.6,ui.scale+.15);ui.reveal=true;}),{'aria-label':'放大科技树',disabled:ui.scale>=1.6})));
  page.append(el('div',{class:'tech-workspace'},isCustom?customForm:canvas(ui,overview,choose),consoleBox));
  return page;
}
