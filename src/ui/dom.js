export function el(tag,attrs={},...children) {
  const node=document.createElement(tag);
  for (const [key,value] of Object.entries(attrs)) {
    if (key.startsWith('on') && typeof value==='function') node.addEventListener(key.slice(2),value);
    else if (key==='class') node.className=value;
    else if (key in node && !key.startsWith('aria')) node[key]=value;
    else node.setAttribute(key,String(value));
  }
  node.append(...children.flat().filter(x=>x!==null && x!==undefined && x!==false));
  return node;
}
export const btn=(name,action,attrs={})=>el('button',{type:'button',onclick:action,...attrs},name);
export const sbtn=(name,action,primary=false,disabled=false)=>btn(name,action,{class:primary?'primary sm':'sm',disabled});
export const box=(...children)=>el('div',{class:'box'},...children);
export function row(...children) {
  const last=children.at(-1);
  if (last && typeof last==='object' && !(last instanceof Node) && !Array.isArray(last)) {
    children.pop();
    return el('div',{class:'row',...last},...children);
  }
  return el('div',{class:'row'},...children);
}
export const rowB=(...children)=>el('div',{class:'row between'},...children);
export const section=(title,...children)=>el('section',{class:'section'},el('h3',{},title),...children);
export const note=text=>el('p',{class:'note'},text);
export const badge=(text,tone='')=>el('span',{class:'badge'+(tone?' '+tone:'')},text);
export const field=(name,input)=>el('label',{class:'field'},el('span',{},name),input);
export function select(items,value,change) {
  const input=el('select',{});
  for (const item of items) {
    const [key,label]=Array.isArray(item)?item:[item,item];
    input.append(el('option',{value:key},label));
  }
  if (value!=null) input.value=value;
  if (change) input.addEventListener('change',()=>change(input.value));
  return input;
}
export const check=(label,checked,action)=>el('label',{class:'check'},el('input',{type:'checkbox',checked,onchange:e=>action(e.target.checked)}),label);
export const input=(value,attrs={})=>el('input',{type:'text',value,...attrs});
export const tierName=t=>({village:'村',town:'镇',city:'城',metropolis:'都会'})[t] || t;
export const tierChoices=['poor','mediocre','good','excellent','legendary','mythic'];
export const tierLabel=t=>['拙劣','平庸','良好','卓越','传奇','神话'][tierChoices.indexOf(t)] || t;
export const statsText=s=>'攻 '+s.atk+' · 防 '+s.def+' · 速 '+s.spd+' · 掩 '+s.cov;

export const THEME_KEY='elohia_theme_v2';
export const getTheme=()=>{try{return localStorage.getItem(THEME_KEY)==='dark'?'dark':'light';}catch{return 'light';}};
export const setTheme=m=>{const n=m==='dark'?'dark':'light';try{localStorage.setItem(THEME_KEY,n);}catch{}return n;};
export const applyHostTheme=(h,m=getTheme())=>{if(h)h.classList.toggle('dark',m==='dark');};

