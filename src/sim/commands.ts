import type {AmmoMode, Battalion, Company, Faction, Formation, Order} from './arenaTypes';
import {artillery, mounted} from './units/abilities';
import {unitTypes} from './units/unitTypes';
import {setupTicks} from './units/roster';
import {gunRange, effectiveMusketRange, edgeDistanceToTarget} from './combat';
import {battalionOffsets, activeCompanies} from './battalion';
import {exitDeployment, isInsideEntryBounds} from './deployment';
import {setFormation} from './strategy';
import type {SimWorld} from './world';
import {routePlayerCommandViaCourier} from './ai/commandChain';
import type {Control} from './scenario';

export {getSelectableUnits} from './formationSnapshot';
export type {AmmoMode};
const kinds = ['move','attack','halt','hold','formation','fireMode','ammoMode','charge','retreat','face','limber','unlimber'] as const;
const fireModes = ['volley','platoon','rank','free','holdFire'] as const;
const ammoModes = ['auto','round','scatter','shell'] as const;
export type CommandKind = typeof kinds[number];
export type FireMode = typeof fireModes[number];
export type Controller = 'player' | 'ai';
export type UnitKind = 'company' | 'battalion';
type Unit = Company | Battalion;

export interface Command {
    tick: number;
    faction: Faction;
    source?: Controller;
    unitKind: UnitKind;
    units: number[];
    kind: CommandKind;
    x?: number; y?: number; facing?: number; width?:number; run?:boolean; keepSpacing?:boolean;
    target?: number; targetKind?: UnitKind;
    formation?: Formation; fireMode?: FireMode; ammoMode?: AmmoMode;
}

export type PlayerCommand=Omit<Command,'tick'|'faction'|'source'|'kind'> & {
    kind:CommandKind|'withdraw'|'holdFire'|'fireAtWill'; enabled?:boolean;
};
export type UnitRef={kind:UnitKind;id:number};
export type ReferencedCommand={units:UnitRef[]} & (
    {kind:'move';x:number;y:number;facing?:number;frontWidth?:number;run?:boolean;keepFormation?:boolean}|
    {kind:'attack'|'charge';target?:UnitRef;run?:boolean}|
    {kind:'formation';formation:Formation}|{kind:'fireAtWill';enabled:boolean}|{kind:'halt'|'withdraw'});
export type SimCommand=PlayerCommand & {frontWidth?:number;keepFormation?:boolean};
export function nextCommand(faction:Faction,tick:number,cmd:SimCommand):Command{
    const kind=cmd.kind==='withdraw'?'retreat':cmd.kind==='fireAtWill'||cmd.kind==='holdFire'?'fireMode':cmd.kind;
    const fireMode=cmd.kind==='holdFire'||cmd.kind==='fireAtWill'&&cmd.enabled===false?'holdFire':cmd.kind==='fireAtWill'?'free':cmd.fireMode;
    return {...cmd,kind,tick,faction,fireMode,width:cmd.frontWidth??cmd.width,keepSpacing:cmd.keepFormation??cmd.keepSpacing};
}

export interface IntentPatch {
    order?: Order; forced?: number; homeX?: number; homeY?: number;
    target?: number; targetCompany?: number;
}
export interface IntentRecord {
    tick: number; faction: Faction; units: number[]; unitKind: UnitKind;
    source: 'ai'; kind: 'intent'; patch: IntentPatch;
}
export interface ConfigRecord {
    tick: number; kind: 'config'; controller: [Control,Control]; autoFire: boolean; autoSquare: boolean;
}
export type CommandRecord = (Command & {source: Controller}) | IntentRecord | ConfigRecord;
export type CommandResult = {ok:true} | {ok:false; reason:string};
export interface UnitIntent {
    run?:boolean;width?:number;
    movement?: 'hold' | 'move' | 'retreat' | 'attack' | 'charge';
    x?: number; y?: number; facing?: number; formation?: Formation;
    fireMode?: FireMode; ammoMode?: AmmoMode; limbered?: boolean;
}
const intents = new WeakMap<Unit, UnitIntent>();
export function commandIntent(unit: Unit): Readonly<UnitIntent> | undefined { return intents.get(unit); }

