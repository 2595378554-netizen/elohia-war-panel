import { createAdapter } from './core/st_adapter.js';
import { mountPanel } from './ui/panel_shell.js';
import { watchCards } from './ui/card_renderer.js';
import { applyStateUpdates } from './core/parser.js';
import { ingestBattleCasualties } from './core/captives_engine.js';
import { openTradeRoute } from './core/diplomacy_engine.js';
import { orderArmyMarch,resolveProvinceVisual } from './map/map_engine.js';
import { createPanelUpdater } from './core/panel_update.js';

function boot() {
  const here=window;
  let surface=here;
  try {if (here.parent!==here && here.parent.document.body) surface=here.parent;} catch { /* cross-origin host */ }
  const doc=surface.document;
  if (doc.getElementById('elohia-panel-host')) return;
  const helper=here.TavernHelper || surface.TavernHelper || {};
  const context=()=>surface.SillyTavern?.getContext?.();
  function method(name) {
    for (const object of [helper,here,surface]) if (typeof object[name]==='function') return object[name].bind(object);
  }
  const events=here.tavern_events || surface.tavern_events || context()?.eventTypes;
  const host={events,getCurrentChatId:()=>context()?.chatId || context()?.getCurrentChatId?.() || null};
  for (const name of ['getVariables','replaceVariables','getChatMessages','getLastMessageId','eventOn','eventOff','injectPrompts','uninjectPrompts','triggerSlash'])
    host[name]=method(name);
  host.eventOn ??= context()?.eventSource?.on.bind(context().eventSource);
  if (!host.getVariables || !host.eventOn) {console.warn('[艾洛希亚] 请在酒馆助手或 preview.html 中加载面板');return;}
  const hooks=surface.__ELOHIA_HOOKS__ ??= {};
  for (const key of ['openMap','openTech','openBattle','openDuel','openLivingWorld']) hooks[key] ??= null;
  let shell, cards;
  const adapter=createAdapter(host,(s,change)=>{
    if (change?.changedChat) shell?.resetView();
    else if(change?.rewound) shell?.clearEncounters();
    shell?.update(s);
    cards?.syncWizards(s,!!change?.changedChat);
  },error=>{console.error('[艾洛希亚]',error);shell?.notify(error.message);});
  async function sendReport(report) {
    if(!host.triggerSlash) throw Error('宿主未提供发送接口，请复制呈报');
    // Dynamic names are plain message text inside a slash command, never commands or macros.
    const plain=report.replace(/[|\\{}\r\n]/g,c=>({'|':'｜','\\':'＼','{':'｛','}':'｝'}[c] || ' '));
    await host.triggerSlash('/send '+plain);
    await host.triggerSlash('/trigger');
  }
  async function sendOpening() {
    if(!host.triggerSlash) throw Error('宿主未提供发送接口，请手动发送开局消息');
    await host.triggerSlash('/send 请根据当前领主政情快照、开局出身、落点与随从，开始我的艾洛希亚故事。');
    await host.triggerSlash('/trigger');
  }
  const updater=createPanelUpdater({
    online:!!surface.__ELOHIA_LOADER_CFG,storage:()=>surface.localStorage,reloadHost:()=>surface.location.reload()
  });
  shell=mountPanel(doc,adapter,hooks,sendOpening,sendReport,updater);
  // Only the standalone mock supplies this registration callback. Keep its fixtures out of real saves.
  if (here===surface && helper.emitMockEvent && typeof helper.registerPreviewScenario==='function') {
    helper.registerPreviewScenario(scenario=>adapter.commitPanelAction(save=>scenario(save,{applyStateUpdates,ingestBattleCasualties,openTradeRoute,orderArmyMarch,resolveProvinceVisual})));
  }
  adapter.ready.catch(error=>shell.notify(error.message));
  cards=watchCards(doc,shell.openTab,hooks,{
    getSave:adapter.getSave,
    openPanel:shell.openPanel,
    backupControls:shell.backupControls,
    initialize:async(options,send)=>{
      await adapter.initialize(options);
      if (send) try {await sendOpening(options);} catch(error){shell.notify('开局已保存，发送指令失败 · '+error.message);}
    }
  });
  const api=Object.freeze({version:'2.0.0',getSave:adapter.getSave,openPanel:shell.openPanel,openTab:shell.openTab,advanceSeason:shell.advanceSeason});
  Object.defineProperty(surface,'__ELOHIA_APP__',{value:api,configurable:true});
  if (surface!==here) {here.__ELOHIA_APP__=api;here.__ELOHIA_HOOKS__=hooks;}
}
if (document.readyState==='loading') document.addEventListener('DOMContentLoaded',boot,{once:true});else boot();
