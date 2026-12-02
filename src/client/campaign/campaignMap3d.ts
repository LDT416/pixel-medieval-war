import {CampaignMapScreen,type CampaignMapCallbacks} from './campaignMap';
import {BriefingDossier} from './briefingDossier';
import {triggerEldritchAwakenTease} from './eldritchTease';
import {campaignMenuMarkup,campaignChromeMarkup,campaignHoverMarkup,mountMapSwitch,type CampaignViewState} from './campaignMapUi';
import type {LoadingProgress} from '../ui/loadingProgress';
import {getNodeStatus,KIND_LABEL,loadProgress,parseCampaignUrlParams,recordCampaignBattle,resetProgress,
  type CampaignProgress,type CampaignNode,type CampaignVictoryDelta,type ChapterData} from './campaignState';
import {campaignAtlas,type Atlas} from './campaignMap3dTerrain';
import {WarTable} from './campaignMap3dScene';

type OpenOptions={showMenu?:boolean;playIntro?:boolean;focusNodeId?:string|null};
interface Label {el:HTMLElement;x:number;y:number;z:number;min:number;max:number;w:number;h:number}
function div(cls:string) {const el=document.createElement('div');el.className=cls;return el;}

export class CampaignMap3dScreen {
  private readonly root=document.createElement('section');
  private readonly viewport=div('campaign-viewport');
  private readonly labels=div('campaign-overlay-layer');
  private readonly menu=div('campaign-menu-layer');
  private readonly chrome=div('campaign-chrome-layer');
  private readonly hover=div('campaign-hover-card');
  private readonly dossier:BriefingDossier;
  private readonly params=parseCampaignUrlParams();
  private atlas?:Atlas;
  private progress!:CampaignProgress;
  private table:WarTable|null=null;
  private events?:AbortController;
  private epoch=0;
  private visible=false;
  private menuVisible=true;
  private hovered:string|null=null;
  private urlHover=false;
  private launchTimer=0;
  private labelsGeo:Label[]=[];
  private buttons=new Map<string,HTMLButtonElement>();
  private scaleText!:HTMLElement;
  private compass!:HTMLElement;
  private lastCamera='';
  private overviewPin!:HTMLButtonElement;

  constructor(private cb:CampaignMapCallbacks,switchMode?:()=>void) {
    this.root.id='campaign-screen';this.root.className='campaign-screen mode-3d';this.root.hidden=true;
    this.root.setAttribute('aria-label','1815 欧洲战略作战沙盘');
    this.hover.hidden=true;
    this.viewport.append(this.labels,this.hover);
    this.root.append(this.viewport,this.chrome,this.menu);
    this.dossier=new BriefingDossier(this.root,{onLaunch:n=>{
      if(getNodeStatus(n,this.progress)==='locked')return;
      this.launchTimer=window.setTimeout(()=>{this.close();this.cb.onStartCampaignBattle(n);},360);
    },onClose:()=>{this.lastCamera='';}});
    if(switchMode)mountMapSwitch(this.root,'3d',switchMode);
    document.body.append(this.root);
    this.installDebug();
  }
  get isOpen(){return this.visible;}
  get currentChapter():ChapterData|null{return this.atlas?.chapter??null;}

