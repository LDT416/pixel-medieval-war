import {getEldritchUnitSpec,prepareEldritchCompany} from './eldritch/eldritchUnits';
import {stepEldritchSystems} from './eldritch/sanitySystem';
import {formationSnapshot} from './formationSnapshot';
import {freshScenario,names,type Scenario,type Control} from './scenario';
import {CommandQueue,nextCommand,invalidCommand,type SimCommand,type ReferencedCommand, type Command, type CommandRecord, type ConfigRecord, type IntentPatch} from './commands';
import {stateHash} from './stateHash';
import {guard as isGuard,lineTroop as isLineTroop,artillery as isArtillery,mounted as isMounted,standard as isStandard} from './units/abilities';
import { COMMANDER_ORDER_SPEC, simulationScales, type Scale, type Faction, type Kind, type Soldier, type BattleEvent, type Round, type Company, type Battalion, type General,
    type Sample, type TurningPoint, type News, type Trait, type Weather, type Posture, type Formation, type Order, type Reinforcement,
    type EnvironmentWind, type TheatreMode, type AiLogEntry, type CommandModel, type CommanderOrderId, type CommanderOrderState } from './arenaTypes';
import { createCommandChainState, releaseCommandChainFaction, stepCommandChain, type CommandChainState } from './ai/commandChain';
import { updateGeneralAI } from './ai/generalAI';
import { tickUrgentCloseVolley } from './ai/reflex';
import { createDefaultWind } from './schema/worldWindows';
import { WIDTH, HEIGHT, CX, CY, LINE_GAP, layout as activeLayout, createCampaignLayout, setLayout, ridgeLine, clampToPlayable, computeZoneBboxes, isImpassable, type Layout } from './maps';
import { createPresetLayout } from './mapPresets';
import { Rng } from './rng';
import {BoardSight} from './boardSight';
import {Ballistics} from './projectiles';
import {ArtillerySystem, DEFAULT_CREW_PER_GUN} from './artillery';
import {Earthworks} from './emplacements';
import {Crowd, type VisualObstacle} from './crowd';
import {MarchCohesion} from './marchCohesion';
import {MarchRoutes} from './marchRoutes';
import { SpatialHash } from './spatialHash';
import { Director } from './aiDirector';
import { LegacyDirector } from './legacyDirector';
import { BaselineDirector } from './ai/baselineDirector';
import type { TheaterIntent } from './ai/blackboard';
import { prepareDeployment, marchDeployment, finishAllDeployments, type BattlePlan } from './deployment';
import { CampaignLogistics } from './campaignLogistics';
import { CampaignObjectives } from './campaignObjectives';
import { advance, prepareAdvanceTick, updateCompany, formUp, rout, setFormation } from './strategy';
import { alignBattalionCompanies, battalionOffsets, updateBattalions, isSkirmisherCompany } from './battalion';
import { emit, resolveRounds, shake } from './combat';

export const ARMY = ['法兰西帝国', '反法同盟'] as const;
const GENERALS: { name: string; title: string; trait: Trait }[][] = [
    [{ name: '拿破仑', title: '皇帝', trait: 'cunning' }, { name: '内伊', title: '元帅', trait: 'aggressive' },
     { name: '苏尔特', title: '元帅', trait: 'steadfast' }, { name: '格鲁希', title: '元帅', trait: 'cautious' }],
    [{ name: '威灵顿', title: '公爵', trait: 'steadfast' }, { name: '乌克斯布里奇', title: '伯爵', trait: 'aggressive' },
     { name: '希尔', title: '勋爵', trait: 'cautious' }, { name: '布吕歇尔', title: '元帅', trait: 'cunning' }]
];
import {PACE} from './scale';
import {footprints,unitTypes} from './units/unitTypes';
import {selectVariant,deployableVariants} from './units/roster';
export const TIMEOUT = 36000, PURSUIT = 210;

function createEmptyCommanderOrders(): CommanderOrderState {
    return {
        rally_cry: { cooldownUntil: 0, activeUntil: 0 },
        grand_charge: { cooldownUntil: 0, activeUntil: 0 },
        grand_battery: { cooldownUntil: 0, activeUntil: 0 },
    };
}

function recordPhase(profile: Record<string,number>, phase: string, start: number) {
    const end=performance.now();
    profile[phase]=(profile[phase] ?? 0)+(end-start);
    return end;
}

export class SimWorld {
    private readonly commands = new CommandQueue();
    controller: [Control,Control] = ['ai','ai'];
    autoFire = true;
    autoSquare = true;
    private configMask = 0;
    private previousControl:[Control,Control]=['ai','ai'];
    scenario:Scenario=freshScenario();
    private configChanges: ConfigRecord[] = [];
    private replayConfig?: Map<number, ConfigRecord[]>;

    get commandLog() { return this.commands.log; }
    get formations(){return formationSnapshot(this);}

    issue(faction:Faction,cmd:SimCommand|ReferencedCommand):ReturnType<CommandQueue['issue']>;
    issue(cmd:Command):ReturnType<CommandQueue['issue']>;
    issue(value:Faction|Command,cmd?:SimCommand|ReferencedCommand){
        if(typeof value!=='number')return this.commands.issue(this,value);
        if(!cmd)return {ok:false as const,reason:'Missing command'};
        if(!('unitKind' in cmd)){
            if(!cmd.units.length)return {ok:false as const,reason:'No units selected'};
            const units=this.formations;
            const refs=cmd.units.map(ref=>units.find(u=>u.unitKind===ref.kind&&u.id===ref.id&&u.faction===value));
            if(refs.some(u=>!u))return {ok:false as const,reason:'Unknown unit'};
            const selected=refs.filter((u):u is NonNullable<typeof u>=>!!u);
            const cx=selected.reduce((n,u)=>n+u.x,0)/selected.length,cy=selected.reduce((n,u)=>n+u.y,0)/selected.length;
            const foe=cmd.kind==='attack'||cmd.kind==='charge'?cmd.target??(cmd.kind==='charge'?units.filter(u=>u.alive&&u.faction!==value&&u.condition!=='gone').sort((a,b)=>Math.hypot(a.x-cx,a.y-cy)-Math.hypot(b.x-cx,b.y-cy))[0]:undefined):undefined;
            const orders=selected.map(u=>({...cmd,unitKind:u.unitKind,units:[u.id],target:foe?.id,targetKind:foe&&('unitKind' in foe?foe.unitKind:foe.kind),
                ...(cmd.kind==='move'?{x:cmd.x+(cmd.keepFormation===false?0:u.x-cx),y:cmd.y+(cmd.keepFormation===false?0:u.y-cy)}:{})}));
            for(const [i,order] of orders.entries()){
                if(order.kind==='withdraw')Object.assign(order,{x:Math.max(2,Math.min(this.layout.width-2,selected[i].x+(value?350:-350))),y:selected[i].y});
                const reason=invalidCommand(this,nextCommand(value,this.tick+1,order),false);if(reason)return {ok:false as const,reason};
            }
            for(const order of orders){const result=this.issue(value,order);if(!result.ok)return result;}
            return {ok:true as const};
        }
        const next=nextCommand(value,this.tick+1,cmd);
        if(cmd.kind==='withdraw' && cmd.x===undefined && cmd.y===undefined){
            const selected=this.formations.filter(u=>u.faction===value && u.unitKind===cmd.unitKind && cmd.units?.includes(u.id));
            if(!selected.length)return {ok:false as const,reason:'No units to withdraw'};
            const center=selected.reduce((sum,u)=>sum+u.x,0)/selected.length;
            next.x=Math.max(2,Math.min(this.layout.width-2,center+(value?350:-350)));
            next.y=selected.reduce((sum,u)=>sum+u.y,0)/selected.length;
        }
        return this.commands.issue(this,next);
    }

    applyAiIntent(unit: Company | Battalion, patch: IntentPatch, source: 'courier' | 'verbal' | 'relay' | 'local' | 'staff' | 'direct_l1' = 'local') {
        if (source === 'direct_l1') this.commandChain.bypassed++;
        return this.commands.applyAiIntent(this, unit, patch);
    }

    setController(faction: Faction, mode: Control) {
        if ((faction !== 0 && faction !== 1) || (mode !== 'ai' && mode !== 'player' && mode !== 'none')) return false;
        if (this.replayConfig) return false;
        if (this.controller[faction] === mode) return true;
        this.controller[faction] = mode;
        this.captureConfig(this.tick + 1);
        return true;
    }

    stateHash() { return stateHash(this); }

    setVisualObstacles(obs: readonly VisualObstacle[]) {
        this.crowd.setVisualObstacles(obs);
        for (const c of this.companies) {
            const center = this.crowd.evictPoint(c.x, c.y, c.faction);
            const goal = this.crowd.evictPoint(c.gx, c.gy, c.faction);
            const home = this.crowd.evictPoint(c.homeX, c.homeY, c.faction);
            if (center) { c.x = center.x; c.y = center.y; }
            if (goal) { c.gx = goal.x; c.gy = goal.y; }
            if (home) { c.homeX = home.x; c.homeY = home.y; }
            const station = this.stations.get(c.id);
            if (station) Object.assign(station, this.crowd.evictPoint(station.x, station.y, c.faction));
        }
        for (const plan of this.plans) {
            for (const d of plan.destinations) Object.assign(d, this.crowd.evictPoint(d.x, d.y, plan.faction));
        }
        this.crowd.step(this); // Include stationary troops and parked guns in the initial placement.
        for (const u of this.units) if (u.hp > 0) { u.px = u.x; u.py = u.y; }
        this.hash.rebuild(this.units);
    }

