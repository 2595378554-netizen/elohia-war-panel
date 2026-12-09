import { INDEPENDENT_ORGS, BLUEPRINT_RULES as rules, BLACK_MARKET_CATALOG as catalog,
  OFFLINE_TEMPLATES as offline, CANONICAL_HEROES_BY_ID as canon, COUNTIES_BY_ID as counties, HERO_VOICES } from '../core/static_data.js';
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
async function compose(save,task,args,opts,validate,fallback) {
  let warning;
  if(save.meta.subApiEnabled) {
    const config=opts.subApiConfig;
    if(configured(config)) {
      const prompts=buildTaskContext(save,task,args,opts.recentMessages);
      const res=await callSubApiJson({...prompts,config,fetchImpl:opts.fetchImpl});
      if(res.ok) {
        const value=validate(res.data);
        if(value) return {mode:'subapi',...value};
      }
    }
    warning='副 API 未配置、不可用或返回格式无效，已采用离线模板。';
  }
  return {mode:'offline',...(warning?{warning}:{}),...fallback()};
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
  const pool=rotate(offline.crowReports,save.time.totalSeasons).map(news).filter(Boolean);
  const fallback=()=>({items:pool.slice(0,3),borderShift:null,issueTitle:'暗鸦季报'});
  const result=await compose(save,'crowReport',{},opts,data=>{
    if(!Array.isArray(data.items)) return null;
    const items=data.items.map(news).filter(Boolean).slice(0,4);
    if(!items.length) return null;
    for(const row of pool) if(items.length<3 && !items.some(i=>i.headline===row.headline)) items.push(row);
    const shift=data.borderShift && {countyId:data.borderShift.countyId,newOwnerFactionId:factionId(data.borderShift.newOwnerFactionId),reason:data.borderShift.reason};
    return {issueTitle:short(data.issueTitle,18) || '暗鸦季报',items,borderShift:validateBorderShift(save,shift)};
  },fallback);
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
  },()=>{
    const rel=save.diplomacy.relations[hero.factionId],hostile=['war','hostile'].includes(rel?.stance);
    const tone=hero.status==='captured'?'captured':hostile?'hostile':
      hero.factionId==='player' || ['ally','vassal'].includes(rel?.stance) || hero.affection>=60?'friendly':'neutral';
    const reply=fillText(offline.offlineLetterBodies[tone],place(save));
    return {reply:{salutation:'致'+save.player.name,body:reply,signoff:HERO_VOICES[hero.id]?.signoff || hero.name,
      summaryForMain:short(hero.name+'回信：'+reply,55),toneTag:HERO_VOICES[hero.id]?.tone?.slice(0,10) || '谨慎',
      affectionDelta:hostile?0:1}};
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
  const listings=marketListings(save,market),fields={...place(save),playerName:save.player.name,title:displayTitle(save.player)};
  const fallback=()=>({rumors:rotate(offline.tavernRumors,season).slice(0,3).map(r=>({...r,text:fillText(r.text,fields)}))});
  const result=await compose(save,'tavernAndMarket',{listings},opts,data=>{
    if(!Array.isArray(data.rumors)) return null;
    const rumors=data.rumors.map(r=>({speaker:short(r?.speaker,14),locale:short(r?.locale,14),text:short(r?.text,75)})).filter(r=>r.text).slice(0,4);
    if(rumors.length<3) return null;
    for(const b of Array.isArray(data.marketBlurbs)?data.marketBlurbs:[]) {
      const row=listings.find(r=>r.id===b?.listingId),flavor=short(b?.flavor,55);
      if(row && flavor) row.flavor=flavor;
    }
    return {rumors};
  },fallback);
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
  const result=await compose(save,'engraveChronicle',{entry},opts,d=>short(d.epicLine,80)?{epicLine:short(d.epicLine,80)}:null,
    ()=>({epicLine:short('千后'+entry.year+'年，'+(entry.location || save.player.location.holdingName)+'的石上记下了「'+entry.title+'」。'+entry.summary,80)}));
  const c=counties.get(entry.countyId) || counties.get(save.player.location.countyId),t=save.territories[c.id] ??= makeCounty(c);
  entry.epicLine=result.epicLine;t.localChronicle=[...t.localChronicle.filter(e=>e!==entry.epicLine),entry.epicLine].slice(-12);
  return result;
}
export async function exploreCountyLore(save,countyId,opts={}) {
  const c=counties.get(countyId);requireRule(c,'郡不存在');
  const result=await compose(save,'expandCountyLore',{countyId},opts,d=>{
    const lore=short(d.localLore,220);return lore.length>=110?{localLore:lore}:null;
  },()=>{
    let lore=fillText(offline.offlineLoreTemplate,place(save,countyId));
    if(lore.length<110) lore+='驿路旁的摊贩仍把'+c.specialty+'写在木牌上，往来旅人常在'+c.canonicalHolding+'停步打听消息。';
    return {localLore:short(lore,220)};
  });
  const t=save.territories[c.id] ??= makeCounty(c);t.localLoreOverride=result.localLore;return result;
}
const forbidden=new RegExp(rules.anachronismPattern,'i');
function inferEffects(text) {
  const matches=[[/城|塔|堡|寨|墙/,'fortLevel',1],[/商|市|港|税|银|行会|驿/,'localTaxPct',10],
    [/医|药|疗|泉|浴|院/,'woundedRecoverPct',20],[/训|演|校|营|马|武/,'moraleBonus',4],[/狱|俘|驯/,'captiveConvertPct',8]];
  const pairs=matches.filter(([re])=>re.test(text)).slice(0,2).map(([,key,n])=>[key,n]);
  return pairs.length?Object.fromEntries(pairs):{publicOrder:8,flatMonthlyTax:120};
}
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
  if(forbidden.test(idea)) return {mode:'offline',...rejected()};
  name=short(name,14);desc=short(desc,300);requireRule(name && desc,'请填写建筑名称与构想');
  const blueprints=save.tech.customBlueprints;
  requireRule(blueprints.length<rules.maxCustomBlueprints,'工程院十二份蓝图名额已满');
  const result=await compose(save,'blueprintAppraise',{name,desc},opts,d=>{
    if(typeof d.approved!=='boolean') return null;
    if(!d.approved) return {approved:false,architectNote:short(d.architectNote,90) || '工程院驳回此案。'};
    if(forbidden.test(plainText(d.name)+' '+plainText(d.desc))) return rejected();
    return {approved:true,blueprint:priceBlueprint({...d,name:short(d.name,14) || name,desc:short(d.desc,60) || desc})};
  },()=>({approved:true,blueprint:priceBlueprint({name,desc,category:'civic',minTier:'village',effects:inferEffects(idea),architectNote:'依本地工法核定工料。'})}));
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