  private async data(){
    this.atlas??=await campaignAtlas();
    this.progress??=loadProgress(this.atlas.chapter.id,this.params);
    return this.atlas;
  }
  open(options:OpenOptions={}){return this.present(options);}
  private async present(options:OpenOptions,victory?:{previous:CampaignProgress;id:string}){
    const token=++this.epoch;
    const atlas=await this.data();if(token!==this.epoch)return;
    this.visible=true;this.root.hidden=false;document.body.classList.add('campaign-open');
    this.dossier.close();
    if(!this.table){
      this.chrome.innerHTML=campaignChromeMarkup(atlas.chapter);
      this.scaleText=this.chrome.querySelector('#cm-scale-text')!;
      this.compass=this.chrome.querySelector('.campaign-compass')!;
      const north=document.createElement('button');
      north.type='button';north.id='cm-north';north.setAttribute('aria-label','复位正北并调节俯仰角');north.title='复位正北 · 俯视 / 斜视';north.textContent='北';
      this.chrome.querySelector('.campaign-zoom-controls')!.append(north);
      this.chrome.querySelector('.leg-hint')!.textContent='拖动平移 · 右拖环绕 · 双指旋转缩放';
      this.buildLabels(atlas);this.bind();
      this.table=new WarTable(atlas,this.viewport,this.progress,{hover:id=>this.setHover(id),select:id=>this.select(id),overlay:s=>this.overlay(s)},victory);
    }else if(victory)this.table.progress(this.progress,victory.id);
    this.setMenu(options.showMenu??true);
    if(options.focusNodeId)this.table.focusNode(options.focusNodeId,false,true);
    else if(this.menuVisible)this.table.overview(options.playIntro&&!this.params.skipIntro,true,true);
    else this.table.chapter(true);
    this.lastCamera='';
  }
  async openFromStartup(onProgress?:LoadingProgress){
    const u=this.params,direct=u.viewCampaign||!!(u.focus||u.hover||u.brief||u.progress);
    onProgress?.(0.2,'正在展开三维欧洲军机战桌…');
    await this.open({showMenu:!direct,playIntro:!direct,focusNodeId:u.focus??u.brief??u.hover});
    onProgress?.(0.92,'三维地形与微缩棋子已落位');
    if(!this.table){onProgress?.(1,'战略地图已就绪');return;}
    if(u.hover){this.setHover(u.hover);this.urlHover=true;}
    if(u.brief)this.brief(u.brief,true);
    onProgress?.(1,'3D 欧洲战略沙盘已就绪');
  }
  close(){
    ++this.epoch;this.visible=false;
    clearTimeout(this.launchTimer);this.events?.abort();this.events=undefined;
    this.table?.dispose();this.table=null;
    this.dossier.close();this.hover.hidden=true;this.hovered=null;this.urlHover=false;
    this.viewport.classList.remove('dragging');
    this.root.hidden=true;document.body.classList.remove('campaign-open');
  }
  destroy(){this.close();this.root.remove();}
  async returnFromBattle(id:string,won:boolean):Promise<CampaignVictoryDelta>{
    const atlas=await this.data();
    const previous=this.progress;
    const delta=recordCampaignBattle(id,won,atlas.chapter,previous);
    this.progress=delta.progress;
    await this.present({showMenu:false,focusNodeId:id},won?{previous,id}:undefined);
    return delta;
  }
  enterChapter1(){if(!this.table)return;this.dossier.close();this.setMenu(false);this.table.chapter();}
  showMenuOverlay(){if(!this.table)return;this.dossier.close();this.setMenu(true);this.table.overview(false,false,true);}
  resetCampaignProgress(){
    if(!this.atlas)return;
    this.progress=resetProgress(this.atlas.chapter.id);this.dossier.close();this.table?.progress(this.progress);this.refresh();
  }
  captureView():CampaignViewState{
    return {...this.table!.cam,menu:this.menuVisible,brief:this.dossier.currentNodeId,progress:structuredClone(this.progress)};
  }
  restoreView(view:CampaignViewState){
    if(!this.table)return;
    if(JSON.stringify(this.progress)!==JSON.stringify(view.progress))this.table.progress(view.progress);
    this.progress=view.progress;this.setMenu(view.menu);
    this.table.setMapCamera(view.cx,view.cy,view.zoom,view.pitch??(view.menu?44:50),view.yaw??0);
    if(view.brief)this.brief(view.brief,false,false);
  }
  private setMenu(show:boolean){
    this.menuVisible=show;this.menu.hidden=!show;this.root.classList.toggle('menu-overlay-active',show);
    this.chrome.querySelector<HTMLElement>('.campaign-topbar')!.hidden=show;
    this.chrome.querySelector<HTMLElement>('.campaign-legend')!.hidden=show;
    this.urlHover=false;this.setHover(null);this.refresh();
  }
  private refresh(){
    if(!this.atlas)return;
    const chapter=this.atlas.chapter;
    this.menu.innerHTML=campaignMenuMarkup(this.progress.conquered.length,chapter.nodes.length,
      !!localStorage.getItem('1815-last-replay')&&!!this.cb.onReplayLast,document.body.classList.contains('in-battle'));
    this.chrome.querySelector('#cm-progress-text')!.textContent='已克复 '+this.progress.conquered.length+' / '+chapter.nodes.length;
    for(const n of chapter.nodes){
      const b=this.buttons.get(n.id)!;const status=getNodeStatus(n,this.progress);
      b.dataset.status=status;b.setAttribute('aria-disabled',String(status==='locked'));
    }
    this.lastCamera='';
  }
  private bind(){
    this.events=new AbortController();const options={signal:this.events.signal};
    const leave=(action:(()=>void)|undefined)=>{if(action){this.close();action();}};
    const actions:Record<string,()=>void>={
      'cm-campaign':()=>this.enterChapter1(),'cm-focus-ch1':()=>this.enterChapter1(),'cm-area':()=>this.enterChapter1(),
      'cm-view-eu':()=>{this.dossier.close();this.table?.overview();},'cm-back-menu':()=>this.showMenuOverlay(),
      'cm-north':()=>this.table?.north(),'cm-zoom-in':()=>this.table?.zoomBy(1.32),'cm-zoom-out':()=>this.table?.zoomBy(1/1.32),
      'cm-top-reset':()=>this.resetCampaignProgress(),'cm-reset':()=>this.resetCampaignProgress(),
      'cm-command':()=>leave(this.cb.onOpenCustomCommand),'cm-sandbox':()=>leave(this.cb.onOpenSandbox),
      'cm-spectator':()=>leave(this.cb.onOpenSpectator),'cm-settings':()=>leave(this.cb.onOpenSettings),
      'cm-replay':()=>leave(this.cb.onReplayLast),'cm-resume':()=>leave(this.cb.onResumeBattle),'cm-eldritch':triggerEldritchAwakenTease,
    };
    this.root.addEventListener('click',e=>{const id=(e.target as Element).closest('button')?.id;if(id)actions[id]?.();},options);
    this.labels.addEventListener('pointerover',e=>{
      const id=(e.target as Element).closest<HTMLElement>('[data-node-id]')?.dataset.nodeId;
      if(id){this.urlHover=false;this.setHover(id);}
    },options);
    this.labels.addEventListener('focusin',e=>this.setHover((e.target as HTMLElement).dataset.nodeId??null),options);
    this.labels.addEventListener('focusout',()=>this.setHover(null),options);
    this.root.addEventListener('keydown',e=>{
      if(e.key==='Escape'&&this.dossier.isOpen){this.dossier.close();this.urlHover=false;this.setHover(null);}
    },options);
  }

