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
export const box=(...children)=>el('div',{class:'box'},...children);
export const row=(...children)=>el('div',{class:'row'},...children);
export const section=(title,...children)=>el('section',{class:'section'},el('h3',{},title),...children);
export const note=text=>el('p',{class:'note'},text);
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
export const statsText=s=>'攻 '+s.atk+'　防 '+s.def+'　速 '+s.spd+'　掩 '+s.cov;
