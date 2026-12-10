import { FACTIONS_BY_ID as factions, COUNTIES_BY_ID as counties, PROVINCES_BY_ID as provinces,
  CANONICAL_HEROES_BY_ID as canonical, WONDERS_BY_ID } from '../core/static_data.js';
import { direct, clamp, playerArmies } from '../core/model.js';
import { btn,el,field,row,note,select } from '../ui/dom.js';
import { heroCountyId,renderHeroPortrait } from '../ui/portraits.js';
import { flags } from '../ui/wizard.js';
import { MACRO_GEOMETRY,DEEPFORGE_INSET,DEEP_IDS,getProvinceMicroGeometry,customHoldingPoint } from './map_geometry.js';
import { resolveProvinceVisual,resolveCountyVisual,computeLayerOverlay,estimateMarch,orderArmyMarch,shortestProvincePath } from './map_engine.js';
import { svg,mapDefs,compass } from './map_skins.js';
import { countyLoreControls } from '../subapi/living_world_view.js';

const layers={political:'势力',vassals:'封臣',routes:'通路',wonders:'奇观',military:'军团'};
const defaultCamera=()=>({zoom:1,x:0,y:0});
const macroPos=id=>MACRO_GEOMETRY.get(id).labelPos;
const pathData=polys=>polys.map(p=>'M'+p.map(v=>v.join(' ')).join('L')+'Z').join(' ');
const factionName=(s,id)=>id==='player'?s.player.name:factions.get(id)?.name || '无主之地';
const title=text=>svg('title',{},text);
function label([x,y],text,cls='map-label') {return svg('text',{x,y,class:cls,'text-anchor':'middle'},text);}
function stamp(id,[x,y],size,info) {
  return svg('g',{class:'map-stamp'},title(info),svg('use',{href:'#'+id,x:x-size/2,y:y-size/2,width:size,height:size}));
}
export function locateMap(state,target) {
  const map=state.map ??= {layer:'political',camera:defaultCamera()};
  if(!provinces.has(target) && !counties.has(target)) return;
  map.province=counties.get(target)?.provinceId || null;
  map.selected=target;map.camera=defaultCamera();
  if(!map.province) {
    const [x,y]=macroPos(target);
    map.camera={zoom:1.35,x:600-1.35*x,y:450-1.35*y};
  }
}
function gazetteer(s,ctx,id,drill,close) {
  const county=counties.get(id), p=provinces.get(county?.provinceId || id);
  const c=county || counties.get(p.counties[0].id), t=s.territories[c.id];
  const visual=county?resolveCountyVisual(s,id):resolveProvinceVisual(s,id);
  const fid=visual.ownerFactionId, nation=factions.get(p.factionId);
  const localIds=county?[id]:p.counties.map(c=>c.id);
  const sheet=el('aside',{class:'map-scroll','aria-label':'地志卷轴'},
    row(el('small',{},nation.name+'　·　'+(county?nation.countyTerm:'行省志')),btn('×',close,{'aria-label':'合上地志'})),
    el('h3',{},(county || p).name),note('现属 '+factionName(s,fid)+(visual.fillMode==='enclave'?'　⚑ 玩家飞地':'')),
    el('p',{},county?(t?.localLoreOverride || c.lore):p.lore));
  if(!county) sheet.append(btn('进入行省详图',()=>drill(p.id)));
  sheet.append(el('h4',{},county?'地产':'辖下'+nation.countyTerm),note(county?[...new Set([c.canonicalHolding,...c.holdings,...(t?.customHoldings || []).map(h=>h.name)])].join(' · '):p.counties.map(c=>c.name).join(' · ')));
  const wonders=[...WONDERS_BY_ID.values()].filter(w=>localIds.includes(w.countyId));
  for(const w of wonders) sheet.append(el('h4',{},'◇ '+w.name),note('AE '+w.minAe+'+　'+w.note));
  const events=localIds.flatMap(cid=>s.territories[cid]?.localChronicle || []);
  sheet.append(el('h4',{},'当代大事记'),...(events.length?events.slice(-6).map(e=>note(typeof e==='string'?e:e.summary || e.title)): [note('尚无当地纪事')]));
  const pool=new Map([...canonical,...Object.entries(s.heroes)]);
  const residents=[...pool.values()].filter(h=>!['dead','captured'].includes(h.status) && localIds.includes(heroCountyId(s,h)));
  sheet.append(el('h4',{},'坐镇英雄'));
  if(!residents.length) sheet.append(note('暂无已知驻地英雄'));
  for(const h of residents) sheet.append(btn([renderHeroPortrait(h,{size:'sm'}),el('span',{},h.name+' · '+h.grade)],()=>ctx.openTab('heroes',h.id),{class:'resident'}));
  const armies=playerArmies(s), picker=select(armies.map(a=>[a.id,a.name]),ctx.state.army);
  if(!picker.value && armies.length) picker.value=armies[0].id;
  const forecast=note(''), updateTrip=()=>{
    if(!picker.value){forecast.textContent='暂无可调动军团';return;}
    const trip=estimateMarch(s,picker.value,c.id);
    forecast.textContent=Math.round(trip.distanceKm)+' km · '+trip.daysTotal+' 日 · '+trip.blockedHint;
  };
  picker.onchange=updateTrip;updateTrip();
  const recon=el('div',{}), partner=fid==='player'?p.factionId:fid;
  sheet.append(el('h4',{},'向'+c.canonicalHolding+'下令'),field('调遣军团',picker),forecast,
    btn('调兵行军至此',async()=>{
      const r=await ctx.act(d=>orderArmyMarch(d,picker.value,c.id));if(r) ctx.notify('行军令已下达 · '+r.daysTotal+' 日后抵达'+c.name);
    },{disabled:!armies.length}),btn('派遣斥候',()=>{
      const error=s.diplomacy.relations[fid]?.intelErrorPct ?? (fid==='player'?0:40);
      const cmd='派遣斥候前往'+p.name+'的'+c.name+'，侦察当地驻军、通路与补给，返报领主。';
      const input=el('textarea',{readOnly:true,value:cmd,'aria-label':'斥候行动指令'});
      recon.replaceChildren(note('情报误差 ±'+error+'%'),input,btn('复制斥候指令',async()=>{
        try{await navigator.clipboard.writeText(cmd);ctx.notify('斥候指令已复制');}
        catch{input.focus();input.select();ctx.notify('指令已选中，可直接复制');}
      }));
    }),recon,btn('开辟商路',()=>ctx.openTab('diplomacy',partner),{disabled:!s.diplomacy.relations[partner],title:s.diplomacy.relations[partner]?'前往外交总署':'无主之地暂无外交对象'}));
  if(direct(t)) sheet.append(btn('治理此郡',()=>ctx.openTab('land',c.id)));
  if(county) sheet.append(countyLoreControls(s,ctx,c.id));
  return sheet;
}

