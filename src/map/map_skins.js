export function svg(tag,attrs={},...children) {
  const node=document.createElementNS('http://www.w3.org/2000/svg',tag);
  for(const [k,v] of Object.entries(attrs)) if(v!=null) node.setAttribute(k,String(v));
  node.append(...children.flat().filter(x=>x!=null));return node;
}
const terrain={
  golden_plains:'M5 22l3-12m-2 7-3-4m4 1 4-3m7 12 1-8m0 4 3-3',
  frozen_volcano:'M1 20l8-12 9 12m-13-6 4-1 3 2m5 4 5-7 5 8',
  bloom_forest:'M7 22v-6m-4 0 4-9 5 9Zm13 1v-4m-4 0 4-8 4 8Z',
  white_plateau:'M1 19l6-2 4-6h9l5-3M4 23l8-4 2-4h8',
  jagged_coast:'M0 19q4-5 8 0t8 0t8 0M8 13l5-6 3 4 6-2',
  underground_strata:'M0 6l8 3 6-4 10 2M0 16l8 3 6-4 10 2m-12 4 2-6',
  sigh_swamp:'M2 18q4-3 8 0t9 0m-7-3-2-8m3 7 2-9m3 10 2-5',
  cloud_peaks:'M0 18l8-12 7 10 4-6 5 7m-19 3q6-3 12 0',
  ruined_frontier:'M4 20v-9h4v3h4V8h5v12m-15 1h18m0-6 3-2'
};
export const skins=Object.keys(terrain);
export function mapDefs(stripeColor,bannerPath) {
  const pattern=(id,size,attrs,...children)=>svg('pattern',{id,width:size,height:size,patternUnits:'userSpaceOnUse',...attrs},...children);
  const line=(d,attrs)=>svg('path',{d,fill:'none',stroke:'currentColor','stroke-width':1,...attrs});
  const defs=svg('defs',{},...Object.entries(terrain).map(([id,d])=>pattern(id,26,{color:'#31271f'},line(d,{opacity:.31}))),
    pattern('enclave-stripes',11,{patternTransform:'rotate(45)'},svg('rect',{width:4,height:11,fill:stripeColor})),
    pattern('sea-grain',42,{},line('M2 11q4-2 8 0t8 0m9 19q3-2 7 0',{stroke:'#857d61',opacity:.38})),
    svg('marker',{id:'march-arrow',markerWidth:6,markerHeight:6,refX:5,refY:3,orient:'auto'},svg('path',{d:'M0 0L6 3L0 6Z',fill:'#7c1821'})));
  function stamp(id,d,fill,stroke) {defs.append(svg('symbol',{id,viewBox:'0 0 24 24'},svg('path',{d,fill,stroke,'stroke-width':1.4,'stroke-linejoin':'round'})));}
  stamp('wonder-stamp','M12 1L22 12L12 23L2 12ZM12 6L8 12L12 18L16 12Z','#ffdc71','#6d4319');
  stamp('hotspot-stamp','M3 2L8 4L19 18L16 20L5 7ZM21 2L19 7L8 20L5 18L16 5ZM3 16L9 22M15 22L21 16','#d25342','#621d21');
  stamp('capital-stamp','M2 7L7 12L12 3L17 12L22 7L20 18H4ZM4 21H20','#ffe3a0','#5f3e17');
  stamp('flag-stamp','M5 22V3Q10 0 15 4L22 3L19 13Q14 15 10 11L6 11V22Z',stripeColor,'#38251c');
  if(bannerPath) defs.lastElementChild.append(svg('path',{d:bannerPath,transform:'translate(8 3) scale(.38)',fill:'#fff1c2',stroke:'#584521','stroke-width':1.5}));
  return defs;
}
export function compass(x,y) {
  const g=svg('g',{transform:'translate('+x+' '+y+')',class:'map-compass','aria-hidden':true});
  g.append(svg('circle',{r:25,fill:'none',stroke:'#72654b'}));
  for(let i=0;i<8;i++) g.append(svg('path',{transform:'rotate('+45*i+')',d:i%2?'M0 -19L4 0L0 3L-4 0Z':'M0 -31L5 0L0 6L-5 0Z',
    fill:i%2?'#baa878':'#675b43',stroke:'#ddd2ae'}));
  g.append(svg('text',{y:-37,'text-anchor':'middle',fill:'#51462f'},'N'));return g;
}
