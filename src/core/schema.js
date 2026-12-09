import { FACTIONS_BY_ID, PROVINCES_BY_ID, COUNTIES_BY_ID, STARTERS_BY_ID, TROOPS_BY_ID, CANONICAL_HEROES_BY_ID, troopFormula, wildHeroRules } from './static_data.js';
import { ROLES, TIERS, STATS, GRADES, uid, makeHero, makeUnit, makeCounty, chronicle, troopStats, requireRule } from './model.js';

export const TITLE_ORDER = ['slave','commoner','knight','baron','viscount','count','duke','monarch','emperor'];
const titles = { male:['奴隶','自由民','骑士','男爵','子爵','伯爵','公爵','国王','皇帝'],
  female:['女奴','自由民','女骑士','女男爵','女子爵','女伯爵','女公爵','女王','女皇'] };
export const titleRank = tier => TITLE_ORDER.indexOf(tier);
const titleMap = values => Object.fromEntries(TITLE_ORDER.map((tier,i) => [tier,values[i]]));
export const TITLE_DOMAIN_CAP = titleMap([0,0,1,2,3,4,6,8,10]);
export const TITLE_SOCIAL_MOD = titleMap([-2,0,1,1,2,2,3,4,5]);
export function displayTitle(player, tier = player.titleTier) {
  const rank = titleRank(tier);
  if (rank >= 7 && player.honorific) {
    const parts = player.honorific.split('/');
    return parts[rank-7] || parts[0];
  }
  return titles[player.gender]?.[rank] || titles.male[rank];
}
const origin = (name,titleTier,treasury,reputation,heroGrade,aeLevel,units=[],buildings=[]) =>
  ({ name,titleTier,treasury,reputation,heroGrade,aeLevel,units,buildings });
