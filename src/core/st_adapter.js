import { createCampaign, emptySave, migrateSave } from './schema.js';
import { recalculateFinance, syncSubjugatedFactions } from './economy_engine.js';
import { extractProtocolBlocks, applyStateUpdates } from './parser.js';
import { hash, requireRule } from './model.js';
import { buildStatusText, buildDicePoolPrompt } from './prompt_bridge.js';
import { rollPool } from './dice.js';
import { intelErrorPct, recalculateIntelErrors, treatyNames } from './diplomacy_engine.js';
import { troopFormula, COUNTIES_BY_ID } from './static_data.js';
import { EQUIPMENT_SLOTS } from './armory_engine.js';

const scope={type:'chat'};
const maxSaveBytes=250*1024;
const jsonBytes=value=>new TextEncoder().encode(JSON.stringify(value)).length;
const indices = save => Object.keys(save.snapshots.checkpoints).map(Number).sort((a,b)=>a-b);
const refresh = (save,previousIntel) => {
  recalculateFinance(save); syncSubjugatedFactions(save);
  if (previousIntel!==undefined && previousIntel!==intelErrorPct(save)) recalculateIntelErrors(save);
};
export function serializeCheckpoint(save) {
  const {snapshots,...business}=save;
  return JSON.stringify(business);
}
export function checkpoint(save,index) {
  const points=save.snapshots.checkpoints;
  points[index]=serializeCheckpoint(save);
  const keys=indices(save);
  while (keys.length>12) delete points[keys.shift()];
  // JSON snapshots stay directly parseable. Large empires may retain fewer floors.
  while (keys.length>2 && jsonBytes(save)>=maxSaveBytes) delete points[keys.shift()];
  requireRule(jsonBytes(save)<maxSaveBytes,'存档和最近的回溯基线已达 250 KiB，本次变更未写入');
}
function restore(save,index) {
  return {...migrateSave(JSON.parse(save.snapshots.checkpoints[index])),snapshots:structuredClone(save.snapshots)};
}
export function reconcileDeletedFloors(save,maxMsgIndex) {
  const keys=indices(save);
  if (!keys.some(i=>i>maxMsgIndex)) return {save,applied:false};
  const base=keys.filter(i=>i<=maxMsgIndex).at(-1);
  requireRule(base!==undefined,'删除超出快照窗口，缺少可恢复的基线');
  const next=restore(save,base);
  for (const i of keys.filter(i=>i>maxMsgIndex)) delete next.snapshots.checkpoints[i];
  next.snapshots.lastProcessedKey=null;
  return {save:next,applied:true};
}
export function applyFloor(save,msgIndex,swipeId,text) {
  const {stateUpdates}=extractProtocolBlocks(text);
  const key=[msgIndex,swipeId,stateUpdates.length?hash(stateUpdates.join('')):'none'].join(':');
  if (key===save.snapshots.lastProcessedKey) return {save,applied:false,reason:'idempotent'};
  const keys=indices(save), base=keys.filter(i=>i<msgIndex).at(-1);
  if (base===undefined && keys.some(i=>i>=msgIndex)) return {save,applied:false,reason:'missing_baseline'};
  const next=base===undefined?structuredClone(save):restore(save,base);
  const previousIntel=intelErrorPct(next);
  const result=applyStateUpdates(next,stateUpdates);
  refresh(next,previousIntel);
  next.snapshots.lastProcessedKey=key;
  next.meta.updatedAt=Date.now();
  checkpoint(next,msgIndex);
  return {save:next,applied:true,...result};
}
function validateImportedState(save) {
  const whole=n=>Number.isSafeInteger(n) && n>=0;
  const c=save.captives;
  requireRule([c.woundedAlliesBroken,c.enemyBroken,c.laborAssigned].every(whole),'伤俘库存无效');
  for (const g of [...c.woundedAllies,...c.enemyIntact]) {
    requireRule(g && whole(g.count) && troopFormula.archetypes.includes(g.archetype) &&
      Object.hasOwn(troopFormula.costPerSoldier,g.tier) && Object.hasOwn(troopFormula.qualityMultiplier,g.quality),'伤俘编制无效');
  }
  requireRule(c.woundedAllies.every(g=>whole(g.seasonsLeft)) &&
    c.vipHeroes.every(v=>v && save.heroes[v.heroId]?.status==='captured' && whole(v.recoverSeasonsLeft) &&
      whole(v.ransomValue) && whole(v.persuadeProgress) && v.persuadeProgress<=100),'伤俘恢复或劝降记录无效');
  const items=save.inventory.items, byId=new Map(items.map(i=>[i.id,i]));
  requireRule(items.every(i=>typeof i.id==='string' && typeof i.name==='string') && byId.size===items.length,'装备记录无效');
  for (const h of Object.values(save.heroes)) for (const [slot,id] of Object.entries(h.equipment)) {
    if (id===null) continue;
    const item=byId.get(id);
    requireRule(item?.equippedByHeroId===h.id && EQUIPMENT_SLOTS[item.slot]===slot,'英雄与装备绑定不一致');
  }
  for (const item of items) if (item.equippedByHeroId!=null)
    requireRule(save.heroes[item.equippedByHeroId]?.equipment[EQUIPMENT_SLOTS[item.slot]]===item.id,'装备持有者无效');
  for (const r of Object.values(save.diplomacy.relations)) requireRule(Number.isFinite(r.score) &&
    ['war','neutral','hostile','vassal','ally'].includes(r.stance) &&
    r.treaties.every(t=>t && Object.hasOwn(treatyNames,t.type) && whole(t.expiresAtSeason)),'外交关系或条约无效');
  for (const r of save.diplomacy.tradeRoutes) requireRule(r && COUNTIES_BY_ID.has(r.fromCountyId) &&
    Object.hasOwn(save.diplomacy.relations,r.toFactionId) && Number.isFinite(r.riskDc) &&
    Number.isFinite(r.baseProfit) && r.baseProfit>=0,'商路记录无效');
  requireRule(Object.values(save.time.seasonRecruitUsed).every(whole),'季度额度记录无效');
}
export function createAdapter(host,onChange=()=>{},onError=console.error) {
  let state=emptySave(), queue=Promise.resolve(), loadedChat, loaded=false;
  const enqueue=task=>{
    const result=queue.then(task);
    queue=result.catch(()=>{});
    return result;
  };
  const chatId=()=>host.getCurrentChatId?.() ?? null;
  const readMessages=async()=>{
    const last=host.getLastMessageId?.();
    if (last!==undefined && last<0) return [];
    return await host.getChatMessages(last===undefined?'0-{{lastMessageId}}':'0-'+last,{include_swipes:true}) || [];
  };
  const floorOf=(row,i)=>Number(row.message_id ?? row.mes_id ?? row.index ?? i);
  const maxOf=rows=>rows.reduce((n,row,i)=>Math.max(n,floorOf(row,i)),0);
  const messageRole=row=>row.is_system?'system':row.role || (row.is_user?'user':'assistant');
  async function currentMessages() {
    const id=chatId(),rows=await readMessages();
    requireRule(loaded && id===loadedChat && id===chatId(),'聊天已切换，请重新操作');
    return rows;
  }
  async function readRecentMessages(limit=5) {
    const rows=await currentMessages(),n=Math.max(0,Math.min(5,Math.trunc(limit)));
    return n?rows.filter(r=>['assistant','user'].includes(messageRole(r))).slice(-n).map(r=>({
      role:messageRole(r),message:r.swipes?.[r.swipe_id ?? 0] ?? r.message ?? r.mes ?? r.content ?? ''})): [];
  }
  async function getLatestFloor() {
    const rows=await currentMessages(),latestFloor=maxOf(rows);
    const last=rows.find((r,i)=>floorOf(r,i)===latestFloor);
    return {latestFloor,latestIsUser:!!last && messageRole(last)==='user'};
  }
  const aiRows=rows=>rows.map((r,i)=>[r,floorOf(r,i)]).filter(([r])=>
    r.role==='assistant' || (r.role==null && !r.is_user && !r.is_system));
  function replay(next,rows,start) {
    let changed=false;
    for (const [r,index] of aiRows(rows).filter(([,index])=>index>=start)) {
      const swipe=r.swipe_id ?? 0;
      const result=applyFloor(next,index,swipe,r.swipes?.[swipe] ?? r.message ?? r.mes ?? '');
      if (result.reason==='missing_baseline' && index!==0) throw new Error('编辑超出可回溯楼层');
      if (result.diagnostics?.length) console.warn('[艾洛希亚]',result.diagnostics);
      next=result.save; changed ||= result.applied;
    }
    return {next,changed};
  }
  async function persist(next,id,changedChat=false,rewound=false) {
    requireRule(id===chatId(),'聊天已切换');
    const vars=await host.getVariables(scope);
    requireRule(id===chatId(),'聊天已切换');
    next.meta.updatedAt=Date.now();
    requireRule(jsonBytes(next)<maxSaveBytes,'存档超过 250 KiB，本次变更未写入');
    await host.replaceVariables({...vars,elo_save_v2:next,elo_status_text:next.meta.initialized?buildStatusText(next):''},scope);
    if (id===chatId()) { state=next; onChange(state,{changedChat,rewound}); }
  }
  async function reload() {
    loaded=false;
    const id=chatId(), vars=await host.getVariables(scope);
    if (id!==chatId()) return;
    const next=migrateSave(vars?.elo_save_v2);
    refresh(next);
    if (next.meta.initialized) {
      const rows=await readMessages(), result=reconcileDeletedFloors(next,maxOf(rows));
      const last=indices(result.save).at(-1) ?? 0;
      const keyedFloor=Number(result.save.snapshots.lastProcessedKey?.split(':')[0]);
      const start=!result.applied && last>0 && keyedFloor===last ? last : last+1;
      await persist(replay(result.save,rows,start).next,id,true);
    } else { state=next; onChange(state,{changedChat:true}); }
    loadedChat=id; loaded=id===chatId();
  }
  async function process(event,payload) {
    if (!loaded || loadedChat!==chatId() || !state.meta.initialized) return;
    const id=chatId(), rows=await readMessages(), max=maxOf(rows);
    const deletion=reconcileDeletedFloors(state,max);
    let next=deletion.save, changed=deletion.applied;
    if (event!=='MESSAGE_DELETED') {
      const target=Number(payload?.message_id ?? payload?.messageId ?? payload);
      const start=Number.isInteger(target)?target:aiRows(rows).at(-1)?.[1];
      const result=replay(next,rows,start);next=result.next;changed ||= result.changed;
    }
    if (changed) await persist(next,id,false,deletion.applied || ['MESSAGE_SWIPED','MESSAGE_EDITED'].includes(event));
  }
  async function generation() {
    if (!loaded || loadedChat!==chatId() || !state.meta.initialized) return;
    const id=chatId(), max=maxOf(await readMessages());
    await host.uninjectPrompts(['elohia_dice_pool']);
    await host.injectPrompts([{id:'elohia_dice_pool',position:'in_chat',depth:0,role:'system',
      content:buildDicePoolPrompt(rollPool())}],{once:true});
    const pins=state.livingWorld.pinnedForMain;
    if (pins.some(p=>p.createdAtMsgIndex<max)) {
      const next=structuredClone(state);
      next.livingWorld.pinnedForMain=pins.filter(p=>p.createdAtMsgIndex>=max);
      checkpoint(next,max);
      await persist(next,id);
    }
  }
  const ready=enqueue(reload);
  const bindings=[];
  for (const name of ['MESSAGE_RECEIVED','MESSAGE_SWIPED','MESSAGE_EDITED','MESSAGE_DELETED','GENERATION_AFTER_COMMANDS','CHAT_CHANGED']) {
    const event=host.events?.[name] || name;
    const callback=payload=>{
      const origin=chatId();
      return enqueue(()=>{
        if (origin!==chatId()) return;
        return name==='CHAT_CHANGED'?reload():name==='GENERATION_AFTER_COMMANDS'?generation():process(name,payload);
      }).catch(onError);
    };
    const listener=host.eventOn(event,callback);
    bindings.push(()=>listener?.stop ? listener.stop() : host.eventOff?.(event,callback));
  }
  function inCurrentChat(task) {
    const origin=chatId();
    return enqueue(async()=>{
      requireRule(loaded && loadedChat===origin && origin===chatId(),'聊天已切换，请重新操作');
      return task(origin);
    });
  }
  return {ready,readRecentMessages,getLatestFloor,getSave:()=>structuredClone(state),dispose:()=>bindings.forEach(off=>off()),
    exportSave:()=>JSON.stringify(state,null,2),
    importSave:raw=>inCurrentChat(async id=>{
      const data=typeof raw==='string'?JSON.parse(raw):structuredClone(raw);
      requireRule(data?.meta?.initialized===true && data.meta.schemaVersion && data.player && data.time &&
        Array.isArray(data.armies) && data.armies.some(a=>a?.ownerFactionId==='player'),'请选择已开局的艾洛希亚存档');
      // A backup can come from another chat. Its floor indices cannot describe this history.
      data.snapshots={lastProcessedKey:null,checkpoints:{}};
      const next=migrateSave(data);
      validateImportedState(next);
      refresh(next);checkpoint(next,maxOf(await readMessages()));
      await persist(next,id,true);
    }),
    resetCampaign:()=>inCurrentChat(async id=>{
      await host.uninjectPrompts(['elohia_dice_pool']);
      await persist(emptySave(),id,true);
    }),
    initialize:options=>enqueue(async()=>{
      requireRule(loaded && loadedChat===chatId(),'当前聊天存档尚未成功载入');
      requireRule(!state.meta.initialized,'当前聊天已经开局');
      const id=chatId(), next=createCampaign(options);
      refresh(next); checkpoint(next,0);
      const max=maxOf(await readMessages());
      if (max>0) checkpoint(next,max);
      await persist(next,id);
    }),
    commitPanelAction:mutator=>inCurrentChat(async id=>{
      requireRule(state.meta.initialized,'请先完成开局');
      const rows=await currentMessages(),max=maxOf(rows),next=structuredClone(state);
      let result=mutator(next);
      if(result && typeof result.then==='function') {
        const history=rows=>JSON.stringify(rows.map((r,i)=>[floorOf(r,i),messageRole(r),r.swipe_id ?? 0,
          r.swipes?.[r.swipe_id ?? 0] ?? r.message ?? r.mes ?? r.content]));
        const before=history(rows);
        result=await result;
        requireRule(history(await currentMessages())===before,'楼层在请求期间发生变化，请在当前楼层重试');
      }
      refresh(next,intelErrorPct(state)); checkpoint(next,max);
      await persist(next,id);
      return result;
    })
  };
}
