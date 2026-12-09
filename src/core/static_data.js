import geo from '../data/factions_and_geo.json' with { type: 'json' };
import people from '../data/heroes_and_starters.json' with { type: 'json' };
import units from '../data/troops_and_buildings.json' with { type: 'json' };
import tech from '../data/tech_tree.json' with { type: 'json' };
import battle from '../data/battle_cards.json' with { type: 'json' };
import world from '../data/living_world_prompts.json' with { type: 'json' };

function freeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) freeze(child);
    Object.freeze(value);
  }
  return value;
}
[geo, people, units, tech, battle, world].forEach(freeze);
export const LIVING_WORLD_PROMPTS=world;
export const {heroVoices:HERO_VOICES,independentOrgs:INDEPENDENT_ORGS,blueprintRules:BLUEPRINT_RULES,
  blackMarketCatalog:BLACK_MARKET_CATALOG,offlineTemplates:OFFLINE_TEMPLATES}=world;
class ReadOnlyMap extends Map {
  constructor(entries) {
    super();
    for (const [key, value] of entries) Map.prototype.set.call(this, key, freeze(value));
  }
  set() { throw new Error('冻结索引'); }
  clear() { throw new Error('冻结索引'); }
  delete() { throw new Error('冻结索引'); }
}
const index = (rows, key = 'id') => new ReadOnlyMap(rows.map(row => [row[key], row]));
export const { rules:BATTLE_RULES, armyCards:ARMY_CARDS, heroGoldCards:HERO_GOLD_CARDS,
  genericHeroGoldByClass:GENERIC_HERO_GOLD, stratagems:STRATAGEMS, duelDecksByBodyType:DUEL_DECKS } = battle;
export const ARMY_CARDS_BY_ID=index(ARMY_CARDS), STRATAGEMS_BY_ID=index(STRATAGEMS);
export const { rules: TECH_RULES, civBranches: CIV_BRANCHES, civEras: CIV_ERAS, aeBranches: AE_BRANCHES,
  civNodes: CIV_TECH_NODES, aeNodes: AE_TECH_NODES } = tech;
export const TECH_NODES_BY_ID = index([...CIV_TECH_NODES, ...AE_TECH_NODES]);
const names = (rows, extra = []) => new ReadOnlyMap([...rows.flatMap(row =>
  [row.id, row.name, ...(row.aliases || [])].map(name => [name, row.id])), ...extra]);
export const FACTIONS_BY_ID = index(geo.factions);
export const FACTION_NAME_MAP = names(geo.factions, [['玩家', 'player'], ['player', 'player']]);
export const PROVINCES_BY_ID = index(geo.provinces);
export const HOTSPOTS = geo.hotspots;
export const MAP_CANVAS = geo.mapCanvas;
const counties = geo.provinces.flatMap(({ id, population, counties, factionId, biomeSkin }) => {
  const total = counties.reduce((sum, c) => sum + c.monthlyTax, 0);
  return counties.map(c => ({ ...c, provinceId: id, factionId, biomeSkin,
    basePopulation: Math.max(5000, Math.round(population * (c.monthlyTax / total))) }));
});
export const COUNTIES_BY_ID = index(counties);
const countyNames = names(counties, counties.flatMap(c => [c.canonicalHolding, ...c.holdings]
  .filter(Boolean).map(n => [n, c.id])));
export function resolveCounty(token, holding = '') {
  if (!token) return null;
  const exact = COUNTIES_BY_ID.get(countyNames.get(token));
  if (exact) return exact;
  const province = PROVINCES_BY_ID.get(token);
  const matches = (province ? province.counties : counties).filter(c =>
    [c.name, c.canonicalHolding, ...c.holdings].some(n => n?.includes(province ? holding : token)));
  return matches.length === 1 ? COUNTIES_BY_ID.get(matches[0].id) : null;
}
export const WONDERS_BY_ID = index(geo.wonders);
export const WONDERS_BY_COUNTY = index(geo.wonders, 'countyId');
export const CANONICAL_HEROES_BY_ID = index(people.canonicalHeroes);
export const STARTERS_BY_ID = index(people.starterCompanions);
export const HERO_NAME_MAP = names([...people.canonicalHeroes, ...people.starterCompanions], [
  ['赛薇拉','sevira'], ['希尔德加德','hildegard'], ['丽塞特','lisette'], ['selenia','serenia']
]);
export const wildHeroRules = people.wildHeroRules;
export const troopFormula = units.troopFormula;
export const TROOP_TREES_BY_FACTION = new ReadOnlyMap(Object.entries(units.troopTrees));
const treeNodes = Object.entries(units.troopTrees).flatMap(([factionId, rows]) =>
  rows.map(row => ({ ...row, factionId })));
export const TROOPS_BY_ID = index([...treeNodes, ...units.regionalUnits]);
export const TROOP_NAME_MAP = names([...treeNodes, ...units.regionalUnits]);
export const REGIONAL_UNITS_BY_ID = index(units.regionalUnits);
// Both edge directions are contractual. An absent edge cannot authorize a promotion.
export const REGIONAL_SOURCES = new ReadOnlyMap(units.regionalUnits.map(u=>[u.id,
  [...new Set([...(u.promotesFrom || []),...treeNodes.filter(t=>t.tier==='B' && t.regionalUpgradesTo?.includes(u.id)).map(t=>t.id)])]
]));
export const REGIONAL_UNITS_BY_COUNTY = index(units.regionalUnits, 'countyId');
export const NOBLE_S_UNITS_BY_FACTION = index(treeNodes.filter(u => u.tier === 'S'), 'factionId');
export const BUILDINGS_BY_ID = index(units.buildings);
