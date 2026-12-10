import { INDEPENDENT_ORGS, BLUEPRINT_RULES as rules, BLACK_MARKET_CATALOG as catalog,
  CANONICAL_HEROES_BY_ID as canon, COUNTIES_BY_ID as counties, HERO_VOICES } from '../core/static_data.js';
import { clamp, uid, makeCounty, chronicle, makeUnit, getArmy, addUnit, troopStats, requireRule } from '../core/model.js';
import { displayTitle } from '../core/schema.js';
import { callSubApiJson, configured } from './subapi_client.js';
import { buildTaskContext, kingdoms, capitalCounty, place, ownerOf, plainText } from './context_extractor.js';

const short=(v,n)=>plainText(v).slice(0,n);
const worldIds=new Set(kingdoms.map(f=>f.id));
const capitals=new Set(kingdoms.map(capitalCounty));
const orgIds=new Set(INDEPENDENT_ORGS.map(o=>o.id));
const yearSeason=save=>({year:save.time.year,season:save.time.season});
const rotate=(rows,n)=>rows.slice(n%rows.length).concat(rows.slice(0,n%rows.length));
const fillText=(template,fields)=>template.replace(/\{(\w+)\}/g,(_,k)=>fields[k] ?? '');
const factionAliases=new Map([['shattertooth','shatterfang'],['skyreach','skyfree']]);
const factionId=id=>factionAliases.get(id) || id;
// 活世界内容一律由独立 API 生成，不内置任何离线模板：未配置或返回无效时直接报错，存档不作改动。
async function compose(save,task,args,opts,validate) {
  requireRule(save.meta.subApiEnabled && configured(opts.subApiConfig),'该功能内容由独立 API 生成，请先在「设置」中启用并配置独立 API');
  const prompts=buildTaskContext(save,task,args,opts.recentMessages);
  const res=await callSubApiJson({...prompts,config:opts.subApiConfig,fetchImpl:opts.fetchImpl});
  const value=res.ok?validate(res.data):null;
  requireRule(value,'独立 API '+(res.ok?'返回格式无效':'调用失败'+(res.reason?'（'+res.reason+'）':''))+'，本次未作改动，请稍后重试');
  return {mode:'subapi',...value};
}
export function validateBorderShift(save,shift) {
  const c=counties.get(shift?.countyId);
  if(!c || capitals.has(c.id)) return null;
  const current=ownerOf(save,c),target=shift.newOwnerFactionId;
  if(current==='player' || !worldIds.has(target) || current===target || (shift.fromOwner && shift.fromOwner!==current)) return null;
  return {countyId:c.id,fromOwner:current,newOwnerFactionId:target,reason:short(shift.reason,50),applied:false};
}
export function applyBorderShift(save,input) {
  const reports=save.livingWorld.crowReports;
  const report=reports.find(r=>r.id===input || (input?.id && (r.id===input.id || r.borderShift?.id===input.id)));
  const shift=report?.borderShift || input;
  requireRule(!report?.applied && !shift?.applied,'该易主事件已经应用');
  const next=validateBorderShift(save,shift);
  requireRule(next,'易主条件已失效，或目标属于玩家或王国首都');
  const t=save.territories[next.countyId] ??= makeCounty(counties.get(next.countyId));
  Object.assign(t,{ownerFactionId:next.newOwnerFactionId,controllerType:'foreign',vassalId:null});
  const note=kingdoms.find(f=>f.id===next.newOwnerFactionId).name+'接管本郡。'+next.reason;
  t.localChronicle=[...t.localChronicle,note].slice(-12);
  shift.applied=true;if(report) report.applied=true;
  return next.countyId;
}
export async function generateCrowReport(save,opts={}) {
  function news(r) {
    const id=factionId(r?.factionId);
    if((!worldIds.has(id) && !orgIds.has(id)) || id===save.player.overlordFactionId) return null;
    const item={factionId:id,region:short(r.region,16),headline:short(r.headline,24),brief:short(r.brief,90),impactHint:short(r.impactHint,36)};
    return item.headline && item.brief?item:null;
  }
  const result=await compose(save,'crowReport',{},opts,data=>{
    if(!Array.isArray(data.items)) return null;
    const items=data.items.map(news).filter(Boolean).slice(0,4);
    if(!items.length) return null;
    const shift=data.borderShift && {countyId:data.borderShift.countyId,newOwnerFactionId:factionId(data.borderShift.newOwnerFactionId),reason:data.borderShift.reason};
    return {issueTitle:short(data.issueTitle,18) || '暗鸦季报',items,borderShift:validateBorderShift(save,shift)};
  });
  result.items=result.items.map(r=>({...r,...yearSeason(save),id:uid(),applied:false,borderShift:null}));
  if(result.borderShift) {
    result.borderShift.id=uid();
    const r=result.items.find(i=>i.factionId===result.borderShift.newOwnerFactionId) || result.items[0];
    r.borderShift=result.borderShift;
  }
  const w=save.livingWorld;
  w.crowReports=[...w.crowReports,...result.items].slice(-16);w.lastReportSeason=save.time.totalSeasons;
  if(result.borderShift && save.meta.autoApplyWorldEvents) applyBorderShift(save,result.borderShift);
  return result;
}
export function letterRecipients(save) {
  const pool=new Map(kingdoms.map(f=>[f.rulerHeroId,canon.get(f.rulerHeroId)]));
  for(const h of Object.values(save.heroes)) pool.set(h.id,h);
  return [...pool.values()].filter(h=>h && h.status!=='dead');
}
export async function sendSealedLetter(save,heroId,message,opts={}) {
  const hero=letterRecipients(save).find(h=>h.id===heroId),body=short(message,300);
  requireRule(hero && body,'请选择在世收信人并填写来信');
  const result=await compose(save,'letterReply',{hero,body},opts,data=>{
    const reply=short(data.body,260),summary=short(data.summaryForMain,55);
    if(!reply || !summary || !Number.isFinite(data.affectionDelta)) return null;
    return {reply:{salutation:short(data.salutation,24),body:reply,signoff:short(data.signoff,24),summaryForMain:summary,
      toneTag:short(data.toneTag,10),affectionDelta:clamp(Math.round(data.affectionDelta),-3,5)}};
  });
  const incoming={...result.reply,...yearSeason(save),sentAt:Date.now(),id:uid(),sender:'hero'};
  const outgoing={...yearSeason(save),id:uid(),sender:'player',body};
  const letters=save.livingWorld.letters;
  letters[heroId]=[...(letters[heroId] || []),outgoing,incoming].slice(-12);
  if(Object.hasOwn(save.heroes,heroId)) hero.affection=clamp(hero.affection+incoming.affectionDelta,0,100);
  return {...result,reply:incoming};
}
function marketListings(save,market) {
  const base=save.time.totalSeasons;
  function picks(pool,previous,count) {
    const prior=pool.findIndex(p=>p.name===previous);
    return rotate(pool,prior<0?base:prior+1).slice(0,count);
  }
  const entries=[...picks(catalog.items,market.listings[0]?.name,2).map(p=>['item',p]),
    ...picks(catalog.mercenaries,market.listings[2]?.name,1).map(p=>['mercenary',p]),
    ...picks(catalog.supplies,market.listings[3]?.name,1).map(p=>[p.kind,p])];
  return entries.map(([kind,p])=>({id:uid(),kind,name:p.name,price:p.price,payload:structuredClone(p),flavor:p.defaultFlavor,sold:false}));
}
export async function refreshTavernAndMarket(save,opts={}) {
  const w=save.livingWorld,market=w.blackMarket,season=save.time.totalSeasons;
  const fee=market.listings.length && market.refreshedSeason===season?300:0;
  requireRule(save.player.treasury>=fee,'辉银不足以支付打点费');
  const listings=marketListings(save,market);
  const result=await compose(save,'tavernAndMarket',{listings},opts,data=>{
    if(!Array.isArray(data.rumors)) return null;
    const rumors=data.rumors.map(r=>({speaker:short(r?.speaker,14),locale:short(r?.locale,14),text:short(r?.text,75)})).filter(r=>r.text).slice(0,4);
    if(rumors.length<3) return null;
    for(const b of Array.isArray(data.marketBlurbs)?data.marketBlurbs:[]) {
      const row=listings.find(r=>r.id===b?.listingId),flavor=short(b?.flavor,55);
      if(row && flavor) row.flavor=flavor;
    }
    return {rumors};
  });
  requireRule(w.blackMarket===market && save.time.totalSeasons===season && save.player.treasury>=fee,'货单或金库已变动，请重新刷新');
  result.rumors=result.rumors.map(r=>({...r,id:uid(),...yearSeason(save)}));
  w.tavernRumors=[...w.tavernRumors,...result.rumors].slice(-8);
  w.blackMarket={refreshedSeason:season,listings};save.player.treasury-=fee;
  return {...result,listings,fee};
}
export function buyBlackMarketListing(save,listingId,{armyId}={}) {
  const l=save.livingWorld.blackMarket.listings.find(x=>x.id===listingId);
  requireRule(l && !l.sold,'该货品已售出或已撤架');
  const pool=l.kind==='item'?catalog.items:l.kind==='mercenary'?catalog.mercenaries:catalog.supplies;
  const p=pool.find(x=>x.name===l.name && (!x.kind || x.kind===l.kind));
  requireRule(p && p.price===l.price && save.player.treasury>=p.price,'货单无效或辉银不足');
  if(l.kind==='item') save.inventory.items.push({id:uid(),name:p.name,slot:p.slot,rarity:p.rarity,bonuses:{...p.bonuses},
    affixes:l.flavor,equippedByHeroId:null,source:'black_market'});
  else if(l.kind==='mercenary') {
    const army=getArmy(save,armyId);
    addUnit(army,makeUnit({...p,bodyType:'战姬型',stats:troopStats(p.tier,p.quality,p.archetype)},p.count));
  } else if(l.kind==='seedBottle') save.inventory.seedBottles[p.bottleTier]+=p.qty;
  else if(l.kind==='holyMaterial') save.inventory.holyMaterials[p.materialKey]+=p.qty;
  else if(l.kind==='intel') for(const r of Object.values(save.diplomacy.relations)) r.intelErrorPct=Math.max(5,r.intelErrorPct-p.intelDropPct);
  else throw Error('未知货品类别');
  l.sold=true;save.player.treasury-=p.price;
  chronicle(save,'world','锈铁港购入'+l.name,'支付 '+p.price+' 辉银');return l;
}
export async function engraveChronicleEntry(save,id,opts={}) {
  const entry=save.chronicle.find(e=>e.id===id);
  requireRule(entry,'编年史条目不存在');
  const result=await compose(save,'engraveChronicle',{entry},opts,d=>short(d.epicLine,80)?{epicLine:short(d.epicLine,80)}:null);
  const c=counties.get(entry.countyId) || counties.get(save.player.location.countyId),t=save.territories[c.id] ??= makeCounty(c);
  entry.epicLine=result.epicLine;t.localChronicle=[...t.localChronicle.filter(e=>e!==entry.epicLine),entry.epicLine].slice(-12);
  return result;
}
export async function exploreCountyLore(save,countyId,opts={}) {
  const c=counties.get(countyId);requireRule(c,'郡不存在');
  const result=await compose(save,'expandCountyLore',{countyId},opts,d=>{
    const lore=short(d.localLore,220);return lore.length>=110?{localLore:lore}:null;
  });
  const t=save.territories[c.id] ??= makeCounty(c);t.localLoreOverride=result.localLore;return result;
}
const forbidden=new RegExp(rules.anachronismPattern,'i');
function priceBlueprint(proposal) {
  const effects={};
  for(const [k,n] of Object.entries(proposal.effects || {})) {
    if(!Object.hasOwn(rules.allowedEffects,k) || !Number.isFinite(n)) continue;
    const {min,max}=rules.allowedEffects[k],scale=k==='popGrowthPct'?10:1;
    effects[k]=Math.round(clamp(n,min,max)*scale)/scale;
    if(Object.keys(effects).length>=2) break;
  }
  if(!Object.keys(effects).length) effects.publicOrder=6;
  const tier=typeof proposal.minTier==='string' && Object.hasOwn(rules.baseCostByTier,proposal.minTier)?proposal.minTier:'village';
  const total=key=>Object.entries(effects).reduce((sum,[k,n])=>sum+n*rules.allowedEffects[k][key],0);
  return {id:'bp_'+uid(),name:short(proposal.name,14),desc:short(proposal.desc,60),architectNote:short(proposal.architectNote,90),
    category:['military','economy','ae','civic'].includes(proposal.category)?proposal.category:'civic',minTier:tier,maxLv:1,effects,
    costs:[Math.round((rules.baseCostByTier[tier]+total('costPerUnit'))/50)*50],upkeep:[Math.max(15,Math.round(total('upkeepPerUnit')))],
    seasons:[rules.seasonsByTier[tier]]};
}
export async function appraiseCustomBlueprint(save,{name,desc,description},opts={}) {
  desc=desc ?? description;
  const idea=plainText(name)+' '+plainText(desc);
  const rejected=()=>({approved:false,architectNote:'此构想超出帝国工程院的工艺与时代范畴。'});
  if(forbidden.test(idea)) return {mode:'local',...rejected()};
  name=short(name,14);desc=short(desc,300);requireRule(name && desc,'请填写建筑名称与构想');
  const blueprints=save.tech.customBlueprints;
  requireRule(blueprints.length<rules.maxCustomBlueprints,'工程院十二份蓝图名额已满');
  const result=await compose(save,'blueprintAppraise',{name,desc},opts,d=>{
    if(typeof d.approved!=='boolean') return null;
    if(!d.approved) return {approved:false,architectNote:short(d.architectNote,90) || '工程院驳回此案。'};
    if(forbidden.test(plainText(d.name)+' '+plainText(d.desc))) return rejected();
    return {approved:true,blueprint:priceBlueprint({...d,name:short(d.name,14) || name,desc:short(d.desc,60) || desc})};
  });
  if(result.approved) {
    requireRule(blueprints.length<rules.maxCustomBlueprints,'工程院十二份蓝图名额已满');
    blueprints.push(result.blueprint);
  }
  return result;
}
export function pinForMain(save,{source,title='',text,latestFloor,latestIsUser}) {
  requireRule(Number.isSafeInteger(latestFloor) && latestFloor>=0 && short(text,120),'置顶内容或楼层无效');
  source=short(source,100);title=short(title,80);
  const pin={id:uid(),source,title,text:short((title?title+'：':'')+text,120),createdAtMsgIndex:latestFloor+(latestIsUser?0:1)};
  const w=save.livingWorld;
  w.pinnedForMain=[...w.pinnedForMain.filter(p=>p.source!==source || p.title!==title),pin].slice(-3);
  return pin;
}
export function unpinForMain(save,id) {
  const w=save.livingWorld;w.pinnedForMain=w.pinnedForMain.filter(p=>p.id!==id);
}
