import type {ArenaRenderer3d} from '../renderer3d/arenaRenderer3d';
import {artPath,portraitKey} from '../artLoader';
import type {Footprint,UnitView} from '../../sim/formationSnapshot';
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
    private side:Faction=0;
    private inspect='';
    private hovered='';
    private active=false;
    private groupTap={id:-1,time:0};
    private paths=new Map<string,{x:number;y:number;attack?:string;at:number;width?:number;facing?:number;arrived?:number}>();
    private details=document.createElement('aside');
    private sideButton=document.createElement('button');
    private speak(label:string){if(localStorage.getItem('1815-voice')==='1')this.feedback=label;if(localStorage.getItem('1815-voice')==='1'&&'speechSynthesis' in window){const v=new SpeechSynthesisUtterance(label);v.lang='zh-CN';v.volume=Number(localStorage.getItem('1815-volume')??80)/100;speechSynthesis.cancel();speechSynthesis.speak(v);}}
    redraw(){this.draw();}
    private edge={x:0,y:0};
    edgePan(dt:number){if(this.sides.length&&(this.edge.x||this.edge.y)&&!document.querySelector('dialog[open]'))this.arena.panView(this.edge.x*this.arena.zoom*dt*.6,this.edge.y*this.arena.zoom*dt*.6);}
    constructor(private canvas:HTMLCanvasElement,private arena:ArenaRenderer3d,private send:(u:UnitView,order:Order)=>boolean){
        this.bar.className='command-bar';this.bar.hidden=true;
        this.bar.innerHTML='<section aria-label="单位卡片"></section><nav aria-label="指挥命令"></nav><small aria-live="polite"></small>';
        this.overlay.className='command-overlay';document.body.append(this.overlay,this.bar);
        this.details.className='unit-detail';this.details.hidden=true;this.details.innerHTML='<img alt=""><div><b></b><p></p><meter min="0" max="100"></meter></div>';this.bar.append(this.details);
        this.sideButton.className='side-switch';this.sideButton.onclick=()=>{this.side=this.side?0:1;this.selected.clear();this.inspect='';this.update(this.units);};this.bar.prepend(this.sideButton);
        const actions=[['line','横队'],['column','纵队'],['square','方阵'],['skirmish','散兵'],['limber','炮车'],['diamond','骑阵'],['halt','停止'],['run','跑步'],['charge','冲锋'],['volley','齐射'],['fire','自主射击'],['withdraw','后撤']];
        for(const [id,label] of actions){
            const b=document.createElement('button');b.textContent=({halt:'■',run:'»',charge:'⚔',volley:'≋',fire:'✷',withdraw:'↶',line:'━',column:'▥',square:'□',skirmish:'⁙',diamond:'◇',limber:'⚙'} as Record<string,string>)[id]+' '+label;b.title=label+' '+(({line:'Alt+1',column:'Alt+2',square:'Alt+3',skirmish:'Alt+4',halt:'H',run:'R',charge:'C',fire:'F',withdraw:'Backspace'} as Record<string,string>)[id]??'');b.dataset.action=id;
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
    reset(sides:Faction[],active=true){this.active=active;this.side=sides[0]??0;this.inspect=this.hovered='';this.paths.clear();this.details.hidden=true;this.sides=sides;this.edge={x:0,y:0};this.selected.clear();this.groups.clear();this.cards.clear();this.bar.querySelector('section')!.replaceChildren();this.bar.hidden=!active;this.run=this.charge=false;this.target=undefined;this.feedback='';this.draw();}
    private owned(u:UnitView){return this.sides.includes(u.faction)&&this.side===u.faction&&u.condition!=='gone'&&u.condition!=='rout';}
    private current(){return this.units.filter(u=>this.selected.has(u.key)&&this.owned(u));}
    update(units:UnitView[]){
        this.units=units;
        if(!this.active)return;
        this.sideButton.textContent=this.side?'联军 ▸':'法军 ▸';this.sideButton.disabled=this.sides.length===1;
        const order=['line_infantry','guard_grenadier','cuirassier','field_cannon','bannerman'];
        for(const u of units.filter(u=>u.faction===this.side).sort((a,b)=>Number(a.staff)-Number(b.staff)||order.indexOf(a.kind)-order.indexOf(b.kind)||a.id-b.id)){
            let b=this.cards.get(u.key);
            if(!b){b=document.createElement('button');b.dataset.unit=u.key;b.innerHTML='<img alt=""><span></span><em></em><i></i><i></i><i class="ammo-meter"></i><sup></sup>';b.querySelector('img')!.src=artPath(u.variant?'portrait_'+({voltigeur:'rifleman',rifles:'rifleman',horse_battery:'horse_artillery',hussar:'hussar',howitzer:'howitzer',lancer:'lancer'}[u.variant]):portraitKey(u.kind,u.faction));b.onmouseenter=()=>{this.hovered=u.key;this.draw();};b.onmouseleave=()=>{this.hovered='';this.draw();};b.onclick=e=>{this.inspect=u.key;this.select([u],e.shiftKey,e.ctrlKey);};b.ondblclick=()=>{const v=this.units.find(v=>v.key===u.key);if(v)this.arena.focus(v.x,v.y,140);};
                this.bar.querySelector('section')!.append(b);this.cards.set(u.key,b);}
            b.querySelector('span')!.textContent=u.name;b.querySelector('em')!.textContent=u.alive+'/'+u.peak+' · '+u.status+' · 弹 '+u.ammo;
            b.querySelector('sup')!.textContent=[...this.groups].filter(([,keys])=>keys.includes(u.key)).map(([id])=>id).join(' ');
            b.className='unit-card '+u.condition+(u.underFire?' under-fire':'');b.style.setProperty('--strength',100*u.alive/Math.max(1,u.peak)+'%');b.style.setProperty('--morale',Math.min(100,100*u.morale/Math.max(1,u.maxMorale))+'%');
            b.dataset.faction=String(u.faction);b.classList.toggle('low-morale',u.morale<35);b.style.setProperty('--ammo',100*u.ammo/Math.max(1,u.maxAmmo)+'%');
            b.title=`士气 ${Math.round(u.morale)} · 弹药 ${u.ammo} · 疲劳 ${Math.round(u.fatigue*100)}%`;
            b.setAttribute('aria-pressed',String(this.selected.has(u.key)));
            b.style.backgroundImage=`linear-gradient(90deg,#547c6e ${100*u.alive/u.peak}%,transparent 0),linear-gradient(90deg,#bfa25e ${u.morale}%,transparent 0)`;
            b.style.backgroundSize='100% 3px,100% 3px';b.style.backgroundPosition='left bottom,left 4px bottom';b.style.backgroundRepeat='no-repeat';
        }
        for(const [key,card] of this.cards)if(!units.some(u=>u.key===key&&u.faction===this.side)){card.remove();this.cards.delete(key);this.selected.delete(key);}
        const v=units.find(u=>u.key===this.inspect);
        this.details.hidden=!v;
        if(v){this.details.querySelector('img')!.src=this.cards.get(v.key)?.querySelector('img')?.src??artPath(portraitKey(v.kind,v.faction));this.details.querySelector('b')!.textContent=(v.faction?'反法同盟':'法兰西帝国')+' · '+v.name;
            this.details.querySelector('meter')!.value=100*v.morale/Math.max(1,v.maxMorale);this.details.querySelector('p')!.textContent=v.status+'　'+({line:'横队',square:'方阵',column:'纵队',skirmish:'散兵',diamond:'菱形',staff:'参谋',battery:'炮列'} as Record<string,string>)[v.formation]+'　兵力 '+v.alive+'/'+v.peak+'　士气 '+Math.round(v.morale)+'/'+Math.round(v.maxMorale)+'　弹药 '+v.ammo+'/'+v.maxAmmo+'　疲劳 '+Math.round(v.fatigue*100)+'%　击败 '+v.kills+'　'+(v.firing?'自主射击':'停止射击')+'　'+(v.underFire?'正在受击':'');}
        this.bar.querySelector('nav')!.hidden=!this.current().length;
        for(const b of this.bar.querySelectorAll<HTMLButtonElement>('[data-action]')){
            b.hidden=b.dataset.action==='volley'?!this.current().some(u=>u.kind==='line_infantry'||u.kind==='guard_grenadier'):b.dataset.action==='diamond'?!this.current().some(u=>u.kind==='cuirassier'):b.dataset.action==='limber'?!this.current().some(u=>u.kind==='field_cannon'):false;
        }
        this.bar.querySelector('small')!.textContent=this.feedback||(this.selected.size?`已选 ${this.selected.size} 支 · 点地面或右键下令`:'点选单位或卡片');
        this.bar.querySelector('[data-action=run]')!.setAttribute('aria-pressed',String(this.run));
        this.draw();
    }
    private select(list:UnitView[],add=false,remove=false){
        if(!add&&!remove)this.selected.clear();if(list.length)this.inspect=list[0].key;else if(!add&&!remove)this.inspect='';
        for(const u of list)if(this.owned(u)){if(remove)this.selected.delete(u.key);else this.selected.add(u.key);}
        this.feedback='';this.update(this.units);
    }
    private px(u:P,height=.12){const p=this.arena.screen(u.x,u.y,height),r=this.canvas.getBoundingClientRect();return {x:r.left+(1+p.x)*r.width/2,y:r.top+(1-p.y)*r.height/2};}
    private corners(s:Footprint){const h=Math.cos(s.heading),v=Math.sin(s.heading);return [[-1,-1],[1,-1],[1,1],[-1,1]].map(([i,j])=>this.px({x:s.x-v*i*s.width/2+h*j*s.depth/2,y:s.y+h*i*s.width/2+v*j*s.depth/2}));}
    private pick(p:P){
        let best:UnitView|undefined,near=Infinity;
        for(const u of this.units){
            if(u.condition==='gone')continue;
            for(const part of u.footprints){
                const c=this.px(part),d=Math.hypot(c.x-p.x,c.y-p.y);if(d>=near)continue;const flag=this.px(part,3);if(Math.hypot(flag.x-p.x,flag.y-p.y)<13){best=u;near=d;continue;}
                const corners=this.corners(part);
                let low=Infinity,high=-Infinity;
                for(let i=0;i<4;i++){const a=corners[i],b=corners[(i+1)%4],dx=b.x-a.x,dy=b.y-a.y;
                    const cross=(dx*(p.y-a.y)-dy*(p.x-a.x))/Math.max(1,Math.hypot(dx,dy));low=Math.min(low,cross);high=Math.max(high,cross);}
                if(low>=-8||high<=8||d<12){best=u;near=d;}
            }
        }
        if(best)return best;
        // A battalion standard occupies the space between its constituent companies.
        for(const u of this.units){if(u.condition==='gone')continue;const flag=this.px(u,3),d=Math.hypot(flag.x-p.x,flag.y-p.y);if(d<18&&d<near){best=u;near=d;}}
        return best;
    }
    notify(message:string){
        this.feedback=message;
        this.bar.querySelector('small')!.textContent=message;
    }
    private order(u:UnitView,o:Order){if(!this.send(u,o)){this.notify('该单位当前无法执行此命令');return;}this.notify(u.name+' · '+(o.fireMode==='volley'?'已收到齐射命令':'已收到命令'));if(o.kind==='move'||o.kind==='attack'||o.kind==='charge'){this.paths.set(u.key,{x:o.x??u.x,y:o.y??u.y,width:o.width??u.width,facing:o.facing??u.heading,attack:o.target!==undefined?o.targetKind+String(o.target):undefined,at:performance.now()});}else if(o.kind==='halt')this.paths.delete(u.key);}
    private attack(target:UnitView){this.target=target;for(const u of this.current())if(target.faction!==u.faction)this.order(u,{kind:this.charge?'charge':'attack',target:target.id,targetKind:target.unitKind});this.charge=false;}

    private action(id:string){
        const selected=this.current();if(!selected.length)return;
        this.feedback='';
        if(id==='run')this.run=!this.run;
        if(id==='charge'){this.charge=true;const target=this.units.find(u=>u.key===this.target?.key&&u.faction!==this.side&&u.alive)||this.units.filter(u=>u.alive&&u.faction!==this.side&&u.condition!=='gone').sort((a,b)=>Math.hypot(a.x-selected[0].x,a.y-selected[0].y)-Math.hypot(b.x-selected[0].x,b.y-selected[0].y))[0];if(target)this.attack(target);else this.feedback='未发现敌军';}
        this.speak(({halt:'停止',charge:'冲锋',withdraw:'后撤',run:'跑步'} as Record<string,string>)[id]??'收到');
        if(forms.includes(id as Formation)||id==='diamond')for(const u of selected)this.order(u,{kind:'formation',formation:id as Formation});
        if(id==='limber')for(const u of selected.filter(u=>u.kind==='field_cannon'))this.order(u,{kind:u.limbered?'unlimber':'limber'});
        for(const u of selected){
            if(id==='halt')this.order(u,{kind:'halt'});
            if(id==='volley' && (u.kind==='line_infantry'||u.kind==='guard_grenadier'))this.order(u,{kind:'fireMode',fireMode:'volley'});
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
    private cancelDrag=false;
    private gesture:{start:P;end:P;type:'box'|'order'}|null=null;
    private draw(){
        const c=this.overlay;if(c.width!==innerWidth)c.width=innerWidth;if(c.height!==innerHeight)c.height=innerHeight;
        const ctx=c.getContext('2d')!;ctx.clearRect(0,0,c.width,c.height);if(!this.active)return;
        ctx.strokeStyle='#ffdf88';ctx.lineWidth=2;
        for(const u of this.units.filter(u=>this.selected.has(u.key)||u.key===this.hovered||u.key===this.inspect)){
            ctx.strokeStyle=u.faction===this.side?'#ffdf88':'#fa695f';
            for(const part of u.footprints){const a=this.corners(part);ctx.beginPath();a.forEach((p,i)=>i?ctx.lineTo(p.x,p.y):ctx.moveTo(p.x,p.y));ctx.closePath();ctx.stroke();}
        }
        for(const [key,path] of this.paths){const u=this.units.find(v=>v.key===key);if(!u)continue;
            const target=path.attack?this.units.find(v=>v.key===path.attack):path;
            const age=performance.now()-path.at;
            if(!path.attack&&Math.hypot(u.x-path.x,u.y-path.y)<25)path.arrived??=performance.now();
            if(!target||(path.attack?age>1800:path.arrived!==undefined&&performance.now()-path.arrived>750)){this.paths.delete(key);continue;}
            ctx.save();ctx.globalAlpha=path.attack?Math.min(1,(1800-age)/380):path.arrived===undefined?1:Math.max(0,1-(performance.now()-path.arrived)/750);
            const a=this.px(u),b=this.px(target);if(!path.attack){const rect=this.corners({...path,width:path.width??u.width,depth:42,heading:path.facing??u.heading});ctx.beginPath();rect.forEach((p,i)=>i?ctx.lineTo(p.x,p.y):ctx.moveTo(p.x,p.y));ctx.closePath();ctx.fillStyle='#eed68d44';ctx.fill();}
            ctx.lineWidth=path.attack?5:2;ctx.strokeStyle=path.attack?'#ff655b':'#f7de92';ctx.setLineDash(path.attack?[]:[4,6]);ctx.beginPath();ctx.moveTo(a.x,a.y);ctx.lineTo(b.x,b.y);ctx.stroke();ctx.setLineDash([]);
            const angle=Math.atan2(b.y-a.y,b.x-a.x);ctx.beginPath();ctx.moveTo(b.x-13*Math.cos(angle-.4),b.y-13*Math.sin(angle-.4));ctx.lineTo(b.x,b.y);ctx.lineTo(b.x-13*Math.cos(angle+.4),b.y-13*Math.sin(angle+.4));ctx.stroke();ctx.restore();
        }
        const g=this.gesture;if(!g)return;
        if(g.type==='box'){ctx.strokeRect(g.start.x,g.start.y,g.end.x-g.start.x,g.end.y-g.start.y);return;}
        for(const d of this.destinations(g.start,g.end,true)){
            const h=d.width!/2,dir={x:Math.cos(d.facing),y:Math.sin(d.facing)},p=this.px(d);
            ctx.beginPath();for(const [i,[lat,dep]] of [[-h,-22],[h,-22],[h,22],[-h,22]].entries()){
                const v=this.px({x:d.x-dir.y*lat+dir.x*dep,y:d.y+dir.x*lat+dir.y*dep});if(i)ctx.lineTo(v.x,v.y);else ctx.moveTo(v.x,v.y);}
            ctx.closePath();ctx.fillStyle='#eddb9d38';ctx.fill();ctx.strokeStyle='#ffe6a1';ctx.stroke();ctx.fillStyle='#fff1bc';
            for(let row=-1;row<=1;row++)for(let i=-h+8;i<h;i+=Math.max(14,h/22)){
                const r=this.px({x:d.x-dir.y*i+dir.x*row*12,y:d.y+dir.x*i+dir.y*row*12});ctx.fillRect(r.x-1,r.y-1,2,2);}ctx.font='13px sans-serif';ctx.fillText(Math.round(d.width!)+' px',p.x+8,p.y+26);
            const q=this.px({x:d.x+dir.x*110,y:d.y+dir.y*110});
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
            if(!this.active||e.button===1)return;
            if(e.button===0&&this.gesture?.type==='order'){pointer=-1;this.gesture=null;this.draw();return;}
            fingers.add(e.pointerId);if(fingers.size>1){multi=true;clearTimeout(timer);this.gesture=null;this.draw();return;}
            this.cancelDrag=false;multi=false;start=pos(e);touch=e.pointerType!=='mouse';button=e.button;pointer=e.pointerId;long=false;
            if(touch){timer=window.setTimeout(()=>{if(this.selected.size&&!this.pick(start)){long=true;this.gesture={type:'order',start,end:start};}},300);}
            else{e.stopImmediatePropagation();c.setPointerCapture(e.pointerId);}
        },true);
        c.addEventListener('mousedown',e=>{if(e.button===0&&this.gesture?.type==='order'){this.cancelDrag=true;this.gesture=null;this.draw();}},true);
        c.addEventListener('lostpointercapture',()=>{if(this.gesture){this.gesture=null;this.draw();}});
        c.addEventListener('pointermove',e=>{
            if(!this.active)return;
            if(pointer<0 && e.pointerType==='mouse'){const h=this.pick(pos(e));this.hovered=h?.key??'';c.classList.toggle('attack-hover',!!h&&h.faction!==this.side&&this.current().length>0);return;}
            if(e.pointerId!==pointer||multi||this.cancelDrag)return;
            const end=pos(e);if(Math.hypot(end.x-start.x,end.y-start.y)<(button===2?12:5))return;
            if(touch&&!long){clearTimeout(timer);return;}
            e.stopImmediatePropagation();this.gesture={start,end,type:button===2||long?'order':'box'};this.draw();
        },true);
        const finish=(e:PointerEvent)=>{
            fingers.delete(e.pointerId);clearTimeout(timer);
            if(!this.active||e.pointerId!==pointer)return;pointer=-1;
            const end=pos(e),drag=Math.hypot(end.x-start.x,end.y-start.y)>(button===2?12:5),hit=this.pick(end);
            const g=this.gesture;this.gesture=null;this.draw();
            if(this.cancelDrag||multi||e.type==='pointercancel')return;
            if(!touch)e.stopImmediatePropagation();
            if(touch&&drag&&!long)return;
            if(g?.type==='box'&&drag){this.select(this.units.filter(u=>{const p=this.px(u);return (p.x-start.x)*(p.x-end.x)<=0&&(p.y-start.y)*(p.y-end.y)<=0;}),e.shiftKey,e.ctrlKey);return;}
            const hostile=hit && this.current().some(u=>u.faction!==hit.faction);
            if((touch||button===2)&&hostile&&!drag){this.attack(hit);return;}
            if(button===0&&!long&&(!touch||hit)){
                if(hit){
                    if(hit.faction!==this.side)this.target=hit;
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
        if(e.code==='Escape'){this.gesture=null;this.cancelDrag=true;this.draw();return;}
        if(digit){const i=Number(digit[1]);if(e.altKey&&i>=1&&i<=4)for(const u of this.current())this.order(u,{kind:'formation',formation:forms[i-1]});
            else if(e.ctrlKey){this.groups.set(i,[...this.selected]);this.update(this.units);}else{this.select(this.units.filter(u=>this.groups.get(i)?.includes(u.key)));if(this.groupTap.id===i&&e.timeStamp-this.groupTap.time<350&&this.current().length){const units=this.current();this.arena.focus(units.reduce((n,u)=>n+u.x,0)/units.length,units.reduce((n,u)=>n+u.y,0)/units.length);}this.groupTap={id:i,time:e.timeStamp};}}
        else if(e.ctrlKey&&e.code==='KeyA')this.select(this.units.filter(u=>this.owned(u)));
        else if(e.code==='Tab'){const us=this.units.filter(u=>this.owned(u));if(us.length)this.select([us[(us.findIndex(u=>this.selected.has(u.key))+1)%us.length]]);}
        else if(actions[e.code])this.action(actions[e.code]);else return;
        e.preventDefault();e.stopImmediatePropagation();
    }
}