export const ORIGINS = {
  slave:origin('奴隶','slave',50,0,'D',4), commoner:origin('自由民','commoner',300,10,'D',4),
  mercenary:origin('佣兵','commoner',1200,35,'D',4.1,[['com_e_light',30]]),
  knight:origin('骑士','knight',2500,60,'D',4.1,[['com_e_pole',40],['com_e_light',20]]),
  baron:origin('男爵','baron',6000,100,'C',4.2,[['com_e_pole',80],['com_e_archer',40],['com_d_light',30]]),
  viscount:origin('子爵','viscount',15000,160,'C',4.2,[['com_d_pole',120],['com_d_archer',60],['com_d_lcav',40]]),
  count:origin('伯爵','count',40000,260,'B',4.3,[['com_d_heavy',200],['com_d_archer',100],['com_c_lcav',60]],[['mil_grounds',1],['com_market',1]]),
  duke:origin('公爵','duke',120000,420,'A',4.4,[['com_c_heavy',300],['com_c_archer',150],['com_c_hcav',100]],[['mil_barracks',1],['mil_walls',1]]),
  monarch:origin('君主','monarch',300000,650,'A',4.4,[['com_c_heavy',400],['com_c_pole',200],['com_b_hcav',150]],[['mil_elite_camp',1],['mil_walls',2],['com_guildhall',1]])
};
export function originTemplate(id) {
  const row = TROOPS_BY_ID.get(id.replace('_pole','_pike').replace('_archer','_bow'));
  if (row) return row;
  const [,level,kind] = id.split('_'), tier = level.toUpperCase();
  const archetype = { light:'轻步兵', lcav:'轻骑兵', hcav:'重骑兵' }[kind];
  const quality = tier === 'E' ? '普通' : '精锐';
  return { id:null, name:tier+'级'+archetype, tier, quality, archetype,
    bodyType:'战姬型', stats:troopStats(tier,quality,archetype) };
}
export function emptySave() {
  const now = Date.now();
  const relations = Object.fromEntries([...FACTIONS_BY_ID.keys()].filter(id => id !== 'wasteland').map(id =>
    [id,{ score:0,stance:'neutral',treaties:[],truceUntilSeason:0,intelErrorPct:40 }]));
  return {
    meta:{ schemaVersion:'2.0.0',initialized:false,createdAt:now,updatedAt:now,difficulty:'realistic',subApiEnabled:false,autoApplyWorldEvents:false },
    time:{ year:501,season:1,totalSeasons:0,seasonRecruitUsed:{},seasonSeedBoostUsed:false },
    player:{ name:'领主',gender:'male',honorific:'',originId:'commoner',titleTier:'commoner',reputation:10,
      heroGrade:'D',heroClass:'散兵',seedTier:'微光',isFatedSeed:true,treasury:300,factionColor:'#b8934c',
      bannerIcon:'crown',overlordFactionId:null,overlordCountyId:null,tributeRate:0,
      location:{ provinceId:'was_oldroad',countyId:'was_oldroad_1',holdingName:COUNTIES_BY_ID.get('was_oldroad_1').canonicalHolding },
      financeCache:Object.fromEntries('directTaxMonthly vassalTributeMonthly tradeMonthly armyUpkeepMonthly buildingUpkeepMonthly overlordTributeMonthly netMonthly directDomainCount directDomainCap overDomainPenaltyPct'.split(' ').map(k=>[k,0])) },
    cabinet:Object.fromEntries(Object.keys(ROLES).map(k=>[k,{baseTier:'mediocre',heroId:null,deployedOnCampaign:false,useDeputy:false}])),
    territories:{},vassals:[],armies:[],heroes:{},
    captives:{woundedAllies:[],woundedAlliesBroken:0,enemyIntact:[],enemyBroken:0,laborAssigned:0,vipHeroes:[]},
    inventory:{items:[],seedBottles:{glimmer:0,steady:0,sun:0,star:0},holyMaterials:{leyCrystal:0,worldTreeDew:0,synthMatrix:0}},
    diplomacy:{relations,subjugatedFactions:[],tradeRoutes:[]},
    tech:{aeLevel:4,seasonLock:null,unlockedCiv:[],unlockedAe:[],activeProject:null,customUnlocked:[],customBlueprints:[]},
    chronicle:[],livingWorld:{lastReportSeason:0,crowReports:[],letters:{},tavernRumors:[],blackMarket:{refreshedSeason:0,listings:[]},advisorBriefs:[],pinnedForMain:[]},
    snapshots:{lastProcessedKey:null,checkpoints:{}}
  };
}
function applyStarter(save, id, province) {
  const starter = STARTERS_BY_ID.get(id);
  requireRule(starter,'未知随从');
  const hero = makeHero(starter,'starter','player'), army = save.armies[0];
  Object.assign(hero,{affection:55,loyalty:80});
  save.heroes[id] = hero;
  army.heroIds.push(id);
  const gear = (name,slot,bonuses) => {
    const item = {id:uid(),name,slot,rarity:'标准',affixes:'',bonuses,equippedByHeroId:id,source:'starter'};
    save.inventory.items.push(item);
    hero.equipment[slot === '甲胄' ? 'armor' : 'weapon'] = item.id;
  };
  const appoint = role => Object.assign(save.cabinet[role],{heroId:id,deployedOnCampaign:true});
  switch (id) {
    case 'starter_gerda': gear('标准精铁塔盾','甲胄',{defPct:12}); break;
    case 'starter_lyra': army.units.push(makeUnit(originTemplate('com_e_pole'),20,'失邑铁枪旧部')); break;
    case 'starter_silvi':
      for (const fid of new Set(province.neighbors.map(p=>PROVINCES_BY_ID.get(p).factionId))) {
        const relation = save.diplomacy.relations[fid];
        if (fid !== province.factionId && relation) relation.intelErrorPct = Math.max(15,relation.intelErrorPct-15);
      }
      gear('精灵角弓','武器',{atkPct:10}); break;
    case 'starter_mira': save.player.treasury += 1200; appoint('finance'); break;
    case 'starter_kaela': save.inventory.seedBottles.glimmer += 2; appoint('medical'); break;
    case 'starter_vorga': army.units.push(makeUnit(originTemplate('com_e_lcav'),12,'灰沼独眼游骑')); break;
    case 'starter_tessa': gear('弹簧滑轮铁锤','武器',{atkPct:8,defPct:6}); appoint('engineering'); break;
    case 'starter_celine': save.player.reputation = Math.min(999,save.player.reputation+20); appoint('diplomacy'); break;
  }
  chronicle(save,'hero',hero.name+'加入军团',hero.title);
}
export function createCampaign(options = {}) {
  const save = emptySave(), p = save.player;
  const originId = options.originId || p.originId, spec = ORIGINS[originId];
  const county = COUNTIES_BY_ID.get(options.countyId || p.location.countyId);
  requireRule(county && spec,'出身或落点无效');
  const province = PROVINCES_BY_ID.get(county.provinceId);
  for (const key of ['name','gender','heroClass','honorific','seedTier','factionColor','bannerIcon','isFatedSeed'])
    if (options[key] !== undefined) p[key] = options[key];
  requireRule(['male','female'].includes(p.gender) && Object.hasOwn(wildHeroRules.classStatWeights,p.heroClass),'领主设定无效');
  p.name = String(p.name).trim().slice(0,48) || '领主';
  p.honorific = String(p.honorific).trim().slice(0,64);
  Object.assign(p,{originId,titleTier:spec.titleTier,treasury:spec.treasury,reputation:spec.reputation,heroGrade:spec.heroGrade});
  p.location = {provinceId:province.id,countyId:county.id,holdingName:options.holdingName || county.canonicalHolding};
  save.tech.aeLevel = spec.aeLevel;
  save.meta.difficulty = options.difficulty || 'realistic';
  const rank = titleRank(p.titleTier), capital = province.counties[0].id;
  if (rank >= 2 && rank <= 6 && county.factionId !== 'wasteland' && options.asVassal !== false) {
    p.overlordFactionId = county.factionId;
    p.overlordCountyId = rank <= 4 && options.localLord && capital !== county.id ? capital : null;
    p.tributeRate = 0.15;
  }
  if (rank >= 2) {
    if (rank === 2 || (rank === 3 && county.factionId !== 'wasteland')) {
      const land = makeCounty(county);
      land.holdingsOwned = [...new Set([p.location.holdingName,...county.holdings])].slice(0,rank-1);
      save.territories[county.id] = land;
    } else {
      const ids = rank >= 6 ? province.counties.slice(0,rank-4).map(c=>c.id) : [county.id];
      ids.forEach((id,i) => {
        const land = makeCounty(COUNTIES_BY_ID.get(id));
        Object.assign(land,{ownerFactionId:'player',controllerType:'direct',separatism:10});
        if (i === 0) land.buildings = spec.buildings.map(([buildingId,lv])=>({buildingId,lv}));
        save.territories[id] = land;
      });
    }
  }
  save.armies.push({id:'main',name:'领主主力军团',ownerFactionId:'player',
    location:{provinceId:province.id,countyId:county.id},status:'idle',morale:70,supplyDays:90,
    heroIds:[],units:spec.units.map(([id,count])=>makeUnit(originTemplate(id),count)),siegeEngines:[]});
  if (options.starterId) applyStarter(save,options.starterId,province);
  save.meta.initialized = true;
  return save;
}
// Backfill typed containers introduced by v2. Never import unrelated chat variables.
function fill(defaults, value) {
  if (value === undefined || value === null) return defaults;
  if (Array.isArray(defaults)) return Array.isArray(value) ? value : defaults;
  if (defaults === null) return value;
  if (typeof defaults !== 'object') return typeof value === typeof defaults ? value : defaults;
  if (typeof value !== 'object' || Array.isArray(value)) return defaults;
  if (!Object.keys(defaults).length) return value;
  return Object.fromEntries(Object.entries(defaults).map(([k,v])=>[k,fill(v,value[k])]));
}
export function migrateSave(raw) {
  if (!raw) return emptySave();
  const input = typeof raw === 'string' ? JSON.parse(raw) : structuredClone(raw);
  requireRule(!input.meta?.schemaVersion || /^[12](?:\.|$)/.test(input.meta.schemaVersion),'不支持的存档版本');
  const save = fill(emptySave(),input);
  save.meta.schemaVersion = '2.0.0';
  save.livingWorld.advisorBriefs=[];
  // The initial v2 contract represented a single-level plan with scalar prices and duration.
  for(const bp of save.tech.customBlueprints) {
    bp.maxLv ??= 1;bp.minTier ??= 'village';
    if(!bp.costs && Number.isFinite(bp.cost)) bp.costs=[bp.cost];
    for(const k of ['seasons','upkeep']) if(Number.isFinite(bp[k])) bp[k]=[bp[k]];
    requireRule(typeof bp.id==='string' && typeof bp.name==='string' && [bp.costs,bp.seasons,bp.upkeep]
      .every(a=>Array.isArray(a) && Number.isSafeInteger(a[0]) && a[0]>=0) && bp.seasons[0]>=1,'无效的自定义建筑蓝图');
  }
  requireRule(TITLE_ORDER.includes(save.player.titleTier) && ['male','female'].includes(save.player.gender),'存档爵位或性别无效');
  requireRule(Number.isInteger(save.time.season) && save.time.season>=1 && save.time.season<=4 &&
    Number.isSafeInteger(save.player.treasury) && Number.isSafeInteger(save.time.totalSeasons),'存档金库或历法无效');
  requireRule(COUNTIES_BY_ID.has(save.player.location.countyId),'存档落点不存在');
  for (const seat of Object.values(save.cabinet)) requireRule(TIERS.includes(seat.baseTier),'内阁档位无效');
  for (const [id,land] of Object.entries(save.territories)) {
    const county = COUNTIES_BY_ID.get(id);
    if (county) save.territories[id] = {...fill(makeCounty(county),land),...(typeof land?.localLoreOverride === 'string' ? {localLoreOverride:land.localLoreOverride} : {})};
    else delete save.territories[id];
  }
  for (const [id,hero] of Object.entries(save.heroes)) {
    const row=CANONICAL_HEROES_BY_ID.get(id) || STARTERS_BY_ID.get(id) || hero;
    requireRule(row && typeof row.class==='string' && ['NONE',...GRADES].includes(row.grade),'无效的英雄记录');
    const source=CANONICAL_HEROES_BY_ID.has(id)?'canonical':STARTERS_BY_ID.has(id)?'starter':'wild';
    const h=fill(makeHero(row,source,hero.factionId || row.factionId || 'player'),hero);
    requireRule(STATS.every(k=>Number.isFinite(h.stats[k])) && TIERS.includes(h.cabinetTier),'英雄数值无效');
    h.facts=h.facts.slice(-8);
    if (hero.auditFlag==='wild_high_grade') h.auditFlag=hero.auditFlag;
    save.heroes[id]=h;
  }
  for (const army of save.armies) {
    requireRule(army && typeof army.id==='string' && Array.isArray(army.units) && army.location,'军团记录无效');
    const station=COUNTIES_BY_ID.get(army.location.countyId);
    requireRule(station,'军团驻地郡不存在');
    army.location.provinceId=station.provinceId;
    if (army.marchTarget) {
      const trip=army.marchTarget, destination=COUNTIES_BY_ID.get(trip.countyId);
      requireRule(destination && Number.isSafeInteger(trip.daysTotal) && Number.isSafeInteger(trip.daysLeft) &&
        trip.daysLeft>0 && trip.daysLeft<=trip.daysTotal,'军团行军目标或剩余日数无效');
      trip.provinceId=destination.provinceId;
    } else if (army.status==='marching') {
      // Legacy campaigns could label an army marching before orders carried a destination.
      army.status='idle';
    }
    army.heroIds ??= [];army.siegeEngines ??= [];
    requireRule(Array.isArray(army.heroIds) && Array.isArray(army.siegeEngines),'军团名册无效');
    for (const u of army.units) {
      requireRule(u && Object.hasOwn(troopFormula.costPerSoldier,u.tier) && Number.isSafeInteger(u.count) &&
        u.count>=0 && STATS.every(k=>Number.isFinite(u.stats?.[k])),'兵种数值无效');
      u.seasonsIdleWithoutSeed ??= 0; u.battlesSinceEvolve ??= 0; u.isBattleEvolved ??= false;
    }
  }
  for (const [id,point] of Object.entries(save.snapshots.checkpoints)) {
    requireRule(Number.isSafeInteger(Number(id)) && Number(id)>=0 && typeof point==='string','楼层快照索引损坏');
  }
  for (const [id,c] of Object.entries(save.territories)) {
    requireRule(['direct','foreign','governor','vassal'].includes(c.controllerType) && ['village','town','city','metropolis'].includes(c.tier),
      '郡控制类型或规模无效 · '+id);
    for (const b of c.buildings) requireRule(b && Number.isInteger(b.lv) && b.lv>=1 && b.lv<=3,'无效建筑等级');
    for (const q of c.constructionQueue) requireRule(q && Number.isSafeInteger(q.seasonsLeft) && q.seasonsLeft>0,'无效建筑工期');
  }
  save.chronicle=save.chronicle.slice(-120);
  return save;
}
