import { FACTIONS_BY_ID, PROVINCES_BY_ID, COUNTIES_BY_ID, STARTERS_BY_ID, wildHeroRules } from '../core/static_data.js';
import { ORIGINS, displayTitle, originTemplate, titleRank } from '../core/schema.js';
import { el,btn,row,rowB,box,section,note,field,check,select,input,tierLabel } from './dom.js';
import { renderHeroPortrait } from './portraits.js';

export const flags={crown:['王冠','M3 10l5 5 4-8 4 8 5-5-3 11H6Z'],star:['星芒','m12 4 2 6 7 1-5 4 1 7-5-4-5 4 1-7-5-4 7-1Z'],
  tower:['城垛','M5 7h3v3h3V7h3v3h3V7h3v6l-2 1v8H7v-8l-2-1Z'],moon:['新月','M17 4a9 9 0 1 0 4 15A10 10 0 0 1 17 4Z'],
  diamond:['辉晶','m12 4 8 9-8 10-8-10Z'],sun:['日轮','M12 5l3 3 4 1v4l2 3-4 2-2 4-3-2-4 2-1-4-4-2 2-3V9l4-1Z'],
  wing:['飞羽','M3 21 9 9l12-5-5 9-5 2 3 1-7 3Z'],spire:['尖塔','m12 3 7 18-7-4-7 4Z']};
