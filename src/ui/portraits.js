import { CANONICAL_HEROES_BY_ID as canon, wildHeroRules } from '../core/static_data.js';
import { fallbackSlot } from '../core/model.js';
import { el } from './dom.js';

const scriptUrl=globalThis.document?.currentScript?.src;
export function getAssetBase() {
  let override=globalThis.window?.__ELOHIA_ASSET_BASE__;
  try {override ||= globalThis.window?.parent.__ELOHIA_ASSET_BASE__;} catch { /* foreign host */ }
  if (override) return String(override).replace(/\/+$/,'')+'/';
  for(const url of [scriptUrl,globalThis.document?.baseURI,globalThis.location?.href]) {
    if(!url) continue;
    try {return new URL(url===scriptUrl && /\/dist\/[^/]+$/.test(new URL(url).pathname)?'../':'./',url).href;}
    catch { /* Blob and srcdoc hosts can supply an explicit asset root. */ }
  }
  return './';
}
// Paths in an 80 × 100 heraldic field, indexed by the frozen body/class slot.
const insignia=[
  'M24 36H56V52Q53 64 40 70Q27 64 24 52ZM32 42H48V52Q45 58 40 61Q35 58 32 52Z',
  'M28 69L46 33M40 40L50 26L49 43M27 51L39 57',
  'M24 63L50 35L54 32L51 44L31 66ZM24 55L36 66',
  'M22 44Q40 32 58 47L40 60ZM40 37V68M35 62L40 68L45 62',
  'M26 66L32 52L24 53L29 43L40 37L44 29L47 38Q58 44 52 65ZM35 47H38',
  'M39 69V36L33 41L40 25L47 41L41 36M31 53H49',
  'M27 66L45 35L52 30L50 42L33 69ZM25 54L39 61M47 60L54 50',
  'M25 31Q64 49 27 70L25 31ZM20 52H58L51 46M58 52L51 57',
  'M25 62L47 35L52 33L49 44L31 66ZM30 49L41 58M24 56L35 65',
  'M24 67L54 33M43 34L55 32L53 44M23 56L30 60L33 67',
  'M25 62Q43 57 54 32Q37 34 28 46L40 43L24 54L35 51Z',
  'M40 30L44 44L57 49L44 53L40 68L36 53L22 49L36 44ZM52 29V36M48 32H56'
];
export function portraitHeraldry(hero) {
  const slots=wildHeroRules.fallbackPortraitSlots, slot=slots.includes(hero.fallbackSlot)?hero.fallbackSlot:fallbackSlot(hero);
  const i=slots.indexOf(slot), frame=['#ecd789','#c9a1d7','#86b9cb'][hero.grade==='S' || hero.grade?.startsWith('SS')?0:hero.grade==='A'?1:2];
  const shield=i<4?'M13 22L40 13L67 22V54Q64 74 40 85Q16 74 13 54Z':
    i<8?'M12 25L40 12L68 25L59 66L40 85L21 66Z':'M40 12L66 33L60 68L40 85L20 68L14 33Z';
  return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 80 100" aria-hidden="true"><rect width="80" height="100" fill="#251e18"/><path d="'+shield+'" fill="#382d21" stroke="'+frame+'"/><path d="'+insignia[i]+'" fill="none" stroke="#edce8a" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/><path d="M21 88H59M35 93H45" stroke="'+frame+'"/></svg>';
}
function canonicalAsset(hero) {
  const h=canon.get(hero.id) || (hero.portraitSlug && [...canon.values()].find(x=>x.portraitSlug===hero.portraitSlug));
  return h?getAssetBase()+'assets/portraits/'+h.portraitSlug+'.webp':null;
}
function customAsset(url) {
  if(typeof url!=='string' || !url.trim()) return null;
  try {return ['https:','http:','file:','blob:'].includes(new URL(url,globalThis.location?.href || 'https://local.invalid/').protocol)?url:null;}
  catch {return null;}
}
export function resolvePortraitAsset(hero) {
  return customAsset(hero.customPortraitUrl) || canonicalAsset(hero) || portraitHeraldry(hero);
}
export function renderHeroPortrait(hero,{size='md'}={}) {
  const frame=el('span',{class:'hero-portrait portrait-'+size,role:'img','aria-label':hero.name+'立绘'});
  frame.dataset.grade=hero.grade;
  // Render the local crest immediately while lazy images load, including on network failure.
  frame.innerHTML=portraitHeraldry(hero);
  const sources=[...new Set([customAsset(hero.customPortraitUrl),canonicalAsset(hero)].filter(Boolean))];
  if(sources.length) {
    const img=el('img',{alt:'',loading:'lazy',decoding:'async'});
    img.onload=()=>img.classList.add('ready');
    img.onerror=()=>{img.classList.remove('ready');if(sources.length) img.src=sources.shift();else img.remove();};
    frame.append(img);img.src=sources.shift();
  }
  return frame;
}
export function heroCountyId(save,h) {
  const army=save.armies.find(a=>a.heroIds.includes(h.id)), held=save.vassals.find(v=>v.heroId===h.id);
  return army?.location.countyId || h.location?.countyId || held?.countyIds[0] ||
    (h.factionId==='player'?save.player.location.countyId:null) || canon.get(h.id)?.homeCountyId || h.homeCountyId;
}