const IC={
  crown:'M3 18h18l-2-10-4 4-3-6-3 6-4-4zM4 21h16',
  sword:'M15 4h5v5L9 20l-5-5zM3 21l4-4',
  heart:'M12 20S4 15 4 9a4.5 4.5 0 0 1 8-2.8A4.5 4.5 0 0 1 20 9c0 6-8 11-8 11z',
  map:'M3 6l6-2 6 2 6-2v14l-6 2-6-2-6 2zM9 4v14M15 6v14',
  globe:'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM3 12h18M12 3a13 13 0 0 1 0 18M12 3a13 13 0 0 0 0 18',
  sun:'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM12 2v2M12 20v2M2 12h2M20 12h2M5 5l1.5 1.5M17.5 17.5L19 19M5 19l1.5-1.5M17.5 6.5L19 5',
  moon:'M20 14.5A8.5 8.5 0 1 1 9.5 4a7 7 0 0 0 10.5 10.5z',
  gear:'M12 8.5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7zM10.3 2.5h3.4l.5 2.6 1.9 1.1 2.5-.9 1.7 2.9-2 1.8v2l2 1.8-1.7 2.9-2.5-.9-1.9 1.1-.5 2.6h-3.4l-.5-2.6-1.9-1.1-2.5.9-1.7-2.9 2-1.8v-2l-2-1.8 1.7-2.9 2.5.9 1.9-1.1z',
  close:'M6 6l12 12M18 6L6 18',
  castle:'M4 21V9h3V6h3v3h4V6h3v3h3v12zM10 21v-5h4v5',
  flask:'M9 3h6M10 3v5l-5 10a2 2 0 0 0 2 3h10a2 2 0 0 0 2-3L14 8V3',
  shield:'M12 3l7 3v6c0 4.5-3 7.5-7 9-4-1.5-7-4.5-7-9V6z',
  med:'M4 5h16v14H4zM12 8v8M8 12h8',
  scale:'M12 4v16M5 8h14M7 8l-3 6h6zM17 8l-3 6h6zM8 20h8',
  quill:'M20 4c-5 1-10 5-13 11l-3 5 5-3c6-3 10-8 11-13z',
  lock:'M7 11V8a5 5 0 0 1 10 0v3M5 11h14v9H5z',
  hourglass:'M6 3h12M6 21h12M7 3c0 6 10 5 10 9s-10 3-10 9M17 3c0 6-10 5-10 9s10 3 10 9',
  coin:'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM15 9.3c-.4-1-1.6-1.6-3-1.6-1.7 0-3 .8-3 2s1.3 1.7 3 2.1 3 1 3 2.2-1.3 2-3 2c-1.5 0-2.7-.7-3-1.7M12 6v1.7M12 16.3V18',
  pin:'M12 21s-6.5-5.6-6.5-11a6.5 6.5 0 0 1 13 0c0 5.4-6.5 11-6.5 11zM12 7.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5z',
  compass:'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM15.5 8.5l-2 5-5 2 2-5z',
  flag:'M5 21V4M5 4h12l-2.5 4L17 12H5',
  hammer:'M14.5 3.5l6 6-3 3-6-6zM11.5 6.5L3.5 17l3.5 3.5 10.5-8',
  users:'M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM2.5 20c.5-3.5 3.2-6 6.5-6s6 2.5 6.5 6M16 4.5a3.5 3.5 0 0 1 0 6.5M18 14c2 .6 3.3 2.8 3.5 6',
  alert:'M12 3.5L22 20H2zM12 10v4.5M12 17.5v.1',
  target:'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 7a5 5 0 1 0 0 10 5 5 0 0 0 0-10zM12 11a1 1 0 1 0 0 2 1 1 0 0 0 0-2z',
  scroll:'M8 3h10a2 2 0 0 1 2 2v2h-4M8 3a2 2 0 0 0-2 2v13a2 2 0 0 1-2 2h11a2 2 0 0 0 2-2V5M9.5 8h4M9.5 12h4M9.5 16h3',
  star:'M12 3l2.8 5.8 6.2.9-4.5 4.4 1 6.2L12 17.4l-5.5 2.9 1-6.2L3 9.7l6.2-.9z',
  check:'M5 12.5l4.5 4.5L19.5 7',
  wheat:'M12 21V6M12 6c-2-1-2.5-3-2-4 2 0 2.5 2 2 4zm0 0c2-1 2.5-3 2-4-2 0-2.5 2-2 4zM12 11c-2.5 0-4-2-4-4 2.5 0 4 2 4 4zm0 0c2.5 0 4-2 4-4-2.5 0-4 2-4 4zM12 16c-2.5 0-4-2-4-4 2.5 0 4 2 4 4zm0 0c2.5 0 4-2 4-4-2.5 0-4 2-4 4z',
  bolt:'M13 2L4 14h7l-1 8 9-12h-7z',
  gem:'M6 3.5h12l4 5.5-10 12L2 9zM2 9h20M12 21L8.5 9 12 3.5 15.5 9z',
  drop:'M12 3s-6 7-6 11.5a6 6 0 0 0 12 0C18 10 12 3 12 3z',
  book:'M4 5.5A2.5 2.5 0 0 1 6.5 3H20v15H6.5A2.5 2.5 0 0 0 4 20.5zM4 20.5A2.5 2.5 0 0 0 6.5 23H20v-5'
};
export function icon(name,cls='ic') {
  const w=document.createElement('span');w.className=cls;w.setAttribute('aria-hidden','true');
  w.innerHTML='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="'+(IC[name]||IC.crown)+'"/></svg>';
  return w;
}
export const pills=(items,active,onPick)=>el('div',{class:'pills',role:'tablist'},items.map(([id,label,count])=>
  btn(count!=null?[label,el('span',{class:'pill-n'},String(count))]:label,()=>onPick(id),{'aria-pressed':id===active})));
export function meterBar(value,max=100,tone='gold') {
  const fill=el('i',{});fill.style.width=Math.max(0,Math.min(100,Math.round((Number(value)||0)/(max||1)*100)))+'%';
  return el('span',{class:'bar-track tone-'+tone},fill);
}
export const statsPills=s=>el('div',{class:'stat-pills'},[['攻',s.atk],['防',s.def],['速',s.spd],['掩',s.cov]].map(([k,v])=>el('span',{class:'st-chip'},el('em',{},k),String(v))));
export function getUnlocks(s) {
  const lands=Object.values(s.territories || {});
  const hasDirectCounty=lands.some(c=>c.controllerType==='direct' && !c.vassalId);
  const hasAnyLand=lands.length>0;
  const hasOwnedHero=Object.values(s.heroes || {}).some(h=>h.factionId==='player');
  const cap=s.captives || {};
  const hasCaptives=(cap.woundedAllies?.length || 0)+(cap.woundedAlliesBroken || 0)+(cap.enemyIntact?.length || 0)+(cap.enemyBroken || 0)+(cap.vipHeroes?.length || 0)>0;
  return {hasDirectCounty,hasAnyLand,hasOwnedHero,hasCaptives,
    cabinet:hasDirectCounty,land:hasAnyLand,landBuild:hasDirectCounty,tech:hasDirectCounty,
    captives:hasDirectCounty || hasCaptives,diplomacyAct:hasDirectCounty,blueprints:hasDirectCounty,holyPact:hasOwnedHero};
}
export function lockCard(title,reason,requirement,extra=null) {
  return el('div',{class:'lock-card'},
    el('div',{class:'lock-ico'},icon('lock')),
    el('h4',{},title),
    el('p',{class:'note'},reason),
    el('span',{class:'badge'},'解锁条件：'+requirement),
    extra);
}
