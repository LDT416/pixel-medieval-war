import {artPath,portraitKey} from './artLoader';
import {UNITS} from '../sim/config';
import type {Kind,Faction} from '../sim/types';
import type {Variant} from '../sim/units/roster';
import catalog from '../sim/data/catalog.json';

const variantPortraits = new Map<string, string>();
for (const unit of [...catalog.units, ...catalog.experimentalWindows.units]) {
    if (unit.variant && unit.portraitKey) variantPortraits.set(unit.variant, unit.portraitKey);
}

export function unitPortraitKey(kind: Kind, faction: Faction, variant: Variant | null = null) {
    return (variant && variantPortraits.get(variant)) ?? portraitKey(kind, faction);
}

export function unitPortraitUrl(kind: Kind, faction: Faction, variant: Variant | null = null) {
    return artPath(unitPortraitKey(kind, faction, variant));
}

export function portrait(k:Kind,f:Faction,variant:Variant|null=null){
    const img=new Image();img.alt=UNITS[k].name;img.className='portrait';img.src=unitPortraitUrl(k,f,variant);
    img.onerror=()=>{img.hidden=true;};return img;
}