    static replay(seed: number, scale: Scale, log: readonly CommandRecord[], scenario:Scenario=freshScenario()) {
        const world = new SimWorld(scale, seed);
        world.reset(scale,seed,scenario);
        world.loadRecording(log);
        return world;
    }

    replay(seed: number, scale: Scale, log: readonly CommandRecord[]) {
        // reset clears this world's journal, including when it is the input.
        const saved = log.slice();
        this.reset(scale, seed,this.scenario);
        this.loadRecording(saved);
        return this;
    }

    private loadRecording(log: readonly CommandRecord[]) {
        this.replayConfig = new Map();
        for (const entry of log) {
            if (entry.kind !== 'config') continue;
            const batch = this.replayConfig.get(entry.tick) ?? [];
            batch.push({...entry, controller:[...entry.controller]});
            this.replayConfig.set(entry.tick,batch);
        }
        this.commands.loadReplay(log.filter(entry => entry.kind !== 'config'));
    }

    private captureConfig(tick: number) {
        const mask = Number(this.autoFire)+2*Number(this.autoSquare);
        if(mask===this.configMask && this.controller.every((c,f)=>c===this.previousControl[f]))return;
        for(const f of [0,1] as const){
            const previous=this.previousControl[f];
            if(previous===this.controller[f])continue;
            if(previous!=='none')this.commands.releaseControl(this,f,previous);
            if(previous==='ai'){
                this.logistics.releaseControl(this,f);
                releaseCommandChainFaction(this,f);
            }
        }
        this.previousControl=[...this.controller];
        this.configChanges.push({kind:'config', tick, controller:[...this.controller],
            autoFire:this.autoFire, autoSquare:this.autoSquare});
        this.configMask = mask;
    }

    private beginCommandTick() {
        const batch = this.replayConfig?.get(this.tick);
        if (batch) for (const settings of batch) {
            this.controller = [...settings.controller];
            this.autoFire = settings.autoFire;
            this.autoSquare = settings.autoSquare;
            this.captureConfig(this.tick);
        }
        this.captureConfig(this.tick);
        for (const change of this.configChanges) this.commands.log.push(change);
        this.configChanges.length = 0;
        this.commands.drain(this);
    }

    hasEldritch=false;
    eldritchDread=0;
    defenseSanity=1;
    deployEnd:number=PACE.deploymentTicks;
    readonly stations=new Map<number,{x:number;y:number;facing?:number;width?:number}>();
    rearGuard:[number|null,number|null]=[null,null];
    plans!: [BattlePlan,BattlePlan];
    private legacy?: LegacyDirector;
    private baseline?: BaselineDirector;
    lostSectors:boolean[][]=[[],[]];
    readonly noAssault:[boolean,boolean]=[false,false];
    charges:{tick:number;company:number;target:number;fresh:boolean;outcome:'break'|'repulsed'|'melee'}[]=[];
    assaultOrders:{tick:number;battalion:number;company:number;dist:number;sinceFirstFire:number}[]=[];
    cavalryImpacts:{tick:number;company:number;target:number;formation:Formation;speed:number;arc:'front'|'flank'|'rear';vsSquare:boolean;targetMoraleAfter:number;targetRoutedWithin300:boolean}[]=[];
    cavalryChargeEvents:{tick:number;company:number;task:string;target:number}[]=[];
    cavalryTaskCounts:Record<string,number>={};
    artilleryStats={reaims:0,limberTurns:0,slowedReloads:0,silencedGuns:0,shellExplosions:0};
    recentRouts:{tick:number;c:Company;x:number;y:number}[]=[];
    timeline:Sample[]=[];turningPoints:TurningPoint[]=[];
    units: Soldier[] = []; companies: Company[] = []; battalions: Battalion[] = []; generals: General[] = []; news: News[] = [];
    aiLog: AiLogEntry[] = [];
    theaterIntent: [TheaterIntent | null, TheaterIntent | null] = [null, null];
    commandChain: CommandChainState = createCommandChainState();
    commandModel: CommandModel = { ai: 'courier', player: 'instant' };
    commanderOrders: [CommanderOrderState, CommanderOrderState] = [createEmptyCommanderOrders(), createEmptyCommanderOrders()];
    readonly volleyShooters:Soldier[]=[];
    events: BattleEvent[] = []; rounds: Round[] = [];
    alive: [number, number] = [0, 0]; dead: [number, number] = [0, 0]; fled: [number, number] = [0, 0];
    start: [number, number] = [0, 0]; reinforced: [number, number] = [0, 0]; broken: [boolean, boolean] = [false, false];
    winner: Faction | null = null; endTick = -1; ended = false; reason = '';
    sight=new BoardSight();
    readonly marchCohesion=new MarchCohesion();
    marchRoutes!:MarchRoutes;
    ballistics=new Ballistics();
    /** 独立火炮实体与独立 4 人炮组个体仿真。 */
    artillery=new ArtillerySystem();
    /** 炮兵阵地的土胸墙。 */
    earthworks=new Earthworks();
    crowd=new Crowd(); hash = new SpatialHash(); rng = new Rng(1815); director = new Director(); logistics=new CampaignLogistics(); objectives=new CampaignObjectives();
    stationaryFrames=0; flips=0; toggles=0; slotMoves=0;
    get jitter(){
        const seconds=Math.max(1,this.stationaryFrames/30);
        return {flipsPerSec:this.flips/seconds, poseTogglesPerSec:this.toggles/seconds, slotSwapsPerDeath:this.slotMoves/Math.max(1,this.dead[0]+this.dead[1])};
    }
    tick = 0; scale: Scale = 1200; seed = 1815;
    theatre?: TheatreMode = 'land';
    wind?: EnvironmentWind = createDefaultWind();
    weather: Weather = 'clear'; posture: [Posture, Posture] = ['attack', 'defend']; layout!: Layout;
    reinforcement: Reinforcement | null = null; openingOdds = .5;
    constructor(scale: Scale = 1200, seed = 1815, readonly legacySide:Faction|null=null, readonly baselineSide:Faction|null=null) { this.reset(scale, seed); }

