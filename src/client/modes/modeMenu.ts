import {freshScenario, names, validSandbox, type Control, type Scenario} from '../../sim/scenario';
import {variants, type Variant} from '../../sim/units/roster';
import type {Faction,Kind} from '../../sim/arenaTypes';
import './modes.css';

type Station={company:number;faction:Faction;name:string;x:number;y:number; facing?:number;width?:number};
type Draft={scenario:Scenario;seed:number};
const key='1815-sandbox-layout-v1';
const options=(items:[string,string][])=>items.map(([value,label])=>`<option value="${value}">${label}</option>`).join('');
const sides=['法军','联军'];
const controllers=options([['ai','AI'],['player','玩家'],['none','不动']]);
export class ModeMenu{
    private dialog=document.createElement('dialog');
    private scenario=freshScenario();
    private seed=0;
    private stations:Station[]=[];
    private selected=-1;
    private message='';
    private get<T extends HTMLElement>(id:string){return this.dialog.querySelector<T>('#'+id)!;}
    constructor(private preview:(seed:number)=>Station[],private launch:(draft:Draft)=>void,private pause:()=>void){
        this.dialog.className='mode-dialog';document.body.append(this.dialog);
        this.dialog.setAttribute('aria-label','模式与部署');
    }
    open(mode:Scenario['mode']|'menu'|'settings',draft:Draft){
        this.pause();this.seed=draft.seed;this.selected=-1;this.message='';
        this.scenario=draft.scenario.mode===mode?structuredClone(draft.scenario):freshScenario(mode==='menu'||mode==='settings'?'spectator':mode);
        if(!this.dialog.open)this.dialog.showModal();
        if(mode==='menu'||mode==='settings'){
            this.dialog.innerHTML=mode==='menu'?`<h2>拿破仑 1815</h2><div class="mode-options"><button data-mode="spectator">观战押注</button><button data-mode="command">指挥会战</button><button data-mode="sandbox">沙盒</button><button data-mode="settings">设置</button></div><button id="close">返回</button>`:
                '<h2>镜头设置</h2><label><input type="checkbox" id="edge"> 鼠标移到屏幕边缘平移</label><button id="close">完成</button>';
            this.dialog.querySelectorAll<HTMLButtonElement>('[data-mode]').forEach(b=>b.onclick=()=>this.open(b.dataset.mode as Scenario['mode'],draft));
            const edge=this.get<HTMLInputElement>('edge');
            if(edge){edge.checked=localStorage.getItem('1815-edge-pan')==='1';edge.onchange=()=>localStorage.setItem('1815-edge-pan',edge.checked?'1':'0');}
            this.get('close').onclick=()=>this.dialog.close();return;
        }
        if(mode==='spectator'){this.dialog.close();this.launch({scenario:this.scenario,seed:this.seed});return;}
        this.stations=mode==='command'?this.preview(this.seed):[];
        this.editor();
    }
    private editor(){
        const s=this.scenario,box=s.mode==='sandbox';
        this.dialog.innerHTML=`<header><h2>${box?'沙盒部署':'指挥会战'}</h2><button id="close" aria-label="关闭">×</button></header>
        <div class="mode-fields">${box?`<label>法军指挥<select id="c0">${controllers}</select></label><label>联军指挥<select id="c1">${controllers}</select></label>
          <label>战场<select id="map"><option value="plain">起伏平原</option><option value="campaign">旧战役地图</option></select></label>
          <label>天气<select id="weather">${options([['random','随机'],['clear','晴'],['rain','雨'],['fog','雾']])}</select></label>
          <label>时间<select id="time"><option value="morning">清晨</option><option value="noon">正午</option><option value="evening">傍晚</option></select></label><label>光照<select id="light">${options([['auto','随天气'],['golden','金色日照'],['storm','阴天'],['fog','雾光']])}</select></label>`:
          '<label>指挥阵营<select id="side"><option value="0">法兰西帝国</option><option value="1">反法同盟</option></select></label>'}</div>
        ${box?`<div class="mode-fields"><label>放置方<select id="side"><option value="0">法军 · 左侧</option><option value="1">联军 · 右侧</option></select></label><label>兵种<select id="kind"></select></label><label>数量<input id="count" type="number" value="1" min="1" max="40"></label><label><input id="free" type="checkbox"> 任意位置</label></div>`:
          '<div class="mode-fields"><label>朝向（度）<input id="heading" type="number" step="5" value="0"></label><label>正面（像素）<input id="width" type="number" min="26" max="1200" value="130"></label></div>'}
        <p>${box?'点击部署图放置部队。':'拖动己方标记调整阵位，点选后可改朝向和正面。'} 开战后法军从左侧、联军从右侧入场。</p>
        <div class="deployment-board" id="board" aria-label="部署图"><span>法军</span><span>联军</span></div>
        <output id="feedback" aria-live="polite"></output><footer>${box?'<button id="undo">撤销放置</button><button id="clear">清空</button><button id="save">保存布置</button><button id="load">读取布置</button>':''}<button class="mode-start" id="begin">开战</button></footer>`;
        const select=(id:string)=>this.get<HTMLSelectElement>(id),input=(id:string)=>this.get<HTMLInputElement>(id);
        const side=()=>Number(select('side').value) as Faction;
        const roster=()=>{
            select('kind').innerHTML=options([...Object.entries(names),...Object.entries(variants).map(([k,v])=>[k,v.name[side()]])] as [string,string][]);
        };
        if(box){
            roster();select('side').onchange=roster;
            for(const f of [0,1] as const){const c=select('c'+f);c.value=s.controls[f];c.onchange=()=>{s.controls[f]=c.value as Control;};}
            for(const k of ['map','light','weather','time'] as const){select(k).value=s[k]??'morning';select(k).onchange=()=>Object.assign(s,{[k]:select(k).value});}
            input('free').checked=s.free;input('free').onchange=()=>{s.free=input('free').checked;};
        }else{
            select('side').value=String(s.controls.indexOf('player'));select('side').onchange=()=>{s.controls=side()?['ai','player']:['player','ai'];s.orders=[];this.selected=-1;paint();};
        }
        const board=this.get('board');
        const pos=(e:PointerEvent)=>{const r=board.getBoundingClientRect();return {x:Math.max(.02,Math.min(.98,(e.clientX-r.left)/r.width)),y:Math.max(.06,Math.min(.94,(e.clientY-r.top)/r.height))};};
        const allowed=(f:Faction,x:number)=>box&&s.free||(f?x>=.5:x<=.5);
        const note=(msg:string)=>{this.message=msg;this.get('feedback').textContent=msg;};
        const paint=()=>{
            board.querySelectorAll('i').forEach(e=>e.remove());
            const markers=box?s.placements.map(p=>({...p,label:p.variant?variants[p.variant].name[p.faction]:names[p.kind],id:-1})):
              this.stations.map(p=>({...p,...s.orders.find(o=>o.company===p.company),label:p.name,id:p.company}));
            for(const m of markers){
                const el=document.createElement('i');el.className='side-'+m.faction+(m.id>=0&&m.id===this.selected?' chosen':'');el.title=m.label;
                el.dataset.station=String(m.id);el.style.left=m.x*100+'%';el.style.top=m.y*100+'%';board.append(el);
            }
            this.get('feedback').textContent=this.message||(box?`法军 ${s.placements.filter(p=>!p.faction).length} 支 · 联军 ${s.placements.filter(p=>p.faction).length} 支`:'选择己方部队');
        };
        const update=(point?:{x:number;y:number})=>{
            const station=this.stations.find(p=>p.company===this.selected);if(!station)return;
            let o=s.orders.find(o=>o.company===station.company);
            if(!o){o={company:station.company,x:station.x,y:station.y};s.orders.push(o);}
            Object.assign(o,point,{facing:Number(input('heading').value)*Math.PI/180,width:Math.max(26,Math.min(1200,Number(input('width').value)||130))});
            paint();
        };
        let dragging=false;
        board.onpointerdown=e=>{
            if(box)return;
            const id=(e.target as HTMLElement).dataset.station;
            const st=this.stations.find(p=>p.company===Number(id)&&p.faction===side());if(!st)return;
            this.selected=st.company;const o=s.orders.find(o=>o.company===st.company);
            input('heading').value=String((o?.facing??(side()?Math.PI:0))*180/Math.PI);input('width').value=String(o?.width??130);
            dragging=true;board.setPointerCapture(e.pointerId);this.message=st.name;paint();
        };
        board.onpointercancel=()=>{dragging=false;};
        board.onpointerup=e=>{
            const p=pos(e);
            if(!box&&!dragging)return;dragging=false;
            if(!allowed(side(),p.x)){note('请放在本方部署区内');return;}
            if(!box){update(p);return;}
            const key=select('kind').value,variant=Object.hasOwn(variants,key)?key as Variant:null;
            const count=Number(input('count').value);
            if(!Number.isInteger(count)||count<1||count+s.placements.length>40){note('每次至少放置一支，全场最多 40 支');return;}
            for(let i=0;i<count;i++)s.placements.push({x:p.x,y:Math.max(.06,Math.min(.94,p.y+(i-(count-1)/2)*.035)),faction:side(),kind:variant?variants[variant].base:key as Kind,variant});
            this.message='';paint();
        };
        if(box){
            this.get('undo').onclick=()=>{s.placements.pop();this.message='';paint();};
            this.get('clear').onclick=()=>{s.placements=[];this.message='';paint();};
            this.get('save').onclick=()=>{try{localStorage.setItem(key,JSON.stringify({version:1,seed:this.seed,scenario:s}));note('布置已保存');}catch{note('本机存储不可用');}};
            this.get('load').onclick=()=>{try{const d=JSON.parse(localStorage.getItem(key)||'null');if(d?.version!==1||!validSandbox(d.scenario)||!Number.isInteger(d.seed))throw Error();this.scenario=d.scenario;this.seed=d.seed;this.message='已读取布置';this.editor();}catch{note('没有可读取的有效布置');}};
        }else{input('heading').onchange=()=>update();input('width').onchange=()=>update();}
        this.get('close').onclick=()=>this.dialog.close();
        this.get('begin').onclick=()=>{
            if(box && ![0,1].every(f=>s.placements.some(p=>p.faction===f))){note('两方各放置至少一支部队即可开战');return;}
            this.dialog.close();this.launch({scenario:structuredClone(s),seed:this.seed});
        };
        paint();
    }
}
