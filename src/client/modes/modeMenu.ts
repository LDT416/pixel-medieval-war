import {openingFor,freshScenario, names, validSandbox, type Control, type Scenario} from '../../sim/scenario';
import {variants, type Variant} from '../../sim/units/roster';
import type {Faction,Kind} from '../../sim/arenaTypes';
import './modes.css';
import {DeploymentTable} from './deploymentTable';
import type {Layout} from '../../sim/maps';
import {artPath,portraitKey} from '../artLoader';

type Station={company:number;faction:Faction;name:string;x:number;y:number; facing?:number;width?:number};
type Draft={scenario:Scenario;seed:number};
const key='1815-sandbox-layout-v1';
const options=(items:[string,string][])=>items.map(([value,label])=>`<option value="${value}">${label}</option>`).join('');
const sides=['法军','联军'];
const controllers=options([['ai','AI'],['player','玩家'],['none','不动']]);
export class ModeMenu{
    private table?:DeploymentTable;
    private dialog=document.createElement('dialog');
    private scenario=freshScenario();
    private seed=0;
    private stations:Station[]=[];
    private selected=-1;
    private message='';
    private get<T extends HTMLElement>(id:string){return this.dialog.querySelector<T>('#'+id)!;}
    constructor(private preview:(seed:number,scenario:Scenario)=>Station[],private launch:(draft:Draft)=>void,private pause:()=>void,private terrain:(s:Scenario,seed:number)=>Layout){
        this.dialog.addEventListener('close',()=>{this.table?.dispose();this.table=undefined;});
        this.dialog.className='mode-dialog';document.body.append(this.dialog);
        this.dialog.setAttribute('aria-label','模式与部署');
    }
    open(mode:Scenario['mode']|'menu'|'settings',draft:Draft){
        this.table?.dispose();this.table=undefined;this.dialog.dataset.page=mode;
        this.pause();this.seed=draft.seed;this.selected=-1;this.message='';
        this.scenario=draft.scenario.mode===mode?structuredClone(draft.scenario):freshScenario(mode==='menu'||mode==='settings'?'spectator':mode);
        if(!this.dialog.open)this.dialog.showModal();
        if(mode==='menu'||mode==='settings'){
            this.dialog.innerHTML=mode==='menu'?`<div class="menu-title"><small>NAPOLÉON</small><h2>1815</h2><p>拿破仑 · 会战指挥</p></div><div class="mode-options"><button data-mode="command">指挥会战　→</button><button data-mode="sandbox">沙盒部署</button><button data-mode="spectator">观战押注</button><button id="large-plains">大规模平原 · 最高 8000 人</button><button data-mode="settings">设置</button></div><button id="close">返回</button>`:
                '<h2>战场设置</h2><label>总音量<input type="range" min="0" max="100" id="volume"></label><label>口令提示与语音<input type="checkbox" id="voice"></label><label>弹道线<select id="tracers"><option value="clear">清晰</option><option value="subtle">写实</option><option value="off">关闭</option></select></label><label>画质<select id="quality"><option value="high">标准</option><option value="low">省电</option></select></label><label><input type="checkbox" id="edge"> 鼠标移到屏幕边缘平移</label><button id="close">完成</button>';
            this.dialog.querySelectorAll<HTMLButtonElement>('[data-mode]').forEach(b=>b.onclick=()=>this.open(b.dataset.mode as Scenario['mode'],draft));
            const plains=this.get('large-plains');
            if(plains)plains.onclick=()=>location.assign(new URL('./large-plains/',location.href));
            const edge=this.get<HTMLInputElement>('edge');
            if(edge){edge.checked=localStorage.getItem('1815-edge-pan')==='1';edge.onchange=()=>localStorage.setItem('1815-edge-pan',edge.checked?'1':'0');}
            if(mode==='settings'){
                for(const [id,def] of [['volume','80'],['tracers','subtle'],['quality','high'],['voice','0']]){
                    const field=this.get<HTMLInputElement>(id),key='1815-'+id,v=localStorage.getItem(key)??def;
                    if(id==='voice')field.checked=v==='1';else field.value=v;
                    field.oninput=()=>{localStorage.setItem(key,id==='voice'?(field.checked?'1':'0'):field.value);window.dispatchEvent(new Event('1815-preferences'));};}
            }
            this.get('close').onclick=()=>mode==='settings'&&!document.body.classList.contains('in-battle')?this.open('menu',draft):this.dialog.close();return;
        }
        if(mode==='spectator'){this.dialog.close();this.launch({scenario:this.scenario,seed:this.seed});return;}
        this.stations=mode==='command'?this.preview(this.seed,this.scenario):[];
        this.editor();
    }
    private editor(){
        this.table?.dispose();this.table=undefined;const s=this.scenario,box=s.mode==='sandbox';
        this.dialog.innerHTML=`<header><h2>${box?'沙盒部署':'指挥会战'}</h2><button id="close" aria-label="关闭">×</button></header>
        <div class="mode-fields">${box?`<label>法军指挥<select id="c0">${controllers}</select></label><label>联军指挥<select id="c1">${controllers}</select></label>
          <label>战场<select id="map"><option value="plain">起伏平原</option><option value="campaign">旧战役地图</option></select></label>
          <label>天气<select id="weather">${options([['random','随机'],['clear','晴'],['rain','雨'],['fog','雾']])}</select></label>
          <label>时间<select id="time"><option value="morning">清晨</option><option value="noon">正午</option><option value="evening">傍晚</option></select></label><label>光照<select id="light">${options([['auto','随天气'],['golden','金色日照'],['storm','阴天'],['fog','雾光']])}</select></label>`:
          '<label>指挥阵营<select id="side"><option value="0">法兰西帝国</option><option value="1">反法同盟</option></select></label><label>战场<select id="map"><option value="campaign">历史战场</option><option value="plain">起伏平原</option></select></label><label>天气<select id="weather"><option value="random">随机</option><option value="clear">晴</option><option value="rain">雨</option><option value="fog">雾</option></select></label><label>兵力<select id="scale"><option>1200</option><option>2400</option><option>3600</option></select></label>'}<label>开局方式<select id="opening"><option value="historical">历史行军</option><option value="deployment">按部署位置入场</option><option value="waves">分批放行</option></select></label></div>
        ${box?`<div class="mode-fields"><label>放置方<select id="side"><option value="0">法军 · 左侧</option><option value="1">联军 · 右侧</option></select></label><label>兵种<select id="kind"></select></label><label>数量<input id="count" type="number" value="1" min="1" max="40"></label><label><input id="free" type="checkbox"> 任意位置</label></div>`:
          '<div class="mode-fields"><label>朝向（度）<input id="heading" type="number" step="5" value="0"></label><label>正面（像素）<input id="width" type="number" min="26" max="1200" value="130"></label></div>'}
        <p>${box?'点击放置，拖线设定正面，右键移除。':'拖动己方标记调整阵位，点选后可改朝向和正面。'} 部队从各自地图边界外行军入场。</p>
        <div id="catalog" class="unit-catalog"></div><div class="deployment-board" id="board" aria-label="部署图"><span>法军</span><span>联军</span></div>
        <output id="feedback" aria-live="polite"></output><footer>${box?'<button id="preset">步骑炮对阵</button><button id="undo">撤销放置</button><button id="clear">清空</button><button id="save">保存布置</button><button id="load">读取布置</button>':''}<button class="mode-start" id="begin">开战</button></footer>`;
        const select=(id:string)=>this.get<HTMLSelectElement>(id),input=(id:string)=>this.get<HTMLInputElement>(id);
        select('opening').value=openingFor(s);const refresh=()=>{if(!box){this.stations=this.preview(this.seed,s);paint();}};select('opening').onchange=()=>{s.opening=select('opening').value as Scenario['opening'];s.historicalEntry=s.opening==='historical';refresh();};
        const side=()=>Number(select('side').value) as Faction;
        const roster=()=>{
            select('kind').innerHTML=options([...Object.entries(names),...Object.entries(variants).map(([k,v])=>[k,v.name[side()]])] as [string,string][]);
            const catalog=this.get('catalog');catalog.replaceChildren();
            for(const opt of Array.from(select('kind').options)){const b=document.createElement('button'),img=new Image();b.type='button';b.title=opt.text;
                const v=opt.value as Variant,kind=variants[v]?.base??opt.value as Kind;
                const keys:Record<string,string>={voltigeur:'rifleman',rifles:'rifleman',horse_battery:'horse_artillery',howitzer:'howitzer',hussar:'hussar',lancer:'lancer'};
                img.src=artPath(keys[v]?'portrait_'+keys[v]:portraitKey(kind,side()));img.alt='';b.append(img,document.createTextNode(opt.text));b.onclick=()=>{select('kind').value=opt.value;catalog.querySelectorAll('button').forEach(el=>el.classList.toggle('chosen',el===b));};catalog.append(b);}
        };
        if(box){
            roster();select('side').onchange=roster;
            for(const f of [0,1] as const){const c=select('c'+f);c.value=s.controls[f];c.onchange=()=>{s.controls[f]=c.value as Control;};}
            for(const k of ['map','light','weather','time'] as const){select(k).value=s[k]??'morning';select(k).onchange=()=>{Object.assign(s,{[k]:select(k).value});if(k==='map')this.editor();};}
            input('free').checked=s.free;input('free').onchange=()=>{s.free=input('free').checked;};
        }else{
            for(const k of ['map','weather'] as const){select(k).value=s[k];select(k).onchange=()=>{Object.assign(s,{[k]:select(k).value});refresh();};}select('scale').value=String(s.scale??2400);s.scale=Number(select('scale').value);select('scale').onchange=()=>{s.scale=Number(select('scale').value);s.orders=[];this.selected=-1;refresh();};
            select('side').value=String(s.controls.indexOf('player'));select('side').onchange=()=>{s.controls=side()?['ai','player']:['player','ai'];s.orders=[];this.selected=-1;paint();};
        }
        const board=this.get('board');
        if(box)this.table=new DeploymentTable(board,s,this.seed,this.terrain(s,this.seed));
        const pos=(e:PointerEvent)=>{if(this.table)return this.table.ground(e);const r=board.getBoundingClientRect();return {x:Math.max(.02,Math.min(.98,(e.clientX-r.left)/r.width)),y:Math.max(.06,Math.min(.94,(e.clientY-r.top)/r.height))};};
        const allowed=(f:Faction,x:number)=>x>=0&&x<=1&&(box&&s.free||(f?x>=.5:x<=.5));
        const note=(msg:string)=>{this.message=msg;this.get('feedback').textContent=msg;};
        const paint=()=>{
            this.table?.paint(s.placements);board.querySelectorAll('i').forEach(e=>e.remove());
            const markers=box?s.placements.map(p=>({...p,label:p.variant?variants[p.variant].name[p.faction]:names[p.kind],id:-1})):
              this.stations.map(p=>({...p,...s.orders.find(o=>o.company===p.company),label:p.name,id:p.company}));
            for(const m of markers){
                const el=document.createElement('i');el.className='side-'+m.faction+(m.id>=0&&m.id===this.selected?' chosen':'');el.title=m.label;
                el.dataset.station=String(m.id);const view=this.table?.at(m.x,m.y)??m;el.style.left=view.x*100+'%';el.style.top=view.y*100+'%';board.append(el);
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
        let dragging=false,origin:{x:number;y:number}|undefined;
        const ghost=document.createElement('b');ghost.className='deploy-ghost';ghost.hidden=true;board.append(ghost);
        board.onpointermove=e=>{if(!box)return;const p=pos(e),v=this.table!.at(p.x,p.y);const span=origin&&e.buttons===1?Math.hypot((p.x-origin.x)*16000,(p.y-origin.y)*8000):0;this.table!.preview(p.x,p.y,side(),span>30?Math.atan2((p.y-origin!.y)*8000,(p.x-origin!.x)*16000)-Math.PI/2:side()?Math.PI:0,span||280);ghost.hidden=false;ghost.style.left=v.x*100+'%';ghost.style.top=v.y*100+'%';ghost.textContent=select('kind').selectedOptions[0].text;ghost.style.borderColor=allowed(side(),p.x)?'#e0c27a':'#f27b64';};board.onpointerleave=()=>{ghost.hidden=true;this.table?.hideGhost();};
        board.oncontextmenu=e=>e.preventDefault();
        board.onpointerdown=e=>{
            if(box){origin=pos(e);board.setPointerCapture(e.pointerId);return;}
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
            if(box&&e.button===2){const i=s.placements.map((m,i)=>({i,d:Math.hypot((p.x-m.x)*2,p.y-m.y)})).sort((a,b)=>a.d-b.d)[0];if(i&&i.d<.07)s.placements.splice(i.i,1);paint();return;}
            const dx=(p.x-(origin?.x??p.x))*16000,dy=(p.y-(origin?.y??p.y))*8000,span=Math.hypot(dx,dy);
            if(box&&origin&&span>40){p.x=(p.x+origin.x)/2;p.y=(p.y+origin.y)/2;}
            if(p.y<0||p.y>1||!allowed(side(),p.x)){note('请放在本方部署区内');return;}
            if(!box){update(p);return;}
            const key=select('kind').value,variant=Object.hasOwn(variants,key)?key as Variant:null;
            const count=Number(input('count').value);
            if(!Number.isInteger(count)||count<1||count+s.placements.length>40){note('每次至少放置一支，全场最多 40 支');return;}
            for(let i=0;i<count;i++)s.placements.push({x:p.x,facing:span>40?Math.atan2(dy,dx)-Math.PI/2:side()?Math.PI:0,width:span>40?Math.max(26,Math.min(1200,span)):undefined,y:Math.max(.06,Math.min(.94,p.y+(i-(count-1)/2)*.035)),faction:side(),kind:variant?variants[variant].base:key as Kind,variant});
            this.message='';origin=undefined;paint();
        };
        if(box){
            this.get('preset').onclick=()=>{s.placements=[];for(const f of [0,1] as const)for(const [i,kind] of (['line_infantry','cuirassier','field_cannon'] as const).entries())s.placements.push({kind,variant:null,faction:f,x:f?.54:.46,y:.46+i*.05});paint();};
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