  private select(id:string){
    if(this.menuVisible){this.enterChapter1();return;}
    const n=this.atlas?.chapter.nodes.find(n=>n.id===id);
    if(n&&getNodeStatus(n,this.progress)!=='locked')this.brief(id);
  }
  private brief(id:string,snap=false,focus=true){
    const chapter=this.atlas?.chapter,n=chapter?.nodes.find(n=>n.id===id);if(!chapter||!n)return;
    this.urlHover=false;this.setHover(null);
    this.dossier.open(n,chapter,getNodeStatus(n,this.progress));
    if(focus)this.table?.focusNode(id,true,snap);
  }
  private setHover(id:string|null){
    if((this.urlHover&&!id)||!this.table)return;
    if(this.menuVisible||this.dossier.isOpen)id=null;
    if(this.hovered===id)return;
    const n=this.atlas?.chapter.nodes.find(n=>n.id===id);
    this.hovered=this.table.hovered=n?.id??null;this.hover.hidden=!n;
    this.viewport.classList.toggle('over-piece',!!n);
    if(n){this.hover.innerHTML=campaignHoverMarkup(n,getNodeStatus(n,this.progress));this.placeHover();}
  }
  private placeHover(){
    if(!this.hovered||!this.table)return;
    const p=this.table.nodePosition(this.hovered);if(!p)return;
    this.hover.hidden=!p.visible;
    const w=this.hover.offsetWidth||248,h=this.hover.offsetHeight||214;
    const x=p.x+w+34>this.table.width ? p.x-w-22 : p.x+22;
    const y=Math.min(Math.max(14,p.y-h*.73),this.table.height-h-12);
    this.hover.style.transform='translate('+Math.max(8,x)+'px,'+Math.max(8,y)+'px)';
  }
  private buildLabels(atlas:Atlas){
    this.labels.replaceChildren();this.buttons.clear();this.labelsGeo=[];
    const label=(name:string,fr:string,lon:number,lat:number,cls:string,min:number,max:number)=>{
      const [x,z]=atlas.terrain.geo(lon,lat),el=div('map-geo-label '+cls);
      el.innerHTML='<span class="geo-cn">'+name+'</span><span class="geo-lat">'+fr+'</span>';
      this.labels.append(el);
      this.labelsGeo.push({el,x,z,y:Math.max(.03,atlas.terrain.terrainHeightAtXZ(x,z)+.05),min,max,w:0,h:0});
    };
    const powers=['france','britain','prussia-east','austria','russia-poland'];
    const rank=(id:string)=>powers.includes(id)?powers.indexOf(id):powers.length;
    const borders=[...atlas.borders.features].sort((a,b)=>rank(a.properties.id)-rank(b.properties.id));
    for(const {properties:p} of borders)label(p.name,p.nameFr,p.labelLon,p.labelLat,'country faction-'+p.faction,33,210);
    for(const n of atlas.chapter.seaLabels)label(n.name,n.nameFr,n.lon,n.lat,'sea',22,215);
    for(const n of atlas.chapter.riverLabels)label(n.name,n.nameFr,n.lon,n.lat,'river',10,64);
    for(const n of atlas.chapter.futureChapters)label(n.name,n.nameFr,n.lon,n.lat,'future-chapter',28,115);
    for(const n of atlas.chapter.nodes){
      const el=document.createElement('button');el.type='button';el.className='campaign-node terrain-node';el.dataset.nodeId=n.id;
      el.setAttribute('aria-label',n.name+' ('+n.nameFr+') · '+KIND_LABEL[n.kind]);
      el.innerHTML='<span class="node-label"><b>'+n.name+'</b><small>'+n.nameFr+'</small></span>';
      this.labels.append(el);this.buttons.set(n.id,el);
    }
    this.overviewPin=document.createElement('button');this.overviewPin.type='button';this.overviewPin.id='cm-area';
    this.overviewPin.className='theatre-pin';this.overviewPin.textContent='比利时战区';this.labels.append(this.overviewPin);
    const measure=()=>{
      for(const {el} of this.labelsGeo)el.hidden=false;
      for(const l of this.labelsGeo){
        // Layout widths include the longer of the two scripts and its CSS letter spacing.
        l.w=l.el.offsetWidth+12;l.h=l.el.offsetHeight+8;
      }
      this.lastCamera='';
      if(this.table)this.overlay(this.table);
    };
    measure();
    const layer=this.overviewPin;
    void document.fonts.ready.then(()=>{if(layer.isConnected&&this.table)measure();});
  }
  private overlay(s:WarTable){
    const p=s.pose;
    const key=[p.x,p.z,p.distance,p.yaw,p.pitch,s.width,s.height].map(v=>v.toFixed(4)).join('/');
    if(key===this.lastCamera)return;
    this.lastCamera=key;
    const boxes:{x:number;y:number;w:number;h:number}[]=[];
    const free=(x:number,y:number,w:number,h:number)=>!boxes.some(b=>Math.abs(b.x-x)*2<b.w+w&&Math.abs(b.y-y)*2<b.h+h);
    const place=(el:HTMLElement,x:number,y:number,scale=1)=>{
      el.style.transform='translate('+x.toFixed(1)+'px,'+y.toFixed(1)+'px) translate(-50%,-50%) scale('+scale.toFixed(2)+')';
    };
    const pieceBoxes:typeof boxes=[];
    for(const n of this.atlas!.chapter.nodes){
      const el=this.buttons.get(n.id)!,v=s.nodePosition(n.id)!;
      el.hidden=this.menuVisible||p.distance>37||!v.visible;
      if(el.hidden)continue;
      const pieceRadius=s.height*.54/p.distance;
      pieceBoxes.push({x:v.x,y:v.y,w:2*pieceRadius,h:2*pieceRadius});
      const dir=(n.labelOffset?.[0]??0)<0?-1:1;
      const w=Math.max(64,n.nameFr.length*5.8+12),h=31;
      const dx=Math.min(57,Math.max(24,80/p.distance*6));
      const dy=['bruxelles','charleroi','quatre-bras'].includes(n.id)?-23:20;
      let x=v.x+dir*(w*.49+dx),y=v.y+dy;
      for(const off of [0,-33,33,-66,66])if(free(x,y+off,w,h)){y+=off;break;}
      x=Math.max(w/2+3,Math.min(s.width-w/2-3,x)); boxes.push({x,y,w,h});
      place(el,x,y);el.style.setProperty('--leader-x',(v.x-x)+'px');el.style.setProperty('--leader-y',(v.y-y)+'px');
      const angle=Math.atan2(v.y-y,v.x-x);
      el.style.setProperty('--leader-angle',angle+'rad');el.style.setProperty('--leader-length',Math.hypot(v.x-x,v.y-y)+'px');
    }
    const b=s.nodePosition('charleroi')!;
    this.overviewPin.hidden=!b.visible||p.distance<=37;
    if(!this.overviewPin.hidden){place(this.overviewPin,b.x,b.y-12);boxes.push({x:b.x,y:b.y-12,w:83,h:31});}
    if(this.menuVisible){
      const rect=this.menu.querySelector('.empire-menu-stack')!.getBoundingClientRect();
      boxes.push({x:rect.x+rect.width/2,y:rect.y+rect.height/2,w:rect.width+8,h:rect.height+8});
    }
    const scale=Math.max(.68,Math.min(1.03,1.02-(p.distance-42)*.0018));
    boxes.push(...pieceBoxes);
    for(const l of this.labelsGeo){
      const v=s.project(l.x,l.y,l.z);
      const w=l.w*scale,h=l.h*scale;
      l.el.hidden=true;
      if(!v.visible||p.distance<l.min||p.distance>l.max)continue;
      for(const [dx,dy] of [[0,0],[0,-h*.52],[0,h*.52],[-12,0],[12,0]]){
        const x=v.x+dx,y=v.y+dy;
        if(x<w/2||x>s.width-w/2||y<h/2||y>s.height-h/2||!free(x,y,w,h))continue;
        l.el.hidden=false;place(l.el,x,y,scale);boxes.push({x,y,w,h});break;
      }
    }
    this.scaleText.textContent=s.scaleKm();this.compass.style.transform='rotate('+p.yaw+'rad)';
    this.placeHover();
  }
  private installDebug(){
    Object.assign(window,{__campaignDebug:{
      isOpen:()=>this.visible,isMenuVisible:()=>this.menuVisible,getCamera:()=>this.table?.cam,
      setCamera:(x:number,y:number,z:number)=>this.table?.setMapCamera(x,y,z),
      project:(lon:number,lat:number)=>this.atlas?.projection([lon,lat]),
      getNodeCoords:()=>this.atlas?.chapter.nodes.map(n=>({id:n.id,lat:n.lat,lon:n.lon,px:this.atlas!.projection([n.lon,n.lat]),status:getNodeStatus(n,this.progress)}))??[],
      getProgress:()=>structuredClone(this.progress),
      triggerVictoryAnimPreview:(id:string,frac=.5)=>{
        if(!this.atlas?.chapter.nodes.some(n=>n.id===id))return;
        this.progress={...this.progress,conquered:[...new Set([...this.progress.conquered,id])]};
        this.table?.progress(this.progress,id,frac);this.refresh();
      },
      openBriefing:(id:string)=>this.brief(id),enterChapter1:()=>this.enterChapter1(),showMenu:()=>this.showMenuOverlay(),
    }});
  }
}

