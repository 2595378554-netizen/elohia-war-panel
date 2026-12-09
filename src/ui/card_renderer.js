import { el,btn,row,note,getTheme,applyHostTheme } from './dom.js';
import { parseCard } from '../core/parser.js';
import { hash,uid } from '../core/model.js';
import { COUNTIES_BY_ID, PROVINCES_BY_ID, FACTIONS_BY_ID } from '../core/static_data.js';
import { ORIGINS, displayTitle } from '../core/schema.js';
import { createWizard,flagSvg } from './wizard.js';
import theme from './theme.css';

const epicStyles={英雄:['♜','#b9852b'],领地:['⚑','#2d8a5e'],进化:['✦','#7d4bc4'],装备:['⚒','#9e6d43'],科技:['✧','#3576a8'],
  外交:['⚖','#2c8a7e'],陨落:['†','#b83b36'],天下:['◎','#a6832d'],季报:['◷','#b37c2e']};
const cardCss=':host{display:block;margin:8px 0}.story{background:var(--paper);border:1px solid var(--line-strong);border-left:4px solid var(--accent,var(--gold-bright));border-radius:14px;padding:13px 15px;box-shadow:var(--shadow)}.story summary{cursor:pointer;color:var(--gold);font-weight:700}.story blockquote{margin:8px 0;padding:8px 11px;background:var(--paper-alt);border-left:3px solid var(--gold-bright);border-radius:8px;color:var(--muted);font-style:italic}.story .row{justify-content:space-between}.critical{box-shadow:inset 0 0 18px rgba(212,164,78,.22),var(--shadow)}.critical .badge{color:var(--gold);border-color:var(--gold-bright)}';
function textOf(node) {
  if (node.nodeType===3) return node.data;
  if (node.nodeName==='BR') return '\n';
  return [...node.childNodes].map(textOf).join('')+(['DIV','P'].includes(node.nodeName)?'\n':'');
}
function upgrade(mount,kind,raw,openTab,hooks,hosts) {
  if (mount.dataset.eloUpgraded==='1') return;
  const data=parseCard(kind,raw);
  const wrapper=el('div',{}), root=wrapper.attachShadow({mode:'open'});
  applyHostTheme(wrapper,getTheme());
  hosts.add(wrapper);
  const card=el('article',{class:'story'}), message=el('p',{role:'status'});
  const details=(title,...nodes)=>el('details',{},el('summary',{},title),...nodes);
  if (kind==='裁决') {
    const outcome=data.结果 || '待裁决', good=/成功/.test(outcome);
    card.style.setProperty('--accent',/大成功/.test(outcome)?'#c69237':good?'#247a56':/大败|大失败/.test(outcome)?'#b83232':'#b56a36');
    if (/大成功/.test(outcome)) card.classList.add('critical');
    const [die,total]=(data.骰值 || '').match(/[+-]?\d+/g) || [];
    const mod=(data.修正 || '').match(/[+-]?\d+/g)?.at(-1) || '0';
    card.append(row(el('h3',{},data.行动 || '裁决'),el('span',{class:'badge'+(good?' ok':' warn')},outcome)),
      el('p',{},'骰值 '+(die || '—')+' + 修正 '+mod+' = '+(total ?? (data.终值 || (Number(die||0)+Number(mod))))+' vs DC '+(data.DC || '—')),
      details('裁决详情',note(data.修正 || ''),el('p',{},data.详情 || raw)));
  } else if (kind==='史诗播报') {
    const [symbol,color]=epicStyles[data.类型] || epicStyles.天下;
    card.style.setProperty('--accent',color);
    const header=row(el('h3',{},symbol+' '+(data.标题 || data.类型 || '史诗播报')));
    const [category,...target]=(data.跳转 || '').split(':');
    const tab={hero:'heroes',county:'land',army:'armies',item:'armory',tech:'tech',faction:'diplomacy',diplo:'diplomacy',world:'livingWorld'}[category];
    if (tab) header.append(btn('查看详情 ↗',()=>openTab(tab,target.join(':')),{class:'sm'}));
    card.append(header,el('p',{},data.摘要 || ''),details('史诗铭文',el('blockquote',{},data.铭文 || data.标题 || '—')));
  } else {
    const battle=kind==='BATTLE_DATA';
    card.append(el('h3',{},battle?'⚔️ 军团会战':'🗡️ 阵前斗将'));
    if (battle) for (const [side,entries] of Object.entries(data.armies)) {
      const names=entries.filter(x=>/^(HERO|NAME|FACTION)$/i.test(x.key)).map(x=>x.value);
      card.append(el('p',{},(side==='PLAYER'?'我方':'敌方')+'：'+(names.join(' · ') || '待部署')));
    } else card.append(note(data.场景 || ''),el('p',{},'我方：'+(data.我方 || '—')),el('p',{},'敌方：'+(data.敌方 || '—')),note(data.赌注 || ''));
    const localId=uid();
    const open=mode=>{
      const owner=mount.closest('[mesid],[data-message-id]'), floor=owner?.getAttribute('mesid') ?? owner?.dataset.messageId;
      const index=owner?[...owner.querySelectorAll('[data-elo-upgraded]')].indexOf(mount):0;
      const sourceKey=floor==null?localId:floor+'-'+index+'-'+hash(data.raw);
      hooks[battle?'openBattle':'openDuel']({...data,sourceKey},mode);
    };
    card.append(row(btn(battle?'进入崩心沙盘':'进入斗将',()=>open('play'),{class:'primary sm'}),
      battle?btn('自动速算',()=>open('auto'),{class:'sm'}):null,
      btn('复制摘要',async()=>{try {await navigator.clipboard.writeText(raw);message.textContent='摘要已复制';}
        catch { message.replaceChildren(el('textarea',{readOnly:true,value:raw,'aria-label':'可手动复制的摘要'})); }},{class:'sm'})),message);
  }
  root.append(el('style',{},theme+cardCss),card);
  mount.replaceChildren(wrapper); mount.dataset.eloUpgraded='1';
}
const mountSelector='.elo-card-mount[data-elo-kind],[data-elo-card]';
const wizardSelector='.elo-wizard-mount[data-elo-wizard],[data-elo-wizard]';
function renderInlineWizard(box,save,wizardHost) {
  if (!wizardHost) return;
  if (save?.meta?.initialized) {
    const p=save.player, c=COUNTIES_BY_ID.get(p.location.countyId), prov=PROVINCES_BY_ID.get(p.location.provinceId);
    const faction=FACTIONS_BY_ID.get(prov?.factionId)?.name || '无主之地';
    const origin=ORIGINS[p.originId]?.name || '自定义';
    const season='春夏秋冬'[save.time.season-1];
    box.className='inline-charter';
    box.replaceChildren(
      row(el('h3',{},'⚔️ 艾洛希亚 2.0 · 启程铭牌'),btn('打开帝国沙盘 ↗',()=>wizardHost.openPanel(),{class:'primary sm'})),
      el('p',{},p.name+' · '+displayTitle(p)+'（'+origin+'出身 · '+p.heroClass+' · '+p.seedTier+'精元）'),
      note('千后 '+save.time.year+' 年 · '+season+'季 ｜ 起兵地：'+faction+' · '+(prov?.name || '')+' · '+(c?.name || '')+' · '+p.location.holdingName)
    );
    return;
  }
  box.className='inline-wizard';
  const top=el('div',{class:'topbar'},el('div',{class:'mast'},
    el('div',{class:'mast-id'},el('div',{class:'crest-dot'},flagSvg('crown','#c39b58')),
      el('div',{class:'mast-title'},el('strong',{class:'brand'},'艾洛希亚 2.0'),el('small',{},'自定义开局向导'))),
    el('div',{class:'mast-ops'},wizardHost.backupControls(false))));
  const toast=el('p',{class:'alert',role:'alert',hidden:true});
  const nodes=createWizard(async(options,send)=>{
    try {await wizardHost.initialize(options,send);}
    catch(error){toast.textContent=error.message;toast.hidden=false;}
  });
  box.replaceChildren(top,toast,...nodes);
}
function scanRaw(area,openTab,hooks,upgradeWizard,hosts) {
  let text='', spans=[];
  function walk(node) {
    if (node.nodeType===3) {spans.push([text.length,text.length+node.length,node]);text+=node.data;return;}
    if (node.nodeType!==1 || node.matches('[data-elo-upgraded],script,style,textarea')) return;
    if (node.tagName==='BR') {text+='\n';return;}
    for (const child of node.childNodes) walk(child);
    if (/^(DIV|P)$/.test(node.tagName)) text+='\n';
  }
  walk(area);
  for (const m of [...text.matchAll(/<(BATTLE_DATA|DUEL_DATA|裁决|史诗播报)\s*>([\s\S]*?)<\/\1\s*>|【自定义开局】/gi)].reverse()) {
    const start=m.index,end=start+m[0].length;
    const first=spans.find(([a,b])=>a<=start && start<b), last=spans.find(([a,b])=>a<end && end<=b);
    if (!first || !last) continue;
    const range=area.ownerDocument.createRange();
    range.setStart(first[2],start-first[0]);range.setEnd(last[2],end-last[0]);
    const mount=el('div',{});
    range.deleteContents();range.insertNode(mount);
    if (m[0]==='【自定义开局】') upgradeWizard(mount);
    else upgrade(mount,m[1].toUpperCase(),m[2],openTab,hooks,hosts);
  }
}
export function watchCards(doc,openTab,hooks,wizardHost=null) {
  const wizards=new Set(), hosts=new Set();
  doc.addEventListener('elohia-theme-change',e=>{
    const mode=e.detail || getTheme();
    for (const h of hosts) if (h.isConnected) applyHostTheme(h,mode); else hosts.delete(h);
  });
  function upgradeWizard(mount) {
    if (!wizardHost || mount.dataset.eloUpgraded==='1') return;
    const wrapper=el('div',{}), root=wrapper.attachShadow({mode:'open'});
    applyHostTheme(wrapper,getTheme());
    hosts.add(wrapper);
    const box=el('div',{});
    root.append(el('style',{},theme+':host{display:block;margin:8px 0}'),box);
    mount.replaceChildren(wrapper);mount.dataset.eloUpgraded='1';
    const record={mount,box,initialized:null};
    wizards.add(record);
    const save=wizardHost.getSave();
    record.initialized=!!save?.meta?.initialized;
    renderInlineWizard(box,save,wizardHost);
  }
  const scan=()=>{
    for (const mount of doc.querySelectorAll(mountSelector)) {
      if (mount.dataset.eloUpgraded==='1') continue;
      upgrade(mount,mount.dataset.eloKind || mount.dataset.eloCard,textOf(mount),openTab,hooks,hosts);
    }
    if (wizardHost) for (const mount of doc.querySelectorAll(wizardSelector)) upgradeWizard(mount);
    for (const area of doc.querySelectorAll('.mes_text')) scanRaw(area,openTab,hooks,upgradeWizard,hosts);
  };
  let timer=null;
  const schedule=()=>{if (!timer) timer=setTimeout(()=>{timer=null;scan();},80);};
  const observer=new MutationObserver(schedule);
  observer.observe(doc.body,{childList:true,subtree:true});
  scan();
  return {
    stop:()=>{clearTimeout(timer);observer.disconnect();},
    syncWizards:(save,force=false)=>{
      if (!wizardHost) return;
      const initialized=!!save?.meta?.initialized;
      for (const rec of wizards) {
        if (!rec.mount.isConnected) {wizards.delete(rec);continue;}
        if (force || rec.initialized!==initialized || initialized) {
          rec.initialized=initialized;
          renderInlineWizard(rec.box,save,wizardHost);
        }
      }
      schedule();
    }
  };
}
