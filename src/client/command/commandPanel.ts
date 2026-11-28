import type {ArenaRenderer3d} from '../renderer3d/arenaRenderer3d';
import type {UnitView} from '../../sim/formationSnapshot';
import type {Command} from '../../sim/commands';
import type {Faction,Formation} from '../../sim/arenaTypes';
type P={x:number;y:number};
type Order=Omit<Command,'tick'|'unitKind'|'units'|'faction'>;
const icons={line_infantry:'⚑',guard_grenadier:'★',cuirassier:'♞',field_cannon:'✹',bannerman:'⚐'};
const forms:Formation[]=['line','column','square','skirmish'];
export class CommandPanel{
    private units:UnitView[]=[];
    private selected=new Set<string>();
    private groups=new Map<number,string[]>();
    private bar=document.createElement('div');
    private overlay=document.createElement('canvas');
    private sides:Faction[]=[];
    private run=false;
    private charge=false;
    private target:UnitView|undefined;
    private cards=new Map<string,HTMLButtonElement>();
    private feedback='';
    private edge={x:0,y:0};
    edgePan(dt:number){if(this.sides.length&&(this.edge.x||this.edge.y)&&!document.querySelector('dialog[open]'))this.arena.panView(this.edge.x*this.arena.zoom*dt*.6,this.edge.y*this.arena.zoom*dt*.6);}
    constructor(private canvas:HTMLCanvasElement,private arena:ArenaRenderer3d,private send:(u:UnitView,order:Order)=>boolean){
        this.bar.className='command-bar';this.bar.hidden=true;
        this.bar.innerHTML='<section aria-label="单位卡片"></section><nav aria-label="指挥命令"></nav><small aria-live="polite"></small>';
        this.overlay.className='command-overlay';document.body.append(this.overlay,this.bar);
        const actions=[['halt','停止'],['run','跑步'],['charge','冲锋'],['formation','变阵'],['fire','自主射击'],['withdraw','后撤']];
        for(const [id,label] of actions){
            const b=document.createElement('button');b.textContent=label;b.dataset.action=id;
            let start:P|undefined,lastTap=-Infinity;
            b.onpointerdown=e=>{if(e.pointerType==='touch')start={x:e.clientX,y:e.clientY};};
            b.onpointercancel=()=>{start=undefined;};
            b.onpointerup=e=>{
                if(e.pointerType==='touch'&&start&&Math.hypot(e.clientX-start.x,e.clientY-start.y)<8){
                    lastTap=performance.now();this.action(id);
                }
                start=undefined;
            };
            b.onclick=e=>{if(e.detail===0||performance.now()-lastTap>600)this.action(id);};
            this.bar.querySelector('nav')!.append(b);
        }
        this.installPointers();
        window.addEventListener('keydown',e=>this.key(e),true);
    }
    reset(sides:Faction[]){this.sides=sides;this.edge={x:0,y:0};this.selected.clear();this.groups.clear();this.cards.clear();this.bar.querySelector('section')!.replaceChildren();this.bar.hidden=!sides.length;this.run=this.charge=false;this.target=undefined;this.feedback='';this.draw();}
    private owned(u:UnitView){return this.sides.includes(u.faction);}
    private current(){return this.units.filter(u=>this.selected.has(u.key)&&this.owned(u));}
    update(units:UnitView[]){
        this.units=units;
        if(!this.sides.length)return;
        for(const u of units.filter(u=>this.owned(u))){
            let b=this.cards.get(u.key);
            if(!b){b=document.createElement('button');b.onclick=e=>this.select([u],e.shiftKey,e.ctrlKey);b.ondblclick=()=>{const v=this.units.find(v=>v.key===u.key);if(v)this.arena.focus(v.x,v.y,140);};
                this.bar.querySelector('section')!.append(b);this.cards.set(u.key,b);}
            b.textContent=`${icons[u.kind]} ${u.name} · ${u.alive}/${u.peak} · ${u.status}`;
            b.title=`士气 ${Math.round(u.morale)} · 弹药 ${u.ammo} · 疲劳 ${Math.round(u.fatigue*100)}%`;
            b.setAttribute('aria-pressed',String(this.selected.has(u.key)));
            b.style.backgroundImage=`linear-gradient(90deg,#547c6e ${100*u.alive/u.peak}%,transparent 0),linear-gradient(90deg,#bfa25e ${u.morale}%,transparent 0)`;
            b.style.backgroundSize='100% 3px,100% 3px';b.style.backgroundPosition='left bottom,left 4px bottom';b.style.backgroundRepeat='no-repeat';
        }
        for(const [key,card] of this.cards)if(!units.some(u=>u.key===key)){card.remove();this.cards.delete(key);this.selected.delete(key);}
        this.bar.querySelector('nav')!.hidden=!this.selected.size;
        this.bar.querySelector('small')!.textContent=this.feedback||(this.selected.size?`已选 ${this.selected.size} 支 · 点地面或右键下令`:'点选单位或卡片');
        this.bar.querySelector('[data-action=run]')!.setAttribute('aria-pressed',String(this.run));
        this.draw();
    }
    private select(list:UnitView[],add=false,remove=false){
        if(!add&&!remove)this.selected.clear();
        for(const u of list)if(this.owned(u)){if(remove)this.selected.delete(u.key);else this.selected.add(u.key);}
        this.feedback='';this.update(this.units);
    }
    private px(u:P){const p=this.arena.screen(u.x,u.y),r=this.canvas.getBoundingClientRect();return {x:r.left+(1+p.x)*r.width/2,y:r.top+(1-p.y)*r.height/2};}
    private pick(p:P){return this.units.map(u=>({u,p:this.px(u)})).map(v=>({u:v.u,d:Math.hypot(v.p.x-p.x,v.p.y-p.y)})).filter(v=>v.d<28).sort((a,b)=>a.d-b.d)[0]?.u;}
    private order(u:UnitView,o:Order){if(!this.send(u,o))this.feedback='该单位当前无法执行此命令';}
    private attack(target:UnitView){this.target=target;for(const u of this.current())if(target.faction!==u.faction)this.order(u,{kind:this.charge?'charge':'attack',target:target.id,targetKind:target.unitKind});this.charge=false;}
    private form=0;
    private action(id:string){
        const selected=this.current();if(!selected.length)return;
        this.feedback='';
        if(id==='run')this.run=!this.run;
        if(id==='charge'){this.charge=true;if(this.target)this.attack(this.target);else this.feedback='点选敌军作为冲锋目标';}
        if(id==='formation'){this.form=(this.form+1)%4;for(const u of selected)this.order(u,{kind:'formation',formation:forms[this.form]});}
        for(const u of selected){
            if(id==='halt')this.order(u,{kind:'halt'});
            if(id==='fire')this.order(u,{kind:'fireMode',fireMode:u.firing?'holdFire':'free'});
            if(id==='withdraw')this.order(u,{kind:'retreat',x:u.x+(u.faction?350:-350),y:u.y});
        }
        this.update(this.units);
    }
    private destinations(start:P,end:P,line:boolean){
        const a=this.arena.ground(start.x,start.y),b=this.arena.ground(end.x,end.y);
        const selected=this.current().sort((a,b)=>this.px(a).x-this.px(b).x);
        const cx=selected.reduce((v,u)=>v+u.x,0)/selected.length,cy=selected.reduce((v,u)=>v+u.y,0)/selected.length;
        const length=Math.hypot(b.x-a.x,b.y-a.y),angle=Math.atan2(b.y-a.y,b.x-a.x);
        if(line && end.x<start.x)selected.reverse();
        const width=Math.max(26,(length-60*(selected.length-1))/selected.length);
        return selected.map((u,i)=>{
            const offset=width/2+i*(width+60);
            return {u,x:line?a.x+Math.cos(angle)*offset:b.x+u.x-cx,y:line?a.y+Math.sin(angle)*offset:b.y+u.y-cy,
                facing:line?angle-Math.PI/2:u.heading,width:line?width:undefined};
        });
    }
    private gesture:{start:P;end:P;type:'box'|'order'}|null=null;
    private draw(){
        const c=this.overlay;if(c.width!==innerWidth)c.width=innerWidth;if(c.height!==innerHeight)c.height=innerHeight;
        const ctx=c.getContext('2d')!;ctx.clearRect(0,0,c.width,c.height);if(!this.sides.length)return;
        ctx.strokeStyle='#ffdf88';ctx.lineWidth=2;
        for(const u of this.current()){const p=this.px(u);ctx.beginPath();ctx.ellipse(p.x,p.y,17,8,0,0,2*Math.PI);ctx.stroke();}
        const g=this.gesture;if(!g)return;
        if(g.type==='box'){ctx.strokeRect(g.start.x,g.start.y,g.end.x-g.start.x,g.end.y-g.start.y);return;}
        for(const d of this.destinations(g.start,g.end,true)){
            const h=d.width!/2,dir={x:Math.cos(d.facing),y:Math.sin(d.facing)},p=this.px(d);
            ctx.beginPath();for(const [i,[lat,dep]] of [[-h,-22],[h,-22],[h,22],[-h,22]].entries()){
                const v=this.px({x:d.x-dir.y*lat+dir.x*dep,y:d.y+dir.x*lat+dir.y*dep});if(i)ctx.lineTo(v.x,v.y);else ctx.moveTo(v.x,v.y);}
            ctx.closePath();ctx.stroke();const q=this.px({x:d.x+dir.x*110,y:d.y+dir.y*110});
            ctx.beginPath();ctx.moveTo(p.x,p.y);ctx.lineTo(q.x,q.y);
            const angle=Math.atan2(q.y-p.y,q.x-p.x);
            for(const a of [-.5,.5]){ctx.moveTo(q.x,q.y);ctx.lineTo(q.x-8*Math.cos(angle+a),q.y-8*Math.sin(angle+a));}
            ctx.stroke();
        }
    }
    private installPointers(){
        const c=this.canvas;let pointer=-1,button=0,touch=false,start:P={x:0,y:0},long=false,timer=0,prevRight=0,prevLeft=0,prevKey='';
        const fingers=new Set<number>();let multi=false;
        const pos=(e:PointerEvent)=>({x:e.clientX,y:e.clientY});
        c.addEventListener('pointerdown',e=>{
            if(!this.sides.length)return;
            fingers.add(e.pointerId);if(fingers.size>1){multi=true;clearTimeout(timer);this.gesture=null;this.draw();return;}
            multi=false;start=pos(e);touch=e.pointerType!=='mouse';button=e.button;pointer=e.pointerId;long=false;
            if(touch){timer=window.setTimeout(()=>{if(this.selected.size&&!this.pick(start)){long=true;this.gesture={type:'order',start,end:start};}},300);}
            else{e.stopImmediatePropagation();c.setPointerCapture(e.pointerId);}
        },true);
        c.addEventListener('pointermove',e=>{
            if(e.pointerId!==pointer||multi||!this.sides.length)return;
            const end=pos(e);if(Math.hypot(end.x-start.x,end.y-start.y)<5)return;
            if(touch&&!long){clearTimeout(timer);return;}
            e.stopImmediatePropagation();this.gesture={start,end,type:button===2||long?'order':'box'};this.draw();
        },true);
        const finish=(e:PointerEvent)=>{
            fingers.delete(e.pointerId);clearTimeout(timer);
            if(!this.sides.length||e.pointerId!==pointer)return;pointer=-1;
            const end=pos(e),drag=Math.hypot(end.x-start.x,end.y-start.y)>6,hit=this.pick(end);
            const g=this.gesture;this.gesture=null;this.draw();
            if(multi||e.type==='pointercancel')return;
            if(!touch)e.stopImmediatePropagation();
            if(touch&&drag&&!long)return;
            if(g?.type==='box'&&drag){this.select(this.units.filter(u=>{const p=this.px(u);return (p.x-start.x)*(p.x-end.x)<=0&&(p.y-start.y)*(p.y-end.y)<=0;}),e.shiftKey,e.ctrlKey);return;}
            const hostile=hit && this.current().some(u=>u.faction!==hit.faction);
            if((touch||button===2)&&hostile&&!drag){this.attack(hit);return;}
            if(button===0&&!long&&(!touch||hit)){
                if(hit&&this.owned(hit)){
                    const same=e.timeStamp-prevLeft<330&&hit.key===prevKey;
                    this.select(same?this.units.filter(u=>{const p=this.px(u);return u.kind===hit.kind&&u.faction===hit.faction&&p.x>=0&&p.y>=0&&p.x<=innerWidth&&p.y<=innerHeight;}):[hit],e.shiftKey,e.ctrlKey);
                    prevLeft=e.timeStamp;prevKey=hit.key;
                }else this.select([],e.shiftKey,e.ctrlKey);
                return;
            }
            for(const {u,...d} of this.destinations(start,end,drag))this.order(u,{kind:'move',...d,run:this.run||(!touch&&e.timeStamp-prevRight<330)});
            prevRight=e.timeStamp;
        };
        c.addEventListener('pointerup',finish,true);c.addEventListener('pointercancel',finish,true);
        c.addEventListener('pointerleave',()=>{this.edge={x:0,y:0};if(pointer<0)clearTimeout(timer);});
        c.addEventListener('mousemove',e=>{
            if(!this.sides.length||localStorage.getItem('1815-edge-pan')!=='1'||pointer>=0){this.edge={x:0,y:0};return;}
            const dx=e.clientX<14?-1:e.clientX>innerWidth-14?1:0,dy=e.clientY<14?-1:e.clientY>innerHeight-14?1:0;
            this.edge={x:dx,y:dy};
        });
    }
    private key(e:KeyboardEvent){
        if(!this.sides.length||document.querySelector('dialog[open]')||e.target instanceof HTMLInputElement)return;
        const digit=/^Digit(\d)$/.exec(e.code),actions:Record<string,string>={KeyH:'halt',KeyR:'run',KeyC:'charge',KeyF:'fire',Backspace:'withdraw'};
        if(digit){const i=Number(digit[1]);if(e.altKey&&i>=1&&i<=4)for(const u of this.current())this.order(u,{kind:'formation',formation:forms[i-1]});
            else if(e.ctrlKey)this.groups.set(i,[...this.selected]);else this.select(this.units.filter(u=>this.groups.get(i)?.includes(u.key)));}
        else if(e.ctrlKey&&e.code==='KeyA')this.select(this.units.filter(u=>this.owned(u)));
        else if(e.code==='Tab'){const us=this.units.filter(u=>this.owned(u));if(us.length)this.select([us[(us.findIndex(u=>this.selected.has(u.key))+1)%us.length]]);}
        else if(actions[e.code])this.action(actions[e.code]);else return;
        e.preventDefault();e.stopImmediatePropagation();
    }
}
