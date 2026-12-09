import { PROVINCES_BY_ID } from '../core/static_data.js';
import { clamp, hash } from '../core/model.js';

const round = n => Math.round(n * 1e6) / 1e6;
const snap = p => p.map(round);
const mix = (p,q,t) => p.map((v,i)=>v+(q[i]-v)*t);
const noise = key => parseInt(hash(key),16)/0xffffffff;
const edgeKey = (a,b) => [a.join(','),b.join(',')].sort().join('/');
const cross = (a,b) => a[0]*b[1]-a[1]*b[0];
const sub = (a,b) => [a[0]-b[0],a[1]-b[1]];
const pairs = poly => poly.map((a,i)=>[a,poly[(i+1)%poly.length]]);
export const area = poly => pairs(poly).reduce((sum,[a,b])=>sum+cross(a,b),0)/2;
function centroid(poly) {
  const sum=[0,0], denom=6*area(poly);
  for (const [a,b] of pairs(poly)) for (let i=0;i<2;i++) sum[i]+=(a[i]+b[i])*cross(a,b);
  return sum.map(v=>v/denom);
}
function bounds(poly) {
  const xs=poly.map(p=>p[0]), ys=poly.map(p=>p[1]);
  const x=Math.min(...xs), y=Math.min(...ys);
  return {x,y,w:Math.max(...xs)-x,h:Math.max(...ys)-y};
}
function segmentDistance(p,a,b) {
  const [dx,dy]=sub(b,a), t=clamp(((p[0]-a[0])*dx+(p[1]-a[1])*dy)/(dx*dx+dy*dy || 1),0,1);
  return Math.hypot(...sub(p,mix(a,b,t)));
}
export function inside(p,poly) {
  let odd=false;
  for (const [a,b] of pairs(poly)) {
    if (segmentDistance(p,a,b)<1e-7) return false;
    if ((a[1]>p[1])!==(b[1]>p[1]) && p[0]<(b[0]-a[0])*(p[1]-a[1])/(b[1]-a[1])+a[0]) odd=!odd;
  }
  return odd;
}
function interior(poly) {
  const center=centroid(poly);
  if (inside(center,poly)) return center;
  for (const [a,b] of pairs(poly)) {
    const m=mix(a,b,.5), d=sub(b,a), len=Math.hypot(...d);
    const p=[m[0]-d[1]/len*.001,m[1]+d[0]/len*.001];
    if (inside(p,poly)) return p;
  }
  throw Error('缺少多边形内部锚点');
}
function pullInside(p,poly,anchor) {
  if (inside(p,poly)) return p;
  const ray=sub(p,anchor);
  let stop=1;
  for (const [a,b] of pairs(poly)) {
    const dir=sub(b,a), det=cross(ray,dir);
    if (Math.abs(det)<1e-10) continue;
    const start=sub(a,anchor), t=cross(start,dir)/det, u=cross(start,ray)/det;
    if (t>=0 && u>=-1e-9 && u<=1+1e-9) stop=Math.min(stop,t);
  }
  return mix(anchor,p,.75*stop);
}
export function clipPolygonHalfPlane(poly,a,b,c) {
  const out=[];
  for (const [p,q] of pairs(poly)) {
    const dp=a*p[0]+b*p[1]-c, dq=a*q[0]+b*q[1]-c;
    if (dp<=0) out.push(p);
    if ((dp<0 && dq>0)||(dp>0 && dq<0)) out.push(mix(p,q,dp/(dp-dq)));
  }
  return out;
}
function partition(outlines,sites) {
  // Intersections computed in opposite clipping orders can straddle the same
  // rounding midpoint. Intern nearby vertices before constructing any shared edge.
  const vertices=[];
  function sharedVertex(p) {
    const existing=vertices.find(q=>Math.abs(p[0]-q[0])<2e-6 && Math.abs(p[1]-q[1])<2e-6);
    if(existing) return existing;
    const point=snap(p);vertices.push(point);return point;
  }
  const cells=sites.map(([x,y],i)=>outlines.map(outline=>{
    let p=outline;
    sites.forEach(([u,v],j)=>{if(i!==j) p=clipPolygonHalfPlane(p,u-x,v-y,(u*u+v*v-x*x-y*y)/2);});
    const pts=p.map(sharedVertex).filter((v,k,all)=>v!==all[(k+1)%all.length]);
    return pts;
  }).filter(poly=>poly.length>=3 && area(poly)>1e-6));
  // Only paired internal edges receive ink jitter. Bound the displacement against
  // the other edges of both incident cells, including narrow coastal slivers.
  const edges=new Map();
  for (const poly of cells.flat()) for (const [a,b] of pairs(poly)) {
    const key=edgeKey(a,b);
    if (!edges.has(key)) edges.set(key,[]);
    edges.get(key).push(poly);
  }
  const mids=new Map();
  function edge(a,b) {
    const key=edgeKey(a,b), len=Math.hypot(...sub(b,a)), cells=edges.get(key);
    if (cells.length!==2 || len<=18) return [a];
    const forward=a[0]<b[0] || (a[0]===b[0] && a[1]<b[1]);
    if (!mids.has(key)) {
      const [p,q]=forward?[a,b]:[b,a], [dx,dy]=sub(q,p);
      const other=cells.flatMap(pairs).filter(([c,d])=>edgeKey(c,d)!==key);
      mids.set(key,(len>72?[.25,.5,.75]:[.5]).map(t=>{
        const m=mix(p,q,t), clearance=Math.min(...other.map(([c,d])=>segmentDistance(m,c,d)));
        const jitter=(2*noise(key+t)-1)*Math.min(len*.045,clearance*.18);
        return snap([m[0]-dy/len*jitter,m[1]+dx/len*jitter]);
      }));
    }
    return [a,...(forward?mids.get(key):mids.get(key).slice().reverse())];
  }
  return cells.map(parts=>parts.map(poly=>pairs(poly).flatMap(([a,b])=>edge(a,b))));
}

