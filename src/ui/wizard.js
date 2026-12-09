import { FACTIONS_BY_ID, PROVINCES_BY_ID, COUNTIES_BY_ID, STARTERS_BY_ID, wildHeroRules } from '../core/static_data.js';
import { ORIGINS, displayTitle, originTemplate, titleRank } from '../core/schema.js';
import { el,btn,row,box,section,note,field,check,select,input,tierLabel } from './dom.js';
import { renderHeroPortrait } from './portraits.js';

export const flags={crown:['王冠','M3 10l5 5 4-8 4 8 5-5-3 11H6Z'],star:['星芒','m12 4 2 6 7 1-5 4 1 7-5-4-5 4 1-7-5-4 7-1Z'],
  tower:['城垛','M5 7h3v3h3V7h3v3h3V7h3v6l-2 1v8H7v-8l-2-1Z'],moon:['新月','M17 4a9 9 0 1 0 4 15A10 10 0 0 1 17 4Z'],
  diamond:['辉晶','m12 4 8 9-8 10-8-10Z'],sun:['日轮','M12 5l3 3 4 1v4l2 3-4 2-2 4-3-2-4 2-1-4-4-2 2-3V9l4-1Z'],
  wing:['飞羽','M3 21 9 9l12-5-5 9-5 2 3 1-7 3Z'],spire:['尖塔','m12 3 7 18-7-4-7 4Z']};