export function applyIntent(unit: Unit, patch: IntentPatch) {
    if (patch.order !== undefined) unit.order = patch.order;
    if (patch.homeX !== undefined) unit.homeX = patch.homeX;
    if (patch.homeY !== undefined) unit.homeY = patch.homeY;
    if (patch.target !== undefined) unit.target = patch.target;
    if (patch.forced !== undefined && 'forced' in unit) unit.forced = patch.forced;
    if (patch.targetCompany !== undefined && 'targetCompany' in unit) unit.targetCompany = patch.targetCompany;
}

function isBattalion(unit: Unit): unit is Battalion { return 'companies' in unit; }
function available(c: Company) { return c.alive > 0 && c.status !== 'gone' && c.status !== 'rout'; }
function members(w: SimWorld, unit: Unit) {
    if (!isBattalion(unit)) return available(unit) ? [unit] : [];
    return [...unit.companies, ...unit.skirmishers].map(id => w.companies[id]).filter(c => c && available(c));
}
function lookup(w: SimWorld, kind: UnitKind, id: number): Unit | undefined {
    return kind === 'company' ? w.companies[id] : w.battalions[id];
}
function targetCompany(w: SimWorld, cmd: Command) {
    if (cmd.target === undefined) return undefined;
    const target = lookup(w, cmd.targetKind ?? 'company', cmd.target);
    if (!target) return undefined;
    const companies = isBattalion(target) ? [...target.companies, ...target.skirmishers].map(i=>w.companies[i]) : [target];
    return companies.find(c => c && c.alive > 0 && c.status !== 'gone');
}
const validId = (n: unknown): n is number => Number.isSafeInteger(n) && Number(n) >= 0;

export function invalidCommand(w: SimWorld, cmd: Command, due: boolean): string | undefined {
    if (!cmd || typeof cmd !== 'object') return 'Command must be an object';
    if (cmd.faction !== 0 && cmd.faction !== 1) return 'Unknown faction';
    if (cmd.source !== undefined && cmd.source !== 'ai' && cmd.source !== 'player') return 'Unknown source';
    if ((cmd.source ?? 'player') !== w.controller[cmd.faction]) return 'Source does not control this faction';
    if (!Number.isSafeInteger(cmd.tick) || (due ? cmd.tick !== w.tick : cmd.tick <= w.tick)) return 'Invalid command tick';
    if (!kinds.includes(cmd.kind)) return 'Unknown command kind';
    if (cmd.unitKind !== 'company' && cmd.unitKind !== 'battalion') return 'Unknown unit kind';
    if (!Array.isArray(cmd.units) || !cmd.units.length || new Set(cmd.units).size !== cmd.units.length) return 'Expected distinct unit IDs';
    if (cmd.targetKind !== undefined && cmd.targetKind !== 'company' && cmd.targetKind !== 'battalion') return 'Unknown target kind';
    if (cmd.kind === 'attack' || cmd.kind === 'charge' || cmd.target !== undefined || cmd.targetKind !== undefined) {
        if (!validId(cmd.target)) return 'Expected a target ID';
        const target = targetCompany(w, cmd);
        if (!target || target.faction === cmd.faction) return 'Target must be a surviving enemy unit';
    }
    if (cmd.kind === 'move' || cmd.kind === 'retreat' || cmd.x !== undefined || cmd.y !== undefined) {
        if (!Number.isFinite(cmd.x) || !Number.isFinite(cmd.y) || cmd.x! < 0 || cmd.x! >= w.layout.width ||
            cmd.y! < 0 || cmd.y! >= w.layout.height) return 'Destination must be inside the map';
    }
    if ((cmd.kind === 'face' || cmd.facing !== undefined) && !Number.isFinite(cmd.facing)) return 'Expected finite facing angle';
    if(cmd.width!==undefined && (!Number.isFinite(cmd.width)||cmd.width<=0))return 'Invalid frontage';
    if (cmd.kind === 'formation' && !cmd.formation) return 'Expected formation';
    if ((cmd.kind === 'fireMode' || cmd.fireMode !== undefined) && !fireModes.includes(cmd.fireMode!)) return 'Unknown fire mode';
    if ((cmd.kind === 'ammoMode' || cmd.ammoMode !== undefined) && !ammoModes.includes(cmd.ammoMode!)) return 'Unknown ammo mode';
    for (const id of cmd.units) {
        const unit = validId(id) && lookup(w, cmd.unitKind, id);
        if (!unit || unit.faction !== cmd.faction) return 'Unknown unit or incorrect owner';
        const group = members(w, unit);
        if (!group.length) return 'Unit has routed or been eliminated';
        for (const c of group) {
            if (cmd.formation !== undefined && !unitTypes[c.kind].formation.allowed.includes(cmd.formation)) return 'Formation unavailable';
            if ((cmd.kind === 'limber' || cmd.kind === 'unlimber' || cmd.kind === 'ammoMode' || cmd.ammoMode !== undefined) && !artillery(c)) return 'Requires an artillery unit';
            if (cmd.kind==='charge' && c.line===5)return 'Staff cannot charge';
            if (cmd.kind === 'charge' && artillery(c)) return 'Artillery cannot charge';
        }
    }
}