    reset(scale: Scale = this.scale, seed = this.seed, scenario:Scenario=freshScenario()) {
        if (!simulationScales.includes(scale)) throw new RangeError('Unsupported army scale');
        this.stations.clear();
        this.commands.clear();
        this.replayConfig = undefined;
        this.scenario=structuredClone(scenario);
        this.controller=[...scenario.controls];
        this.previousControl=[...this.controller];
        this.autoFire = this.autoSquare = true;
        this.configMask = 3;
        this.configChanges = [];
        this.sight=new BoardSight();this.ballistics=new Ballistics();this.artillery.reset();this.earthworks.reset();this.scale = scale; this.seed = seed >>> 0; this.rng.state = this.seed;
        this.stationaryFrames=this.flips=this.toggles=this.slotMoves=0; this.tick = 0; this.winner = null; this.ended = false; this.endTick = -1; this.reason = '';
        this.rearGuard=[null,null];this.lostSectors=[[false,false,false],[false,false,false]];this.charges=[];this.assaultOrders=[];this.cavalryImpacts=[];this.cavalryChargeEvents=[];this.cavalryTaskCounts={};this.artilleryStats={reaims:0,limberTurns:0,slowedReloads:0,silencedGuns:0,shellExplosions:0};this.recentRouts=[];this.timeline=[];this.turningPoints=[];this.units = []; this.companies = []; this.battalions = []; this.news = []; this.aiLog = []; this.commandChain = createCommandChainState(); this.commanderOrders = [createEmptyCommanderOrders(), createEmptyCommanderOrders()]; this.rounds = []; this.events = [];
        this.alive = [0, 0]; this.dead = [0, 0]; this.fled = [0, 0]; this.start = [0, 0]; this.reinforced = [0, 0]; this.broken = [false, false];
        const r = this.rng.next();
        this.weather = r < .55 ? 'clear' : r < .8 ? 'rain' : 'fog';
        this.generals = [0, 1].map(f => {
            const pick = GENERALS[f][this.rng.int(0, 3)];
            return { faction: f as Faction, ...pick, unit: null, company: -1, alive: true, downAt: -1, actingCommander: false, actingUnitId: -1 };
        });
        if (scenario.commanderNames) {
            for (const f of [0, 1] as const) {
                const custom = scenario.commanderNames[f]?.trim();
                if (custom) {
                    this.generals[f].name = custom;
                    this.generals[f].title = '';
                }
            }
        }
        const stance = (t: Trait): Posture => t === 'aggressive' ? 'attack' : t === 'cunning' ? (this.rng.next() < .6 ? 'attack' : 'defend') : 'defend';
        this.posture = [stance(this.generals[0].trait), stance(this.generals[1].trait)];
        if (this.posture[0] === 'defend' && this.posture[1] === 'defend') this.posture[this.rng.int(0, 1)] = 'attack';
        const defender: Faction | -1 = this.posture[0] === 'defend' ? 0 : this.posture[1] === 'defend' ? 1 : -1;
        if (scenario.map === 'campaign' || scenario.map === 'plain') {
            this.layout = createCampaignLayout(this.rng, defender);
            if (scenario.map === 'plain') {
                const l = this.layout;
                l.preset = 'plain';
                l.title = '起伏大平原';
                l.subtitle = '开阔草野 · 纯粹阵型机动对决';
                l.farms = []; l.farm = null; l.farmOwner = -1; l.woods = []; l.roads = []; l.bridges = []; l.river = { points: [], width: 0 };
                l.objectives = l.objectives.filter(o => o.kind === 'ridge').map((o, id) => ({ ...o, id }));
            }
            for (const f of [0, 1]) {
                const l = this.layout, x = (d: number) => f ? l.width - d : d, y = l.height / 2;
                l.roads.push({ width: 110, points: [{ x: x(-900), y: y + 24 }, { x: x(0), y }, { x: x(410), y }, { x: x(780), y: y - 35 }, { x: x(1400), y: y - 150 }, { x: x(2100), y: y - 180 }, { x: x(3200), y: y - 370 }] },
                    { width: 65, points: [{ x: x(410), y }, { x: x(850), y: y + 185 }, { x: x(1400), y: y + 340 }, { x: x(1950), y: y + 365 }] });
            }
        } else {
            this.layout = createPresetLayout(scenario.map, this.rng, defender);
            computeZoneBboxes(this.layout);
            for (const f of [0, 1]) {
                const l = this.layout, x = (d: number) => f ? l.width - d : d;
                const entry = clampToPlayable(x(180), l.height / 2, l, 140);
                const mid = clampToPlayable(x(1400), entry.y - 110, l, 140);
                const end = clampToPlayable(x(2800), entry.y - 220, l, 140);
                if (!isImpassable(x(0), entry.y, l) && !isImpassable(mid.x, mid.y, l) && !isImpassable(end.x, end.y, l)) {
                    l.roads.push({
                        width: 90,
                        points: [{ x: x(-900), y: entry.y }, { x: x(0), y: entry.y }, { x: x(420), y: entry.y }, mid, end]
                    });
                }
            }
        }
        if(scenario.weather!=='random')this.weather=scenario.weather;
        const windRng = new Rng(this.seed ^ 0x77696e64);
        const windAng = windRng.next() * Math.PI * 2;
        const windSpeed = this.weather === 'rain' ? 34 + windRng.next() * 22 : this.weather === 'fog' ? 6 + windRng.next() * 8 : 18 + windRng.next() * 14;
        const windGust = this.weather === 'rain' ? 0.45 + windRng.next() * 0.35 : this.weather === 'fog' ? 0.08 + windRng.next() * 0.12 : 0.2 + windRng.next() * 0.2;
        this.wind = { dirX: Math.cos(windAng), dirY: Math.sin(windAng), speed: windSpeed, gustiness: windGust };
        setLayout(this.layout);this.crowd.reset(this.layout);
        this.marchRoutes=new MarchRoutes(this.layout);
        this.marchCohesion.reset();
        this.hasEldritch=scenario.placements.some(p=>!!getEldritchUnitSpec(p.variant));
        this.eldritchDread=0;
        this.defenseSanity=1;
        if(scenario.mode==='sandbox'||this.hasEldritch)this.deploySandbox(scenario);
        else {
            const share = scenario.sideShare;
            if (share) {
                const frScale = Math.max(120, Math.round(scale * share[0]));
                const gbScale = Math.max(120, scale - frScale);
                this.deploy(0, frScale);
                this.deploy(1, gbScale);
            } else {
                for (const f of [0, 1] as const) this.deploy(f, scale / 2);
            }
        }
        for(const o of scenario.orders)this.stations.set(o.company,{x:o.x*WIDTH,y:o.y*HEIGHT});
        this.reinforcement = null;
        if (!this.hasEldritch && scenario.mode!=='sandbox' && this.rng.next() < .42) {
            const f = this.rng.int(0, 1) as Faction;
            this.reinforcement = { faction: f, tick: this.rng.int(10000, 18000), arrived: false, count: Math.round(scale / 2 * .16),
                name: f ? '普鲁士比洛军' : '格鲁希元帅的右翼军' };
        }
        if(this.hasEldritch)for(const c of this.companies)prepareEldritchCompany(c);
        this.plans=prepareDeployment(this);
        this.crowd.step(this);
        this.director.reset(this);
        if(this.legacySide!==null){
            const next=this.rng.state;
            this.legacy=new LegacyDirector();this.legacy.reset(this);
            this.legacy.cannonadeEnd[this.legacySide]+=this.deployEnd;
            this.legacy.guardAt[this.legacySide]+=this.deployEnd;
            this.rng.state=next;
        }
        if(this.baselineSide!==null){
            const next=this.rng.state;
            this.baseline=new BaselineDirector();this.baseline.reset(this);
            if(this.weather==='fog'){
                this.baseline.cannonadeEnd[this.baselineSide]=Math.min(this.baseline.cannonadeEnd[this.baselineSide],this.deployEnd+300);
            }
            this.rng.state=next;
        }else{
            this.baseline=undefined;
        }
        this.logistics.reset(this);this.objectives.reset();
        this.hash.rebuild([]);
        this.openingOdds = this.odds();

    }
    private company(f: Faction, kind: Kind, name: string, line: number, n: number, x: number, y: number, formation: Formation, order: Order, ranks: number, chosen?:Company['variant']) {
        const trait = this.generals[f].trait, face = f ? -1 : 1;
        const type=unitTypes[kind];
        const ordinal=this.companies.filter(c=>c.faction===f && c.kind===kind).length;
        const variant=chosen===undefined?selectVariant(kind,f,line,ordinal):chosen;
        const pace=variant?deployableVariants[variant].pace:1;
        if(variant && chosen===undefined)name+=' · '+deployableVariants[variant].name[f];
        let base = type.morale + this.rng.int(-7, 7);
        if (trait === 'aggressive') base += 4;
        if (trait === 'steadfast' && type.group!=='mounted') base += 9;
        if (line !== 5 && this.hasVeteranBonuses(f) && this.scenario.veteranBonuses?.moraleBonus) {
            base += this.scenario.veteranBonuses.moraleBonus;
        }
        if (line === 5) base = 100;
        const c: Company = { id: this.companies.length, faction: f, kind, variant, name, members: [], alive: 0, peak: 0,
            x,y,sector:Math.max(0,Math.min(2,Math.floor(y*3/HEIGHT))) as 0|1|2,brigade:Math.floor(this.companies.length/4),corps:f*3+Math.max(0,Math.min(2,Math.floor(y*3/HEIGHT))),ammo:0,fatigue:0,smoke:0,fireMode:'first',firingSince:-1,nextGroup:0,firstVolleyAt:-999,sprintUntil:0,sprintReady:0,assaultStage:'idle',assaultUntil:0,assaultReady:0,freshAtStart:false,cavalryDistances:new Map(),lastHorse:-9999,leftSquare:-9999,formedSquareAt:-9999,chargeOpponent:-1,lastMelee:-9999,contactId:-1,contactAt:-9999,blownUntil:0,relocated:false, limbered:false, deployUntil:0, initialFront:x+face*170, vx:0, vy:0, capacity:n, lastShrink:-90, margin:0, hx: face, hy: 0, gx: x, gy: y, homeX: x, homeY: y, formation, formUntil: 0, files: 1, ranks,
            order, status: 'steady', morale: base, base, target: -1, forced: -1, reloadAt: 0,
            engaged: false, checkedAt: -999, chargeAt: -999, line,
            battalion: -1, battalionSlot: -1, refuseAngle: 0, refuseUntil: 0, recentLosses: [],
            chargePhase: 'idle', cavTask: 'none', cavSpeed: 0, impactSpeed: 0,
            chargeCount: 0, restUntil: 0, rallyStartAt: 0,
            pursueStartX: 0, pursueStartY: 0, pursueStartTick: 0,
            threatenUntil: 0, threatenTarget: -1, flankWaypoint: null,
            losses:0,volleys:0,routs:0,charges:0,captures:0,rallies:0,wooded:false, kills: 0, underFire: 0, speed: type.speed * pace * (line === 5 ? .8 : 1), colors: 0, rallied: 0, entering: false,
            bayonet: 'unfixed', bayonetUntil: 0, bayonetSafeSince: -1, hitLog: [], officerDeadAt: -1, lastOrderTick: 0,
            closeVolleyAt: -9999, artilleryDuckUntil: 0, artilleryThreatAt: -9999, terrainSeekAt: -9999, ammoMode: 'auto' };
        this.companies.push(c);
        for (let i = 0; i < n; i++) this.soldier(c, kind);
        return c;
    }
    private soldier(c: Company, kind: Kind) {
        const u: Soldier = { body:footprints[unitTypes[kind].frame], id: this.units.length, faction: c.faction, kind, company: c.id, slot: c.members.length, x: c.x, y: c.y, vx: 0, vy: 0,
            ammo:isLineTroop({kind})||isGuard({kind})?40:isArtillery({kind})?60:0,shotsFired:0,loadedAt:0,shotTarget:-1,kneelUntil:0,hp: unitTypes[kind].hp, face: c.hx, moving: false, pose: 'stand', hitAt: -999, firedAt: -999, fireAt: -1,
            stride: this.rng.int(0, 15), speed: unitTypes[kind].speed * (c.variant && c.kind===kind?deployableVariants[c.variant].pace:1) * (.97 + this.rng.next() * .06), cooldown: this.rng.int(0, 90), foe: -1,
            aimTarget:-1, aimX:0, aimY:0, rangeError:0, shotsOnTarget:0,
            aim: Math.atan2(c.hy, c.hx), crew: isArtillery({kind}) ? DEFAULT_CREW_PER_GUN : 0, reaimUntil: 0, reaimTargetAim: Math.atan2(c.hy, c.hx), reaimKind: 'none', captured: false,
            px:c.x, py:c.y, turnFrames:0, marchUntil:0, staff:c.line===5, officer:c.members.length===0 && c.line!==5, diedAt:-999, escaped:false, general: false, jx: this.rng.next() * 4 - 2, jy: this.rng.next() * 4 - 2 };
        if (isStandard(u)) c.colors++;
        c.ammo+=u.ammo;c.members.push(u); c.alive++; c.peak++;
        this.units.push(u); this.alive[c.faction]++;
        if (isArtillery(u)) this.artillery.registerGun(this, u, c, DEFAULT_CREW_PER_GUN);
        return u;
    }
    private createBat(f:Faction, kind: Kind, name: string, lineNo: number, comps: Company[], bx: number, by: number, order: Order): Battalion {
        const face=f?-1:1;
        const bid = this.battalions.length;
        const sec = Math.max(0, Math.min(2, Math.floor(by * 3 / HEIGHT))) as 0 | 1 | 2;
        const b: Battalion = {
            id: bid, faction: f, kind, name, sector: sec, line: lineNo,
            companies: comps.map(c => c.id), skirmishers: [],
            x: bx, y: by, hx: face, hy: 0, gx: bx, gy: by, homeX: bx, homeY: by,
            order, fireMode: f === 1 ? 'platoon' : 'rank',
            target: -1, targetCompany: -1,
            fireSeq: 0, nextFireAt: 0, firingSince: -1, firstVolleyCount: 0,
            stoppedAt: -1, aligned: false, closing: false,
            smoke: 0, initialAmmo: comps.reduce((s, c) => s + c.ammo, 0),
            refusedLeft: false, refusedRight: false, firstChargeAt: -1,
            lastOrderTick: 0, terrainSeekAt: -9999
        };
        this.battalions.push(b);
        comps.forEach((c, idx) => {
            c.battalion = bid; c.battalionSlot = idx; c.line = lineNo; c.order = order; c.sector = sec;
        });
        return b;
    }

