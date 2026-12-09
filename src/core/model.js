import { troopFormula, wildHeroRules } from './static_data.js';

export const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
export function requireRule(condition, message) {
  if (!condition) throw new Error(message);
}
export const uid = () => globalThis.crypto.randomUUID?.() ||
  Array.from(globalThis.crypto.getRandomValues(new Uint8Array(16)),v=>v.toString(16).padStart(2,'0')).join('');
export const STATS = ['atk','def','spd','cov'];
export const ROLES = { finance:'财政', military:'军事', engineering:'工程', medical:'医务',
  domestic:'内政', intel:'情报', diplomacy:'外交', academic:'学术' };
export const TIERS = ['poor','mediocre','good','excellent','legendary','mythic'];
export const TIER_NAMES = ['拙劣','平庸','良好','卓越','传奇','神话'];
export const GRADES = Object.keys(wildHeroRules.statBudgets);
export const BODY_TYPES = ['战姬型','丰腴型','玲珑型'];
export function hash(text) {
  let h = 0x811c9dc5;
  for (const byte of new TextEncoder().encode(text)) h = Math.imul(h ^ byte, 0x01000193);
  return (h >>> 0).toString(16).padStart(8, '0');
}
export function troopStats(tier, quality, archetype) {
  const weights = troopFormula.archetypeWeights[archetype];
  if (weights.fixed) return { ...weights.fixed };
  const total = troopFormula.tierBaseTotal[tier] * troopFormula.qualityMultiplier[quality];
  const shares = weights.mid.map(weight => weight * total / 5);
  const points = shares.map(Math.floor);
  const byRemainder = shares.map((v, i) => [v - points[i], i]).sort((a,b) => b[0] - a[0]);
  const left = Math.round(total / 5) - points.reduce((a,b) => a+b, 0);
  for (const [, i] of byRemainder.slice(0, left)) points[i]++;
  return Object.fromEntries(STATS.map((stat,i) => [stat, points[i]*5]));
}
export function makeUnit(template, count, name = template.name) {
  return { id: uid(), templateId: template.id ?? null, name, count,
    archetype: template.archetype, tier: template.tier, quality: template.quality,
    bodyType: template.bodyType, stats: { ...template.stats }, battlesSinceEvolve: 0,
    seasonsIdleWithoutSeed: 0, isBattleEvolved: false };
}
export function addUnit(army, unit) {
  const old = army.units.find(u => !u.training && !u.isVassalLevy && !unit.isVassalLevy &&
    u.templateId === unit.templateId && u.name === unit.name && u.tier === unit.tier && u.quality === unit.quality);
  if (old) { old.count += unit.count; return old; }
  army.units.push(unit);
  return unit;
}
export function makeHero(row, source, factionId) {
  return { id: row.id, name: row.name, source, factionId, title: row.title || '', grade: row.grade,
    class: row.class, bodyType: row.bodyType, race: row.race || '人类', stats: { ...row.stats },
    cabinetRole: row.cabinetRole || '', cabinetTier: row.cabinetTier,
    status: 'active', staminaPct: 100, recoverSeasonsLeft: 0, affection: 0, loyalty: 0,
    equipment: { weapon:null, armor:null, accessory:null },
    holyPact: { lastPactSeason:null, nextEligibleSeason:0, pactCount:0, awakenedPassives:[] },
    customPortraitUrl:null, fallbackSlot: fallbackSlot(row), brief: row.brief || row.personaBrief || '', facts:[] };
}
export function fallbackSlot(row) {
  const job=row.class || '', cavalry = job.includes('骑'), ranged = job.includes('弓');
  if (row.bodyType==='玲珑型' && /魔|法|术/.test(job)) return 'petite_magic';
  if (row.bodyType === '玲珑型') return 'petite_' + (cavalry?'cavalry':ranged?'archer':'skirmisher');
  if (row.bodyType === '丰腴型') return 'plump_' + (ranged?'ranged':row.class==='重步兵'?'heavy_inf':row.class==='长枪兵'?'polearm':'light');
  return 'valkyrie_' + (cavalry?'cavalry':ranged?'ranged':row.class==='长枪兵'?'polearm':'light');
}
export function chronicle(save, category, title, summary, location = save.player.location.holdingName) {
  const {year,season} = save.time;
  save.chronicle.push({ id:uid(), year, season, category, title, summary, location });
  save.chronicle = save.chronicle.slice(-120);
}
export const direct = county => county?.ownerFactionId === 'player' && county.controllerType === 'direct';
export const playerArmies = save => save.armies.filter(a => a.ownerFactionId === 'player');
export function getArmy(save, id) {
  const armies = playerArmies(save);
  const army = id ? armies.find(a => a.id === id || a.name === id) : armies[0];
  requireRule(army, '未找到玩家军团');
  return army;
}
export function makeCounty(c) {
  return { ownerFactionId:c.factionId, controllerType:'foreign', vassalId:null,
    tier:c.tier, population:c.basePopulation, development:40, publicOrder:70,
    separatism:0, fortLevel:0, holdingsOwned:[], customHoldings:[], buildings:[],
    constructionQueue:[], localChronicle:[] };
}