function remember(unit: Unit, cmd: Command, x?: number, y?: number) {
    const state = intents.get(unit) ?? {};
    switch (cmd.kind) {
        case 'halt': case 'hold': case 'move': case 'retreat':
            state.movement = cmd.kind === 'halt' ? 'hold' : cmd.kind;
            if (cmd.width !== undefined) state.width = cmd.width; else delete state.width;
            if (cmd.run !== undefined) state.run = cmd.run; else delete state.run;
            state.x = x; state.y = y; state.facing = cmd.facing;
            break;
        case 'attack': case 'charge':
            state.movement = cmd.kind; state.x = undefined; state.y = undefined; state.facing = cmd.facing;
            break;
    }
    if (cmd.facing !== undefined) state.facing = cmd.facing;
    if (cmd.formation !== undefined) state.formation = cmd.formation;
    if (cmd.fireMode !== undefined) state.fireMode = cmd.fireMode;
    if (cmd.ammoMode !== undefined) state.ammoMode = cmd.ammoMode;
    if (cmd.kind === 'limber' || cmd.kind === 'unlimber') state.limbered = cmd.kind === 'limber';
    intents.set(unit, state);
}
export function setFrontage(unit:Company,width:number,facing:number){
    unit.frontage=width;unit.slotGeometry=undefined;
    if(unit.members.length>0)unit.capacity=unit.members.length;
    unit.ranks=mounted(unit)?2:Math.max(2,Math.min(4,Math.round(unit.capacity/(1+width/13))));
    if(unit.formation==='line'){
        unit.files=Math.max(1,Math.ceil(unit.capacity/unit.ranks));
        const hx=Math.cos(facing),hy=Math.sin(facing);
        // Assign the nearest rank, then keep soldiers in lateral order within each rank.
        const roster=[...unit.members].sort((a,b)=>(b.x-a.x)*hx+(b.y-a.y)*hy);
        for(let row=0;row<roster.length;row+=unit.files){
            roster.slice(row,row+unit.files).sort((a,b)=>(b.x-a.x)*hy+(a.y-b.y)*hx)
                .forEach((u,i)=>{u.slot=row+i;});
        }
    }
}
export function setIntentCoords(unit:Unit,x:number,y:number,facing?:number,clearWidth=false){
    const state=intents.get(unit);
    if(!state)return;
    state.x=x;state.y=y;
    if(facing!==undefined)state.facing=facing;
    if(clearWidth)state.width=undefined;
}
export function deployOrderedFront(c:Company){
    const state=intents.get(c);
    if(state?.width===undefined||state.x===undefined||state.y===undefined||Math.hypot(c.x-state.x,c.y-state.y)>85)return;
    setFrontage(c,state.width,state.facing??Math.atan2(c.hy,c.hx));state.width=undefined;
}
function applyToUnit(w: SimWorld, cmd: Command, unit: Unit, target?: Company, dx = 0, dy = 0) {
    const x = cmd.x === undefined ? unit.x : Math.max(0, Math.min(w.layout.width - 1, cmd.x + dx));
    const y = cmd.y === undefined ? unit.y : Math.max(0, Math.min(w.layout.height - 1, cmd.y + dy));
    remember(unit, cmd, x, y);

    switch (cmd.kind) {
        case 'halt': case 'hold': case 'move': case 'retreat':
            applyIntent(unit, {order: cmd.kind === 'move' ? 'advance' : cmd.kind === 'retreat' ? 'rally' : 'hold',
                homeX:x, homeY:y, forced:-1, target:-1, targetCompany:-1});
            unit.gx = x; unit.gy = y;
            if (!isBattalion(unit)) {
                unit.assaultStage = 'idle';
                if (mounted(unit)) {
                    unit.chargePhase = 'idle';
                    unit.cavTask = 'none';
                    unit.flankWaypoint = null;
                    unit.chargeOpponent = -1;
                    unit.contactId = -1;
                    unit.contactAt = -9999;
                    unit.engaged = false;
                    unit.lastMelee = -9999;
                    unit.threatenTarget = -1;
                    for (const m of unit.members) m.foe = -1;
                }
            }
            break;
        case 'attack': case 'charge':
            if (!target) break;
            applyIntent(unit, {order: cmd.kind === 'attack' ? (mounted(unit) ? 'charge' : 'advance') : mounted(unit) ? 'charge' : 'assault',
                forced:target.id, target:isBattalion(unit) ? target.battalion : target.id, targetCompany:target.id});
            break;
    }
    if (isBattalion(unit)) {
        if (cmd.kind === 'attack' && target && !mounted(unit) && !artillery(unit)) {
            const comps = activeCompanies(w, unit);
            const effRange = comps.reduce((mx, c) => Math.max(mx, effectiveMusketRange(c)), effectiveMusketRange({ variant: null }));
            const tBat = target.battalion >= 0 ? w.battalions[target.battalion] : null;
            const tComps = tBat ? activeCompanies(w, tBat) : [target];
            let minEdge = Infinity;
            for (const c of comps) {
                for (const tc of tComps) {
                    const ed = edgeDistanceToTarget(c, tc);
                    if (ed < minEdge) minEdge = ed;
                }
            }
            if (minEdge <= effRange * 0.94) {
                unit.gx = unit.x; unit.gy = unit.y;
                unit.homeX = unit.x; unit.homeY = unit.y;
                if (unit.stoppedAt < 0) unit.stoppedAt = w.tick;
            } else {
                unit.stoppedAt = -1; unit.aligned = false;
            }
            unit.nextFireAt = Math.min(unit.nextFireAt, w.tick + 2);
        } else if (cmd.kind === 'move' || cmd.kind === 'charge') {
            unit.stoppedAt = -1; unit.aligned = false;
        }
        if (cmd.fireMode && cmd.fireMode !== 'holdFire') unit.nextFireAt = Math.min(unit.nextFireAt, w.tick + 2);
    } else {
        if (cmd.source !== 'ai' && unit.entering && isInsideEntryBounds(w, unit)) {
            exitDeployment(w, unit, !cmd.formation);
        }
        if (cmd.kind === 'attack' && target && !mounted(unit) && !artillery(unit)) {
            if (edgeDistanceToTarget(unit, target) <= effectiveMusketRange(unit) * 0.94) {
                unit.gx = unit.x; unit.gy = unit.y;
                unit.homeX = unit.x; unit.homeY = unit.y;
                unit.vx = 0; unit.vy = 0;
            }
            unit.reloadAt = Math.min(unit.reloadAt, w.tick + 2);
        }
        if (cmd.fireMode && cmd.fireMode !== 'holdFire') {
            unit.reloadAt = Math.min(unit.reloadAt, w.tick + 2);
        }
        if(cmd.width!==undefined && (cmd.kind!=='move' || Math.hypot(x-unit.x,y-unit.y)<=140))setFrontage(unit,cmd.width,cmd.facing??Math.atan2(unit.hy,unit.hx));
        if(artillery(unit)&&cmd.kind==='move'&&!unit.limbered){
            const moveDist=Math.hypot(x-unit.x,y-unit.y);
            if(moveDist<=65 && cmd.facing!==undefined){
                unit.hx=Math.cos(cmd.facing);unit.hy=Math.sin(cmd.facing);
                unit.homeX=unit.x;unit.homeY=unit.y;unit.gx=unit.x;unit.gy=unit.y;
                applyIntent(unit,{order:'hold',homeX:unit.x,homeY:unit.y});
                const st=intents.get(unit);
                if(st){st.movement='hold';st.x=unit.x;st.y=unit.y;st.facing=cmd.facing;}
                for(const g of unit.members)if(g.hp>0){g.aim=cmd.facing;g.reaimTargetAim=cmd.facing;g.reaimKind='none';g.shotsOnTarget=0;}
            }else{
                unit.limbered=true;unit.deployUntil=w.tick+setupTicks(unit);
            }
        }
        if(artillery(unit)&&cmd.kind==='attack'&&target){
            const st=intents.get(unit);if(st)st.limbered=undefined;
            if(Math.hypot(target.x-unit.x,target.y-unit.y)>gunRange(w)*0.85 && !unit.limbered){
                unit.limbered=true;unit.deployUntil=w.tick+setupTicks(unit);
            }
        }
        if (cmd.formation !== undefined) setFormation(w, unit, cmd.formation);
        if ((cmd.kind === 'limber' || cmd.kind === 'unlimber') && unit.limbered !== (cmd.kind === 'limber')) {
            unit.limbered = cmd.kind === 'limber'; unit.deployUntil = w.tick + setupTicks(unit);
        }
        if (cmd.ammoMode !== undefined && artillery(unit)) {
            unit.ammoMode = cmd.ammoMode;
        }
        if (cmd.fireMode === 'holdFire') for (const u of unit.members) if (u.fireAt >= w.tick) u.fireAt = -1;
    }
    if (cmd.fireMode && cmd.fireMode !== 'holdFire') unit.fireMode = cmd.fireMode === 'volley' ? 'first' : cmd.fireMode;
}

