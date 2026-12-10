import { box,btn,check,el,field,getUnlocks,input,lockCard,note,row,section,select,tierName } from '../ui/dom.js';
import { BLUEPRINT_RULES,COUNTIES_BY_ID,FACTIONS_BY_ID } from '../core/static_data.js';
import { playerArmies } from '../core/model.js';
import { loadSubApiConfig,saveSubApiConfig,listSubApiModels,testSubApiConnection,configured } from './subapi_client.js';
import { generateCrowReport,applyBorderShift,letterRecipients,sendSealedLetter,refreshTavernAndMarket,buyBlackMarketListing,
  engraveChronicleEntry,exploreCountyLore,appraiseCustomBlueprint,pinForMain,unpinForMain } from './living_world_engine.js';

const tabs={crow:'暗鸦季报',letters:'蜡封密信',market:'酒馆与黑市',blueprints:'工程院蓝图',chronicle:'编年史铭刻'};
const local=ctx=>ctx.state.world ??= {tab:'crow',busy:new Set()};
export const subApiReady=s=>!!s.meta.subApiEnabled && configured(loadSubApiConfig());
function apiNotice(s,ctx) {
  if(subApiReady(s)) return null;
  return el('div',{class:'api-notice'},el('span',{},'此处内容全部由独立 API 生成，不内置任何预设。请先在设置中启用并配置独立 API。'),
    btn('前往设置',()=>ctx.openTab('settings'),{class:'sm'}));
}
const dated=e=>'千后 '+e.year+' 年 · '+'春夏秋冬'[e.season-1]+'季';
function action(ctx,key,label,job,{recent=false,disabled=false,locked=false,done,cls}={}) {
  const ui=local(ctx),pending=ui.busy.has(key);
  return btn(pending?'办理中…':label,async event=>{
    if(ui.busy.has(key)) return;
    const b=event.currentTarget;ui.busy.add(key);b.disabled=true;b.textContent='办理中…';
    try {
      const result=await ctx.act(async save=>{
        const subApiConfig=save.meta.subApiEnabled?loadSubApiConfig():null;
        const recentMessages=recent && configured(subApiConfig)?await ctx.readRecentMessages():[];
        return job(save,{subApiConfig,recentMessages});
      });
      if(result && ctx.state.world===ui) {
        const message=done?.(result);
        if(result.warning || message) ctx.notify([result.warning,message].filter(Boolean).join('　'));
      }
    } finally {ui.busy.delete(key);if(ctx.state.world===ui) ctx.update();}
  },{disabled:disabled || locked || pending,'aria-busy':pending,...(locked?{title:'需先在「设置」中启用并配置独立 API'}:{}),...(cls?{class:cls}:{})});
}
function pinButton(save,ctx,source,title,text) {
  const pinned=save.livingWorld.pinnedForMain.find(p=>p.source===source && p.title===title);
  return action(ctx,'pin:'+source+title,pinned?'已置顶 · 取消':'置顶推送主线',async d=>{
    if(pinned) return unpinForMain(d,pinned.id);
    return pinForMain(d,{source,title,text,...await ctx.getLatestFloor()});
  });
}
export function countyLoreControls(save,ctx,id) {
  const lore=save.territories[id]?.localLoreOverride;
  return row(action(ctx,'lore:'+id,'探访风土志',(d,opts)=>exploreCountyLore(d,id,opts),{locked:!subApiReady(save),done:()=>'已永久记入本郡地志。'}),
    lore?pinButton(save,ctx,'lore',COUNTIES_BY_ID.get(id).name,lore):null);
}
export function crowSection(s,ctx) {
  const cards=s.livingWorld.crowReports.slice().reverse().map(r=>{
    const shift=r.borderShift;
    return box(row(el('h4',{},r.headline),el('small',{},dated(r))),note(r.region),el('p',{},r.brief),note(r.impactHint),
      shift?row(note(COUNTIES_BY_ID.get(shift.countyId)?.name+' → '+FACTIONS_BY_ID.get(shift.newOwnerFactionId)?.name+' · '+shift.reason),
        action(ctx,'border:'+r.id,r.applied?'已同步版图':'应用到地图版图',d=>applyBorderShift(d,r.id),{disabled:r.applied})):null,
      pinButton(s,ctx,'crow',r.headline,r.brief));
  });
  const hero=el('div',{class:'crow-hero'},el('div',{},el('h4',{},'暗鸦季报 · 天下动静'),
    note('遣暗鸦探听八国边境、商路与王庭风声，每季一报；可将要闻置顶推送进主线剧情。')),
    action(ctx,'crow','编发本季暗鸦季报',generateCrowReport,{recent:true,locked:!subApiReady(s),cls:'primary'}));
  const more=cards.length>3?el('details',{class:'crow-more'},el('summary',{},'往期季报 · '+(cards.length-3)+' 条'),...cards.slice(3)):null;
  return section('暗鸦季报',apiNotice(s,ctx),hero,...(cards.length?[...cards.slice(0,3),more]:[el('p',{class:'crow-empty'},'尚无季报。配置独立 API 后编发第一份暗鸦季报，将按季收录于此。')]));
}
export function lettersSection(s,ctx) {
  const ui=local(ctx),heroes=letterRecipients(s);
  if(!heroes.length) return note('暂无可通信的英雄');
  const h=heroes.find(h=>h.id===ui.recipient) || heroes[0],key='letter:'+h.id;
  const picker=select(heroes.map(h=>[h.id,h.name]),h.id,id=>{ui.recipient=id;ctx.update();});
  const drafts=ui.drafts ??= {};
  const body=el('textarea',{rows:3,maxLength:300,value:drafts[h.id] || '',oninput:e=>drafts[h.id]=e.target.value});
  const records=(s.livingWorld.letters[h.id] || []).slice().reverse().map(m=>m.sender==='player'?
    box(el('small',{},'领主去信 · '+dated(m)),el('p',{},m.body)):
    el('article',{class:'world-letter'},el('small',{},dated(m)+' · '+(m.toneTag || '回信')),el('h4',{},m.salutation || h.name),
      el('p',{},m.body),el('p',{class:'signoff'},m.signoff || h.name),note(m.summaryForMain || ''),
      pinButton(s,ctx,key+':'+m.id,h.name+'回信',m.summaryForMain || m.body)));
  return section('蜡封密信',apiNotice(s,ctx),field('收信人',picker),field('来信正文',body),
    action(ctx,key,'蜡封寄出',(d,opts)=>sendSealedLetter(d,h.id,body.value,opts),{recent:true,locked:!subApiReady(s),done:()=>{delete drafts[h.id];return '回信已归档。';}}),...records);
}
export function marketSection(s,ctx) {
  const market=s.livingWorld.blackMarket,paid=market.listings.length>0 && market.refreshedSeason===s.time.totalSeasons;
  const armies=playerArmies(s),ui=local(ctx),army=select(armies.map(a=>[a.id,a.name]),ui.army || armies[0]?.id,v=>ui.army=v);
  const listings=market.listings.map(l=>box(row(el('h4',{},l.name),el('b',{},l.price+' 辉银')),note(l.flavor),
    l.kind==='mercenary'?note(l.payload.tier+' 级 · '+l.payload.archetype+' × '+l.payload.count):null,
    row(action(ctx,'buy:'+l.id,l.sold?'已售出':'购买',d=>buyBlackMarketListing(d,l.id,{armyId:army.value}),{disabled:l.sold || s.player.treasury<l.price}),
      pinButton(s,ctx,'market',l.name,l.flavor))));
  const rumors=s.livingWorld.tavernRumors.slice().reverse().map(r=>box(row(el('h4',{},r.locale || r.location),el('small',{},r.speaker)),
    el('p',{},r.text),pinButton(s,ctx,'rumor:'+r.id,r.speaker,r.text)));
  return section('锈铁港黑市',apiNotice(s,ctx),row(action(ctx,'market',paid?'刷新流言与货单 · 300 辉银':'本季免费刷新',refreshTavernAndMarket,{recent:true,locked:!subApiReady(s),disabled:paid && s.player.treasury<300}),
    field('佣兵归队',army)),el('div',{class:'grid'},listings),el('h4',{},'酒馆流言'),...rumors);
}
const effectsText=bp=>Object.entries(bp.effects || {}).map(([k,n])=>(BLUEPRINT_RULES.allowedEffects[k]?.label || k)+' +'+n).join(' · ');
export function engineeringPage(s,ctx) {
  if (!getUnlocks(s).blueprints) {
    return section('帝国工程院',lockCard('帝国工程院 · 未解锁',
      '需先拥有整郡直辖领地，方可委托工匠审价并建造自定义领地建筑蓝图。',
      '拥有至少 1 座整郡直辖领地'));
  }
  const ui=local(ctx),plans=s.tech.customBlueprints;
  const name=input(ui.bpName || '',{maxLength:40,oninput:e=>ui.bpName=e.target.value});
  const desc=el('textarea',{rows:3,maxLength:300,value:ui.bpDesc || '',oninput:e=>ui.bpDesc=e.target.value});
  return section('帝国工程院',apiNotice(s,ctx),field('建筑名称',name),field('用途与构想',desc),
    action(ctx,'appraise','提交审价（'+plans.length+' / 12）',(d,opts)=>appraiseCustomBlueprint(d,{name:name.value,desc:desc.value},opts),
      {locked:!subApiReady(s),disabled:plans.length>=12,done:r=>{if(!r.approved) return r.architectNote;ui.bpName='';ui.bpDesc='';return '蓝图已入册，可在直辖郡建造。';}}),
    ...plans.slice().reverse().map(bp=>box(el('h4',{},bp.name),el('p',{},bp.desc),note(effectsText(bp)),
      note(tierName(bp.minTier)+'起建 · '+bp.costs[0]+' 辉银 · '+bp.seasons[0]+' 季 · 月维护 '+bp.upkeep[0]),note(bp.architectNote),
      row(btn('前往领地建造',()=>{ctx.state.building=bp.id;ctx.openTab('land',Object.keys(s.territories).find(id=>s.territories[id].controllerType==='direct'));},
        {disabled:!Object.values(s.territories).some(c=>c.controllerType==='direct')}),
        pinButton(s,ctx,'blueprint',bp.name,bp.desc)))));
}
export function chronicleSection(s,ctx,limit=3) {
  const cards=s.chronicle.slice().reverse().map(e=>box(row(el('h4',{},e.title),el('small',{},dated(e))),note(e.location),
    el('p',{},e.summary),e.epicLine?el('blockquote',{},e.epicLine):null,
    row(action(ctx,'engrave:'+e.id,e.epicLine?'重新铭刻':'请诗人铭刻',(d,opts)=>engraveChronicleEntry(d,e.id,opts),{locked:!subApiReady(s)}),
      e.epicLine?pinButton(s,ctx,'epic:'+e.id,e.title,e.epicLine):null)));
  const more=cards.length>limit?el('details',{class:'crow-more'},el('summary',{},'更早的纪事 · '+(cards.length-limit)+' 条'),...cards.slice(limit)):null;
  return section('帝国编年史',...(cards.length?[...cards.slice(0,limit),more]:[note('踏入艾洛希亚后的重要事件将铭刻于此；配置独立 API 后可请诗人为其铭刻诗行。')]));
}
export function pinnedBox(s,ctx) {
  const pins=s.livingWorld.pinnedForMain;
  if(!pins.length) return null;
  return section('本轮置顶 · '+pins.length+' / 3',note('下一轮生成正文时，这些动态会送入主线剧情。'),
    ...pins.map(p=>row(el('span',{},p.text),btn('取消置顶',()=>ctx.act(d=>unpinForMain(d,p.id)),{class:'sm'}))));
}
export function subApiSettings(s,ctx) {
  const c=loadSubApiConfig();
  const base=input(c.baseUrl,{type:'url',placeholder:'https://…/v1'}),model=input(c.model);
  const secret=input('',{type:'password',autocomplete:'off',placeholder:c.apiKey?'已保存 · 留空沿用':'输入密钥'});
  const values=()=>{
    const saved=loadSubApiConfig();
    let key=secret.value;
    if(!key && saved.baseUrl && base.value) {
      try {if(new URL(base.value).origin===new URL(saved.baseUrl).origin) key=saved.apiKey;}catch { /* validated on save or request */ }
    }
    return {baseUrl:base.value,apiKey:key,model:model.value};
  };
  const feedback=el('span',{class:'note',role:'status'}),choices=el('div');
  let lookup,picker;
  const fetchModels=btn('拉取模型列表',async()=>{
    const request=new AbortController();
    lookup=request;
    fetchModels.disabled=true;
    feedback.textContent='正在拉取模型列表…';
    try {
      const ids=await listSubApiModels(values(),globalThis.fetch,request.signal);
      if(request.signal.aborted) return;
      choices.replaceChildren();
      picker=null;
      if(ids.length) {
        picker=select([['','请选择模型'],...ids],ids.includes(model.value)?model.value:'',id=>{if(id) model.value=id;});
        picker.options[0].disabled=true;
        choices.append(field('可用模型',picker));
      }
      feedback.textContent=ids.length?'已拉取 '+ids.length+' 个模型。':'接口未列出模型，可手动填写模型名。';
    } catch(e) {
      if(!request.signal.aborted) feedback.textContent=e.message+'，可手动填写模型名。';
    } finally {
      if(lookup===request) {lookup=null;fetchModels.disabled=false;}
    }
  });
  const resetModels=()=>{
    lookup?.abort();
    lookup=null;
    fetchModels.disabled=false;
    choices.replaceChildren();
    picker=null;
    feedback.textContent='';
  };
  base.addEventListener('input',resetModels);
  secret.addEventListener('input',resetModels);
  model.addEventListener('input',()=>{if(picker) picker.value=model.value;});
  return box(el('h4',{},'独立 API 配置'),note('暗鸦季报、蜡封密信、黑市流言、编年史铭刻、风土志与工程院审价全部由独立 API 生成，未配置时这些按钮不可用。'),check('启用独立 API',s.meta.subApiEnabled,v=>ctx.act(d=>{d.meta.subApiEnabled=v;})),
    check('暗鸦季报自动同步边境易主到地图',s.meta.autoApplyWorldEvents,v=>ctx.act(d=>{d.meta.autoApplyWorldEvents=v;})),
    el('div',{class:'grid'},field('接口地址（OpenAI 兼容）',base),field('API Key · 仅存本机浏览器',secret)),
    row(fetchModels,feedback),choices,field('模型名',model),row(btn('保存本机配置',()=>{
      try {saveSubApiConfig(values());ctx.update();ctx.notify('已保存本机配置。');}catch(e){ctx.notify(e.message);}
    }),btn('测试连通',async event=>{
      const b=event.currentTarget;b.disabled=true;b.textContent='测试中…';
      try {const r=await testSubApiConnection(values());ctx.notify(r.message+' · '+r.latencyMs+' ms');}
      finally {b.disabled=false;b.textContent='测试连通';}
    }),btn('清空本机密钥',()=>{
      try{saveSubApiConfig({...loadSubApiConfig(),apiKey:''});ctx.update();ctx.notify('本机密钥已清空。');}catch(e){ctx.notify(e.message);}
    })));
}