export class CampaignMapSwitcher {
  private active:CampaignMap3dScreen|CampaignMapScreen;
  private mode:'3d'|'2d';
  private changing=false;
  private angles:{pitch?:number;yaw?:number}={};
  constructor(private cb:CampaignMapCallbacks){
    this.mode=new URL(location.href).searchParams.get('map')==='2d'?'2d':'3d';
    this.active=this.create();
  }
  private create(){
    const toggle=()=>void this.switchMode();
    return this.mode==='3d'?new CampaignMap3dScreen(this.cb,toggle):new CampaignMapScreen(this.cb,toggle);
  }
  private url(){
    const url=new URL(location.href);
    if(this.mode==='2d')url.searchParams.set('map','2d');else url.searchParams.delete('map');
    history.replaceState(history.state,'',url);
  }
  private async withFallback(action:(s:CampaignMapScreen|CampaignMap3dScreen)=>Promise<void>){
    const target=this.active;
    try{await action(target);}
    catch(error){
      if(this.mode==='2d'||this.active!==target)throw error;
      console.warn('三维战桌初始化失败，已切换铜版地图。',error);
      target.destroy();this.mode='2d';this.active=this.create();this.url();await action(this.active);
    }
  }
  private async switchMode(){
    if(this.changing||!this.active.isOpen)return;
    this.changing=true;
    try{
      const view=this.active.captureView();
      if(this.mode==='3d')this.angles={pitch:view.pitch,yaw:view.yaw};
      this.active.destroy();this.mode=this.mode==='2d'?'3d':'2d';this.active=this.create();
      await this.withFallback(async s=>{await s.open({showMenu:view.menu});s.restoreView({...view,...this.angles});});
      this.url();
    }finally{this.changing=false;}
  }
  get isOpen(){return this.active.isOpen;}
  get currentChapter(){return this.active.currentChapter;}
  openFromStartup(onProgress?:LoadingProgress){return this.withFallback(s=>s.openFromStartup(onProgress));}
  open(options?:OpenOptions){return this.withFallback(s=>s.open(options));}
  close(){this.active.close();}
  returnFromBattle(id:string,won:boolean){return this.active.returnFromBattle(id,won);}
  enterChapter1(){this.active.enterChapter1();}
  showMenuOverlay(){this.active.showMenuOverlay();}
  resetCampaignProgress(){this.active.resetCampaignProgress();}
}
export const createCampaignMapScreen=(cb:CampaignMapCallbacks)=>new CampaignMapSwitcher(cb);