export function applyCommand(w: SimWorld, cmd: Command) {
    const target = targetCompany(w, cmd);
    const units=cmd.units.map(id=>lookup(w,cmd.unitKind,id)!);
    const cx=units.reduce((sum,u)=>sum+u.x,0)/units.length,cy=units.reduce((sum,u)=>sum+u.y,0)/units.length;
    for(const unit of units){
        const dx=cmd.keepSpacing===false?0:unit.x-cx,dy=cmd.keepSpacing===false?0:unit.y-cy;
        applyToUnit(w,cmd,unit,target,dx,dy);
        if(!isBattalion(unit))continue;
        const companies=members(w,unit);
        const lineComps=companies.filter(c=>c.battalionSlot>=0);
        const facing=cmd.facing??Math.atan2(unit.hy,unit.hx);
        const width=cmd.width===undefined?undefined:Math.max(26,(cmd.width-16*Math.max(0,lineComps.length-1))/Math.max(1,lineComps.length));
        if(cmd.kind==='move' || cmd.facing!==undefined || width!==undefined){
            lineComps.sort((a,b)=>(b.x-a.x)*Math.sin(facing)+(a.y-b.y)*Math.cos(facing));
            const activeIds=new Set(lineComps.map(c=>c.id));
            unit.companies=[...lineComps.map(c=>c.id),...unit.companies.filter(id=>!activeIds.has(id))];
        }
        const offsets=battalionOffsets(lineComps);
        const targetBat = (cmd.kind === 'attack' || cmd.kind === 'charge') && cmd.targetKind === 'battalion' && cmd.target !== undefined
            ? w.battalions[cmd.target]
            : undefined;
        const targetPool = targetBat
            ? targetBat.companies.map(id => w.companies[id]).filter(tc => tc && tc.alive > 0 && tc.status !== 'gone')
            : [];
        lineComps.forEach((c,index)=>{c.battalionSlot=index;
            const offset=width===undefined?offsets[index]:(index-(lineComps.length-1)/2)*(width+16);
            // 营对营进攻/冲锋时，每个攻击连对应敌营最近存活连，防止全营向单点扎堆对撞踱步
            let compTarget = target;
            if (targetPool.length > 1) {
                let best = targetPool[0], bestD = Infinity;
                for (const tc of targetPool) {
                    const dd = Math.hypot(tc.x - c.x, tc.y - c.y);
                    if (dd < bestD) { bestD = dd; best = tc; }
                }
                compTarget = best;
            }
            applyToUnit(w,{...cmd,width},c,compTarget,
                dx-Math.sin(facing)*offset,
                dy+Math.cos(facing)*offset);
        });
        for(const sc of companies)if(sc.battalionSlot<0){
            applyToUnit(w,{...cmd,width:undefined},sc,target,dx,dy);
        }
    }
}