    private deploySandbox(s:Scenario){
        const hasImpassable = this.layout.zones.some(z => z.impassable);
        for(const [index,p] of s.placements.entries()){
            const {kind,faction:f,variant}=p, spec=unitTypes[kind];
            const battalion=(spec.group==='line'||spec.group==='guard')&&!variant;
            const companies:Company[]=[];
            let x=Math.min(WIDTH-180,Math.max(180,p.x*WIDTH));
            let y=Math.min(HEIGHT-450,Math.max(450,p.y*HEIGHT));
            if(hasImpassable){
                const safe=clampToPlayable(x,y,this.layout,120);
                x=safe.x;y=safe.y;
            }
            const angle=p.facing??(f?Math.PI:0);
            const label=(variant?deployableVariants[variant].name[f]:names[kind])+' '+(index+1);
            const formation=spec.group==='mounted'?'line':spec.group==='artillery'?'battery':variant?'skirmish':'line';
            const line=spec.group==='mounted'?3:spec.group==='artillery'?4:0;
            const ranks=spec.group==='mounted'?2:spec.group==='artillery'?1:(f?2:3);
            // 真单营统一刚体架构：战列步兵营(128人) / 近卫步兵营(120人) 直接构建 1 个完整大主力连，绝不裂成 4 个 32 人小积木
            const cap=getEldritchUnitSpec(variant)?.capacity??(battalion?spec.capacity*4:spec.capacity);
            const c=this.company(f,kind,label,line,cap,x,y,formation,'hold',ranks,variant);
            c.hx=Math.cos(angle);c.hy=Math.sin(angle);
            if(p.width!==undefined){
                c.frontage=p.width;
                c.ranks=Math.max(2,Math.min(4,Math.round(c.capacity/(1+p.width/13))));
            }
            formUp(c);
            companies.push(c);
            this.start[f]+=c.alive;
            if(battalion){
                c.x=c.homeX=c.gx=x;c.y=c.homeY=c.gy=y;
                formUp(c);
                this.stations.set(c.id,{x,y,facing:p.facing,width:p.width});
                const bat=this.createBat(f,kind,label,0,companies,x,y,'hold');
                bat.hx=Math.cos(angle);bat.hy=Math.sin(angle);
            }else{
                this.stations.set(c.id,{x,y,facing:p.facing,width:p.width});
            }
        }
    }
    private deploy(f: Faction, total: number) {
        const g = this.generals[f], trait = g.trait, face = f ? -1 : 1, defending = this.layout.ridgeOwner === f;
        const r = () => this.rng.next();
        // F1：每方火炮数 = 每千人 4～6 门（按该方兵力四舍五入，至少 2 门；2400 人局每方 5～6 门）
        const gunsPerK = 4.2 + r() * 1.2 + (trait === 'cautious' ? 0.35 : 0);
        const guns = Math.max(2, Math.round((total / 1000) * Math.min(5.9, gunsPerK)));
        const cav = Math.round(total * (.12 + r() * .08 + (trait === 'aggressive' ? .03 : 0)));
        const guard = Math.round(total * (.09 + r() * .08));
        const banner = Math.round(total * .035), staff = 3;
        const line = total - guns - cav - guard - banner - staff;
        const frontX = (y: number) => defending ? ridgeLine(y) + face * 170 : CX - face * LINE_GAP;
        const ranks = f ? 2 : 3;
        let num = this.rng.int(3, 18);
        const nextNum = () => (num += this.rng.int(1, 4));
        const lineName = () => f ? `第${nextNum()}步兵团` : `第${nextNum()}战列步兵团`;
        const split = (count: number, size: number) => { const k = Math.max(1, Math.round(count / size)); return Array.from({ length: k }, (_, i) => Math.floor(count * (i + 1) / k) - Math.floor(count * i / k)); };
        const splitExact = (count: number, k: number) => Array.from({ length: k }, (_, i) => Math.floor(count * (i + 1) / k) - Math.floor(count * i / k));
        const infantry: Company[] = [];
        const band = HEIGHT * .78;

        // 1. 独立散兵连（轻步兵 / 第95来复枪连）：独立前置游击，不拆裂战列主力营
        let remainLine = line;
        const skirmishCompanies: Company[] = [];
        const skirmTargetCount = remainLine >= 160 ? Math.max(1, Math.min(4, Math.round(remainLine / 320))) : 0;
        const skirmSize = skirmTargetCount > 0 ? Math.min(32, Math.floor((remainLine - 96) / skirmTargetCount)) : 0;
        if (skirmTargetCount > 0 && skirmSize >= 16) {
            for (let i = 0; i < skirmTargetCount; i++) {
                const sv: Company['variant'] = (f === 1 && i === 0) ? 'rifles' : 'voltigeur';
                const sc = this.company(f, 'line_infantry', `${lineName()} · ${deployableVariants[sv].name[f]}`, 0, skirmSize, frontX(CY), CY, 'skirmish', 'hold', ranks, sv);
                skirmishCompanies.push(sc);
                remainLine -= skirmSize;
            }
        }
        // 2. 据点守军：从剩余步兵中抽一个 32 人独立守军连
        const farm = this.layout.farm;
        if (farm && this.layout.farmOwner === f && remainLine >= 160) {
            const gSize = 32;
            const garrison = this.company(f, 'line_infantry', `${lineName()}（农庄守军）`, 6, gSize, farm.x, farm.y, 'line', 'hold', ranks, null);
            garrison.homeX = farm.x; garrison.homeY = farm.y;
            garrison.base += 8; garrison.morale += 8;
            remainLine -= gSize;
        }
        // 3. 真单营统一战列步兵营：每营 1 个完整大主力连（约 96～132 人/营），彻底杜绝裂成 3～4 块小积木！
        const lineBatCount = Math.max(1, Math.round(remainLine / 114));
        const lineBatSizes = splitExact(remainLine, lineBatCount);
        const firstBatN = Math.max(1, Math.ceil(lineBatCount * 0.65));
        const secondBatN = lineBatCount - firstBatN;
        const lineBattalions: Battalion[] = [];
        lineBatSizes.forEach((n, bi) => {
            const first = bi < firstBatN, k = first ? bi : bi - firstBatN, m = first ? firstBatN : secondBatN;
            const y = CY + (k - (m - 1) / 2) * (band / Math.max(1, m));
            const x = frontX(y) - face * (first ? 0 : 500);
            const batTitle = f ? `第${bi + 1}步兵营` : `第${bi + 1}战列步兵营`;
            const c = this.company(f, 'line_infantry', batTitle, first ? 0 : 1, n, x, y, 'line', 'hold', ranks, null);
            infantry.push(c);
            const b = this.createBat(f, 'line_infantry', batTitle, first ? 0 : 1, [c], x, y, 'hold');
            lineBattalions.push(b);
        });
        // 独立散兵连摆放在战线前方
        skirmishCompanies.forEach((sc, i) => {
            const sy = CY + (i - (skirmishCompanies.length - 1) * 0.5) * (band / Math.max(1, skirmishCompanies.length));
            sc.battalion = -1;
            sc.battalionSlot = -1;
            sc.line = 0;
            sc.formation = 'skirmish';
            sc.x = sc.homeX = sc.gx = frontX(sy) + face * 180;
            sc.y = sc.homeY = sc.gy = sy;
            sc.sector = Math.max(0, Math.min(2, Math.floor(sy * 3 / HEIGHT))) as 0 | 1 | 2;
        });
        // 4. 真单营统一近卫预备营：每营 1 个完整近卫大主力连（约 90～128 人/营）
        const guardBatCount = Math.max(1, Math.round(guard / 110));
        const guardBatSizes = splitExact(guard, guardBatCount);
        guardBatSizes.forEach((n, bi) => {
            const y = CY + (bi - (guardBatCount - 1) / 2) * 900;
            const x = frontX(y) - face * 720;
            const guardTitle = f ? `第${bi + 1}近卫步兵营` : `老近卫军第${bi + 1}掷弹兵营`;
            const c = this.company(f, 'guard_grenadier', guardTitle, 2, n, x, y, 'line', 'reserve', ranks, null);
            infantry.push(c);
            this.createBat(f, 'guard_grenadier', guardTitle, 2, [c], x, y, 'reserve');
        });
        // 骑兵按总兵力整编为合适规模的中队（24~48 骑/队），避免高规模裂成 19 张小牌；番号与兵种变体严格匹配
        let cavNum = this.rng.int(1, 9);
        const cavSquadronCap = total >= 1800 ? 48 : total >= 1000 ? 36 : Math.max(24, unitTypes.cuirassier.capacity);
        split(cav, cavSquadronCap).forEach((n, i) => {
            const wing = i % 2 ? 1 : -1, row = Math.floor(i / 2);
            const y = CY + wing * (band / 2 + 160 + (row % 2) * 120);
            const x = frontX(CY) - face * (560 + row * 140);
            const cavVariant = selectVariant('cuirassier', f, 3, i);
            const regNo = (cavNum += this.rng.int(1, f ? 4 : 3));
            const cavTitle = cavVariant === 'hussar'
                ? (f ? `第${regNo}轻骑兵中队` : `第${regNo}骠骑兵中队`)
                : cavVariant === 'lancer'
                    ? (f ? `第${regNo}枪骑兵中队` : `第${regNo}波兰枪骑兵中队`)
                    : (f ? `第${regNo}皇家龙骑兵中队` : `第${regNo}帝国胸甲骑兵中队`);
            this.company(f, 'cuirassier', cavTitle, 3, n, x, y, 'line', 'hold', 2, cavVariant);
        });
        // 炮兵部署在阵前或山脊顶（F2：每连 4～6 门炮）
        const letters = 'ABCDEFGHIJKLMN';
        const batCount = guns <= 6 ? 1 : Math.max(1, Math.round(guns / 5));
        const gunSplits = Array.from({ length: batCount }, (_, i) => Math.floor(guns * (i + 1) / batCount) - Math.floor(guns * i / batCount));
        gunSplits.forEach((n, i, all) => {
            const y = CY + (i - (all.length - 1) / 2) * Math.min(520, band / all.length);
            const x = frontX(y) - face * 170;
            this.company(f, 'field_cannon', f ? `皇家炮兵${letters[i]}连` : `第${i + 1}近卫炮兵连`, 4, n, x, y, 'battery', 'hold', 1);
        });
        // 旗手与鼓手编入步兵连
        for (let i = 0; i < banner; i++) this.soldier(infantry[i % infantry.length], 'bannerman');
        // 总司令与两名副官
        const hq = this.company(f, 'cuirassier', `${g.title}${g.name}的参谋部`, 5, staff, frontX(CY) - face * 1250, CY, 'staff', 'hold', 1);
        hq.members[0].general = true; g.unit = hq.members[0]; g.company = hq.id; g.alive = true;
        for (const c of this.companies) if (c.faction === f) {
            // 旗手排在连队最后，不占火力位置。
            c.members.sort((a, b) => Number(isStandard(a)) - Number(isStandard(b)));
            formUp(c);
            if (isArtillery(c)) for (const g of c.members) this.artillery.snapCrewToGun(g, c);
        }
        const hasImpassable = this.layout.zones.some(z => z.impassable);
        for (const b of this.battalions) if (b.faction === f) {
            b.initialAmmo = b.companies.reduce((s, id) => s + (this.companies[id]?.ammo ?? 0), 0);
            if (hasImpassable) {
                const safe = clampToPlayable(b.x, b.y, this.layout, 120);
                b.x = b.homeX = b.gx = safe.x;
                b.y = b.homeY = b.gy = safe.y;
            }
            alignBattalionCompanies(this, b, true);
            for (const id of [...b.companies, ...b.skirmishers]) {
                const c = this.companies[id];
                if (hasImpassable) {
                    const safe = clampToPlayable(c.x, c.y, this.layout, 120);
                    c.x = c.homeX = c.gx = safe.x;
                    c.y = c.homeY = c.gy = safe.y;
                }
                formUp(c);
            }
        }
        if (hasImpassable) {
            for (const c of this.companies) if (c.faction === f) {
                const safe = clampToPlayable(c.x, c.y, this.layout, 120);
                if (safe.x !== c.x || safe.y !== c.y) {
                    c.x = c.homeX = c.gx = safe.x;
                    c.y = c.homeY = c.gy = safe.y;
                    formUp(c);
                }
            }
        }
        this.start[f] = total;
    }
    private arrive(r: Reinforcement) {
        r.arrived = true;
        const f = r.faction, face = f ? -1 : 1, top = this.rng.next() < .5, ranks = f ? 2 : 3;
        const y0 = top ? 90 : HEIGHT - 90, ys = top ? 1 : -1;
        const cav = r.count > 80 ? 22 : 0, guns = Math.round((r.count / 1000) * 5), inf = r.count - cav - guns;
        const batN = Math.max(1, Math.round(inf / 114));
        const born: Company[] = [];
        const hasImpassable = this.layout.zones.some(z => z.impassable);
        for (let bi = 0; bi < batN; bi++) {
            const n = Math.floor(inf * (bi + 1) / batN) - Math.floor(inf * bi / batN);
            if (n <= 0) continue;
            let bx = CX - face * (360 + bi * 320), by = y0 + ys * (60 + (bi % 2) * 60);
            if (hasImpassable) {
                const safe = clampToPlayable(bx, by, this.layout, 120);
                bx = safe.x; by = safe.y;
            }
            const name = f ? `普鲁士第${bi + 1}援军营` : `格鲁希军第${bi + 1}援军营`;
            const c = this.company(f, 'line_infantry', name, 7, n, bx, by, 'line', 'advance', ranks, null);
            born.push(c);
            const b = this.createBat(f, 'line_infantry', name, 7, [c], bx, by, 'advance');
            b.lastOrderTick = this.tick;
            alignBattalionCompanies(this, b, true);
        }
        if (cav) born.push(this.company(f, 'cuirassier', f ? '普鲁士枪骑兵团' : '格鲁希军龙骑兵团', 3, cav, CX - face * (250 + batN * 260), y0, 'line', 'hold', 2));
        if (guns) born.push(this.company(f, 'field_cannon', f ? '普鲁士炮兵连' : '格鲁希军炮兵连', 4, guns, CX - face * 650, y0 + ys * 80, 'battery', 'hold', 1));
        for (const c of born) {
            if (hasImpassable) {
                const safe = clampToPlayable(c.x, c.y, this.layout, 120);
                c.x = c.homeX = c.gx = safe.x;
                c.y = c.homeY = c.gy = safe.y;
            }
            c.hx = 0; c.hy = ys; formUp(c); c.hx = face; c.hy = 0;
            for (const u of c.members) if (isArtillery(u)) { u.aim = Math.atan2(c.hy, c.hx); u.reaimTargetAim = u.aim; this.artillery.snapCrewToGun(u, c); }
            this.reinforced[f] += c.alive;
        }
        this.logistics.sync(this);
        this.say(f ? `${r.name}从侧翼杀到！布吕歇尔兑现了诺言` : `${r.name}终于赶到战场！`, f, CX - face * 400, y0, 3);
        for (const c of this.companies) if (c.status !== 'gone') {
            if (c.faction === f) c.morale = Math.min(c.base, c.morale + 10); else shake(c, 7);
        }
    }