export const CONTINENT_OUTLINE=[[320,22],[565,16],[790,68],[955,175],[1110,325],[1135,470],
  [1055,610],[920,665],[765,765],[645,868],[535,845],[395,835],[240,750],[185,620],
  [92,470],[96,355],[214,254],[260,145]];
export const CONTINENT_POLYGON=pairs(CONTINENT_OUTLINE).flatMap(([a,b])=>{
  const m=mix(a,b,.5), k=(noise('coast'+a)-.5)*.08, [dx,dy]=sub(b,a);
  return [a,snap([m[0]-dy*k,m[1]+dx*k])];
});
export const DEEP_IDS=['dep_surface','dep_shallow','dep_deep','dep_core'];
const seams=[52,96,142,188,238].map((y,i)=>[[32+i,y],[79,y-3],[127,y+2],[164,y-2],[198-i,y]]);
export const DEEPFORGE_INSET=Object.fromEntries(DEEP_IDS.map((id,i)=>[id,[...seams[i],...seams[i+1].slice().reverse()]]));
function island(x,y,w,h,seed) {
  return Array.from({length:12},(_,i)=>{
    const t=i*Math.PI/6, r=.82+noise(seed+i)*.18;
    return snap([x+w*r*Math.cos(t),y+h*r*Math.sin(t)]);
  });
}
export function buildMacroGeometry() {
  const land=[...PROVINCES_BY_ID.values()].filter(p=>p.id!=='sha_isles' && !DEEP_IDS.slice(1).includes(p.id));
  const parts=partition([CONTINENT_POLYGON],land.map(p=>p.center)), result=new Map();
  function put(id,outlines,anchor,kind) {
    const outline=outlines[0], center=interior(outline);
    result.set(id,{id,outline,outlines,kind,labelPos:pullInside(mix(center,anchor,.4),outline,center),inset:DEEPFORGE_INSET[id]});
  }
  land.forEach((p,i)=>put(p.id,parts[i],p.center,'mainland'));
  put('sha_isles',[island(1085,675,42,31,'main'),island(1144,649,16,11,'east'),
    island(1050,725,18,12,'south'),island(1133,706,14,10,'reef')],[1085,675],'islands');
  DEEP_IDS.slice(1).forEach((id,i)=>put(id,[DEEPFORGE_INSET[id]],[115,[119,165,211][i]],'underground'));
  return result;
}
export const MACRO_GEOMETRY=buildMacroGeometry();
function cavern(id) {
  const depth=DEEP_IDS.indexOf(id), w=720-depth*46;
  const top=[],floor=[];
  for(let i=0;i<=12;i++) {
    const t=i/12, arch=Math.sin(t*Math.PI);
    top.push([t*w,110-arch*94+noise(id+i)*18]);
    floor.push([t*w,188+arch*(55+depth*8)+noise(id+'floor'+i)*18]);
  }
  return [...top,...floor.reverse()];
}
export function buildProvinceMicroGeometry(id) {
  const p=PROVINCES_BY_ID.get(id), macro=MACRO_GEOMETRY.get(id);
  if (!p) throw Error('未知行省');
  const source=DEEP_IDS.includes(id)?[cavern(id)]:macro.outlines;
  const {x,y,w,h}=bounds(source.flat()), scale=Math.min(832/w,552/h);
  const outlines=source.map(part=>part.map(([u,v])=>snap([480+(u-x-w/2)*scale,340+(v-y-h/2)*scale])));
  const outline=outlines[0], center=interior(outline), bb=bounds(outline);
  const theta=noise(id)*Math.PI*2, radius=.34*Math.min(bb.w,bb.h);
  const sites=p.counties.map((c,i)=>{
    if(!i) return center;
    const t=theta+2*Math.PI*(i-1)/(p.counties.length-1);
    return pullInside([center[0]+radius*Math.cos(t),center[1]+radius*Math.sin(t)],outline,center);
  });
  const cells=partition(outlines,sites);
  const counties=p.counties.map((c,i)=>{
    const polygons=cells[i], polygon=polygons.find(part=>inside(sites[i],part)) || polygons[0];
    const labelPos=interior(polygon), bb=bounds(polygon), names=c.holdings.filter(n=>n!==c.canonicalHolding);
    const holdingAnchors=[{name:c.canonicalHolding,point:labelPos,capital:true},...names.map((name,j)=>{
      const angle=noise(c.id)*Math.PI*2+j*2*Math.PI/names.length;
      return {name,point:pullInside([labelPos[0]+.30*bb.w*Math.cos(angle),labelPos[1]+.30*bb.h*Math.sin(angle)],polygon,labelPos)};
    })];
    return {id:c.id,polygon,polygons,labelPos,holdingAnchors};
  });
  // Distribute portals around the rim in geographic bearing order to avoid overlapping labels.
  const bearing=n=>Math.atan2(n.center[1]-p.center[1],n.center[0]-p.center[0]);
  const neighbors=p.neighbors.map(n=>PROVINCES_BY_ID.get(n)).sort((a,b)=>bearing(a)-bearing(b));
  const neighborPortals=neighbors.map((n,i)=>{
    const t=bearing(neighbors[0])+2*Math.PI*i/neighbors.length, dx=Math.cos(t),dy=Math.sin(t);
    const r=Math.min(421/Math.abs(dx),315/Math.abs(dy));
    return {id:n.id,point:[480+r*dx,340+r*dy]};
  });
  return {outline,outlines,viewBox:[0,0,960,680],counties,neighborPortals};
}
const microCache=new Map();
export function getProvinceMicroGeometry(id) {
  if (!microCache.has(id)) microCache.set(id,buildProvinceMicroGeometry(id));
  return microCache.get(id);
}
export function customHoldingPoint(county,holding) {
  const bb=bounds(county.polygon), norm=v=>Number.isFinite(v)?clamp(v,.15,.85):.5;
  return pullInside([bb.x+bb.w*norm(holding.xNorm),bb.y+bb.h*norm(holding.yNorm)],county.polygon,county.labelPos);
}