type ExternalRecord = Command & {source: Controller};

// The public debugger can receive arbitrary JS values. Copy only the protocol fields
// so UI objects, cycles, and subsequent edits to the caller's array stay outside the tape.
function copyCommand(cmd: Command): ExternalRecord {
    return {
        tick:cmd.tick, faction:cmd.faction, source:cmd.source ?? 'player', unitKind:cmd.unitKind,
        units:[...cmd.units], kind:cmd.kind, width:cmd.width,run:cmd.run,keepSpacing:cmd.keepSpacing, x:cmd.x, y:cmd.y, facing:cmd.facing,
        target:cmd.target, targetKind:cmd.targetKind, formation:cmd.formation, fireMode:cmd.fireMode, ammoMode:cmd.ammoMode
    };
}

export class CommandQueue {
    readonly log: CommandRecord[] = [];
    private pending = new Map<number, ExternalRecord[]>();
    private replayIntents?: Map<number, IntentRecord[]>;
    private intentIndex = 0;
    private intentTick = -1;

    clear() {
        this.log.length = 0; this.pending.clear();
        this.replayIntents = undefined; this.intentIndex = 0; this.intentTick = -1;
    }
    cancelPending(faction: Faction, previous: Controller) {
        // A replay only contains executed commands, including commands from a later tenure.
        if (this.replayIntents) return;
        for (const [tick, batch] of this.pending) {
            const retained = batch.filter(cmd => cmd.faction !== faction || cmd.source !== previous);
            if (retained.length) this.pending.set(tick, retained); else this.pending.delete(tick);
        }
    }
    releaseControl(w: SimWorld, faction: Faction, previous: Controller) {
        this.cancelPending(faction, previous);
        for (const c of w.companies) if (c.faction === faction) intents.delete(c);
        for (const b of w.battalions) if (b.faction === faction) intents.delete(b);
    }
    private enqueue(cmd: ExternalRecord) {
        const batch = this.pending.get(cmd.tick);
        if (batch) batch.push(cmd); else this.pending.set(cmd.tick, [cmd]);
    }
    issue(w: SimWorld, cmd: Command): CommandResult {
        const reason = invalidCommand(w, cmd, false);
        if (reason) return {ok:false, reason};
        if (this.replayIntents) return cmd.source === 'ai' ? {ok:true} : {ok:false, reason:'Replay is read-only'};
        this.enqueue(copyCommand(cmd));
        return {ok:true};
    }
    drain(w: SimWorld) {
        const batch = this.pending.get(w.tick);
        if (!batch) return;
        this.pending.delete(w.tick);
        for (const cmd of batch) {
            if (invalidCommand(w, cmd, true)) continue;
            if (!routePlayerCommandViaCourier(w, cmd)) {
                applyCommand(w,cmd);
            }
            this.log.push(cmd);
        }
    }
    applyAiIntent(w: SimWorld, unit: Unit, patch: IntentPatch) {
        if (w.controller[unit.faction] !== 'ai') return;
        const previous = unit as Partial<IntentPatch>;
        if (!(Object.keys(patch) as (keyof IntentPatch)[]).some(key => previous[key] !== patch[key])) return;
        const unitKind = isBattalion(unit) ? 'battalion' : 'company';
        let record: IntentRecord;
        if (this.replayIntents) {
            if (this.intentTick !== w.tick) { this.intentTick = w.tick; this.intentIndex = 0; }
            const next = this.replayIntents.get(w.tick)?.[this.intentIndex++];
            if (!next || next.unitKind !== unitKind || next.units[0] !== unit.id || next.faction !== unit.faction) {
                throw new Error('Replay intent order mismatch at tick ' + w.tick);
            }
            record = next;
        } else {
            record = {kind:'intent',tick:w.tick,source:'ai',unitKind,units:[unit.id],faction:unit.faction,patch:{...patch}};
        }
        applyIntent(unit,record.patch); this.log.push(record);
    }
    loadReplay(records: readonly CommandRecord[]) {
        this.replayIntents = new Map();
        this.intentTick = -1; this.intentIndex = 0; this.pending.clear();
        for (const record of records) {
            if (record.tick === 0 || record.kind === 'config') continue;
            if (record.kind === 'intent') {
                const cmd = {...record, units:[...record.units], patch:{...record.patch}};
                const batch = this.replayIntents.get(cmd.tick);
                if (batch) batch.push(cmd); else this.replayIntents.set(cmd.tick, [cmd]);
            } else this.enqueue(copyCommand(record));
        }
    }
}
