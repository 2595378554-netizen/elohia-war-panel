import { el,btn,check,row,note } from './dom.js';

const preference='elohia_skip_d20_animation';
function readPreference() {
  try {return localStorage.getItem(preference)==='1';} catch {return false;}
}
export const outcomeNames={crit_success:'大成功 · 自然20',great_success:'大成功',success:'成功',
  fail:'失败',great_fail:'大败',crit_fail:'大败 · 自然1'};
export function showDiceModal(shadow,title,result,detail='') {
  const dialog=el('dialog',{class:'dice-modal','aria-label':title});
  const face=el('strong',{class:'d20','aria-hidden':'true'},'◆');
  const summary=el('div',{role:'status','aria-live':'polite'});
  let timer;
  function reveal() {
    clearTimeout(timer);face.classList.remove('rolling');face.textContent=String(result.rawRoll);
    summary.replaceChildren(el('h4',{},outcomeNames[result.outcome]),el('p',{},'原骰 '+result.rawRoll+'　修正 '+(result.mod>=0?'+':'')+result.mod+'　终值 '+result.total+'　目标 DC '+result.dc),note(detail));
  }
  const skip=readPreference();
  const toggle=check('跳过动画',skip,value=>{
    try {localStorage.setItem(preference,value?'1':'0');} catch { /* Privacy mode. */ }
    if (value) reveal();
  });
  dialog.append(el('h3',{},title),face,summary,row(toggle,btn('关闭',()=>dialog.close())));
  shadow.append(dialog);
  dialog.addEventListener('close',()=>{clearTimeout(timer);dialog.remove();},{once:true});
  dialog.showModal();
  if (skip || shadow.host.ownerDocument.defaultView.matchMedia('(prefers-reduced-motion: reduce)').matches) reveal();
  else {face.classList.add('rolling');timer=setTimeout(reveal,600);}
}
