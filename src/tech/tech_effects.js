import { TECH_NODES_BY_ID } from '../core/static_data.js';

// Both the research engine and its consumers depend on this pure projection.
// The save remains the only source of truth after a swipe, import or rollback.
const defaults=Object.freeze(Object.fromEntries([...TECH_NODES_BY_ID.values()]
  .flatMap(n=>Object.entries(n.effects)).filter(([,v])=>typeof v==='number').map(([key])=>[key,0])));
export function aggregateTechEffects(save) {
  const result={...defaults,unlockUnitIds:new Set()};
  for(const id of new Set([...save.tech.unlockedCiv,...save.tech.unlockedAe])) {
    const effects=TECH_NODES_BY_ID.get(id)?.effects;
    if(!effects) continue;
    for(const [key,value] of Object.entries(effects)) {
      if(key==='unlockUnitIds') for(const unit of value) result.unlockUnitIds.add(unit);
      else result[key]+=value;
    }
  }
  return result;
}
