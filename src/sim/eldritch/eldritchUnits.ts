import type {Company, DamageChannel} from '../arenaTypes';
import type {CatalogUnitSpec, CatalogWeaponSpec} from '../schema/worldWindows';
import type {SimWorld} from '../world';
import type {Variant} from '../units/roster';
import catalog from '../data/catalog.json';

export const eldritchKeys = ['deep_one_pack','shoggoth_titan','abyssal_tentacle','silver_guard'] as const;
export type EldritchKey = typeof eldritchKeys[number];
const units = new Map<string,CatalogUnitSpec>();
for (const key of eldritchKeys) {
    const spec = catalog.experimentalWindows.units.find(u => u.id === key)!;
    units.set(key, spec as CatalogUnitSpec);
}
export const acidWave = catalog.experimentalWindows.weapons.find(w => w.id === 'shoggoth_acid_wave') as CatalogWeaponSpec;
export const lanternRadius = 260;
export const lanternWardRadius = 440;
export function getEldritchUnitSpec(variant:Variant|null) { return variant ? units.get(variant) : undefined; }
export function isEldritchCompany(c:Pick<Company,'variant'>) {
    return getEldritchUnitSpec(c.variant)?.psychologyModel === 'hive_mind';
}
export function isEldritchScenario(w:SimWorld) { return w.hasEldritch; }
export function applyDamageChannelMultiplier(c:Company, baseDamage:number, channel:DamageChannel|undefined, explosive:boolean) {
    const resistance = getEldritchUnitSpec(c.variant)?.damageResistances;
    return baseDamage * (1 - (resistance?.[channel ?? (explosive ? 'explosive' : 'kinetic')] ?? 0));
}
export function prepareEldritchCompany(c:Company) {
    const spec = getEldritchUnitSpec(c.variant);
    c.sanityProfile = spec?.sanity
        ? (c.variant === 'silver_guard' ? {...spec.sanity, horrorResist: Math.max(spec.sanity.horrorResist, 0.62)} : {...spec.sanity})
        : {maxSanity:c.kind==='guard_grenadier'?130:100,
        horrorResist:c.kind==='guard_grenadier'?.25:0,sanityLinkedToMorale:true};
    if (!isEldritchCompany(c)) c.sanity = c.maxSanity = c.sanityProfile.maxSanity;
    if (!spec) return;
    c.scaleTier = spec.entityScale.scaleTier;
    if (c.variant==='silver_guard') c.damageChannel='silver_blessed';
    c.speed=spec.speed;
    if(isEldritchCompany(c))c.base=c.morale=spec.morale;
    const radius=spec.entityScale.footprintRadius;
    for (const u of c.members) {
        u.hp=spec.hp;
        u.scaleTier=c.scaleTier;
        u.damageChannel=c.damageChannel;
        if (isEldritchCompany(c)) {
            u.body={a:radius,b:radius,mass:c.scaleTier==='titan'?80:7};
            u.speed=spec.speed;
        }
    }
}
