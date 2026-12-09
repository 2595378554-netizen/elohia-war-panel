import {box,btn,el,note,row} from './dom.js';
import {releaseLabel} from '../core/panel_update.js';

export function panelUpdateCard(updater) {
  const title=el('h4',{},'面板更新'),versions=note(''),history=note(''),status=el('p',{class:'note',role:'status'});
  const attempts=el('div'),details=el('details',{},el('summary',{},'本次检查来源'),attempts);
  const check=btn('检查并更新',()=>run(false)),force=btn('强制重新下载',()=>run(true));
  const apply=btn('刷新酒馆并生效',()=>{
    try {updater.apply();}catch {status.textContent='缓存不可用，请重新下载后再刷新。';}
  },{class:'primary'});
  const actions=row(),card=box(title,versions,history,actions,status,details);
  function render() {
    const s=updater.info();
    versions.textContent='当前构建 '+releaseLabel(s.current)+(s.online?'　·　缓存 '+releaseLabel(s.cached):'　·　本地预览');
    history.textContent=s.last.lastCheckAt?'上次检查 '+new Date(s.last.lastCheckAt).toLocaleString()+(s.last.lastSource?' · '+s.last.lastSource:''):'';
    history.hidden=!history.textContent;
    check.textContent=s.busy?'正在检查…':s.online?'检查并更新':'检查线上版本';
    check.disabled=force.disabled=apply.disabled=s.busy;
    actions.replaceChildren(check,...(s.online?[force]:[]),...(s.pending?[apply]:[]));
    status.textContent=s.message || (s.pending?'本地缓存已就绪，刷新酒馆后生效。':s.online?'':'本地预览从工程目录加载，在线版由酒馆加载器更新。');
    details.hidden=!s.attempts.length;
    attempts.replaceChildren(...s.attempts.map(line=>note(line)));
  }
  async function run(forced) {
    const job=updater.check(forced);render();
    await job;render();
  }
  return ()=>{render();return card;};
}