    profile: Record<string, number> | null = null;

    isCommanderOrderActive(faction: Faction, orderId: CommanderOrderId): boolean {
        return this.commanderOrders[faction][orderId].activeUntil > this.tick;
    }

    hasVeteranBonuses(faction: Faction): boolean {
        if (!this.scenario.veteranBonuses) return false;
        const c = this.scenario.controls;
        if (c[faction] === 'player') return true;
        return c[0] !== 'player' && c[1] !== 'player' && faction === 0;
    }

    getVeteranReloadMult(faction: Faction): number {
        if (!this.hasVeteranBonuses(faction)) return 1;
        const m = this.scenario.veteranBonuses?.reloadMult;
        if (typeof m !== 'number' || !Number.isFinite(m) || m <= 0) return 1;
        return Math.max(0.5, Math.min(1.5, m));
    }

    getVeteranMeleeMult(faction: Faction): number {
        if (!this.hasVeteranBonuses(faction)) return 1;
        const b = this.scenario.veteranBonuses?.meleeBonus;
        if (typeof b !== 'number' || !Number.isFinite(b) || b === 0) return 1;
        return b > 2 ? 1 + b / 100 : 1 + b;
    }

    issueCommanderOrder(faction: Faction, orderId: CommanderOrderId): { ok: boolean; reason?: string; x?: number; y?: number } {
        if (this.ended || this.winner !== null) return { ok: false, reason: '战斗已结束' };
        if (this.broken[faction]) return { ok: false, reason: '全军已开始撤退，无法发动敕令' };
        const spec = COMMANDER_ORDER_SPEC[orderId];
        if (!spec) return { ok: false, reason: '未知统帅敕令' };
        const slot = this.commanderOrders[faction][orderId];
        if (this.tick < slot.cooldownUntil) {
            const remainSec = Math.max(1, Math.ceil((slot.cooldownUntil - this.tick) / 30));
            return { ok: false, reason: `${spec.label} 冷却中（剩余 ${remainSec} 秒）` };
        }

        const g = this.generals[faction];
        let ax = CX, ay = CY;
        let anchorUnit: Soldier | null = null;
        if (g?.alive && g.unit && g.unit.hp > 0) {
            ax = g.unit.x; ay = g.unit.y; anchorUnit = g.unit;
        } else {
            const hqComp = g && g.company >= 0 ? this.companies[g.company] : undefined;
            if (hqComp && hqComp.alive > 0 && hqComp.status !== 'gone') {
                ax = hqComp.x; ay = hqComp.y;
                anchorUnit = hqComp.members.find(u => u.hp > 0) ?? null;
            } else {
                let sx = 0, sy = 0, sw = 0;
                for (const c of this.companies) {
                    if (c.faction === faction && c.alive > 0 && c.status !== 'gone') {
                        sx += c.x * c.alive; sy += c.y * c.alive; sw += c.alive;
                        if (!anchorUnit) anchorUnit = c.members.find(u => u.hp > 0) ?? null;
                    }
                }
                if (sw > 0) { ax = sx / sw; ay = sy / sw; }
            }
        }

        slot.cooldownUntil = this.tick + spec.cooldownTicks;
        slot.activeUntil = this.tick + spec.durationTicks;

        const commanderLabel = g ? `${g.title}${g.name}` : this.armyName(faction);

        if (orderId === 'rally_cry') {
            let ralliedCount = 0;
            let affectedCount = 0;
            const RADIUS = 950;
            for (const c of this.companies) {
                if (c.faction !== faction || c.alive <= 0 || c.status === 'gone') continue;
                if (Math.hypot(c.x - ax, c.y - ay) > RADIUS) continue;
                affectedCount++;
                const wasRout = c.status === 'rout';
                const wasShaken = c.status === 'shaken';
                c.morale = Math.min(c.base, c.morale + 28);
                if (c.morale < 45) c.morale = Math.min(c.base, 45);
                c.steadfastTicks = Math.max(c.steadfastTicks ?? 0, spec.durationTicks);
                if (wasRout) {
                    ralliedCount++;
                    c.status = 'steady';
                    c.rallies++;
                    c.order = isMounted(c) ? 'rally' : 'hold';
                    let mx = 0, my = 0, cnt = 0;
                    for (const u of c.members) if (u.hp > 0) { mx += u.x; my += u.y; cnt++; }
                    if (cnt > 0) {
                        c.x = c.homeX = c.gx = mx / cnt;
                        c.y = c.homeY = c.gy = my / cnt;
                    }
                    c.hx = faction ? -1 : 1; c.hy = 0;
                    if (isMounted(c)) { c.chargePhase = 'idle'; c.cavTask = 'none'; }
                    if (c.formation !== 'square') setFormation(this, c, 'line');
                } else if (wasShaken) {
                    ralliedCount++;
                    c.status = 'steady';
                }
                if (this.hasEldritch && c.maxSanity !== undefined && c.sanity !== undefined && c.sanityProfile?.sanityLinkedToMorale !== false) {
                    c.sanity = Math.min(c.maxSanity, c.sanity + 25);
                    for (const u of c.members) {
                        if (u.hp > 0 && u.sanity !== undefined) {
                            u.sanity = Math.min(u.maxSanity ?? c.maxSanity, u.sanity + 25);
                        }
                    }
                }
            }
            if (anchorUnit) emit(this, 'drum', anchorUnit, 0, 0, false, ax, ay);
            const extraSan = this.hasEldritch ? '，同时驱散了深渊低语、恢复理智' : '';
            const rallyNote = ralliedCount > 0 ? `，${ralliedCount} 支动摇/溃逃部队重新入列` : `，${affectedCount} 支友军士气大振`;
            this.say(`${commanderLabel}高举帝国鹰旗重整军心${rallyNote}${extraSan}！`, faction, ax, ay, 3);
        } else if (orderId === 'grand_charge') {
            if (anchorUnit) emit(this, 'drum', anchorUnit, 0, 0, false, ax, ay);
            this.say(`${commanderLabel}下令敲响全军总攻鼓点！步骑全线提速，刺刀与马刀寒光闪耀！`, faction, ax, ay, 3);
        } else if (orderId === 'grand_battery') {
            for (const c of this.companies) {
                if (c.faction !== faction || !isArtillery(c) || c.alive <= 0 || c.status === 'gone') continue;
                for (const gun of c.members) {
                    if (gun.hp > 0 && gun.cooldown > 0) {
                        gun.cooldown = Math.round(gun.cooldown * 0.65);
                    }
                }
            }
            if (anchorUnit) emit(this, 'drum', anchorUnit, 0, 0, false, ax, ay);
            this.say(`${commanderLabel}发动大炮兵集群集中轰击！炮兵装填提速 35%，弹道更加精准！`, faction, ax, ay, 3);
        }

        return { ok: true, x: ax, y: ay };
    }

