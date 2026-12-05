import type {Faction, Kind, Weather} from './arenaTypes';
import type {MapPresetId} from './maps';
import {MAP_PRESET_IDS} from './mapPresets';
import {deployableVariants, type Variant} from './units/roster';
import {unitTypes} from './units/unitTypes';

export type Control='ai'|'player'|'none';
export interface Placement {
    faction:Faction; kind:Kind; variant:Variant|null; x:number; y:number; facing?:number; width?:number;
}
export interface Scenario {
    mode:'spectator'|'command'|'sandbox'; controls:[Control,Control];
    map:MapPresetId; weather:Weather|'random'; light:'auto'|'golden'|'storm'|'fog'|'eldritch_eclipse'|'abyssal_fog';
    historicalEntry?:boolean; scale?:number; time?:'morning'|'noon'|'evening';free:boolean; placements:Placement[];
    orders:{company:number;x:number;y:number;facing?:number;width?:number}[];
}
export const names:Record<Kind,string>={line_infantry:'战列步兵营',guard_grenadier:'近卫步兵营',cuirassier:'胸甲骑兵连',field_cannon:'野战炮兵连',bannerman:'旗手'};
export type SandboxPresetKind='combined'|'line_duel'|'cavalry_clash'|'artillery_duel'|'eldritch_invasion';
export const freshScenario=(mode:Scenario['mode']='spectator'):Scenario=>({
    mode,controls:mode==='spectator'?['ai','ai']:['player','ai'],map:mode==='sandbox'?'plain':'campaign',
    historicalEntry:mode==='command',light:'auto',time:'morning',weather:'random',free:false,placements:[],orders:[]
});
/**
 * 沙盒标准预设阵位（基于 16000×8000 战场坐标归一化 0..1）：
 * - 双方初始交战间距 1520～1984px（进场即在火炮射程内，步兵推进 8～12 秒进入火枪对射）；
 * - 步兵营（4 连横队全宽约 600～830px）、野战炮（约 248px）、胸甲骑兵（约 132px）之间净距 ≥ 320px，杜绝穿模；
 * - 炮兵部署于步兵侧翼纵深通道，确保开火不遮挡友军。
 */
export function createSandboxPreset(kind:SandboxPresetKind='combined'):Placement[]{
    const list:Placement[]=[];
    if(kind==='eldritch_invasion'){
        const place=(faction:Faction, kind:Kind, variant:Variant|null, x:number,y:number)=>
            list.push({faction,kind,variant,x,y,facing:faction?Math.PI:0});
        place(0,'line_infantry',null,.474,.455);
        place(0,'line_infantry',null,.474,.545);
        place(0,'guard_grenadier','silver_guard',.468,.505);
        place(0,'field_cannon',null,.466,.481);
        place(0,'field_cannon','howitzer',.421,.54);
        place(0,'cuirassier',null,.462,.61);
        place(1,'cuirassier','deep_one_pack',.548,.45);
        place(1,'cuirassier','deep_one_pack',.550,.56);
        place(1,'cuirassier','abyssal_tentacle',.525,.435);
        place(1,'cuirassier','abyssal_tentacle',.526,.565);
        place(1,'cuirassier','shoggoth_titan',.518,.501);
        return list;
    }
    if(kind==='line_duel'){
        for(const f of [0,1] as const){
            const x=f?.548:.452, facing=f?Math.PI:0;
            list.push({faction:f,kind:'line_infantry',variant:null,x,y:.40,facing});
            list.push({faction:f,kind:'line_infantry',variant:null,x,y:.60,facing});
        }
        return list;
    }
    if(kind==='cavalry_clash'){
        for(const f of [0,1] as const){
            const x=f?.555:.445, facing=f?Math.PI:0;
            list.push({faction:f,kind:'cuirassier',variant:null,x,y:.42,facing});
            list.push({faction:f,kind:'cuirassier',variant:f?'hussar':'lancer',x,y:.58,facing});
        }
        return list;
    }
    if(kind==='artillery_duel'){
        for(const f of [0,1] as const){
            const x=f?.562:.438, facing=f?Math.PI:0;
            list.push({faction:f,kind:'field_cannon',variant:null,x,y:.44,facing});
            list.push({faction:f,kind:'field_cannon',variant:f?'howitzer':'horse_battery',x,y:.56,facing});
            list.push({faction:f,kind:'line_infantry',variant:null,x:f?.555:.445,y:.28,facing});
        }
        return list;
    }
    for(const f of [0,1] as const){
        const facing=f?Math.PI:0;
        list.push({faction:f,kind:'line_infantry',variant:null,x:f?.555:.445,y:.50,facing});
        list.push({faction:f,kind:'field_cannon',variant:null,x:f?.562:.438,y:.37,facing});
        list.push({faction:f,kind:'cuirassier',variant:null,x:f?.558:.442,y:.63,facing});
    }
    return list;
}
export function createEldritchInvasionScenario():Scenario {
    return {...freshScenario('command'),map:'plain',historicalEntry:false,light:'eldritch_eclipse',
        weather:'fog',placements:createSandboxPreset('eldritch_invasion')};
}
export function validSandbox(value:unknown):value is Scenario{
    if(!value||typeof value!=='object')return false;
    const s=value as Scenario;
    return s.mode==='sandbox' && MAP_PRESET_IDS.includes(s.map) && ['auto','golden','storm','fog','eldritch_eclipse','abyssal_fog'].includes(s.light)
        && (s.time===undefined||['morning','noon','evening'].includes(s.time)) && ['random','clear','rain','fog'].includes(s.weather) && typeof s.free==='boolean'
        && Array.isArray(s.controls)&&s.controls.length===2&&s.controls.every(c=>['ai','player','none'].includes(c))
        && Array.isArray(s.orders)&&s.orders.length===0&&Array.isArray(s.placements)&&s.placements.length<=40
        && s.placements.every(p=>p && (p.faction===0||p.faction===1) && Object.hasOwn(unitTypes,p.kind)
            && (p.variant===null||(Object.hasOwn(deployableVariants,p.variant)&&deployableVariants[p.variant].base===p.kind))
            && (p.facing===undefined||Number.isFinite(p.facing)) && (p.width===undefined||(Number.isFinite(p.width)&&p.width>=26&&p.width<=1200)) && Number.isFinite(p.x)&&Number.isFinite(p.y)&&p.x>=0&&p.x<=1&&p.y>=0&&p.y<=1);
}
