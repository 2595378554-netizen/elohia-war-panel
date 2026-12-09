import { COUNTIES_BY_ID, PROVINCES_BY_ID, FACTIONS_BY_ID } from './static_data.js';
import { buildingName } from './economy_engine.js';
import { ROLES, direct, playerArmies } from './model.js';
import { displayTitle } from './schema.js';
import { computeD20Modifiers } from './dice.js';

const signed = n => (n>=0?'+':'')+Number(n.toFixed(2));
const clip = (s,n) => s.length<=n?s:s.slice(0,n-1).replace(/[\uD800-\uDBFF]$/,'')+'…';
const short = s => clip(String(s ?? '').replace(/[\r\n]+/g,' '),64);
const sum = rows => rows.reduce((n,u)=>n+u.count,0);
export function buildStatusText(save) {
  const p=save.player, f=p.financeCache, t=save.time, l=p.location, mods=computeD20Modifiers(save);
  const head=['【帝国政情快照 · 千后'+t.year+'年·'+'春夏秋冬'[t.season-1]+'】',
    '领主：'+short(p.name)+'（'+(p.gender==='female'?'女':'男')+'｜'+short(displayTitle(p))+'｜英雄'+p.heroGrade+'·'+short(p.heroClass)+'｜精元:'+short(p.seedTier)+(p.isFatedSeed?'(伪装微光)':'')+'｜声望:'+p.reputation+'/999）',
    '位置：'+short(PROVINCES_BY_ID.get(l.provinceId)?.name)+'·'+short(COUNTIES_BY_ID.get(l.countyId)?.name)+'·'+short(l.holdingName)+'｜金库：'+p.treasury+'（月净'+signed(f.netMonthly)+'｜直辖'+f.directDomainCount+'/'+f.directDomainCap+(f.overDomainPenaltyPct?' 超限−'+f.overDomainPenaltyPct+'%':'')+'）｜AE科技：'+save.tech.aeLevel.toFixed(1),
    '【d20预计算修正速查】（直接套用，勿重复加内阁）',
    Object.entries({...ROLES,social:'社交(爵+声)'}).map(([k,label])=>label+signed(mods[k])).join('｜')].join('\n');
  const lands=Object.entries(save.territories).filter(([,c])=>direct(c)).map(([id,c])=>
    COUNTIES_BY_ID.get(id).name+'('+c.tier+'/城防'+c.fortLevel+'/治安'+c.publicOrder+'/分离'+c.separatism+'%)：'+
    (c.buildings.map(b=>buildingName(b)+b.lv).join('、') || '空地')+'；在建：'+
    (c.constructionQueue.map(q=>buildingName(q)+'余'+q.seasonsLeft+'季').join('、') || '无'));
  const heroes=Object.values(save.heroes).filter(h=>h.factionId==='player').map(h=>{
    const seat=Object.entries(save.cabinet).filter(([,s])=>s.heroId===h.id).map(([k])=>ROLES[k]).join('、') || '无';
    const wait=h.holyPact.nextEligibleSeason-t.totalSeasons;
    return short(h.name)+'('+h.grade+h.class+'/'+h.status+'/好感'+h.affection+'/忠诚'+h.loyalty+'/内阁:'+seat+'/圣契:'+
      (h.grade==='NONE' || !p.isFatedSeed || h.status!=='active' || ['SS','SSS'].includes(h.grade)?'不可破阶':wait>0?'余'+wait+'季':'可破阶')+')';
  });
  const v=save.vassals, capt=save.captives, world=save.livingWorld;
  const vassals='封臣'+v.length+'位辖'+v.reduce((n,x)=>n+x.countyIds.length,0)+'郡，月贡'+f.vassalTributeMonthly+'，可征'+v.reduce((n,x)=>n+x.levyPool,0)+(v.some(x=>x.loyalty<35)?' ⚠抗税':'');
  const armies=playerArmies(save).map(a=>short(a.name)+'(@'+(COUNTIES_BY_ID.get(a.location.countyId)?.name || '')+'/士气'+a.morale+'/补给'+a.supplyDays+'日)：随军['+a.heroIds.map(id=>short(save.heroes[id]?.name)).join('、')+']；兵力['+a.units.map(u=>short(u.name)+'×'+u.count).join('、')+']');
  const prisoners='伤俘池：己伤'+(sum(capt.woundedAllies)+capt.woundedAlliesBroken)+'/敌完好'+sum(capt.enemyIntact)+'/崩心俘'+capt.enemyBroken+'；贵宾俘虏：'+(capt.vipHeroes.map(v=>short(save.heroes[v.heroId]?.name)).join('、') || '无');
  const relations=Object.entries(save.diplomacy.relations).filter(([,r])=>r.stance!=='neutral' || r.score).map(([id,r])=>FACTIONS_BY_ID.get(id)?.name+' '+r.stance+signed(r.score));
  const letters=Object.values(world.letters).flat().filter(l=>l.sender!=='player' && l.summaryForMain)
    .sort((a,b)=>a.year-b.year || a.season-b.season || (a.sentAt || 0)-(b.sentAt || 0)).slice(-2);
  const news=[...letters.reverse().map(l=>l.summaryForMain),...world.crowReports.slice(-3).map(r=>r.headline+' '+r.brief),
    ...world.blackMarket.listings.filter(l=>!l.sold).slice(-1).map(l=>l.name),...world.tavernRumors.slice(-1).map(r=>r.text),
    ...save.chronicle.slice(-3).map(r=>r.epicLine || r.title)].map(short).filter(Boolean);
  const pins=world.pinnedForMain.slice(-3).map(x=>clip(String(x.text).replace(/\s+/g,' '),120)).join('；');
  const tail=pins?'\n【本轮置顶剧情提示（仅本轮生效）】\n'+pins:'';
  const label='【外部世界动态与密信】';
  // Keep space for every complete pin before allocating the news and domestic budgets.
  let room=450-label.length-1-tail.length-Math.max(0,news.length-1);
  const snippets=new Array(news.length);
  const byLength=news.map((_,i)=>i).sort((a,b)=>news[a].length-news[b].length);
  for(const [j,i] of byLength.entries()) {
    snippets[i]=clip(news[i],Math.floor(room/(news.length-j)));room-=snippets[i].length;
  }
  const worldText=label+'\n'+(snippets.join('；') || '暂无')+tail;
  function sections(compact) {
    const list=(items,n,what)=>[...(compact?items.slice(0,n):items),...(compact && items.length>n?['其余 '+(items.length-n)+what]:[])].join('\n') || '无';
    return [
      ['【直辖领地与在建】',list(lands,5,' 郡概况')+'\n'+vassals],
      ['【军团与伤俘】',[...armies,prisoners].join('\n')],
      ['【麾下核心英雄与圣契】',list(heroes,6,' 位英雄')],
      ['【外交与商路】',relations.concat('常设商路'+save.diplomacy.tradeRoutes.filter(r=>r.active).length+'条').join('；')]
    ];
  }
  let body;
  for (const compact of [false,true]) {
    body=sections(compact);
    const output=[head,...body.flat(),worldText].join('\n');
    if (output.length<=1500) return output;
  }
  let available=1500-head.length-worldText.length-1-body.reduce((n,[label])=>n+label.length+2,0);
  return [head,...body.flatMap(([label,value],i)=>{
    const text=clip(value,Math.floor(available/(body.length-i)));
    available-=text.length;
    return [label,text];
  }),worldText].join('\n');
}
export function buildDicePoolPrompt(rolls) {
  if (rolls.length!==10 || rolls.some(r=>!Number.isInteger(r) || r<1 || r>20)) throw new Error('需要10枚有效d20');
  return '【本轮真随机命运骰池（轨道B·仅限叙事检定按序领用，严禁跳号/篡改）】\nd20序列：['+rolls.join(', ')+']\n规则：1) 仅在不确定风险事件时定客观DC并按序取下一骰；2) 修正值直接套用快照里的【d20预计算修正速查】；3) 必须用<裁决>输出判定，自然1必大败、自然20必大成功。';
}