function flagIcon(path,color) {
  const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
  svg.setAttribute('viewBox','0 0 24 28');svg.setAttribute('aria-hidden','true');
  const shape=document.createElementNS(svg.namespaceURI,'path');
  shape.setAttribute('d',path);shape.setAttribute('fill',color);svg.append(shape);return svg;
}
export function createWizard(finish) {
  const o={name:'领主',gender:'male',honorific:'',heroClass:'散兵',seedTier:'微光',isFatedSeed:true,difficulty:'realistic',
    factionColor:'#c39b58',bannerIcon:'crown',originId:'commoner',countyId:'was_oldroad_1',starterId:'',asVassal:true,localLord:false};
  let step=0,send=false,style='',busy=false;
  const pages=['领主设定','出身与落点','初始随从','确认启程'];
  const root=el('div',{class:'content'}), footer=el('div',{class:'footer'}), error=el('p',{class:'alert',role:'alert'});
  const grid=(...nodes)=>el('div',{class:'grid'},...nodes);
  function option(key,items,label,rerender=false) {
    return field(label,select(items,o[key],v=>{o[key]=v;if(rerender) render();}));
  }
  function choices(items,key,action) {
    return grid(...items.map(([id,title,...lines])=>btn([key==='starterId' && id?renderHeroPortrait(STARTERS_BY_ID.get(id),{size:'sm'}):null,el('strong',{},title),...lines.map(note)],()=>{
      o[key]=id; action?.(); render();
    },{class:'choice','aria-pressed':o[key]===id})));
  }
  function design() {
    const styles=[['','默认王号'],['霸主/天命大帝','霸主 / 天命大帝'],['圣王/神圣皇帝','圣王 / 神圣皇帝'],
      ['大独裁官/最高执政官','大独裁官 / 最高执政官'],['custom','自定义']];
    const preview=note('');
    const update=()=>{preview.textContent='王号预览　'+displayTitle(o,'monarch')+' / '+displayTitle(o,'emperor');};
    update();
    return section('领主设定',grid(field('姓名',input(o.name,{maxLength:48,oninput:e=>o.name=e.target.value})),
      option('gender',[['male','男'],['female','女']],'性别',true),
      field('尊号风格',select(styles,style,v=>{ style=v;o.honorific=v==='custom'?'':v;render(); })),
      style==='custom'?field('自定义王号 / 帝号',input(o.honorific,{maxLength:64,oninput:e=>{o.honorific=e.target.value;update();}})):null),
      preview,grid(option('heroClass',Object.keys(wildHeroRules.classStatWeights),'英雄职业'),option('seedTier',['微光','恒焰','烈阳','星辰'],'精元'),
      option('difficulty',[['story','故事'],['realistic','写实'],['ironman','铁人']],'难度'),
      field('国色',input(o.factionColor,{type:'color',onchange:e=>{o.factionColor=e.target.value;render();}}))),
      check('命定之种',o.isFatedSeed,v=>o.isFatedSeed=v),el('h4',{},'旗徽'),el('div',{class:'flags'},Object.entries(flags).map(([id,[name,path]])=>
        btn(flagIcon(path,o.factionColor),()=>{o.bannerIcon=id;render();},{title:name,'aria-label':name,'aria-pressed':o.bannerIcon===id}))));
  }
  function origins() {
    const c=COUNTIES_BY_ID.get(o.countyId), p=PROVINCES_BY_ID.get(c.provinceId);
    const setCounty=id=>{o.countyId=id;o.holdingName=null;o.localLord=false;render();};
    const provinces=[...PROVINCES_BY_ID.values()], opts=rows=>rows.map(r=>[r.id,r.name]);
    const rank=titleRank(ORIGINS[o.originId].titleTier);
    const lands=['无直辖','无直辖','一处村镇飞地','两处飞地，无主之地整郡','整郡直辖','整郡与两座建筑','首府与第二郡','省内三郡'];
    return section('出身与落点',choices(Object.entries(ORIGINS).map(([id,x])=>
      [id,x.name+' · '+x.treasury.toLocaleString()+' 辉银',lands[titleRank(x.titleTier)],x.units.map(([k,n])=>originTemplate(k).name+'×'+n).join('、') || '无初始部队']),'originId'),
      grid(field('势力',select(opts([...FACTIONS_BY_ID.values()]),p.factionId,id=>setCounty(provinces.find(x=>x.factionId===id).counties[0].id))),
      field('行省',select(opts(provinces.filter(x=>x.factionId===p.factionId)),p.id,id=>setCounty(PROVINCES_BY_ID.get(id).counties[0].id))),
      field('郡',select(opts(p.counties),c.id,setCounty)),
      field('据点',select([...new Set([c.canonicalHolding,...c.holdings])],o.holdingName || c.canonicalHolding,v=>o.holdingName=v))),
      rank>=2 && rank<=6 && p.factionId!=='wasteland'?check('作为当地封臣开局（纳贡 15%）',o.asVassal,v=>{o.asVassal=v;render();}):null,
      rank>=2 && rank<=4 && o.asVassal && p.factionId!=='wasteland' && c.id!==p.counties[0].id?check('挂靠本省首府郡领主',o.localLord,v=>o.localLord=v):null);
  }
  function render() {
    error.textContent='';
    const c=COUNTIES_BY_ID.get(o.countyId), title=displayTitle({...o,titleTier:ORIGINS[o.originId].titleTier});
    let page;
    if (step===0) page=design();
    if (step===1) page=origins();
    if (step===2) page=section('选择一位随从',choices([['','孤身启程','独自率领初始军团'],
      ...[...STARTERS_BY_ID.values()].map(h=>[h.id,h.name+' · '+h.title,h.grade+'级 '+h.class+' · '+h.bodyType+' · 内阁'+tierLabel(h.cabinetTier),h.quote,h.startingBonus])],'starterId'));
    if (step===3) page=section('确认启程',box(el('h2',{},o.name+' · '+title),note(ORIGINS[o.originId].name+'出身 · '+o.heroClass+' · '+o.seedTier+'精元'),
      el('p',{},FACTIONS_BY_ID.get(c.factionId).name+' / '+PROVINCES_BY_ID.get(c.provinceId).name+' / '+c.name+' / '+(o.holdingName || c.canonicalHolding)),
      el('p',{},'初始随从　'+(STARTERS_BY_ID.get(o.starterId)?.name || '孤身启程')),note('出身金库 '+ORIGINS[o.originId].treasury.toLocaleString()+' 辉银，另计随从奖励')),
      check('同时向聊天发送标准开局指令',send,v=>send=v));
    root.replaceChildren(note('开局向导　'+(step+1)+' / 4'),page,error); root.scrollTop=0;
    footer.replaceChildren(btn('上一步',()=>{step--;render();},{disabled:step===0 || busy}),
      btn(step===3?'⚔️ 踏入艾洛希亚':'下一步 · '+pages[step+1],async()=>{
        if (busy) return;
        if (step<3) { step++; render(); return; }
        try { busy=true; await finish(o,send); } catch(e) { error.textContent=e.message; } finally { busy=false; }
      },{class:'primary',disabled:busy}));
  }
  render();
  return [root,footer];
}