export function flagSvg(id,color='#c39b58') {
  const path=(flags[id] || flags.crown)[1];
  const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
  svg.setAttribute('viewBox','0 0 24 28');svg.setAttribute('aria-hidden','true');
  const shape=document.createElementNS(svg.namespaceURI,'path');
  shape.setAttribute('d',path);shape.setAttribute('fill',color || '#c39b58');svg.append(shape);return svg;
}
export function createWizard(finish) {
  const o={name:'领主',gender:'male',honorific:'',heroClass:'散兵',seedTier:'微光',isFatedSeed:true,difficulty:'realistic',
    factionColor:'#c39b58',bannerIcon:'crown',originId:'commoner',countyId:'was_oldroad_1',starterId:'',asVassal:true,localLord:false};
  let step=0,send=true,style='',busy=false;
  const pages=['领主','落点','随从','启程'];
  const root=el('div',{class:'content'}), footer=el('div',{class:'footer'}), error=el('p',{class:'alert',role:'alert',hidden:true});
  const grid=(...nodes)=>el('div',{class:'grid'},...nodes);
  function option(key,items,label,rerender=false) {
    return field(label,select(items,o[key],v=>{o[key]=v;if(rerender) render();}));
  }
  function design() {
    const styles=[['','默认王号'],['霸主/天命大帝','霸主 / 天命大帝'],['圣王/神圣皇帝','圣王 / 神圣皇帝'],
      ['大独裁官/最高执政官','大独裁官 / 最高执政官'],['custom','自定义']];
    const preview=el('span',{class:'badge'},'');
    const update=()=>{preview.textContent='王号预览：'+displayTitle(o,'monarch')+' / '+displayTitle(o,'emperor');};
    update();
    return section('领主御印与设定',
      box(grid(field('领主姓名',input(o.name,{maxLength:48,oninput:e=>o.name=e.target.value})),
        option('gender',[['male','男'],['female','女']],'性别',true),
        field('尊号风格',select(styles,style,v=>{ style=v;o.honorific=v==='custom'?'':v;render(); })),
        style==='custom'?field('自定义王号 / 帝号',input(o.honorific,{maxLength:64,oninput:e=>{o.honorific=e.target.value;update();}})):null),
        row(preview)),
      box(grid(option('heroClass',Object.keys(wildHeroRules.classStatWeights),'英雄职业'),
        option('seedTier',['微光','恒焰','烈阳','星辰'],'精元品阶'),
        option('difficulty',[['story','故事'],['realistic','写实'],['ironman','铁人']],'战役难度'),
        field('国色',el('div',{class:'swatches',role:'radiogroup','aria-label':'国色'},...['#9e1b24','#c39b58','#1f5f4a','#24427a','#5b2a6e','#2b2b30','#b5541c','#6f7f2a'].map(c=>el('button',{type:'button',class:'swatch',role:'radio','aria-checked':String(o.factionColor===c),style:'--sw:'+c,title:c,onclick:()=>{o.factionColor=c;render();}})),el('label',{class:'swatch swatch-custom',title:'自定义'},input(o.factionColor,{type:'color',onchange:e=>{o.factionColor=e.target.value;render();}}))))),
        check('命定之种（解锁圣契破阶潜力）',o.isFatedSeed,v=>o.isFatedSeed=v)),
      box(el('h4',{},'帝国旗徽'),el('div',{class:'flags'},Object.entries(flags).map(([id,[name]])=>
        btn(flagSvg(id,o.factionColor),()=>{o.bannerIcon=id;render();},{title:name,'aria-label':name,'aria-pressed':o.bannerIcon===id})))));
  }
  function origins() {
    const c=COUNTIES_BY_ID.get(o.countyId), p=PROVINCES_BY_ID.get(c.provinceId);
    const setCounty=id=>{o.countyId=id;o.holdingName=null;o.localLord=false;render();};
    const provinces=[...PROVINCES_BY_ID.values()], opts=rows=>rows.map(r=>[r.id,r.name]);
    const rank=titleRank(ORIGINS[o.originId].titleTier);
    const lands=['无直辖','无直辖','一处村镇飞地','两处飞地，无主之地整郡','整郡直辖','整郡与两座建筑','首府与第二郡','省内三郡'];
    const originCards=grid(...Object.entries(ORIGINS).map(([id,x])=>btn([
      rowB(el('strong',{},x.name),el('span',{class:'badge'},x.treasury.toLocaleString()+' 辉银')),
      note(lands[titleRank(x.titleTier)]),
      note(x.units.map(([k,n])=>originTemplate(k).name+'×'+n).join('、') || '无初始部队')
    ],()=>{o.originId=id;render();},{class:'choice','aria-pressed':o.originId===id})));
    return section('出身与起兵落点',originCards,
      box(el('h4',{},'起兵地点'),grid(
        field('所属势力',select(opts([...FACTIONS_BY_ID.values()]),p.factionId,id=>setCounty(provinces.find(x=>x.factionId===id).counties[0].id))),
        field('行省',select(opts(provinces.filter(x=>x.factionId===p.factionId)),p.id,id=>setCounty(PROVINCES_BY_ID.get(id).counties[0].id))),
        field('郡县',select(opts(p.counties),c.id,setCounty)),
        field('初始据点',select([...new Set([c.canonicalHolding,...c.holdings])],o.holdingName || c.canonicalHolding,v=>o.holdingName=v))),
        rank>=2 && rank<=6 && p.factionId!=='wasteland'?check('作为当地封臣开局（纳贡 15%）',o.asVassal,v=>{o.asVassal=v;render();}):null,
        rank>=2 && rank<=4 && o.asVassal && p.factionId!=='wasteland' && c.id!==p.counties[0].id?check('挂靠本省首府郡领主',o.localLord,v=>o.localLord=v):null));
  }
  function starters() {
    const cards=[
      btn(el('div',{class:'starter-body'},el('strong',{},'孤身启程'),note('不携带预设随从，独自率领初始军团闯荡艾洛希亚。')),
        ()=>{o.starterId='';render();},{class:'choice','aria-pressed':o.starterId===''}),
      ...[...STARTERS_BY_ID.values()].map(h=>btn(el('div',{class:'starter-choice'},
        renderHeroPortrait(h,{size:'sm'}),
        el('div',{class:'starter-body'},
          rowB(el('strong',{},h.name),el('span',{class:'badge'+(h.grade==='A'?' royal':'')},h.grade+'级 '+h.class)),
          note(h.title+' · '+h.bodyType+' · 内阁'+tierLabel(h.cabinetTier)),
          note('「'+h.quote+'」'),
          el('span',{class:'badge ok'},h.startingBonus))),
        ()=>{o.starterId=h.id;render();},{class:'choice','aria-pressed':o.starterId===h.id}))
    ];
    return section('选择初始随从',grid(...cards));
  }
  function render() {
    error.textContent='';error.hidden=true;
    const c=COUNTIES_BY_ID.get(o.countyId), title=displayTitle({...o,titleTier:ORIGINS[o.originId].titleTier});
    const stepper=el('div',{class:'wiz-steps'},pages.map((name,idx)=>
      el('div',{class:'wiz-step'+(idx===step?' now':idx<step?' done':'')},String(idx+1)+'. '+name)));
    let page;
    if (step===0) page=design();
    if (step===1) page=origins();
    if (step===2) page=starters();
    if (step===3) {
      const starter=STARTERS_BY_ID.get(o.starterId);
      page=section('确认启程御令',
        el('div',{class:'hero-banner'},
          el('div',{class:'banner-top'},
            el('div',{class:'banner-crest'},flagSvg(o.bannerIcon,o.factionColor)),
            el('div',{class:'mast-title'},el('h2',{},o.name+' · '+title),note(ORIGINS[o.originId].name+'出身 · '+o.heroClass+' · '+o.seedTier+'精元'))),
          el('div',{class:'banner-meta'},
            el('span',{class:'banner-tag'},FACTIONS_BY_ID.get(c.factionId).name+' · '+PROVINCES_BY_ID.get(c.provinceId).name),
            el('span',{class:'banner-tag'},c.name+' · '+(o.holdingName || c.canonicalHolding)),
            el('span',{class:'banner-tag'},'随从：'+(starter?.name || '孤身启程')),
            el('span',{class:'banner-tag'},'金库 '+ORIGINS[o.originId].treasury.toLocaleString()+' 辉银'))),
        box(check('同时向聊天发送标准开局指令并立即生成开篇剧情',send,v=>send=v)));
    }
    root.replaceChildren(stepper,page,error); root.scrollTop=0;
    footer.replaceChildren(btn('上一步',()=>{step--;render();},{disabled:step===0 || busy}),
      btn(step===3?'踏入艾洛希亚':'下一步 · '+pages[step+1],async()=>{
        if (busy) return;
        if (step<3) { step++; render(); return; }
        try { busy=true; await finish(o,send); } catch(e) { error.textContent=e.message; error.hidden=false; } finally { busy=false; }
      },{class:'primary',disabled:busy}));
  }
  render();
  return [root,footer];
}
