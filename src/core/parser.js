import { CANONICAL_HEROES_BY_ID, HERO_NAME_MAP, TROOP_NAME_MAP, FACTION_NAME_MAP, TROOPS_BY_ID, resolveCounty, troopFormula, wildHeroRules } from './static_data.js';
import { advanceSeason, releaseCounty, syncSubjugatedFactions, syncCampaign } from './economy_engine.js';
import { addUnit, makeUnit, makeHero, makeCounty, clamp, requireRule, uid, hash, troopStats, getArmy, playerArmies, chronicle, BODY_TYPES } from './model.js';

const normalize = s => s.replaceAll('：',':').replaceAll('｜','|').trim();
function pair(text) {
  const i=text.indexOf(':');
  return i<0?[text.trim(),'']:[text.slice(0,i).trim(),text.slice(i+1).trim()];
}
export function parseCard(kind,raw) {
  const lines=normalize(raw).split(/\r?\n/).map(l=>l.trim()).filter(Boolean);
  const fields=Object.fromEntries(lines.map(pair));
  if (kind!=='BATTLE_DATA') return {...fields,raw};
  const armies={PLAYER:[],ENEMY:[]}, headers={};
  let side=null;
  for (const line of lines) {
    const match=line.match(/^\[ARMY:\s*(PLAYER|ENEMY)\]$/i);
    if (match) { side=match[1].toUpperCase(); continue; }
    const [key,value]=pair(line);
    if (side) armies[side].push({key:key.toUpperCase(),value});
    else headers[key.toUpperCase()]=value;
  }
  const field=(side,key)=>armies[side].find(entry=>entry.key===key)?.value;
  const ownMode=(field('PLAYER','MODE') || headers.MODE || '').toUpperCase();
  const foeMode=(field('ENEMY','MODE') || '').toUpperCase();
  const sideAdv=side=>Number.parseFloat(field(side,'ADVANTAGE')) || 0;
  return {armies,headers,mode:[ownMode,foeMode].some(v=>v.startsWith('SIEGE'))?'SIEGE':'FIELD',
    defender:ownMode==='SIEGE_DEF' || foeMode==='SIEGE_ATK'?'PLAYER':headers.DEFENDER || 'ENEMY',
    advantage:(Number.parseFloat(headers.ADVANTAGE)||0)+sideAdv('PLAYER')-sideAdv('ENEMY'),raw};
}
export function extractProtocolBlocks(text) {
  const result={stateUpdates:[],verdicts:[],epics:[],battles:[],duels:[]};
  const keys={'状态更新':'stateUpdates','裁决':'verdicts','史诗播报':'epics',BATTLE_DATA:'battles',DUEL_DATA:'duels'};
  for (const m of String(text).matchAll(/<(状态更新|裁决|史诗播报|BATTLE_DATA|DUEL_DATA)\s*>([\s\S]*?)<\/\1\s*>/gi)) {
    const kind=m[1].toUpperCase();
    result[keys[kind]].push(kind==='状态更新'?m[2]:parseCard(kind,m[2]));
  }
  return result;
}
function integer(text) {
  requireRule(/^[+-]?\d+$/.test(text) && Number.isSafeInteger(Number(text)),'整数格式无效');
  return Number(text);
}
const change=(old,value)=>/^[+-]/.test(value)?old+integer(value):integer(value);
function choose(value,allowed,label) {
  requireRule(allowed.includes(value),label+'无效');
  return value;
}
function faction(value) {
  const id=FACTION_NAME_MAP.get(value);
  requireRule(id,'未知阵营');
  return id;
}
function county(token,holding) {
  const row=resolveCounty(token,holding);
  requireRule(row,'郡名不明确或不存在');
  return row;
}
function lookupHero(save,name) {
  return save.heroes[HERO_NAME_MAP.get(name)] || Object.values(save.heroes).find(h=>h.name===name || h.id===name);
}
function roster(save,hero) {
  const armies=playerArmies(save);
  if (hero.factionId!=='player' || hero.status!=='active') {
    for (const a of armies) a.heroIds=a.heroIds.filter(id=>id!==hero.id);
    if (hero.factionId!=='player') for (const seat of Object.values(save.cabinet))
      if (seat.heroId===hero.id) Object.assign(seat,{heroId:null,useDeputy:false});
  } else if (hero.grade!=='NONE' && armies.length && armies.flatMap(a=>a.heroIds).length<6 && !armies.some(a=>a.heroIds.includes(hero.id))) {
    armies[0].heroIds.push(hero.id);
  }
  syncCampaign(save);
  syncSubjugatedFactions(save);
}
function addHero(save,f) {
  requireRule(f.姓名,'缺少姓名');
  const row=CANONICAL_HEROES_BY_ID.get(HERO_NAME_MAP.get(f.姓名));
  let h=lookupHero(save,f.姓名);
  const fid=faction(f.阵营 || h?.factionId || row?.factionId || '玩家');
  if (!h && row) h=makeHero(row,'canonical',fid);
  if (!h) {
    const grade=choose(f.等级 || 'D',Object.keys(wildHeroRules.statBudgets),'英雄等级');
    const job=choose(f.职业 || '散兵',Object.keys(wildHeroRules.classStatWeights),'英雄职业');
    const bodyType=choose(f.体态 || '战姬型',BODY_TYPES,'体态');
    const budget=wildHeroRules.statBudgets[grade].default;
    const stats=Object.fromEntries(Object.entries(wildHeroRules.classStatWeights[job]).map(([k,w])=>[k,Math.round(budget*w/10)*10]));
    h=makeHero({id:'wild_'+uid(),name:f.姓名,grade,class:job,bodyType,race:f.种族,stats,
      cabinetTier:wildHeroRules.defaultCabinetTierByGrade[grade],brief:f.简介},'wild',fid);
    if (['A','S','SS','SSS'].includes(grade)) h.auditFlag='wild_high_grade';
  }
  h.status='active'; h.factionId=fid; save.heroes[h.id]=h;
  roster(save,h);
}
function updateHero(save,f) {
  const h=lookupHero(save,f.姓名);
  requireRule(h,'英雄尚未入册');
  const values={};
  for (const [cn,k] of [['好感','affection'],['忠诚','loyalty']]) if (f[cn]) values[k]=clamp(change(h[k],f[cn]),0,100);
  if (f.状态) values.status=choose(f.状态,['active','captured','dead','wounded'],'状态');
  if (f.阵营) values.factionId=faction(f.阵营);
  Object.assign(h,values);
  if (f.事实) h.facts=[...h.facts,f.事实].slice(-8);
  if (f.阵营 || f.状态) roster(save,h);
}
function addTroop(save,f,diagnostics) {
  requireRule(f.名称,'缺少部队名称');
  const count=integer(f.人数), army=getArmy(save,f.军团);
  requireRule(count>0,'人数须为正数');
  const template=TROOPS_BY_ID.get(TROOP_NAME_MAP.get(f.名称));
  let tier=f.等级 || 'F';
  if (['SS','SSS'].includes(tier)) { tier='S'; diagnostics.push('部队阶位已封顶 S'); }
  let u=template;
  if (!u) {
    choose(tier,Object.keys(troopFormula.tierBaseTotal),'兵种阶位');
    const quality=choose(f.品质 || '普通',Object.keys(troopFormula.qualityMultiplier),'品质');
    const archetype=choose(f.职能 || '轻步兵',troopFormula.archetypes,'职能');
    const bodyType=choose(f.体态 || '战姬型',BODY_TYPES,'体态');
    u={name:f.名称,tier,quality,archetype,bodyType,stats:troopStats(tier,quality,archetype)};
  }
  const existing=army.units.find(x=>!x.training && x.name===u.name && x.tier===u.tier && x.quality===u.quality);
  if (existing) existing.count+=count;
  else addUnit(army,makeUnit(u,count));
}
function updateTroop(save,f) {
  requireRule(f.名称,'缺少编制名称');
  const candidates=(f.军团?[getArmy(save,f.军团)]:playerArmies(save)).flatMap(a=>a.units.map(u=>({a,u})));
  const exact=candidates.find(({u})=>u.name===f.名称);
  const matches=candidates.filter(({u})=>u.name.includes(f.名称));
  const match=exact || (matches.length===1 && matches[0]);
  requireRule(match,'未找到唯一编制');
  const {a,u}=match, count=f.人数?change(u.count,f.人数):u.count;
  const morale=f.士气?clamp(change(a.morale,f.士气),0,100):a.morale;
  if (f.品质) {
    const multipliers=troopFormula.qualityMultiplier;
    choose(f.品质,Object.keys(multipliers),'品质');
    const ratio=multipliers[f.品质]/multipliers[u.quality];
    u.stats=Object.fromEntries(Object.entries(u.stats).map(([k,v])=>[k,Math.round(v*ratio/5)*5]));
    u.quality=f.品质;
  }
  a.morale=morale;
  if (count<=0) a.units=a.units.filter(unit=>unit!==u);
  else u.count=count;
}
function landChange(save,f) {
  const row=county(f.郡), owner=faction(f.归属);
  const c=save.territories[row.id] ??= makeCounty(row);
  releaseCounty(save,row.id);
  Object.assign(c,{ownerFactionId:owner,controllerType:owner==='player'?'direct':'foreign',holdingsOwned:[]});
  if (f.方式==='攻占') { c.separatism=45; c.publicOrder=Math.min(45,c.publicOrder); }
  if (['受封','收复'].includes(f.方式)) c.separatism=10;
  const note=row.name+' · '+(f.方式 || '易主')+' · '+f.归属;
  c.localChronicle=[...c.localChronicle,note].slice(-15);
  chronicle(save,'land',row.name+'易主',note,row.canonicalHolding);
  syncSubjugatedFactions(save);
}
function holding(save,f) {
  const row=county(f.郡);
  requireRule(f.名称,'缺少据点名称');
  const tier={村:'village',镇:'town',营地:'camp'}[f.规模];
  requireRule(tier,'未知据点规模');
  const c=save.territories[row.id] ??= makeCounty(row);
  if (c.customHoldings.some(h=>h.name===f.名称)) return;
  const id=hash(f.名称), n=parseInt(id,16);
  c.customHoldings.push({id:'holding_'+id,name:f.名称,tier,ownerFactionId:'player',lore:f.简介 || '',
    xNorm:0.15+0.7*(n>>>16)/65535,yNorm:0.15+0.7*(n&65535)/65535});
}
function item(save,f) {
  requireRule(f.名称,'缺少物品名称');
  const affixes=f.词条 || '', bonuses={};
  const patterns={atkPct:/(?:攻击?|破甲|杀伤)\s*\+(\d+)\s*[%％]/g,defPct:/(?:防御?|坚韧|护甲)\s*\+(\d+)\s*[%％]/g,
    spdPct:/(?:速度?|机动)\s*\+(\d+)\s*[%％]/g,covPct:/(?:掩护|隐蔽)\s*\+(\d+)\s*[%％]/g,advBonus:/优势\s*\+(\d+)/g};
  for (const [key,re] of Object.entries(patterns)) for (const m of affixes.matchAll(re)) bonuses[key]=(bonuses[key]||0)+Number(m[1]);
  save.inventory.items.push({id:uid(),name:f.名称,rarity:choose(f.品质 || '普通',['普通','标准','卓越','大师','史诗','传说','神话'],'品质'),
    slot:choose(f.槽位 || '遗物',['武器','甲胄','饰品','消耗品','遗物'],'槽位'),affixes,bonuses,equippedByHeroId:null,source:'rp'});
}
function diplomacy(save,f) {
  const r=save.diplomacy.relations[faction(f.势力)];
  requireRule(r,'未知外交对象');
  const score=clamp(r.score+(f.关系?integer(f.关系):0),-100,100);
  if (f.立场) r.stance=choose(f.立场,['ally','vassal','neutral','hostile','war'],'立场');
  r.score=score;
  syncSubjugatedFactions(save);
}
export function applyStateUpdates(save,blocks) {
  const diagnostics=[], seasonReports=[];
  const handlers={'+英雄':addHero,'英雄变更':updateHero,'+部队':addTroop,'部队变更':updateTroop,
    '领地变更':landChange,'新据点':holding,'+物品':item,'外交':diplomacy};
  for (const block of blocks) for (const line of normalize(block).split(/\r?\n/)) {
    if (!line.trim() || /^\s*(?:#|\/\/|<!--)/.test(line)) continue;
    try {
      const [head,...fields]=line.split('|'), [op,value]=pair(head);
      const f=Object.fromEntries(fields.map(pair));
      if (op==='财务') save.player.treasury=Math.max(-50000,save.player.treasury+integer(value));
      else if (op==='声望') save.player.reputation=clamp(save.player.reputation+integer(value),0,999);
      else if (op==='位置') {
        const [name,holdingName]=value.split('/').map(s=>s.trim()), c=county(name,holdingName);
        save.player.location={provinceId:c.provinceId,countyId:c.id,holdingName:holdingName || c.canonicalHolding};
      } else if (op==='时间') {
        requireRule(/推进一季|过季|\+1季/.test(value),'无法识别时间变更');
        if (!seasonReports.length) seasonReports.push(advanceSeason(save,{source:'ai'}));
      } else {
        requireRule(Object.hasOwn(handlers,op),'未知指令');
        handlers[op](save,f,diagnostics);
      }
    } catch (error) { diagnostics.push(line.trim().slice(0,80)+' · '+error.message); }
  }
  return {diagnostics,seasonReports};
}
