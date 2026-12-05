import {applyIntent, type Command} from './commands';
import {travelFatigue,restRecovery} from './units/roster';
import {reserveObjectiveStop} from './objectivePassage';
import {supportOptions} from './units/support';
import {guard as isGuard, lineTroop as isLineTroop, mounted as isMounted, standard as isStandard} from './units/abilities';
import type {Battalion,Company,Faction,Order} from './arenaTypes';
import {sectorOf,type Sector, WIDTH, HEIGHT} from './maps';
import type {Point} from './types';
import type {SimWorld} from './world';
import {COMMAND_RADIUS} from './ai/reflexConfig';
import {getCommanderPos, onBattalionOrderDelivered, onCompanyOrderDelivered} from './ai/commandChain';
import {effectiveMoraleCap} from './combat';

const SECTORS=[0,1,2] as const;
const FACTIONS=[0,1] as const;
import {PACE} from './scale';
const COURIER_SPEED=PACE.courier;
const rifle=(c:Company)=>isLineTroop(c)||isGuard(c);
const present=(c:Company)=>c.alive>0&&c.status!=='rout'&&c.status!=='gone';
const distance=(a:Point,b:Point)=>Math.hypot(a.x-b.x,a.y-b.y);
interface Corps {id:number;faction:Faction;sector:Sector;commanderId:number}
interface Brigade extends Corps {corps:number;companies:number[]}
interface Wagon extends Point {id:number;faction:Faction;sector:Sector;stock:number;destroyed:boolean}
interface Courier extends Point {
    id:number;faction:Faction;dx:number;dy:number;company:number;order:Order;
    target:number;point?:Point; relief?:{front:number;reserve:number}; returning?:boolean;
    battalionId?:number; issuedTick:number; holdPosition?:boolean; playerCommand?:Command;
    avoidSide?: 1 | -1;
}
export interface DispatchOpts {
    issuedTick?: number;
    holdPosition?: boolean;
    playerCommand?: Command;
    battalionId?: number;
    ignoreRangeLimit?: boolean;
}

/** 指挥员引用战场上的实体。传令与弹药车只使用模拟帧及实体坐标。 */
export class CampaignLogistics{
    corps:Corps[]=[];brigades:Brigade[]=[];wagons:Wagon[]=[];couriers:Courier[]=[];
    delivered=0;lost=0;issued=0;resupplied=0;rotations=0;
    handovers:{tick:number;front:number;reserve:number;distance:number;x:number;y:number}[]=[];
    private relieving=new Map<number,{front:number;since:number;active:boolean;retireSent:number}>();
    private returningVia=new Map<number,Point>();
    readonly support=new Map<number,ReturnType<typeof supportOptions>>();
    private resting=new Map<number,number>();
    private reliefCooldown=new Map<number,number>();