export function mapPage(s,ctx) {
  locateMap(ctx.state,null);
  const m=ctx.state.map, micro=m.province?getProvinceMicroGeometry(m.province):null;
  const width=micro?960:1200,height=micro?680:900, cam=m.camera;
  const overlay=computeLayerOverlay(s,m.layer), board=svg('svg',{class:'map-board',viewBox:'0 0 '+width+' '+height,
    role:'group','aria-label':micro?'行省微观行政图':'艾洛希亚大陆战略图'});
  const scene=svg('g'), regions=svg('g'), ink=svg('g',{class:'map-ink'}), markers=svg('g',{class:'map-marks'});
  const paper=svg('rect',{x:-width*4,y:-height*4,width:width*9,height:height*9,fill:'url(#sea-grain)'});
  board.append(mapDefs(s.player.factionColor,flags[s.player.bannerIcon]?.[1]),paper,scene);scene.append(regions,ink,markers);
  const drawer=el('div',{class:'scroll-wrap'}), stage=el('div',{class:'map-stage'},board,drawer);
  const legends={political:'斜纹旗标　玩家飞地　／　冠冕　首都　／　光环　领主',
    vassals:'金　直辖　／　绿　英雄封地　／　赭　提拔或本土封臣　／　蓝　总督　／　红边　分离度超过 40%',
    routes:'实线　通路　／　冰蓝虚线　冬季 ×1.6　／　沼绿虚线　夏秋 ×1.4　／　金弧　商路',
    wonders:'金菱　AE 奇观　／　交剑　边境热点',military:'战旗　兵力与随军英雄　／　虚线箭头　行军目标　／　阴影　情报误差'};
  stage.insertBefore(el('details',{class:'map-key'},el('summary',{},'图例'),el('p',{},legends[m.layer])),drawer);
  function drill(id){m.province=id;m.selected=null;m.camera=defaultCamera();ctx.update();}
  // The page is built detached on re-render (e.g. 定位领主), so re-sync once it is attached to the panel.
  function syncReading(){stage.getRootNode()?.querySelector?.('.panel')?.classList.toggle('map-reading',!!m.selected && stage.isConnected);}
  function setSelected(id) {
    m.selected=id;drawer.replaceChildren();syncReading();if(!stage.isConnected) requestAnimationFrame(syncReading);
    for(const g of regions.querySelectorAll('[data-region]')) g.classList.toggle('chosen',id===g.dataset.region);
    if(id) drawer.append(gazetteer(s,ctx,id,drill,()=>setSelected(null)));
  }
  function region(id,parts,pos,isInset=false) {
    const c=counties.get(id), p=provinces.get(c?.provinceId || id), t=s.territories[id];
    const vis=c?resolveCountyVisual(s,id):resolveProvinceVisual(s,id);
    const style=(c?overlay.counties:overlay.provinces)?.[id] || vis;
    const fog=overlay.fog?.[p.id], d=pathData(parts), name=(c || p).name;
    const pop=c?(t?.population ?? c.basePopulation):p.counties.reduce((n,c)=>n+(s.territories[c.id]?.population ?? counties.get(c.id).basePopulation),0);
    const separatism=c?(t?.separatism || 0):Math.max(...p.counties.map(c=>s.territories[c.id]?.separatism || 0));
    const info=name+' · '+factionName(s,vis.ownerFactionId)+' · 人口 '+pop.toLocaleString()+' · 基础月税 '+(c?.monthlyTax || p.baseMonthlyTax).toLocaleString()+' · 分离度 '+separatism+'%';
    const g=svg('g',{'data-region':id,role:'button',tabindex:0,'aria-label':info,class:'map-region'+(style.warning?' unrest':'')});
    g.append(title(info),svg('path',{class:'territory',d,fill:style.fillColor || style.baseColor}));
    g.append(svg('path',{d,fill:'url(#'+p.biomeSkin+')',class:'texture'}));
    if(style.fillMode==='enclave') {
      g.append(svg('path',{d,fill:'url(#enclave-stripes)',opacity:.85}));
      markers.append(stamp('flag-stamp',[pos[0]-10,pos[1]-14],16,'玩家飞地'));
    }
    if(fog?.opacity) g.append(svg('path',{d,fill:'#353239',opacity:fog.opacity}));
    regions.append(g);
    const caption=isInset?['表层 · 铁门镇','浅层 · 锻造区','深层 · 秘银矿','核心 · 远古锻炉'][DEEP_IDS.indexOf(id)]:name;
    const compact=!micro && p.id.startsWith('sky_') && !isInset;
    const text=label([pos[0],pos[1]+(micro?27:4)],caption,compact?'map-label tight':isInset?'map-label inset-label':'map-label');
    ink.append(text);
    if(fog?.opacity) ink.append(label([pos[0],pos[1]+(micro?43:16)],'情报误差 ±'+fog.intelErrorPct+'%','map-fine'));
    g.addEventListener('keydown',e=>{if(e.key==='Enter' || e.key===' '){e.preventDefault();if(e.shiftKey && !micro) drill(id);else setSelected(id);}});
    return g;
  }
  const countyPos=cid=>micro?.counties.find(c=>c.id===cid)?.labelPos;
  if(micro) {
    for(const c of micro.counties) {
      const land=region(c.id,c.polygons,c.labelPos);
      for(const h of c.holdingAnchors) {
        const [x,y]=h.point;
        land.append(svg('g',{class:'pin'},title(h.name),h.capital?label([x,y+4],'★','map-star'):
          svg('circle',{cx:x,cy:y,r:3.8,fill:'#efe0ad',stroke:'#4b3d29'}),!h.capital?label([x,y-6],h.name,'map-fine'):null));
      }
      for(const h of s.territories[c.id]?.customHoldings || []) {
        const [x,y]=customHoldingPoint(c,h);
        land.append(svg('g',{class:'pin'},title(h.name),svg('rect',{x:x-4,y:y-5,width:8,height:8,fill:s.player.factionColor,stroke:'#3a291d'}),label([x,y-8],h.name,'map-fine')));
      }
    }
  } else {
    regions.append(svg('rect',{x:24,y:24,width:182,height:228,rx:4,fill:'#716654',stroke:'#544a39'}));
    ink.append(label([115,43],'深炉王国 · 地下剖面','map-inset-title'));
    for(const [id,g] of MACRO_GEOMETRY) if(g.kind!=='underground') region(id,g.outlines,g.labelPos);
    DEEP_IDS.forEach((id,i)=>region(id,[DEEPFORGE_INSET[id]],[115,[74,119,165,212][i]],true));
    ink.append(svg('path',{d:'M195 73Q280 62 '+macroPos('dep_surface').join(' '),fill:'none',stroke:'#a27b2b','stroke-width':2,'stroke-dasharray':'4 5'}));
    ink.append(compass(105,755));
  }
  function anchor(pid,cid) {
    if(!micro) return macroPos(pid);
    if(pid===m.province) return countyPos(cid) || micro.counties[0].labelPos;
    const next=shortestProvincePath(m.province,pid)[1];
    return micro.neighborPortals.find(portal=>portal.id===next)?.point || [480,32];
  }
  function line(from,to,attrs,desc,curve=false) {
    const [x,y]=from,[u,v]=to;
    const d=x===u && y===v?'M'+x+' '+y+'c-32 -38 32 -38 0 0':
      'M'+x+' '+y+(curve?' Q'+((x+u)/2+(v-y)*.12)+' '+((y+v)/2-(u-x)*.12):' L')+' '+u+' '+v;
    markers.append(svg('path',{d,fill:'none',...attrs},title(desc)));
  }
  const visible=pid=>!micro || pid===m.province;
  for(const cap of overlay.capitals || []) if(visible(cap.provinceId)) {
    const [x,y]=anchor(cap.provinceId,cap.countyId);markers.append(stamp('capital-stamp',[x,y-15],17,factionName(s,cap.factionId)+'首都'));
  }
  if(overlay.player && visible(overlay.player.provinceId)) {
    const [cx,cy]=anchor(overlay.player.provinceId,overlay.player.countyId);
    markers.append(svg('circle',{cx,cy,r:14,class:'lord-ring'},title('领主当前位置')));
  }
  for(const r of overlay.roads || []) if(visible(r.from) || visible(r.to))
    line(anchor(r.from),anchor(r.to),{stroke:r.seasonFactor===1.6?'#3c86b0':r.seasonFactor===1.4?'#347043':'#68573d',
      'stroke-width':r.seasonFactor>1?3:1.5,'stroke-dasharray':r.seasonFactor>1?'6 5':null},r.blockedHint);
  for(const r of overlay.tradeRoutes || []) if(visible(r.from) || visible(r.to))
    line(anchor(r.from,r.fromCountyId),anchor(r.to),{stroke:'#ffcf55','stroke-width':3},r.name,true);
  for(const w of overlay.wonders || []) if(visible(w.provinceId)) {
    const [x,y]=anchor(w.provinceId,w.countyId), desc=w.name+' · '+factionName(s,w.controller)+' · 4.6+ AE';
    markers.append(stamp('wonder-stamp',[x-10,y-17],21,desc),label([x,y+20],w.name,'map-fine'),label([x,y+32],factionName(s,w.controller)+' · 4.6+ AE','map-fine'));
  }
  for(const h of overlay.hotspots || []) if(!micro || h.provinces.includes(m.province)) {
    const pts=h.provinces.map(pid=>anchor(pid)), center=[0,1].map(i=>pts.reduce((n,p)=>n+p[i],0)/pts.length);
    for(const pt of pts) line(pt,center,{stroke:'#a93e35','stroke-width':2,'stroke-dasharray':'5 3'},h.desc);
    markers.append(stamp('hotspot-stamp',center,22,h.desc),label([center[0],center[1]+19],h.name,'map-fine'));
  }
  const stack=new Map();
  for(const a of overlay.armies || []) {
    const end=a.target;
    if(!visible(a.provinceId) && !(end && visible(end.provinceId))) continue;
    const pt=anchor(a.provinceId,a.countyId);
    if(end) line(pt,anchor(end.provinceId,end.countyId),{stroke:'#7c1821','stroke-width':3,'stroke-dasharray':'5 4','marker-end':'url(#march-arrow)'},a.name+' · 余 '+end.daysLeft+' 日',true);
    if(!visible(a.provinceId)) continue;
    const key=pt.join(','), n=stack.get(key)||0;stack.set(key,n+1);
    const y=pt[1]-20-n*21, desc=a.name+' · '+a.soldiers+' 兵 / '+a.heroCount+' 英雄';
    markers.append(stamp('flag-stamp',[pt[0]-10,y],18,desc),label([pt[0]+22,y],a.soldiers+'兵·'+a.heroCount+'将','map-fine'));
  }
  if(micro) for(const portal of micro.neighborPortals) {
    const [x,y]=portal.point, name=provinces.get(portal.id).name;
    const g=svg('g',{class:'map-portal','data-portal':portal.id,role:'button',tabindex:0,'aria-label':'前往'+name},
      svg('rect',{x:x-55,y:y-13,width:110,height:26,rx:12}),label([x,y+4],'› '+name,'portal-label'));
    g.addEventListener('click',()=>drill(portal.id));
    g.addEventListener('keydown',e=>{if(e.key==='Enter' || e.key===' '){e.preventDefault();drill(portal.id);}});
    scene.append(g);
  }

  const pct=btn('',()=>{Object.assign(cam,defaultCamera());paint();},{title:'复原视口'});
  function paint() {
    cam.x=clamp(cam.x,width*(.18-cam.zoom),width*.82);cam.y=clamp(cam.y,height*(.18-cam.zoom),height*.82);
    scene.setAttribute('transform','translate('+cam.x+' '+cam.y+') scale('+cam.zoom+')');pct.textContent=Math.round(cam.zoom*100)+'%';
  }
  function zoom(factor,[x,y]=[width/2,height/2]) {
    const z=clamp(cam.zoom*factor,.85,3.5), ratio=z/cam.zoom;
    cam.x=x-(x-cam.x)*ratio;cam.y=y-(y-cam.y)*ratio;cam.zoom=z;paint();
  }
  function point(x,y) {
    const p=board.createSVGPoint();p.x=x;p.y=y;
    const local=p.matrixTransform(board.getScreenCTM().inverse());return [local.x,local.y];
  }
  board.addEventListener('wheel',e=>{e.preventDefault();zoom(e.deltaY<0?1.15:1/1.15,point(e.clientX,e.clientY));},{passive:false});
  const pointers=new Map();let dragged=false,lastTap=null,tapTimer;
  board.addEventListener('pointerdown',e=>{
    if(e.button!==0 || e.target.closest('[data-portal]')) return;
    const p=[e.clientX,e.clientY];
    if(!pointers.size) dragged=false;
    pointers.set(e.pointerId,{start:p,last:p,id:e.target.closest('[data-region]')?.dataset.region});
    board.setPointerCapture(e.pointerId);
    if(pointers.size>1){dragged=true;lastTap=null;clearTimeout(tapTimer);}
  });
  board.addEventListener('pointermove',e=>{
    const active=pointers.get(e.pointerId);if(!active) return;
    const now=[e.clientX,e.clientY], prev=active.last;
    if(!dragged && Math.hypot(now[0]-active.start[0],now[1]-active.start[1])<5) return;
    dragged=true;lastTap=null;clearTimeout(tapTimer);
    const other=[...pointers.values()].find(p=>p!==active)?.last;
    if(other) {
      const before=Math.hypot(prev[0]-other[0],prev[1]-other[1]), after=Math.hypot(now[0]-other[0],now[1]-other[1]);
      if(before>0 && after>0) zoom(after/before,point(...other));
    } else {
      const a=point(...prev),b=point(...now);cam.x+=b[0]-a[0];cam.y+=b[1]-a[1];paint();
    }
    active.last=now;
  });
  board.addEventListener('pointerup',e=>{
    const p=pointers.get(e.pointerId);pointers.delete(e.pointerId);
    if(!p || dragged || !p.id) return;
    const now=performance.now();
    clearTimeout(tapTimer);
    if(!micro && lastTap?.id===p.id && now-lastTap.time<400) {lastTap=null;drill(p.id);}
    else {
      lastTap={id:p.id,time:now};
      // Keep the right-hand provinces under the pointer until a double tap resolves.
      if(micro) setSelected(p.id);
      else tapTimer=setTimeout(()=>{if(board.isConnected)setSelected(p.id);},400);
    }
  });
  board.addEventListener('lostpointercapture',e=>pointers.delete(e.pointerId));
  // DOM/assistive clicks that have no pointer sequence use the same selection actions.
  regions.addEventListener('click',e=>{const id=e.target.closest('[data-region]')?.dataset.region;if(id && e.detail===0)setSelected(id);});
  regions.addEventListener('dblclick',e=>{const id=e.target.closest('[data-region]')?.dataset.region;if(id && !micro)drill(id);});
  paint();setSelected(m.selected);
  const breadcrumbs=row(btn('艾洛希亚大陆',()=>drill(null)),micro?el('strong',{},'› '+provinces.get(m.province).name):null);
  const controls=row(btn('−',()=>zoom(1/1.2),{'aria-label':'缩小'}),pct,btn('+',()=>zoom(1.2),{'aria-label':'放大'}),
    btn('定位领主',()=>ctx.openTab('map',s.player.location.countyId),{'data-act':'locate'}),btn(m.wide?'还原':'宽屏展开',()=>{m.wide=!m.wide;ctx.update();},{'data-act':'wide'}));
  const bar=el('nav',{class:'map-layers','aria-label':'战略图层'},Object.entries(layers).map(([id,text])=>
    btn(text,()=>{m.layer=id;ctx.update();},{'aria-pressed':id===m.layer,'data-layer':id})));
  return el('section',{class:'atlas'},el('div',{class:'map-tools'},breadcrumbs,controls),bar,stage);
}
