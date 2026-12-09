import { FACTIONS_BY_ID as factions, PROVINCES_BY_ID as provinces, COUNTIES_BY_ID as counties,
  WONDERS_BY_ID, HOTSPOTS, MAP_CANVAS } from '../core/static_data.js';
import { aggregateEmpireEffects } from '../core/government.js';
import { aggregateTechEffects } from '../tech/tech_effects.js';
import { playerArmies, getArmy, requireRule, clamp } from '../core/model.js';

function color(save,id) { return id==='player'?save.player.factionColor:factions.get(id)?.color || '#888077'; }
export function resolveCountyVisual(save,id) {
  const t=save.territories[id], owner=t?.ownerFactionId || counties.get(id).factionId;
  const fillColor=color(save,owner), controllerType=t?.controllerType || 'foreign';
  if(owner!=='player' && (t?.holdingsOwned?.length || t?.customHoldings?.some(h=>h.ownerFactionId==='player')))
    return {fillMode:'enclave',ownerFactionId:owner,baseColor:fillColor,stripeColor:color(save,'player'),controllerType};
  return {fillMode:'solid',ownerFactionId:owner,fillColor,controllerType};
}
export function resolveProvinceVisual(save,id) {
  const rows=provinces.get(id).counties.map(c=>resolveCountyVisual(save,c.id));
  const playerFullCount=rows.filter(c=>c.ownerFactionId==='player').length;
  const playerEnclaveCount=rows.filter(c=>c.fillMode==='enclave').length;
  const capitalOwnedByPlayer=rows[0].ownerFactionId==='player';
  const counts=new Map();
  for (const c of rows) if (c.ownerFactionId!=='player') counts.set(c.ownerFactionId,(counts.get(c.ownerFactionId)||0)+1);
  const controls=capitalOwnedByPlayer || playerFullCount*2>rows.length;
  const leaders=[...counts].sort((a,b)=>b[1]-a[1]);
  let owner='player';
  if(!controls) owner=leaders[0][1]===leaders[1]?.[1]?rows[0].ownerFactionId:leaders[0][0];
  const summary={ownerFactionId:owner,playerFullCount,playerEnclaveCount,capitalOwnedByPlayer,totalCounties:rows.length};
  return !controls && playerFullCount+playerEnclaveCount?
    {...summary,fillMode:'enclave',baseColor:color(save,owner),stripeColor:color(save,'player')}:
    {...summary,fillMode:'solid',fillColor:color(save,owner)};
}
const graph=new Map([...provinces.keys()].map(id=>[id,new Set()]));
for (const p of provinces.values()) for (const n of p.neighbors) {graph.get(p.id).add(n);graph.get(n).add(p.id);}
function traverse(starts) {
  const parent=new Map(), distance=new Map(), queue=[...new Set(starts)];
  for(const id of queue){parent.set(id,null);distance.set(id,0);}
  for(let i=0;i<queue.length;i++) for(const next of graph.get(queue[i]) || []) {
    if(parent.has(next)) continue;
    parent.set(next,queue[i]);distance.set(next,distance.get(queue[i])+1);queue.push(next);
  }
  return {parent,distance};
}
export function shortestProvincePath(from,to) {
  const {parent}=traverse([from]), path=[];
  requireRule(graph.has(from) && parent.has(to),'未找到可行军的省际通路');
  for(let id=to;id;id=parent.get(id)) path.unshift(id);
  return path;
}
function seasonFactor(season,a,b) {
  const ends=[provinces.get(a),provinces.get(b)];
  if(season===4 && ends.some(p=>['obsidian','skyfree'].includes(p.factionId) || p.id==='dep_surface')) return 1.6;
  if([2,3].includes(season) && ends.some(p=>p.factionId==='shatterfang')) return 1.4;
  return 1;
}
const hint=f=>f===1.6?'冬季冰封 ×1.6':f===1.4?'夏秋瘴泽 ×1.4':'通行正常';
export function estimateMarch(save,armyId,targetCountyId) {
  const army=getArmy(save,armyId), target=counties.get(targetCountyId);
  requireRule(target,'未知目标郡');
  const provincePath=shortestProvincePath(army.location.provinceId,target.provinceId);
  let distanceKm=provincePath.length===1?120:0, factor=1;
  for(let i=1;i<provincePath.length;i++){
    const a=provinces.get(provincePath[i-1]), b=provinces.get(provincePath[i]);
    distanceKm+=(a.factionId==='deepforge' && b.factionId==='deepforge')?180:
      Math.hypot(a.center[0]-b.center[0],a.center[1]-b.center[1])*MAP_CANVAS.kmWidth/MAP_CANVAS.width;
    factor=Math.max(factor,seasonFactor(save.time.season,a.id,b.id));
  }
  // Average travel time per soldier. Slow formations weigh more in a mixed column.
  let men=0, travelTime=0;
  for(const u of army.units) if(u.count>0) {
    men+=u.count;travelTime+=u.count/(u.archetype?.includes('骑')?55:22);
  }
  const speedPerDay=clamp(men?men/travelTime:22,22,55)*(1+(aggregateEmpireEffects(save).marchSpeedPct+aggregateTechEffects(save).marchSpeedPct)/100);
  return {provincePath,distanceKm,speedPerDay,seasonFactor:factor,blockedHint:hint(factor),
    daysTotal:Math.max(1,Math.round(distanceKm/speedPerDay*factor))};
}
export function orderArmyMarch(save,armyId,countyId) {
  requireRule(armyId,'请选择军团');
  const army=getArmy(save,armyId), trip=estimateMarch(save,armyId,countyId);
  army.status='marching';
  return army.marchTarget={provinceId:counties.get(countyId).provinceId,countyId,daysTotal:trip.daysTotal,daysLeft:trip.daysTotal};
}
export function advanceMarches(save) {
  const arrivals=[];
  for(const army of save.armies) {
    if(army.status!=='marching' || !army.marchTarget) continue;
    const target=army.marchTarget;
    if((target.daysLeft-=90)>0) continue;
    army.location={provinceId:target.provinceId,countyId:target.countyId};army.status='idle';delete army.marchTarget;
    arrivals.push(army.name+' 抵达 '+counties.get(target.countyId).name);
  }
  return arrivals;
}
function indexed(rows,fn) { return Object.fromEntries([...rows].map(r=>[r.id,fn(r)])); }
function jurisdiction(save,id) {
  const t=save.territories[id];
  if(t?.ownerFactionId!=='player') return {fillColor:'#a39e90',warning:false};
  const v=save.vassals.find(v=>v.id===t.vassalId);
  const fillColor=t.controllerType==='direct'?'#d4a024':t.controllerType==='governor'?'#60a5fa':v?.source==='canonical'?'#2e7d5b':'#d97706';
  return {fillColor,warning:t.controllerType==='direct' && t.separatism>40};
}
export function computeLayerOverlay(save,layerId) {
  switch(layerId) {
    case 'political':return {layerId,counties:indexed(counties.values(),c=>resolveCountyVisual(save,c.id)),
      provinces:indexed(provinces.values(),p=>resolveProvinceVisual(save,p.id)),player:save.player.location,
      capitals:[...factions.values()].filter(f=>f.capitalProvinceId && f.id!=='wasteland').map(f=>({provinceId:f.capitalProvinceId,
        countyId:provinces.get(f.capitalProvinceId).counties[0].id,factionId:f.id}))};
    case 'vassals':{
      const countyColors=indexed(counties.values(),c=>jurisdiction(save,c.id));
      return {layerId,counties:countyColors,provinces:indexed(provinces.values(),p=>{
        const local=p.counties.map(c=>countyColors[c.id]), governed=local.filter(c=>c.fillColor!=='#a39e90');
        return {fillColor:(governed[0] || local[0]).fillColor,warning:local.some(c=>c.warning)};
      })};
    }
    case 'routes':{
      const roads=[];
      for(const [from,neighbors] of graph) for(const to of neighbors) if(from<to) {
        const factor=seasonFactor(save.time.season,from,to);
        roads.push({from,to,seasonFactor:factor,blockedHint:hint(factor)});
      }
      const tradeRoutes=save.diplomacy.tradeRoutes.filter(r=>r.active).map(r=>({...r,from:counties.get(r.fromCountyId)?.provinceId,
        to:factions.get(r.toFactionId)?.capitalProvinceId})).filter(r=>r.from && r.to);
      return {layerId,roads,tradeRoutes};
    }
    case 'wonders':return {layerId,wonders:[...WONDERS_BY_ID.values()].map(w=>({...w,
      controller:resolveCountyVisual(save,w.countyId).ownerFactionId})),hotspots:HOTSPOTS};
    case 'military':{
      const radius=1+aggregateEmpireEffects(save).fogRevealRadius+aggregateTechEffects(save).fogRevealRadius;
      const origins=Object.keys(save.territories).filter(id=>{
        const vis=resolveCountyVisual(save,id);return vis.ownerFactionId==='player' || vis.fillMode==='enclave';
      }).map(id=>counties.get(id).provinceId);
      const {distance}=traverse(origins.length?origins:[save.player.location.provinceId]);
      return {layerId,radius,armies:playerArmies(save).map(a=>({id:a.id,name:a.name,...a.location,heroCount:a.heroIds.length,
        soldiers:a.units.reduce((sum,u)=>sum+u.count,0),target:a.status==='marching'?a.marchTarget:null})),
        fog:indexed(provinces.values(),p=>{
          const owner=resolveProvinceVisual(save,p.id).ownerFactionId;
          const intelErrorPct=save.diplomacy.relations[owner]?.intelErrorPct ?? 40;
          return {intelErrorPct,opacity:distance.get(p.id)<=radius?0:Math.min(.72,.2+intelErrorPct/100)};
        })};
    }
    default:throw Error('未知战略图层');
  }
}