    skipDeployment(){
        if(!this.companies.some(c=>c.entering)&&this.tick>=this.deployEnd)return;
        finishAllDeployments(this);
        if(!this.earthworks.dug){this.earthworks.dug=true;this.earthworks.dig(this);}
    }

    step() {
        this.events.length = 0;
        if (this.ended) return;
        const profile=this.profile;
        let phaseStart=profile ? performance.now() : 0;
        if(activeLayout!==this.layout)setLayout(this.layout);
        this.tick++;
        this.beginCommandTick();
        if(!this.scenario.historicalEntry && this.tick>this.deployEnd){
            for(const c of this.companies)if(c.entering)c.entering=false;
        }
        const deploying = this.tick <= this.deployEnd;
        const wasEntering = deploying ? this.companies.map(c => !!c.entering) : null;
        if (deploying && this.companies.some(c => c.entering)) {
            marchDeployment(this);
        } else if (!deploying) {
            for (const c of this.companies) if (c.entering) c.entering = false;
        }
        if (this.tick < this.deployEnd && !this.companies.some(c => c.entering)) {
            this.deployEnd = this.tick;
        }
        const skipAfterEntry = (c: Company) => !!c.entering || (wasEntering !== null && wasEntering[c.id] && this.tick <= this.deployEnd);
        this.hash.rebuild(this.units);
        if(!this.earthworks.dug){
            if(this.tick>this.deployEnd){
                this.earthworks.dug=true;this.earthworks.dig(this);
            }else{
                for(const c of this.companies)if(isArtillery(c)&&!c.entering&&!c.limbered)this.earthworks.dig(this,c.id);
            }
        }
        const rf = this.reinforcement;
        if (rf && !rf.arrived && this.tick >= rf.tick && this.winner === null && !this.broken[rf.faction]) this.arrive(rf);
        this.logistics.step(this);
        stepCommandChain(this);
        if(profile)phaseStart=recordPhase(profile,'hash+logistics',phaseStart);
        if ((this.tick===this.deployEnd+1 || (this.tick>this.deployEnd && this.tick % 30 === 1)) && this.winner === null){
            this.sight.scan(this);
            this.director.update(this);
            if(this.legacy && this.legacySide!==null && this.controller[this.legacySide]==='ai' && !this.broken[this.legacySide])this.legacy.army(this,this.legacySide);
            if(this.baseline && this.baselineSide!==null && this.controller[this.baselineSide]==='ai' && !this.broken[this.baselineSide])this.baseline.updateSide(this,this.baselineSide);
        }else if(this.tick<=this.deployEnd && this.tick%30===1 && this.winner===null){
            this.sight.scan(this);
        }
        if (this.tick > this.deployEnd && this.winner === null) {
            for (const f of [0, 1] as const) {
                if (this.controller[f] === 'ai' && this.legacySide !== f && this.baselineSide !== f) updateGeneralAI(this, f);
            }
        }
        if(profile)phaseStart=recordPhase(profile,'director',phaseStart);
        updateBattalions(this);
        for (let i = this.tick % 6; i < this.companies.length; i += 6){
            const c=this.companies[i];
            if(!skipAfterEntry(c) && this.controller[c.faction]!=='none')updateCompany(this, c);
        }
        const urgentStart = profile ? performance.now() : 0;
        tickUrgentCloseVolley(this);
        if (profile) profile.reflex = (profile.reflex ?? 0) + (performance.now() - urgentStart);
        const grandCharge0 = this.isCommanderOrderActive(0, 'grand_charge');
        const grandCharge1 = this.isCommanderOrderActive(1, 'grand_charge');
        for(const c of this.companies) {
            if (c.steadfastTicks && c.steadfastTicks > 0) {
                c.steadfastTicks--;
                if (c.status !== 'gone' && c.status !== 'rout' && c.morale < 42) {
                    c.morale = Math.min(c.base, 42);
                }
            }
            if(!skipAfterEntry(c) && c.status!=='gone' && c.status!=='rout'){
                const spMult = (!isArtillery(c) && c.line !== 5 && (c.faction === 0 ? grandCharge0 : grandCharge1)) ? 1.2 : 1;
                c.x+=c.vx*spMult/30;c.y+=c.vy*spMult/30;
            }
        }
        if(profile)phaseStart=recordPhase(profile,'companies',phaseStart);
        if(this.hasEldritch)stepEldritchSystems(this);
        resolveRounds(this);
        if(profile)phaseStart=recordPhase(profile,'rounds',phaseStart);
        prepareAdvanceTick(this);
        const n = this.units.length, start = this.tick % 2 * (n >> 1);
        const checkSkip = wasEntering !== null;
        const ctrl0 = this.controller[0] !== 'none', ctrl1 = this.controller[1] !== 'none';
        for (let i = 0; i < n; i++) {
            const u = this.units[(i + start) % n];
            const c = this.companies[u.company];
            if (checkSkip && skipAfterEntry(c)) continue;
            u.px = u.x; u.py = u.y;
            if (u.hp <= 0) {
                if (!u.escaped && ((u.air ?? 0) > 0.005 || (u.airVz ?? 0) > 0)) {
                    const kvx = u.knockVx ?? 0, kvy = u.knockVy ?? 0;
                    u.x = Math.max(8, Math.min(WIDTH - 8, u.x + kvx / 30));
                    u.y = Math.max(8, Math.min(HEIGHT - 8, u.y + kvy / 30));
                    u.vx = kvx; u.vy = kvy;
                    u.knockVx = kvx * 0.92;
                    u.knockVy = kvy * 0.92;
                    const nextAir = (u.air ?? 0) + (u.airVz ?? 0);
                    const nextVz = (u.airVz ?? 0) - 0.030;
                    if (nextAir <= 0) {
                        const bounces = u.knockBounce ?? 0;
                        const impactVz = Math.abs(nextVz);
                        if (bounces < 1 && impactVz > 0.09) {
                            u.air = 0.01;
                            u.airVz = impactVz * 0.36;
                            u.knockBounce = bounces + 1;
                            u.knockVx = (u.knockVx ?? 0) * 0.65;
                            u.knockVy = (u.knockVy ?? 0) * 0.65;
                            if (u.knockSpin !== undefined) u.knockSpin *= 0.55;
                            emit(this, 'dust', u, kvx, kvy, false);
                        } else {
                            u.air = 0;
                            u.airVz = 0;
                            u.knockVx = 0;
                            u.knockVy = 0;
                            u.knockSpin = 0;
                            u.vx = 0;
                            u.vy = 0;
                            emit(this, 'dust', u, 0, 0, false);
                        }
                    } else {
                        u.air = nextAir;
                        u.airVz = nextVz;
                    }
                }
                continue;
            }
            const face = u.face, pose = u.pose;
            if (u.faction === 0 ? ctrl0 : ctrl1) {
                advance(this, u);
                if (u.moving && !isArtillery(u) && c.line !== 5 && c.status !== 'rout' && (u.faction === 0 ? grandCharge0 : grandCharge1)) {
                    const nx = Math.max(8, Math.min(WIDTH - 8, u.x + (u.vx * 0.2) / 30));
                    const ny = Math.max(8, Math.min(HEIGHT - 8, u.y + (u.vy * 0.2) / 30));
                    if (!isImpassable(nx, ny, this.layout)) { u.x = nx; u.y = ny; }
                }
            }
            if (!c.engaged && c.status !== 'rout' && c.formUntil <= this.tick && c.vx === 0 && c.vy === 0) {
                this.stationaryFrames++;
                if (face !== u.face) this.flips++;
                if ((pose === 'march' && u.pose === 'stand') || (pose === 'stand' && u.pose === 'march')) this.toggles++;
            }
        }
        if(profile)phaseStart=recordPhase(profile,'soldiers',phaseStart);
        this.crowd.step(this);
        this.artillery.step(this);
        if(profile)phaseStart=recordPhase(profile,'crowd',phaseStart);
        if (this.tick % 15 === 0 && this.winner === null) this.checkVictory();
        if (this.tick % 12 === 0 && this.cavalryImpacts.length) {
            for (const imp of this.cavalryImpacts) {
                if (imp.targetRoutedWithin300 || this.tick - imp.tick > 300) continue;
                const tc = this.companies[imp.target];
                if (tc && (tc.status === 'rout' || tc.status === 'gone')) imp.targetRoutedWithin300 = true;
            }
        }
        if(this.tick%30===0){
            if(this.winner===null)this.objectives.update(this);
            this.sampleTimeline();
        }
        if (this.winner !== null && this.tick - this.endTick >= PURSUIT) {
            this.ended = true; this.summarize(); this.rounds.length = 0;
            for (const u of this.units) if (u.hp > 0) { u.moving = false; u.vx = u.vy = 0; u.pose = 'stand'; }
        }
        if(profile)recordPhase(profile,'director',phaseStart);
    }
    private sampleTimeline(){this.timeline.push({tick:this.tick,odds:this.odds(),eff:[this.effective(0),this.effective(1)],morale:[this.armyMorale(0),this.armyMorale(1)]});}
    private summarize(){
        const samples=[{tick:0,odds:this.openingOdds},...this.timeline.filter(p=>p.tick<this.endTick),{tick:this.endTick,odds:this.winner===0?1:0}];
        let cross=-1, fastest=0, swing=0, left=0;
        const windows:number[]=[], sign=this.winner===0?1:-1;
        for(let i=0;i<samples.length;i++){
            while(left+1<i && samples[left+1].tick<=samples[i].tick-900)left++;
            windows.push(left);
            const change=(j:number)=>samples[j].odds-samples[windows[j]].odds;
            if(sign*change(i)>sign*change(fastest))fastest=i;
            if(Math.abs(change(i))>Math.abs(change(swing)))swing=i;
            if(i && sign*(samples[i-1].odds-.5)<0 && sign*(samples[i].odds-.5)>=0)cross=i;
        }
        const point=(kind:TurningPoint['kind'],i:number,start:number):TurningPoint=>{
            const {tick,odds:to}=samples[i],from=samples[start].odds;
            const seenTexts = new Set<string>();
            const causes: News[] = [];
            for (const n of this.news
                .filter(n=>n.weight>=2 && Math.abs(n.tick-tick)<=450)
                .sort((a,b)=>b.weight-a.weight || Math.abs(a.tick-tick)-Math.abs(b.tick-tick))) {
                if (seenTexts.has(n.text)) continue;
                seenTexts.add(n.text);
                causes.push(n);
                if (causes.length >= 3) break;
            }
            return {kind,tick,delta:to-from,from,to,causes};
        };
        const rawPoints: TurningPoint[] = [
            point('decisive',cross<0?fastest:cross,cross<0?windows[fastest]:cross-1),
            point('swing',swing,windows[swing]),
        ];
        const filtered = rawPoints.filter(p => Math.abs(p.to - p.from) >= 0.06 || p.causes.length > 0);
        this.turningPoints = filtered.length > 0
            ? filtered
            : [rawPoints.reduce((best, p) => (Math.abs(p.to - p.from) > Math.abs(best.to - best.from) ? p : best), rawPoints[0])];
    }
    armyName(f:Faction) {
        return this.hasEldritch && this.scenario.mode==='command' ? (f?'星渊旧日入侵':'1815 人类联军') : ARMY[f];
    }
    private checkVictory() {
        if (this.hasEldritch && !this.scenario.free) {
            for (const f of [0, 1] as const) if (!this.effective(f)) {
                this.breakArmy(f, '最后一支阵前部队已覆灭或溃逃'); return;
            }
        }
        // 铁血决战投降准则：彻底废除“单战区掉 50% 就赶跑全战区 + 丢两战区立刻投降”的脆皮机制
        for (const f of [0, 1] as const) {
            const combatCos = this.companies.filter(c => c.faction === f && c.line !== 5);
            const peakTotal = combatCos.reduce((n, c) => n + c.peak, 0);
            if (peakTotal <= 0) continue;
            const effTotal = this.effective(f);
            const moraleTotal = this.armyMorale(f);
            const smallOrSandbox = this.scenario.mode === 'sandbox' || peakTotal < 500;

            if (effTotal === 0) {
                this.breakArmy(f, `${this.armyName(f)}最后一支阵前部队已覆灭或溃逃`);
                return;
            }
            if (smallOrSandbox) {
                const hasLiveTitan = combatCos.some(c => c.alive > 0 && c.scaleTier === 'titan');
                const remThreshold = peakTotal <= 16
                    ? Math.max(1, Math.floor(peakTotal * 0.2))
                    : Math.max(8, Math.round(peakTotal * 0.12));
                if (!this.hasEldritch && !hasLiveTitan && effTotal <= remThreshold) {
                    this.breakArmy(f, `${this.armyName(f)}残部殆尽、阵线瓦解，被迫撤出战场`);
                    return;
                }
                continue;
            }
            // 大型会战（>= 500 初始战斗兵力）：
            // 条件 B1：全军有效兵力跌至 <= 34%（死伤+溃散 >= 66%）且平均士气 < 42
            // 条件 B2：全军有效兵力跌至 <= 24%（死伤+溃散 >= 76%，主力已彻底覆灭，防止仅剩几门满士气孤炮或散兵拖到超时）
            if ((effTotal <= peakTotal * 0.34 && moraleTotal < 42) || effTotal <= peakTotal * 0.24) {
                this.breakArmy(f, `${this.armyName(f)}死伤惨重、主力覆没，被迫全军撤退`);
                return;
            }
            // 单战区崩溃记录（高门槛：该战区有效兵力 < 18%，或 < 28% 且士气 < 26，不再强行赶跑尚在浴血奋战的健康部队！）
            let occupiedSectors = 0;
            let collapsedSectors = 0;
            for (const sector of [0, 1, 2] as const) {
                const group = combatCos.filter(c => c.sector === sector);
                const peak = group.reduce((n, c) => n + c.peak, 0);
                if (peak < 15) continue;
                occupiedSectors++;
                if (!this.lostSectors[f][sector]) {
                    const eff = group.reduce((n, c) => n + (c.status === 'rout' ? 0 : c.alive), 0);
                    const secAlive = group.reduce((n, c) => n + c.alive, 0);
                    const secMorale = group.reduce((n, c) => n + c.morale * c.alive, 0) / Math.max(1, secAlive);
                    if (eff === 0 || eff < peak * 0.18 || (eff < peak * 0.28 && secMorale < 26)) {
                        this.lostSectors[f][sector] = true;
                        this.say(this.armyName(f) + ['左翼', '中央', '右翼'][sector] + '防线彻底崩溃', f, group[0].x, group[0].y, 3);
                    }
                }
                if (this.lostSectors[f][sector]) collapsedSectors++;
            }
            // 条件 C：两翼/多战区全面崩溃且全军已损逾 62%，或全部驻防战区均已崩溃且损逾 56%
            if (this.winner === null && occupiedSectors > 0 && (
                (occupiedSectors >= 2 && collapsedSectors >= 2 && effTotal <= peakTotal * 0.38) ||
                (collapsedSectors >= occupiedSectors && effTotal <= peakTotal * 0.44)
            )) {
                this.breakArmy(f, `${this.armyName(f)}防线全面崩溃，全军撤出战场`);
                return;
            }
        }
        if (this.winner === null && this.tick >= TIMEOUT) {
            const loser: Faction = this.odds() < .5 ? 0 : 1;
            this.breakArmy(loser, `夜幕降临，${this.armyName(loser)}趁夜撤离战场`);
        }
    }
    breakArmy(f: Faction, why: string) {
        if (this.broken[f]) return;
        this.broken[f] = true;
        const field=this.companies.filter(c=>c.faction===f && c.status!=='rout' && c.alive>0);
        const screen=field.filter(c=>c.line!==5 && !isArtillery(c) && c.morale>40)
            .sort((a,b)=>(f?1:-1)*(a.x-b.x))[0];
        this.rearGuard[f]=screen?.id??null;
        for(const c of field){
            c.forced=-1;
            c.order=c===screen?'hold':'rally';
            c.homeX=Math.max(80,Math.min(this.width-80,c.x+(c===screen?0:(f?1:-1)*900)));
            c.homeY=c.y;
        }
        if(screen)this.say(screen.name+'留下掩护其余部队撤离',f,screen.x,screen.y,2);
        this.say(`${this.armyName(f)}开始全军撤退`, f, this.frontline().x, this.frontline().y, 3);
        if (this.winner === null) { this.winner = (1 - f) as Faction; this.endTick = this.tick; this.reason = why; }
    }
    generalDown(u: Soldier,cause:'炮弹'|'骑兵'='炮弹') {
        const g = this.generals[u.faction];
        if (!g.alive) return;
        g.alive = false;
        g.downAt = this.tick;
        this.say(`${g.title}${g.name}${cause==='骑兵'?'遭遇敌骑，落马阵亡':'被流弹击中'}！全军震动`, u.faction, u.x, u.y, 3);
        for (const c of this.companies) if (c.faction === u.faction) shake(c, 14);
    }
    say(text: string, faction: Faction | -1, x: number, y: number, weight: number) {
        this.news.push({ odds:this.odds(),tick: this.tick, text, faction, x, y, weight });

    }
    /** 仍在战斗（未溃逃）的兵力。 */
    effective(f: Faction) {
        let n = 0;
        for (const c of this.companies) if (c.faction === f && c.line !== 5 && c.status !== 'rout' && c.status !== 'gone') n += c.alive;
        return n;
    }
    /** 当前仍在场上溃逃的兵力。 */
    routing(f: Faction) {
        let n = 0;
        for (const c of this.companies) if (c.faction === f && c.line !== 5 && c.status === 'rout') n += c.alive;
        return n;
    }
    armyMorale(f: Faction) {
        let s = 0, n = 0;
        for (const c of this.companies) if (c.faction === f && c.line !== 5 && c.status !== 'gone') { s += c.morale * c.alive; n += c.alive; }
        return n ? s / n : 0;
    }
    private power(f: Faction) {
        let p = 0;
        for (const c of this.companies) if (c.faction === f && c.line !== 5 && c.status !== 'rout' && c.status !== 'gone')
            p += c.alive * (this.hasEldritch ? getEldritchUnitSpec(c.variant)?.value??unitTypes[c.kind].value : unitTypes[c.kind].value) * (.35 + c.morale / 100) * (c.line === 6 ? 1.5 : 1);
        if (this.generals[f].alive) p *= 1.05;
        if (this.layout.ridgeOwner === f) p *= 1.12;
        const rf = this.reinforcement;
        if (rf && !rf.arrived && rf.faction === f && this.tick > 0) p *= 1.04;
        return p;
    }
    /** 法军获胜概率的粗略估计（0..1），用于赔率与“战局天平”。 */
    odds() {
        if (this.winner !== null) return this.winner === 0 ? 1 : 0;
        const a = this.power(0) ** 1.6, b = this.power(1) ** 1.6;
        return a + b > 0 ? a / (a + b) : .5;
    }
    frontline() {
        const sums = [[0, 0, 0], [0, 0, 0]];
        for (const c of this.companies) if (c.status !== 'gone' && c.status !== 'rout' && c.line !== 5 && c.line !== 2) {
            const s = sums[c.faction]; s[0] += c.x * c.alive; s[1] += c.y * c.alive; s[2] += c.alive;
        }
        const live = sums.filter(s => s[2]);
        if (!live.length) return { x: CX, y: CY };
        return { x: live.reduce((n, s) => n + s[0] / s[2], 0) / live.length, y: live.reduce((n, s) => n + s[1] / s[2], 0) / live.length };
    }
    companyOf(u: Soldier) { return this.companies[u.company]; }
    get width() { return this.layout.width; }
}
