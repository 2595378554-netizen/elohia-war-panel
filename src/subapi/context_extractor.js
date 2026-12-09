import { LIVING_WORLD_PROMPTS, HERO_VOICES, INDEPENDENT_ORGS, BLUEPRINT_RULES, COUNTIES_BY_ID as counties,
  PROVINCES_BY_ID as provinces, FACTIONS_BY_ID as factions, HOTSPOTS } from '../core/static_data.js';
import { displayTitle } from '../core/schema.js';

export function plainText(value) {
  return typeof value==='string'?value.replace(/&lt;/gi,'<').replace(/&gt;/gi,'>').replace(/&amp;/gi,'&')
    .replace(/<(状态更新|BATTLE_DATA|DUEL_DATA|裁决|史诗播报|script|style)(?:\s[^>]*)?\s*>[\s\S]*?(?:<\/\1\s*>|$)/gi,' ')
    .replace(/<!--[\s\S]*?(?:-->|$)|<[^>]+>/g,' ').replace(/\s+/g,' ').trim():'';
}
export function extractRecentChatBrief(messages=[],maxTurns=5,maxChars=1200) {
  const turns=Math.max(0,Math.min(5,Math.trunc(maxTurns)));
  if(!turns) return '';
  return messages.filter(r=>r && !r.is_system && (['user','assistant'].includes(r.role) || (!r.role && 'is_user' in r)))
    .slice(-turns).map(r=>{
      const text=plainText(r.swipes?.[r.swipe_id ?? 0] ?? r.message ?? r.mes ?? r.content);
      return text?((r.role==='user' || r.is_user?'领主：':'主线：')+text).slice(0,220):'';
    }).filter(Boolean).join('\n').slice(0,Math.max(0,Math.min(1200,maxChars)));
}
export const kingdoms=[...factions.values()].filter(f=>f.id!=='wasteland');
export const capitalCounty=f=>provinces.get(f.capitalProvinceId)?.counties.find(c=>c.canonicalHolding===f.capitalHolding)?.id;
export const ownerOf=(save,c)=>save.territories[c.id]?.ownerFactionId ?? c.factionId;
export const seasonLabel=save=>'春夏秋冬'[save.time.season-1];
export function place(save,id=save.player.location.countyId) {
  const c=counties.get(id),p=provinces.get(c.provinceId),owner=ownerOf(save,c);
  return {countyName:c.name,provinceName:p.name,factionName:owner==='player'?save.player.name:factions.get(owner)?.name,
    baseLore:c.lore,holdingName:c.canonicalHolding,seasonLabel:seasonLabel(save)};
}
export function buildTaskContext(save,key,args={},messages=[]) {
  const {time,player}=save,where=place(save),recent=()=>extractRecentChatBrief(messages);
  let facts;
  if(key==='crowReport') {
    const counts=new Map();
    for(const c of counties.values()) {const id=ownerOf(save,c);counts.set(id,(counts.get(id)||0)+1);}
    facts={year:time.year,season:where.seasonLabel,player:[player.name,displayTitle(player),where.countyName,'声望 '+player.reputation].join(' · '),
      realms:kingdoms.filter(f=>f.id!==player.overlordFactionId).map(f=>({id:f.id,name:f.name,counties:counts.get(f.id)||0,
        capital:f.capitalHolding,capitalCountyId:capitalCounty(f),stance:save.diplomacy.relations[f.id]?.stance,score:save.diplomacy.relations[f.id]?.score})),
      organizations:INDEPENDENT_ORGS.map(({id,name,summary})=>({id,name,summary})),
      hotspots:HOTSPOTS.map(h=>({name:h.name,provinces:h.provinces.map(id=>({name:provinces.get(id).name,
        counties:provinces.get(id).counties.map(c=>[c.id,ownerOf(save,counties.get(c.id))])}))})),recent:recent()};
  } else if(key==='letterReply') {
    const h=args.hero;
    facts={recipient:{id:h.id,name:h.name,title:h.title,class:h.class,faction:h.factionId,status:h.status || 'active',
      affection:h.affection || 0,loyalty:h.loyalty || 0,stance:h.factionId==='player'?'麾下':save.diplomacy.relations[h.factionId]?.stance || 'neutral'},voice:HERO_VOICES[h.id] ||
        {tone:'克制冷静',style:(factions.get(h.factionId)?.name || '领主麾下')+'的'+h.class+'，以军伍礼节答复。'},
      history:(save.livingWorld.letters[h.id] || []).slice(-3).map(m=>({sender:m.sender,summary:(m.summaryForMain || m.body || '').slice(0,55)})),
      letter:args.body,recent:recent()};
  } else if(key==='tavernAndMarket') {
    facts={name:player.name,title:displayTitle(player),reputation:player.reputation,province:where.provinceName,county:where.countyName,
      season:where.seasonLabel,chronicle:save.chronicle.slice(-4).map(e=>[e.title,e.summary?.slice(0,90)]),
      listings:args.listings.map(({id,name,price})=>({id,name,price})),recent:recent()};
  } else if(key==='engraveChronicle') {
    const {title,summary,year,season,location}=args.entry;facts={title,summary,year,season,location};
  } else if(key==='expandCountyLore') {
    const c=counties.get(args.countyId),t=save.territories[c.id];
    facts={...place(save,c.id),holdings:[...c.holdings,...(t?.customHoldings || []).map(h=>h.name)],
      events:(t?.localChronicle || []).slice(-5).map(e=>typeof e==='string'?e:e.summary || e.title)};
  } else if(key==='blueprintAppraise') {
    facts={name:args.name,description:args.desc,allowedEffects:Object.fromEntries(Object.entries(BLUEPRINT_RULES.allowedEffects)
      .map(([k,{label,min,max}])=>[k,{label,min,max}]))};
  } else throw Error('未知活世界任务');
  return {systemPrompt:LIVING_WORLD_PROMPTS.systemPromptBase+'\n\n'+LIVING_WORLD_PROMPTS.taskPrompts[key],userPrompt:JSON.stringify(facts)};
}
