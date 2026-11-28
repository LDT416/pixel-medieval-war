import type {Faction, Kind, Weather} from './arenaTypes';
import {variants, type Variant} from './units/roster';
import {unitTypes} from './units/unitTypes';

export type Control='ai'|'player'|'none';
export interface Placement {
    faction:Faction; kind:Kind; variant:Variant|null; x:number; y:number; facing?:number; width?:number;
}
export type OpeningStrategy='historical'|'deployment'|'waves';
export function openingFor(s:Scenario):OpeningStrategy {
    return s.opening ?? (s.historicalEntry?'historical':'deployment');
}
export interface Scenario {
    opening?:OpeningStrategy;
    mode:'spectator'|'command'|'sandbox'; controls:[Control,Control];
    map:'campaign'|'plain'; weather:Weather|'random'; light:'auto'|'golden'|'storm'|'fog';
    historicalEntry?:boolean; scale?:number; time?:'morning'|'noon'|'evening';free:boolean; placements:Placement[];
    orders:{company:number;x:number;y:number;facing?:number;width?:number}[];
}
export const names:Record<Kind,string>={line_infantry:'战列步兵营',guard_grenadier:'近卫步兵营',cuirassier:'胸甲骑兵连',field_cannon:'野战炮兵连',bannerman:'旗手'};
export const freshScenario=(mode:Scenario['mode']='spectator'):Scenario=>({
    mode,controls:mode==='command'?['player','ai']:['ai','ai'],map:mode==='sandbox'?'plain':'campaign',
    historicalEntry:mode==='command',light:'auto',time:'morning',weather:'random',free:false,placements:[],orders:[]
});
export function validSandbox(value:unknown):value is Scenario{
    if(!value||typeof value!=='object')return false;
    const s=value as Scenario;
    return (s.opening===undefined || ['historical','deployment','waves'].includes(s.opening)) && s.mode==='sandbox' && ['campaign','plain'].includes(s.map) && ['auto','golden','storm','fog'].includes(s.light)
        && (s.time===undefined||['morning','noon','evening'].includes(s.time)) && ['random','clear','rain','fog'].includes(s.weather) && typeof s.free==='boolean'
        && Array.isArray(s.controls)&&s.controls.length===2&&s.controls.every(c=>['ai','player','none'].includes(c))
        && Array.isArray(s.orders)&&s.orders.length===0&&Array.isArray(s.placements)&&s.placements.length<=40
        && s.placements.every(p=>p && (p.faction===0||p.faction===1) && Object.hasOwn(unitTypes,p.kind)
            && (p.variant===null||(Object.hasOwn(variants,p.variant)&&variants[p.variant].base===p.kind))
            && (p.facing===undefined||Number.isFinite(p.facing)) && (p.width===undefined||(Number.isFinite(p.width)&&p.width>=26&&p.width<=1200)) && Number.isFinite(p.x)&&Number.isFinite(p.y)&&p.x>=0&&p.x<=1&&p.y>=0&&p.y<=1);
}
