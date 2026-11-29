import type {SimWorld} from './world';

/** Stable FNV-1a over little-endian doubles and length-delimited status strings. */
export function stateHash(world: SimWorld): string {
    let hash = 0x811c9dc5;
    const bytes = new DataView(new ArrayBuffer(8));
    function addByte(value: number) {
        hash = Math.imul(hash ^ value, 0x01000193);
    }
    function addNumber(value: number) {
        bytes.setFloat64(0, value === 0 ? 0 : value, true);
        for (let i = 0; i < 8; i++) addByte(bytes.getUint8(i));
    }
    addNumber(world.units.length);
    for (const unit of world.units) {
        addNumber(Math.round(unit.x * 100));
        addNumber(Math.round(unit.y * 100));
        addNumber(unit.hp);
    }
    addNumber(world.companies.length);
    for (const company of world.companies) {
        addNumber(company.morale);
        addByte(company.status.length);
        for (let i = 0; i < company.status.length; i++) addByte(company.status.charCodeAt(i));
    }
    if(world.hasEldritch){
        addNumber(world.eldritchDread);
        for(const c of world.companies){
            addNumber(c.sanity??0);addNumber(c.suppressedUntil??0);addNumber(c.madnessReady??0);
        }
    }
    return (hash >>> 0).toString(16).padStart(8, '0');
}