    reset(w:SimWorld){
        this.support.clear();this.handovers=[];this.relieving.clear();this.returningVia.clear();this.resting.clear();this.reliefCooldown.clear();this.couriers=[];this.wagons=[];this.corps=[];this.brigades=[];
        this.delivered=this.lost=this.issued=this.resupplied=this.rotations=0;
        this.sync(w);
        for(const corps of this.corps){
            const {faction,sector}=corps;
            const group=w.companies.filter(c=>c.corps===corps.id&&c.line!==5);
            const reserve=group.filter(c=>rifle(c)&&c.line!==0);
            const anchors=reserve.length?reserve:group;
            const x=anchors.reduce((s,c)=>s+c.homeX,0)/Math.max(1,anchors.length)+(faction?1:-1)*240;
            const y=anchors.reduce((s,c)=>s+c.homeY,0)/Math.max(1,anchors.length);
            this.wagons.push({id:corps.id,faction,sector,x:Math.max(80,Math.min(w.layout.width-80,x)),
                y:Math.max(80,Math.min(w.layout.height-80,y)),stock:group.reduce((s,c)=>s+c.ammo,0),destroyed:false});
        }
    }
    sync(w:SimWorld){
        if(this.brigades.length){
            const registered=new Set(this.brigades.flatMap(b=>b.companies));
            for(const c of w.companies){
                if(c.line===5||registered.has(c.id))continue;
                const sector=sectorOf(c.homeY,w.layout),corps=c.faction*3+sector;
                const group=this.brigades.filter(b=>b.corps===corps).sort((a,b)=>a.companies.length-b.companies.length)[0];
                if(!group)continue;
                let brigade=group;
                if(group.companies.length>=5){
                    const moved=group.companies.splice(-2);
                    brigade={id:this.brigades.length,faction:c.faction,sector,corps,companies:moved,commanderId:(moved.map(id=>w.companies[id].members[0]).find(Boolean)??group.companies.map(id=>w.companies[id].members[0]).find(Boolean))?.id??-1};
                    this.brigades.push(brigade);for(const id of moved)w.companies[id].brigade=brigade.id;
                }
                c.sector=sector;c.corps=corps;c.brigade=brigade.id;brigade.companies.push(c.id);
            }
            return;
        }
        for(const faction of FACTIONS){
            const troops=w.companies.filter(c=>c.faction===faction&&c.line!==5);
            const sectors=SECTORS.map(sector=>troops.filter(c=>sectorOf(c.homeY,w.layout)===sector));
            // 小规模局的边翼也应组成完整旅。将邻区最靠近该翼的连纳入指挥。
            for(const sector of SECTORS){
                while(sectors[sector].length<3){
                    const donor=SECTORS.filter(i=>i!==sector&&sectors[i].length>3)
                        .sort((a,b)=>Math.abs(a-sector)-Math.abs(b-sector)||sectors[b].length-sectors[a].length)[0];
                    if(donor===undefined)break;
                    const center=(sector+.5)*w.layout.height/3;
                    sectors[donor].sort((a,b)=>Math.abs(a.homeY-center)-Math.abs(b.homeY-center));
                    sectors[sector].push(sectors[donor].shift()!);
                }
            }
            for(const sector of SECTORS){
                const group=sectors[sector].sort((a,b)=>a.homeY-b.homeY||a.id-b.id);
                if(!group.length)continue;
                const corps=faction*3+sector,groups=Math.max(1,Math.round(group.length/4)),leaders=new Set<number>();
                for(let i=0;i<groups;i++){
                    const units=group.slice(Math.floor(i*group.length/groups),Math.floor((i+1)*group.length/groups));
                    const id=this.brigades.length,commanderId=units[0].members[0].id;
                    this.brigades.push({id,faction,sector,corps,commanderId,companies:units.map(c=>c.id)});leaders.add(commanderId);
                    for(const c of units){c.brigade=id;c.sector=sector;c.corps=corps;}
                }
                const commander=group.map(c=>c.members[0]).find(u=>!leaders.has(u.id))??group[0].members[1]??group[0].members[0];
                this.corps.push({id:corps,faction,sector,commanderId:commander.id});
            }
        }
    }
    releaseControl(w:SimWorld, faction:Faction){
        this.couriers=this.couriers.filter(c=>c.faction!==faction);
        for(const c of w.companies){
            if(c.faction!==faction)continue;
            this.relieving.delete(c.id);
            this.returningVia.delete(c.id);
            this.resting.delete(c.id);
            this.reliefCooldown.delete(c.id);
        }
    }
    isResting(c:Company){return this.resting.has(c.id);}
    isRelieving(c:Company){return this.relieving.get(c.id)?.active===true;}
    isCommitted(c:Company){
        if(this.resting.has(c.id)||this.relieving.has(c.id))return true;
        for(const task of this.relieving.values())if(task.front===c.id)return true;
        return false;
    }
    cancelBattalionCourier(battalionId:number){
        this.couriers=this.couriers.filter(m=>m.battalionId!==battalionId);
    }
    cancelCompanyCourier(companyId:number){
        this.couriers=this.couriers.filter(m=>!(m.company===companyId && m.battalionId===undefined && !m.relief && !m.returning));
    }
    dispatchBattalion(w:SimWorld,b:Battalion,leader:Company,order:Order,target=-1,point?:Point,opts:DispatchOpts={}){
        return this.dispatch(w,leader,order,target,point,{...opts,battalionId:b.id});
    }
    dispatch(w:SimWorld,c:Company,order:Order,target=-1,point?:Point,opts:DispatchOpts={}){
        if(!opts.playerCommand && w.controller[c.faction] !== 'ai') return -1;
        const cmd=getCommanderPos(w,c.faction);
        if(!cmd || !cmd.active || !present(c)||w.winner!==null||w.broken[c.faction]||w.lostSectors[c.faction][c.sector])return -1;
        if(!opts.ignoreRangeLimit && distance(cmd,c) > COMMAND_RADIUS.courierMax) return -1;
        const previous=opts.battalionId!==undefined
            ? this.couriers.find(m=>m.battalionId===opts.battalionId)
            : this.couriers.find(m=>m.company===c.id && m.battalionId===undefined);
        if(previous){
            if(previous.relief||previous.returning)return previous.id;
            const samePoint=previous.point&&point?distance(previous.point,point)<10:!previous.point&&!point;
            if(previous.order===order&&previous.target===target&&samePoint)return previous.id;
            // 新令从指挥部另派骑手，作废旧令。
            this.couriers.splice(this.couriers.indexOf(previous),1);
        }
        if(this.resting.has(c.id))return -1;
        const id=++this.issued;
        this.couriers.push({
            id,faction:c.faction,company:c.id,order,target,
            point:point?{...point}:undefined,x:cmd.x,y:cmd.y,dx:c.faction?-1:1,dy:0,
            battalionId:opts.battalionId,
            issuedTick:opts.issuedTick ?? w.tick,
            holdPosition:opts.holdPosition,
            playerCommand:opts.playerCommand,
        });
        return id;
    }
    private intercepted(w:SimWorld,p:Point,faction:Faction,radius:number,horseOnly:boolean){
        let hit=false;
        w.hash.visit(p.x,p.y,radius,u=>{
            if(u.faction!==faction&&!u.staff&&(!horseOnly||isMounted(u))&&present(w.companies[u.company]))hit=true;
        });
        return hit;
    }
    private wagonFor(c:Company){
        return this.wagons.filter(v=>v.faction===c.faction&&!v.destroyed&&v.stock>0)
            .sort((a,b)=>Number(a.sector!==c.sector)-Number(b.sector!==c.sector)||distance(a,c)-distance(b,c))[0];
    }
    requestRelief(w:SimWorld,front:Company,second?:Company){
        if(front.line!==0||!present(front)||this.isCommitted(front)||w.tick<(this.reliefCooldown.get(front.id)??0))return false;
        const wagon=this.wagonFor(front);if(!wagon)return false;
        const candidates=w.companies.filter(c=>c.faction===front.faction&&c.sector===front.sector&&c.line===1&&rifle(c)&&
            present(c)&&!c.engaged&&!this.isCommitted(c)&&c.morale>=42&&c.ammo>c.alive*6&&!this.couriers.some(m=>m.company===c.id));
        const reserve=second?candidates.find(c=>c===second):candidates.sort((a,b)=>distance(a,front)-distance(b,front))[0];
        if(!reserve)return false;
        const id=this.dispatch(w,reserve,'reserve',-1,{x:front.x,y:front.y});
        const courier=this.couriers.find(m=>m.id===id);if(!courier)return false;
        courier.relief={front:front.id,reserve:reserve.id};
        this.relieving.set(reserve.id,{front:front.id,since:w.tick,active:false,retireSent:-1});
        this.reliefCooldown.set(front.id,w.tick+900);
        return true;
    }
    private deliver(w:SimWorld,m:Courier,c:Company){
        if(m.battalionId!==undefined){
            const b=w.battalions[m.battalionId];
            if(b && !w.lostSectors[b.faction][b.sector]){
                onBattalionOrderDelivered(w,b,c,m.order,m.target,m.point,m.issuedTick,'courier',m.holdPosition,m.playerCommand);
            }
            return;
        }
        if(m.playerCommand){
            onCompanyOrderDelivered(w,c,m.order,m.target,m.point,m.issuedTick,'courier',m.holdPosition,m.playerCommand);
            return;
        }
        if(m.returning){
            const pending=[...this.relieving].find(([,task])=>task.front===c.id);
            if(!pending || !present(c) || !present(w.companies[pending[0]]))return;
            if(distance(c,w.companies[pending[0]])>105){pending[1].retireSent=-1;return;}
        }
        // 若连队所属营已在执行刺刀冲锋或交火推进，忽略迟到的旧 hold 传令，防止营内命令冲突前后拉扯
        if (c.battalion >= 0 && !m.relief && !m.returning) {
            const b = w.battalions[c.battalion];
            if (b && m.order === 'hold' && (b.order === 'assault' || (b.order === 'advance' && b.firingSince >= 0))) {
                return;
            }
        }
        if(!m.relief && !m.returning){
            w.commandChain.deliveryDelays.push(Math.max(0, w.tick - m.issuedTick));
            w.commandChain.stats.courierDelivered++;
        }
        if(m.holdPosition!==undefined)c.holdPosition=m.holdPosition;
        c.lastOrderTick=w.tick;
        w.applyAiIntent(c,{order:m.order,forced:m.target},'courier');
        const point=m.point;
        const site=point && m.order==='hold' && m.target<0 && !m.relief && !m.returning && rifle(c)
            ? w.layout.objectives.find(p=>p.x===point.x && p.y===point.y) : undefined;
        if(!site || c.objectiveParking?.site!==site.id)c.objectiveParking=undefined;
        if(point){
            const home=site ? reserveObjectiveStop(w,c,site,c)??c : point;
            w.applyAiIntent(c,{homeX:home.x,homeY:home.y},'courier');
        }
        if(m.order==='assault'||m.order==='charge')c.chargeAt=w.tick;
        if(m.returning){
            c.line=1;this.resting.set(c.id,w.tick);
            if(m.point)this.returningVia.set(c.id,m.point);
            const pair=[...this.relieving].find(([,task])=>task.front===c.id);
            if(pair){
                const [id]=pair,reserve=w.companies[id];reserve.line=0;this.relieving.delete(id);
                this.rotations++;this.handovers.push({tick:w.tick,front:c.id,reserve:id,distance:distance(reserve,c),x:c.x,y:c.y});
                w.say(reserve.name+'接替'+c.name+'的一线阵地',c.faction,c.x,c.y,2);
            }
        }else if(m.relief){
            const pair=this.relieving.get(c.id);if(pair)pair.active=true;
        }
    }
    private advanceReliefs(w:SimWorld){
        for(const [id,task] of this.relieving){
            const reserve=w.companies[id],front=w.companies[task.front];
            if(!present(front)||!present(reserve)||w.lostSectors[front.faction][front.sector]||w.tick-task.since>9000){
                this.relieving.delete(id);
                this.couriers=this.couriers.filter(m=>!(m.relief?.reserve===id||m.returning&&m.company===front.id));
                continue;
            }
            if(!task.active)continue;
            // 一线两侧各留通道；二线必须实际到达，前一线才收到撤出通知。
            const offset=id%2?1:-1;
            applyIntent(reserve, {order:'reserve',forced:-1,homeX:front.x,homeY:front.y+offset*34});
            if(distance(reserve,front)>95)continue;
            if(task.retireSent>=0&&(this.couriers.some(m=>m.returning&&m.company===front.id)||w.tick-task.retireSent<120))continue;
            const wagon=this.wagonFor(front);if(!wagon){this.relieving.delete(id);continue;}
            const via={x:front.x+(front.faction?1:-1)*135,y:front.y-offset*110};
            const messageId=this.dispatch(w,front,'rally',-1,via);
            const m=this.couriers.find(r=>r.id===messageId);if(m){m.returning=true;task.retireSent=w.tick;}
        }
    }
    private supply(w:SimWorld){
        for(const wagon of this.wagons){
            if(wagon.destroyed)continue;
            if(this.intercepted(w,wagon,wagon.faction,75,true)){
                wagon.destroyed=true;wagon.stock=0;
                w.say('后方弹药车被骑兵截获',wagon.faction,wagon.x,wagon.y,2);
            }
        }
        for(const c of w.companies){
            if(!present(c)||c.line===5)continue;
            const moving=Math.hypot(c.vx,c.vy)>2;
            const firing=w.tick-c.firingSince<150&&c.firingSince>=0||w.tick-c.lastMelee<45;
            const rate=c.assaultStage==='rush'||c.order==='charge'&&moving?.0045:c.engaged||firing?.0026:moving?.0012:-.005;
            const atDepot=rate<0 && c.fatigue>0 && restRecovery(c)!==1 && this.wagons.some(v=>
                v.faction===c.faction && !v.destroyed && v.stock>0 && distance(c,v)<170);
            const modifier=atDepot?restRecovery(c):moving && rate>0?travelFatigue(c):1;
            c.fatigue=Math.max(0,Math.min(1,c.fatigue+rate*modifier));
            if(c.fatigue>.6&&(c.engaged||firing))c.morale=Math.max(0,c.morale-(c.fatigue-.6)*.12);
            if(!rifle(c))continue;
            const wagon=this.wagonFor(c),rest=this.resting.get(c.id);
            if(rest!==undefined&&(!wagon||wagon.destroyed)){this.resting.delete(c.id);continue;}
            if(rest!==undefined&&wagon){
                const via=this.returningVia.get(c.id);
                if(via&&distance(c,via)<46)this.returningVia.delete(c.id);
                const target=this.returningVia.get(c.id)??wagon;applyIntent(c, {order:'rally',homeX:target.x,homeY:target.y});
            }
            if(!moving&&!c.engaged&&wagon&&distance(c,wagon)<170){
                for(const u of c.members){
                    if(u.hp<=0||u.escaped||isStandard(u))continue;
                    const add=Math.min(4,40-u.ammo,wagon.stock);
                    u.ammo+=add;c.ammo+=add;wagon.stock-=add;this.resupplied+=add;
                }
                if(rest!==undefined){
                    const inCombat=c.underFire>w.tick||c.engaged||c.assaultStage==='melee';
                    if(!inCombat){
                        const cap=effectiveMoraleCap(c);
                        if(c.morale<cap)c.morale=Math.min(cap,c.morale+.65);
                    }
                    if(c.fatigue<.30&&c.ammo>=c.alive*18&&w.tick-rest>300)this.resting.delete(c.id);
                }
            }

        }
    }
    /** 计算传令兵避开可见敌军连/营的推进方向（任务书 3.2 & S15：不得直线穿过敌阵）。 */
    private steerCourier(w:SimWorld, m:Courier, c:Company): {ux:number; uy:number} {
        const dx=c.x-m.x, dy=c.y-m.y, d=Math.max(1,Math.hypot(dx,dy));
        let ux=dx/d, uy=dy/d;
        const avoidR = COMMAND_RADIUS.courierAvoidEnemyDist;
        const seen = w.sight.visibleToArmy(w, m.faction);
        if (!seen.length) return {ux, uy};

        // 筛选挡在直线路径上或附近威胁圆内的可见敌连/敌营（不避开与目标连距离比安全半径还近的已贴脸敌军，避免无法送达）
        const blockers: Array<{x:number; y:number; r:number; along:number; signedPerp:number; distToMe:number}> = [];
        const checkedBat = new Set<number>();
        for (const o of seen) {
            if (o.faction === m.faction || o.alive <= 0 || o.status === 'rout' || o.status === 'gone' || o.line === 5) continue;
            let ex = o.x, ey = o.y, rad = avoidR;
            if (o.battalion >= 0) {
                if (checkedBat.has(o.battalion)) continue;
                checkedBat.add(o.battalion);
                const eb = w.battalions[o.battalion];
                if (eb) { ex = eb.x; ey = eb.y; rad = avoidR + 90; }
            }
            // 目标自己已经与敌军贴脸时，缩小半径以免绕死
            const dEnemyToTarget = Math.hypot(c.x - ex, c.y - ey);
            if (dEnemyToTarget < rad * 0.75) continue;
            const ox = ex - m.x, oy = ey - m.y;
            const distToMe = Math.hypot(ox, oy);
            const along = ox * ux + oy * uy;
            const signedPerp = ox * (-uy) + oy * ux;
            // 只拦截真正挡在前方路径上 (along > 0 && along < d) 或已经贴近安全圈 (distToMe < rad) 的敌军
            if ((along > 0 && along < d && Math.abs(signedPerp) < rad + 30) || distToMe < rad) {
                blockers.push({x: ex, y: ey, r: rad, along, signedPerp, distToMe});
            }
        }
        if (!blockers.length) return {ux, uy};

        // 锁定统一的绕行侧（避免在障碍中心线两侧反复横跳），优先向地图内部安全侧绕行
        blockers.sort((a, b) => a.distToMe - b.distToMe);
        const primary = blockers[0];
        if (!m.avoidSide) {
            if (Math.abs(primary.signedPerp) > 25) {
                m.avoidSide = primary.signedPerp > 0 ? -1 : 1;
            } else {
                const topRoom = primary.y - 200;
                const botRoom = HEIGHT - 200 - primary.y;
                const tyPos = ux;
                const posEndY = primary.y + tyPos * primary.r;
                const negEndY = primary.y - tyPos * primary.r;
                const posOk = posEndY > 200 && posEndY < HEIGHT - 200;
                const negOk = negEndY > 200 && negEndY < HEIGHT - 200;
                if (posOk && !negOk) m.avoidSide = 1;
                else if (negOk && !posOk) m.avoidSide = -1;
                else m.avoidSide = topRoom >= botRoom ? (tyPos < 0 ? 1 : -1) : (tyPos > 0 ? 1 : -1);
            }
        }

        const side = m.avoidSide;
        let steerX = ux, steerY = uy;
        const px = -uy * side, py = ux * side;
        if (primary.distToMe < primary.r + 120) {
            const awayX = (m.x - primary.x) / Math.max(1, primary.distToMe);
            const awayY = (m.y - primary.y) / Math.max(1, primary.distToMe);
            const tanX = side * awayY;
            const tanY = -side * awayX;
            const push = primary.distToMe < primary.r ? 1.4 : Math.max(0, (primary.r + 120 - primary.distToMe) / 120) * 0.6;
            steerX = tanX + awayX * push + ux * 0.25;
            steerY = tanY + awayY * push + uy * 0.25;
        } else if (primary.along > 0) {
            const wpX = Math.max(80, Math.min(WIDTH - 80, primary.x + px * (primary.r + 80)));
            const wpY = Math.max(80, Math.min(HEIGHT - 80, primary.y + py * (primary.r + 80)));
            steerX = wpX - m.x;
            steerY = wpY - m.y;
        }
        // 叠加所有其他近距障碍的排斥力，防止绕开 A 时撞上 B
        for (let k = 1; k < blockers.length; k++) {
            const b = blockers[k];
            if (b.distToMe < b.r + 60) {
                const wRep = (b.r + 60 - b.distToMe) / (b.r + 60);
                steerX += ((m.x - b.x) / Math.max(1, b.distToMe)) * wRep * 1.5;
                steerY += ((m.y - b.y) / Math.max(1, b.distToMe)) * wRep * 1.5;
            }
        }
        const len = Math.hypot(steerX, steerY) || 1;
        return { ux: steerX / len, uy: steerY / len };
    }
    step(w:SimWorld){
        if(w.winner!==null){this.couriers.length=0;return;}
        for(let i=this.couriers.length-1;i>=0;i--){
            const m=this.couriers[i],c=w.companies[m.company];
            if((!m.playerCommand && w.controller[c.faction] !== 'ai')||!present(c)||w.broken[c.faction]||w.lostSectors[c.faction][c.sector]){
                this.couriers.splice(i,1);continue;
            }
            const dx=c.x-m.x,dy=c.y-m.y,d=Math.hypot(dx,dy),step=Math.min(d,COURIER_SPEED/30);
            if(d){
                const dir = this.steerCourier(w, m, c);
                m.dx=dir.ux; m.dy=dir.uy;
                m.x=Math.max(20,Math.min(WIDTH-20,m.x+m.dx*step));
                m.y=Math.max(20,Math.min(HEIGHT-20,m.y+m.dy*step));
            }
            if(this.intercepted(w,m,m.faction,21,false)){
                this.couriers.splice(i,1);this.lost++;if(m.relief)this.relieving.delete(m.relief.reserve);
                w.say('通往'+c.name+'的传令兵阵亡，命令丢失',c.faction,m.x,m.y,1);continue;
            }
            if(d<=COURIER_SPEED/30){
                this.couriers.splice(i,1);this.delivered++;this.deliver(w,m,c);
            }
        }
        for(let i=w.tick%6;i<w.companies.length;i+=6){
            const c=w.companies[i];if(!present(c)||c.line===5)continue;
            const canRotate=!this.isCommitted(c)&&w.tick>=(this.reliefCooldown.get(c.id)??0);
            const choices=supportOptions(c,canRotate);this.support.set(c.id,choices);
            if(w.controller[c.faction]==='ai' && choices[0].action==='rotate'&&w.tick%30<6)this.requestRelief(w,c);
        }
        if(w.tick%6===0)this.advanceReliefs(w);
        if(w.tick%30===0)this.supply(w);
    }
}
