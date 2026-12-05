import {CampaignMapScreen,type CampaignMapCallbacks} from './campaignMap';
import {BriefingDossier} from './briefingDossier';
import {openEldritchSealDossier} from './eldritchTease';
import {
  campaignMenuMarkup,
  campaignChromeMarkup,
  campaignHoverMarkup,
  formatCampaignPlaqueMedals,
  formatCampaignPlaqueMedalsShort,
  liveArmyTagMarkup,
  liveBattleBubbleMarkup,
  liveBattleModalMarkup,
  liveOutcomeBannerMarkup,
  liveTelegraphListMarkup,
  liveTheaterChromeMarkup,
  mountMapSwitch,
  type CampaignViewState,
} from './campaignMapUi';
import type {LoadingProgress} from '../ui/loadingProgress';
import {
  getCampaignMedalStats,
  getNodeMedal,
  getNodeStatus,
  KIND_LABEL,
  loadProgress,
  parseCampaignUrlParams,
  recordCampaignBattle,
  registerActiveChapter,
  resetProgress,
  type CampaignProgress,
  type ChapterData,
  type CampaignVictoryDelta,
} from './campaignState';
import {campaignAtlas,type Atlas} from './campaignMap3dTerrain';
import {WarTable} from './campaignMap3dScene';
import {
  formatMenCompact,
  formatTheaterClock,
  LiveTheaterEngine,
  type TheaterOutcome,
  type TheaterSpeed,
} from './liveTheater';

type OpenOptions={showMenu?:boolean;playIntro?:boolean;focusNodeId?:string|null};
interface Label {el:HTMLElement;x:number;y:number;z:number;min:number;max:number;w:number;h:number}
function div(cls:string) {const el=document.createElement('div');el.className=cls;return el;}

export class CampaignMap3dScreen {
  private readonly root=document.createElement('section');
  private readonly viewport=div('campaign-viewport');
  private readonly labels=div('campaign-overlay-layer');
  private readonly liveOverlay=div('live-theater-overlay');
  private readonly menu=div('campaign-menu-layer');
  private readonly chrome=div('campaign-chrome-layer');
  private readonly hover=div('campaign-hover-card');
  private readonly dossier:BriefingDossier;
  private readonly params=parseCampaignUrlParams();
  private atlas?:Atlas;
  private progress!:CampaignProgress;
  private theater?:LiveTheaterEngine;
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
  private armyTags=new Map<string,HTMLButtonElement>();
  private battleBubbles=new Map<string,HTMLButtonElement>();
  private leaderSvg?:SVGSVGElement;
  private lastLeaderMarkup='';
  private townLabelBoxes:{x:number;y:number;w:number;h:number}[]=[];
  private scaleText!:HTMLElement;
  private compass!:HTMLElement;
  private lastCamera='';
  private overviewPin!:HTMLButtonElement;

  // Live theater UI state
  private selectedArmyId:string|null='fr_imperial';
  private openBattleModalId:string|null=null;
  private pendingLiveBattleId:string|null=null;
  private preBattleSpeed:TheaterSpeed=1;
  private lastNonZeroSpeed:TheaterSpeed=1;
  private telegraphCollapsed=typeof window!=='undefined'&&(window.innerWidth<=860||window.innerHeight<=520);
  private telegraphUserToggled=false;
  private telegraphDirty=true;
  private hudAccum=0;
  private statusFlashTimer=0;
  private statusFlashText='';

  constructor(private cb:CampaignMapCallbacks,switchMode?:()=>void) {
    this.root.id='campaign-screen';this.root.className='campaign-screen mode-3d';this.root.hidden=true;
    this.root.setAttribute('aria-label','1815 欧洲战略作战沙盘');
    this.hover.hidden=true;
    this.viewport.append(this.labels,this.liveOverlay,this.hover);
    this.root.append(this.viewport,this.chrome,this.menu);
    this.dossier=new BriefingDossier(this.root,{onLaunch:n=>{
      this.theater?.setSpeed(0);
      this.pendingLiveBattleId=null;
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
    registerActiveChapter(this.atlas.chapter);
    this.progress??=loadProgress(this.atlas.chapter.id,this.params);
    if(!this.theater){
      this.theater=new LiveTheaterEngine(this.atlas.chapter,{
        onTownOwnerChange:(nodeId)=>{
          this.syncBoardOwnership(nodeId);
          this.refreshLiveHud(true);
        },
        onBattleStarted:()=>{
          this.refreshLiveHud(true);
        },
        onBattleEnded:(battle)=>{
          if(this.openBattleModalId===battle.id)this.closeBattleModal();
          this.refreshLiveHud(true);
        },
        onTelegraph:()=>{
          this.telegraphDirty=true;
        },
        onOutcomeChange:(outcome)=>{
          this.renderOutcomeBanner(outcome);
          this.refreshLiveHud(true);
        },
      });
    }
    return this.atlas;
  }

  private buildVisualProgress():CampaignProgress {
    const base=this.progress;
    if(!this.theater||!this.atlas)return base;
    const conquered:string[]=[];
    const failed:string[]=[];
    for(const n of this.atlas.chapter.nodes){
      if(this.theater.owners[n.id]==='france')conquered.push(n.id);
      else failed.push(n.id);
    }
    return {
      ...base,
      conquered,
      failed,
    };
  }

  private syncBoardOwnership(changedNodeId?:string){
    if(!this.table||!this.theater)return;
    const visual=this.buildVisualProgress();
    const stamp=changedNodeId&&this.theater.owners[changedNodeId]==='france'?changedNodeId:undefined;
    this.table.progress(visual,stamp);
    this.refreshTownButtons();
  }

  open(options:OpenOptions={}){return this.present(options);}
  private async present(options:OpenOptions,victory?:{previous:CampaignProgress;id:string}){
    const token=++this.epoch;
    const atlas=await this.data();if(token!==this.epoch)return;
    this.visible=true;this.root.hidden=false;document.body.classList.add('campaign-open');
    this.dossier.close();
    const visualProgress=this.buildVisualProgress();
    if(!this.table){
      this.chrome.innerHTML=campaignChromeMarkup(atlas.chapter)+liveTheaterChromeMarkup();
      if(!this.telegraphUserToggled&&typeof window!=='undefined'&&(window.innerWidth<=860||window.innerHeight<=520)){
        this.telegraphCollapsed=true;
      }
      this.syncTelegraphCollapsedState();
      this.scaleText=this.chrome.querySelector('#cm-scale-text')!;
      this.compass=this.chrome.querySelector('.campaign-compass')!;
      const north=document.createElement('button');
      north.type='button';north.id='cm-north';north.setAttribute('aria-label','复位正北并调节俯仰角');north.title='复位正北 · 俯视 / 斜视';north.textContent='北';
      this.chrome.querySelector('.campaign-zoom-controls')!.append(north);
      this.syncLegendHint();
      this.buildLabels(atlas);
      this.buildLiveOverlayNodes();
      this.bind();
      this.table=new WarTable(
        atlas,
        this.viewport,
        visualProgress,
        {
          hover:id=>this.setHover(id),
          select:id=>this.select(id),
          overlay:s=>this.overlay(s),
          tick:(s,dt,t)=>this.onSceneTick(s,dt,t),
          selectArmy:armyId=>this.onSelectArmy(armyId),
          selectBattle:battleId=>this.openBattleModal(battleId),
        },
        victory,
      );
    }else if(victory){
      this.table.progress(visualProgress,victory.id);
    }
    this.setMenu(options.showMenu??true);
    if(options.focusNodeId)this.table.focusNode(options.focusNodeId,false,true);
    else if(this.menuVisible)this.table.overview(options.playIntro&&!this.params.skipIntro,true,true);
    else this.table.chapter(true);
    this.lastCamera='';
    this.telegraphDirty=true;
    this.refreshLiveHud(true);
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
    this.dossier.close();this.closeBattleModal();
    this.hover.hidden=true;this.hovered=null;this.urlHover=false;
    this.viewport.classList.remove('dragging');
    this.root.hidden=true;document.body.classList.remove('campaign-open');
  }
  destroy(){this.close();this.root.remove();}

  async returnFromBattle(id:string,won:boolean):Promise<CampaignVictoryDelta>{
    const atlas=await this.data();
    const previous=this.progress;
    const delta=recordCampaignBattle(id,won,atlas.chapter,previous);
    this.progress=delta.progress;
    if(this.theater){
      if(this.pendingLiveBattleId){
        const resolvedId=this.pendingLiveBattleId;
        this.pendingLiveBattleId=null;
        this.theater.resolvePlayerBattle(resolvedId,won);
        if(this.theater.outcome==='ongoing'){
          this.theater.setSpeed(this.preBattleSpeed||1);
        }
      }else{
        this.theater.applyStandaloneBattleResult(id,won);
        if(this.theater.outcome==='ongoing'&&this.theater.speed===0){
          this.theater.setSpeed(1);
        }
      }
    }
    await this.present({showMenu:false,focusNodeId:id},won?{previous,id}:undefined);
    return delta;
  }

  enterChapter1(){
    if(!this.table)return;
    this.dossier.close();
    this.selectedArmyId='fr_imperial';
    if(this.theater&&this.theater.outcome==='ongoing'&&this.theater.speed===0){
      this.theater.setSpeed(this.lastNonZeroSpeed||1);
    }
    this.setMenu(false);
    this.table.chapter();
    this.refreshLiveHud(true);
  }

  showMenuOverlay(){
    if(!this.table)return;
    this.dossier.close();
    this.closeBattleModal();
    if(this.theater&&this.theater.speed>0){
      this.lastNonZeroSpeed=this.theater.speed;
      this.theater.setSpeed(0);
    }
    this.setMenu(true);
    this.table.overview(false,false,true);
  }

  resetCampaignProgress(){
    if(!this.atlas)return;
    this.progress=resetProgress(this.atlas.chapter.id);
    this.theater?.reset();
    this.selectedArmyId='fr_imperial';
    this.pendingLiveBattleId=null;
    this.closeBattleModal();
    this.renderOutcomeBanner('ongoing');
    this.dossier.close();
    this.syncBoardOwnership();
    this.refresh();
    this.telegraphDirty=true;
    this.refreshLiveHud(true);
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
    const clockBar=this.chrome.querySelector<HTMLElement>('#lt-clock-bar');
    if(clockBar)clockBar.hidden=show;
    const tgPanel=this.chrome.querySelector<HTMLElement>('#lt-telegraph-panel');
    if(tgPanel)tgPanel.hidden=show;
    const orderBanner=this.chrome.querySelector<HTMLElement>('#lt-order-banner');
    if(orderBanner)orderBanner.hidden=show||(!this.selectedArmyId&&!this.statusFlashText);
    if(show){
      if(this.theater&&this.theater.speed>0){
        this.lastNonZeroSpeed=this.theater.speed;
        this.theater.setSpeed(0);
      }
      this.closeBattleModal();
    }else if(this.theater&&this.theater.outcome==='ongoing'&&this.theater.speed===0){
      this.theater.setSpeed(this.lastNonZeroSpeed||1);
    }
    this.urlHover=false;this.setHover(null);this.refresh();
  }

  private refreshTownButtons(){
    if(!this.atlas)return;
    for(const n of this.atlas.chapter.nodes){
      const b=this.buttons.get(n.id);
      if(!b)continue;
      const owner=this.theater?.owners[n.id];
      if(owner){
        b.dataset.owner=owner;
        b.dataset.status=owner==='france'?'conquered':'available';
        b.setAttribute('aria-disabled','false');
      }else{
        const status=getNodeStatus(n,this.progress);
        b.dataset.status=status;
        b.setAttribute('aria-disabled',String(status==='locked'));
      }
    }
  }

  private isTouchOrCompactViewport():boolean{
    if(typeof window==='undefined')return false;
    return window.innerWidth<=900||Boolean(window.matchMedia?.('(pointer: coarse) and (hover: none)').matches);
  }

  private syncLegendHint(){
    const hint=this.chrome.querySelector('.leg-hint');
    if(!hint)return;
    hint.textContent=this.isTouchOrCompactViewport()
      ?'单指平移 · 双指缩放旋转 · 点击气泡介入'
      :'拖动平移 · 右拖环绕 · 空格暂停/继续';
  }

  private syncTelegraphCollapsedState(){
    const panel=this.chrome.querySelector<HTMLElement>('#lt-telegraph-panel');
    const toggleBtn=this.chrome.querySelector<HTMLButtonElement>('#lt-telegraph-toggle');
    if(panel)panel.classList.toggle('collapsed',this.telegraphCollapsed);
    if(toggleBtn){
      toggleBtn.textContent=this.telegraphCollapsed?'展开':'收起';
      toggleBtn.setAttribute('aria-expanded',String(!this.telegraphCollapsed));
    }
  }

  private refresh(){
    if(!this.atlas)return;
    const chapter=this.atlas.chapter;
    const counts=this.theater?.getTownCounts()??{frTowns:this.progress.conquered.length,coTowns:chapter.nodes.length-this.progress.conquered.length,totalTowns:chapter.nodes.length};
    this.menu.innerHTML=campaignMenuMarkup(counts.frTowns,chapter.nodes.length,
      !!localStorage.getItem('1815-last-replay')&&!!this.cb.onReplayLast,document.body.classList.contains('in-battle'));
    const progEl=this.chrome.querySelector('#cm-progress-text');
    if(progEl)progEl.textContent='法军控制 '+counts.frTowns+' / '+chapter.nodes.length;
    const medalEl=this.chrome.querySelector('#cm-medal-text');
    if(medalEl)medalEl.textContent=formatCampaignPlaqueMedals(this.progress);
    const medalShortEl=this.chrome.querySelector('#cm-medal-short');
    if(medalShortEl)medalShortEl.textContent=formatCampaignPlaqueMedalsShort(this.progress);
    if(!this.telegraphUserToggled&&typeof window!=='undefined'&&(window.innerWidth<=600||window.innerHeight<=480)){
      this.telegraphCollapsed=true;
    }
    this.syncTelegraphCollapsedState();
    this.syncLegendHint();
    this.refreshTownButtons();
    this.lastCamera='';
  }

  private setSpeed(speed:TheaterSpeed){
    if(!this.theater)return;
    if(speed>0)this.lastNonZeroSpeed=speed;
    this.theater.setSpeed(speed);
    this.refreshLiveHud(true);
  }

  private togglePause(){
    if(!this.theater)return;
    if(this.theater.speed===0){
      if(this.theater.outcome==='ongoing')this.setSpeed(this.lastNonZeroSpeed||1);
    }else{
      this.setSpeed(0);
    }
  }

  private flashStatus(text:string,duration=3.2){
    this.statusFlashText=text;
    this.statusFlashTimer=duration;
    this.updateOrderBanner();
  }

  private updateOrderBanner(){
    const banner=this.chrome.querySelector<HTMLElement>('#lt-order-banner');
    const textEl=this.chrome.querySelector<HTMLElement>('#lt-order-text');
    const deselectBtn=this.chrome.querySelector<HTMLButtonElement>('#lt-deselect-player');
    if(!banner||!textEl||!this.theater)return;
    if(this.menuVisible){banner.hidden=true;return;}
    const player=this.theater.getPlayerArmy();
    const isSel=this.selectedArmyId===player.id;
    banner.hidden=false;
    banner.classList.toggle('is-selected',isSel);
    const compact=typeof window!=='undefined'&&window.innerWidth<=640;
    if(this.statusFlashText){
      textEl.textContent=this.statusFlashText;
    }else if(isSel){
      if(player.state==='fighting'){
        textEl.textContent=compact
          ?`主力在${this.theater.getNodeName(player.nodeId)}激战 · 点气泡亲临指挥`
          :`帝国北方军团主力正在${this.theater.getNodeName(player.nodeId)}激战（${Math.round(player.men).toLocaleString()}人）· 点击战区气泡可亲临 3D 指挥！`;
      }else if(player.state==='marching'&&player.targetNodeId){
        textEl.textContent=compact
          ?`主力开赴${this.theater.getNodeName(player.targetNodeId)} · 点城镇可改道`
          :`已选中帝国北方军团主力（${Math.round(player.men).toLocaleString()}人）正开赴${this.theater.getNodeName(player.targetNodeId)} · 点击任意城镇可改道！`;
      }else{
        textEl.textContent=compact
          ?`已选主力(${formatMenCompact(player.men)})：点城镇调兵 · 点气泡介入`
          :`已选中帝国北方军团主力（${Math.round(player.men).toLocaleString()}人）：点击地图任意城镇或战区气泡即可调兵出击！`;
      }
    }else{
      textEl.textContent=compact
        ?'城镇检视模式 · 点主力棋子可重新调兵'
        :'城镇检视模式：点击城镇查看卷宗简报，点击「瓦卢瓦主力」或地图棋子重新下达行军令';
    }
    if(deselectBtn){
      deselectBtn.textContent=isSel?(compact?'检视':'检视城镇'):(compact?'选主力':'选中主力');
    }
  }

  private onSceneTick(scene:WarTable,dt:number,t:number){
    if(!this.theater)return;
    const showLive=!this.menuVisible&&scene.pose.distance<=45;
    scene.setLiveVisible(showLive);
    if(!this.menuVisible){
      this.theater.tick(dt);
    }
    scene.syncLiveTheater(this.theater,this.selectedArmyId,t,dt);
    if(this.statusFlashTimer>0){
      this.statusFlashTimer-=dt;
      if(this.statusFlashTimer<=0){
        this.statusFlashText='';
        this.updateOrderBanner();
      }
    }
    this.hudAccum+=dt;
    if(this.hudAccum>=0.22){
      this.hudAccum=0;
      this.refreshLiveHud(false);
    }
  }

  private refreshLiveHud(force:boolean){
    if(!this.theater||!this.atlas)return;
    const clock=formatTheaterClock(this.theater.elapsedHours);
    const counts=this.theater.getTownCounts();

    const clockTextEl=this.chrome.querySelector('#lt-clock-text');
    if(clockTextEl)clockTextEl.textContent=clock.clockText;
    const clockShortEl=this.chrome.querySelector('#lt-clock-text-short');
    if(clockShortEl)clockShortEl.textContent=`6/${clock.day} ${clock.timeLabel}`;
    const dotEl=this.chrome.querySelector('#lt-clock-dot');
    if(dotEl)dotEl.classList.toggle('running',this.theater.speed>0);

    const ratioFr=this.chrome.querySelector('#lt-ratio-fr');
    const ratioCo=this.chrome.querySelector('#lt-ratio-co');
    const ratioCompact=this.chrome.querySelector('#lt-ratio-compact');
    const ratioFill=this.chrome.querySelector<HTMLElement>('#lt-ratio-fill');
    if(ratioFr)ratioFr.textContent=`法 ${counts.frTowns}`;
    if(ratioCo)ratioCo.textContent=`${counts.coTowns} 联`;
    if(ratioCompact)ratioCompact.textContent=`法${counts.frTowns}:${counts.coTowns}联`;
    if(ratioFill)ratioFill.style.width=`${Math.round((counts.frTowns/Math.max(1,counts.totalTowns))*100)}%`;

    const progEl=this.chrome.querySelector('#cm-progress-text');
    if(progEl)progEl.textContent=`法军控制 ${counts.frTowns} / ${counts.totalTowns}`;

    this.chrome.querySelectorAll<HTMLButtonElement>('[data-lt-speed]').forEach(btn=>{
      const s=Number(btn.dataset.ltSpeed);
      btn.classList.toggle('active',s===this.theater!.speed);
    });

    // Update army floating tag contents
    for(const army of this.theater.armies){
      const el=this.armyTags.get(army.id);
      if(!el)continue;
      const isSel=this.selectedArmyId===army.id;
      el.classList.toggle('is-selected',isSel);
      el.classList.toggle('is-fighting',army.state==='fighting');
      el.classList.toggle('is-retreating',army.state==='retreating');
      el.innerHTML=liveArmyTagMarkup(army,isSel);
    }

    // Sync active live battle bubbles
    const activeBattles=this.theater.getActiveBattles();
    const activeIds=new Set(activeBattles.map(b=>b.id));
    for(const [id,el] of this.battleBubbles){
      if(!activeIds.has(id)){
        el.remove();
        this.battleBubbles.delete(id);
      }
    }
    for(const b of activeBattles){
      let el=this.battleBubbles.get(b.id);
      if(!el){
        el=document.createElement('button');
        el.type='button';
        el.className='live-battle-bubble';
        el.dataset.battleId=b.id;
        this.liveOverlay.append(el);
        this.battleBubbles.set(b.id,el);
      }
      const townName=this.theater.getNodeName(b.nodeId);
      el.setAttribute('aria-label',`${townName}激战中，点击介入指挥`);
      el.innerHTML=liveBattleBubbleMarkup(b,townName);
    }

    // Update live battle modal if currently open
    if(this.openBattleModalId){
      const b=this.theater.getBattle(this.openBattleModalId);
      const modal=this.chrome.querySelector<HTMLElement>('#lt-battle-modal');
      if(b&&b.active&&modal){
        modal.innerHTML=liveBattleModalMarkup(b,this.theater);
        modal.hidden=false;
      }else{
        this.closeBattleModal();
      }
    }

    // Update telegraph scroll when dirty
    if(this.telegraphDirty||force){
      this.telegraphDirty=false;
      const list=this.chrome.querySelector('#lt-telegraph-list');
      const countEl=this.chrome.querySelector('#lt-telegraph-count');
      if(list)list.innerHTML=liveTelegraphListMarkup(this.theater.telegraphs);
      if(countEl)countEl.textContent=String(this.theater.telegraphs.length);
    }

    this.updateOrderBanner();
  }

  private renderOutcomeBanner(outcome:TheaterOutcome){
    const el=this.chrome.querySelector<HTMLElement>('#lt-outcome-banner');
    if(!el||!this.theater)return;
    if(outcome==='ongoing'){
      el.hidden=true;
      el.innerHTML='';
      return;
    }
    const counts=this.theater.getTownCounts();
    const clock=formatTheaterClock(this.theater.elapsedHours);
    const medalStats=getCampaignMedalStats(this.progress);
    const remainingFrenchMen=this.theater.armies
      .filter(a=>a.faction==='france'&&a.men>0)
      .reduce((sum,a)=>sum+Math.round(a.men),0);
    const battleCount=Math.max(this.theater.battles.length,this.progress.conquered.length);
    el.innerHTML=liveOutcomeBannerMarkup(outcome,counts.frTowns,counts.coTowns,clock.clockText,{
      elapsedHours:this.theater.elapsedHours,
      totalTowns:counts.totalTowns,
      battleCount,
      remainingFrenchMen,
      goldEagles:medalStats.goldEagles,
      totalStars:medalStats.totalStars,
    });
    el.hidden=false;
  }

  private openBattleModal(battleId:string){
    if(!this.theater)return;
    const battle=this.theater.getBattle(battleId);
    if(!battle||!battle.active)return;
    this.dossier.close();
    this.setHover(null);
    this.openBattleModalId=battleId;
    const modal=this.chrome.querySelector<HTMLElement>('#lt-battle-modal');
    if(modal){
      modal.innerHTML=liveBattleModalMarkup(battle,this.theater);
      modal.hidden=false;
    }
    this.table?.focusGeo(battle.lon,battle.lat,13.5);
  }

  private closeBattleModal(){
    this.openBattleModalId=null;
    const modal=this.chrome.querySelector<HTMLElement>('#lt-battle-modal');
    if(modal){
      modal.hidden=true;
      modal.innerHTML='';
    }
  }

  private launchLiveBattleIntervention(battleId:string){
    if(!this.theater||!this.atlas)return;
    const battleNode=this.theater.buildBattleNode(battleId,this.atlas.chapter);
    if(!battleNode)return;
    this.preBattleSpeed=this.theater.speed>0?this.theater.speed:1;
    this.theater.setSpeed(0);
    this.pendingLiveBattleId=battleId;
    this.closeBattleModal();
    this.launchTimer=window.setTimeout(()=>{
      this.close();
      this.cb.onStartCampaignBattle(battleNode);
    },180);
  }

  private onSelectArmy(armyId:string){
    if(!this.theater||this.menuVisible)return;
    const army=this.theater.getArmy(armyId);
    if(!army)return;
    if(army.state==='fighting'&&army.battleId){
      this.openBattleModal(army.battleId);
      return;
    }
    if(army.isPlayer){
      this.selectedArmyId=this.selectedArmyId===army.id?null:army.id;
      if(this.selectedArmyId)this.table?.focusGeo(army.lon,army.lat,14.2);
      this.refreshLiveHud(true);
    }else{
      const sideLabel=army.faction==='france'?'友军':'联军';
      const dest=army.targetNodeId?` → 正开赴${this.theater.getNodeName(army.targetNodeId)}`:` · 驻防${this.theater.getNodeName(army.nodeId)}`;
      this.flashStatus(`${sideLabel}【${army.name}】${army.commander}（${Math.round(army.men).toLocaleString()}人${dest}）`);
      this.table?.focusGeo(army.lon,army.lat,14.2);
    }
  }

  private bind(){
    this.events=new AbortController();const options={signal:this.events.signal};
    const leave=(action:(()=>void)|undefined)=>{if(action){this.close();action();}};
    const actions:Record<string,()=>void>={
      'cm-campaign':()=>this.enterChapter1(),'cm-focus-ch1':()=>this.enterChapter1(),'cm-area':()=>this.enterChapter1(),
      'cm-view-eu':()=>{this.dossier.close();this.table?.overview();},'cm-back-menu':()=>this.showMenuOverlay(),
      'cm-north':()=>this.table?.north(),'cm-zoom-in':()=>this.table?.zoomBy(1.32),'cm-zoom-out':()=>this.table?.zoomBy(1/1.32),
      'cm-top-reset':()=>this.resetCampaignProgress(),'cm-reset':()=>this.resetCampaignProgress(),
      'lt-reset-theater':()=>this.resetCampaignProgress(),
      'lt-outcome-restart':()=>this.resetCampaignProgress(),
      'lt-outcome-continue':()=>{
        this.theater?.continueAfterOutcome();
        this.renderOutcomeBanner('ongoing');
        this.refreshLiveHud(true);
      },
      'lt-focus-player':()=>{
        if(!this.theater)return;
        const p=this.theater.getPlayerArmy();
        this.selectedArmyId=p.id;
        this.table?.focusGeo(p.lon,p.lat,13.6);
        this.refreshLiveHud(true);
      },
      'lt-deselect-player':()=>{
        this.selectedArmyId=this.selectedArmyId==='fr_imperial'?null:'fr_imperial';
        this.refreshLiveHud(true);
      },
      'lt-telegraph-toggle':()=>{
        this.telegraphUserToggled=true;
        this.telegraphCollapsed=!this.telegraphCollapsed;
        this.syncTelegraphCollapsedState();
      },
      'cm-command':()=>leave(this.cb.onOpenCustomCommand),'cm-sandbox':()=>leave(this.cb.onOpenSandbox),
      'cm-spectator':()=>leave(this.cb.onOpenSpectator),'cm-settings':()=>leave(this.cb.onOpenSettings),
      'cm-replay':()=>leave(this.cb.onReplayLast),'cm-resume':()=>leave(this.cb.onResumeBattle),
      'cm-eldritch':()=>openEldritchSealDossier(()=>leave(this.cb.onStartEldritch)),
    };

    this.root.addEventListener('click',e=>{
      const target=e.target as Element;

      // Speed selector buttons
      const speedBtn=target.closest<HTMLElement>('[data-lt-speed]');
      if(speedBtn){
        const spd=Number(speedBtn.dataset.ltSpeed) as TheaterSpeed;
        this.setSpeed(spd);
        return;
      }

      // Telegraph entry -> fly camera to event town
      const tgBtn=target.closest<HTMLElement>('[data-telegraph-node]');
      if(tgBtn?.dataset.telegraphNode){
        this.table?.focusNode(tgBtn.dataset.telegraphNode);
        return;
      }

      // Live battle intervention modal buttons
      const interveneBtn=target.closest<HTMLElement>('[data-lt-intervene]');
      if(interveneBtn?.dataset.ltIntervene){
        this.launchLiveBattleIntervention(interveneBtn.dataset.ltIntervene);
        return;
      }
      if(target.closest('[data-lt-modal-close]')||target.id==='lt-battle-modal'){
        this.closeBattleModal();
        return;
      }

      // Battle bubble click
      const bubbleBtn=target.closest<HTMLElement>('[data-battle-id]');
      if(bubbleBtn?.dataset.battleId){
        this.openBattleModal(bubbleBtn.dataset.battleId);
        return;
      }

      // Army tag click
      const armyBtn=target.closest<HTMLElement>('[data-army-id]');
      if(armyBtn?.dataset.armyId){
        this.onSelectArmy(armyBtn.dataset.armyId);
        return;
      }

      // Town dossier quick-info button
      const infoBtn=target.closest<HTMLElement>('[data-node-info]');
      if(infoBtn?.dataset.nodeInfo){
        e.stopPropagation();
        this.brief(infoBtn.dataset.nodeInfo);
        return;
      }

      const id=target.closest('button')?.id;
      if(id)actions[id]?.();
    },options);

    this.labels.addEventListener('pointerover',e=>{
      const id=(e.target as Element).closest<HTMLElement>('[data-node-id]')?.dataset.nodeId;
      if(id){this.urlHover=false;this.setHover(id);}
    },options);
    this.labels.addEventListener('focusin',e=>this.setHover((e.target as HTMLElement).dataset.nodeId??null),options);
    this.labels.addEventListener('focusout',()=>this.setHover(null),options);

    window.addEventListener('keydown',e=>{
      if(!this.visible)return;
      if(e.key==='Escape'){
        if(this.openBattleModalId){this.closeBattleModal();return;}
        if(this.dossier.isOpen){this.dossier.close();this.urlHover=false;this.setHover(null);return;}
      }
      if(e.code==='Space'&&!this.menuVisible&&!this.dossier.isOpen){
        const tag=(document.activeElement?.tagName??'').toLowerCase();
        if(tag==='input'||tag==='textarea'||tag==='select')return;
        e.preventDefault();
        this.togglePause();
      }
    },options);

    window.addEventListener('resize',()=>{
      if(!this.visible)return;
      this.syncLegendHint();
      if(!this.telegraphUserToggled&&(window.innerWidth<=600||window.innerHeight<=480)){
        this.telegraphCollapsed=true;
      }
      this.syncTelegraphCollapsedState();
      this.updateOrderBanner();
      this.lastCamera='';
    },options);
  }

  private select(id:string){
    if(this.menuVisible){this.enterChapter1();return;}
    const n=this.atlas?.chapter.nodes.find(n=>n.id===id);
    if(!n)return;
    if(this.theater&&this.selectedArmyId==='fr_imperial'){
      const player=this.theater.getPlayerArmy();
      const activeBattleHere=this.theater.getBattleAtNode(id);
      if(player.state==='fighting'&&activeBattleHere&&player.battleId===activeBattleHere.id){
        this.openBattleModal(activeBattleHere.id);
        return;
      }
      if(player.state==='idle'&&player.nodeId===id){
        if(activeBattleHere)this.openBattleModal(activeBattleHere.id);
        else this.brief(id);
        return;
      }
      const res=this.theater.orderPlayerArmy(id);
      if(res.ok){
        this.flashStatus(`军令已下达：瓦卢瓦主力正沿官道开赴${n.name}！`);
        this.refreshLiveHud(true);
      }else if(res.reason){
        this.flashStatus(res.reason);
      }
      return;
    }
    const activeBattle=this.theater?.getBattleAtNode(id);
    if(activeBattle){
      this.openBattleModal(activeBattle.id);
      return;
    }
    this.brief(id);
  }

  private brief(id:string,snap=false,focus=true){
    const chapter=this.atlas?.chapter,n=chapter?.nodes.find(n=>n.id===id);if(!chapter||!n)return;
    this.urlHover=false;this.setHover(null);
    this.closeBattleModal();
    const owner=this.theater?.owners[n.id];
    const effectiveStatus=owner?(owner==='france'?'conquered':'available'):getNodeStatus(n,this.progress);
    this.dossier.open(n,chapter,effectiveStatus,this.progress);
    if(focus)this.table?.focusNode(id,true,snap);
  }

  private setHover(id:string|null){
    if((this.urlHover&&!id)||!this.table)return;
    if(this.menuVisible||this.dossier.isOpen||this.openBattleModalId)id=null;
    if(this.hovered===id)return;
    const n=this.atlas?.chapter.nodes.find(n=>n.id===id);
    this.hovered=this.table.hovered=n?.id??null;this.hover.hidden=!n;
    this.viewport.classList.toggle('over-piece',!!n);
    if(n){
      const liveOwner=this.theater?.owners[n.id];
      const liveHint=this.selectedArmyId==='fr_imperial'?'点击调遣帝国主力前往':'点击查看战区简报';
      this.hover.innerHTML=campaignHoverMarkup(
        n,
        getNodeStatus(n,this.progress),
        getNodeMedal(this.progress,n.id),
        liveOwner,
        liveHint,
      );
      this.placeHover();
    }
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

  private buildLiveOverlayNodes(){
    this.liveOverlay.replaceChildren();
    this.armyTags.clear();
    this.battleBubbles.clear();
    this.lastLeaderMarkup='';
    const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
    svg.setAttribute('class','live-leader-layer');
    svg.setAttribute('aria-hidden','true');
    this.liveOverlay.append(svg);
    this.leaderSvg=svg;
    if(!this.theater)return;
    for(const army of this.theater.armies){
      const btn=document.createElement('button');
      btn.type='button';
      btn.className=`live-army-tag faction-${army.faction} sub-${army.subFaction}${army.isPlayer?' is-player':''}`;
      btn.dataset.armyId=army.id;
      btn.setAttribute('aria-label',`${army.name} · ${army.commander}`);
      btn.innerHTML=liveArmyTagMarkup(army,this.selectedArmyId===army.id);
      this.liveOverlay.append(btn);
      this.armyTags.set(army.id,btn);
    }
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
    // 比利时密集战区河名锚点微调：避开沙勒罗瓦西偏底座与那慕尔要塞底座
    const riverAnchorShift:Record<string,[number,number]>={Sambre:[-.17,-.065],Meuse:[.13,.045]};
    for(const n of atlas.chapter.riverLabels){
      const [dlon,dlat]=riverAnchorShift[n.nameFr]??[0,0];
      label(n.name,n.nameFr,n.lon+dlon,n.lat+dlat,'river',10,64);
    }
    for(const n of atlas.chapter.futureChapters)label(n.name,n.nameFr,n.lon,n.lat,'future-chapter',28,115);
    for(const n of atlas.chapter.nodes){
      const el=document.createElement('button');el.type='button';el.className='campaign-node terrain-node';el.dataset.nodeId=n.id;
      el.setAttribute('aria-label',n.name+' ('+n.nameFr+') · '+KIND_LABEL[n.kind]);
      el.innerHTML='<span class="node-label"><span class="node-label-text"><b>'+n.name+'</b><small>'+n.nameFr+'</small></span><span class="node-dossier-pin" data-node-info="'+n.id+'" title="查看城镇战役简报" aria-label="查看'+n.name+'简报">卷</span></span>';
      this.labels.append(el);this.buttons.set(n.id,el);
    }
    this.overviewPin=document.createElement('button');this.overviewPin.type='button';this.overviewPin.id='cm-area';
    this.overviewPin.className='theatre-pin';this.overviewPin.textContent='比利时战区';this.labels.append(this.overviewPin);
    const measure=()=>{
      for(const {el} of this.labelsGeo)el.hidden=false;
      for(const l of this.labelsGeo){
        l.w=l.el.offsetWidth+12;l.h=l.el.offsetHeight+8;
      }
      this.lastCamera='';
      if(this.table)this.overlay(this.table);
    };
    measure();
    const layer=this.overviewPin;
    void document.fonts.ready.then(()=>{if(layer.isConnected&&this.table)measure();});
  }

  private projectLiveOverlays(s:WarTable){
    if(!this.theater)return;
    const hideAll=this.menuVisible||s.pose.distance>45;
    const isCompact=s.width<=640;
    const isShortLandscape=s.height<=480&&!isCompact;
    const topSafe=isCompact?112:(isShortLandscape?96:140);
    const bottomSafe=isCompact?76:(isShortLandscape?52:68);
    const sideSafe=isCompact?6:12;

    // 预登记所有可见城镇标签碰撞框，确保气泡与军团牌绝不压住城镇按钮
    const occupied:{x:number;y:number;w:number;h:number}[]=this.townLabelBoxes.map(b=>({
      x:b.x,
      y:b.y,
      w:b.w+6,
      h:b.h+6,
    }));

    const isFree=(cx:number,cy:number,w:number,h:number)=>
      !occupied.some(b=>Math.abs(b.x-cx)*2<b.w+w&&Math.abs(b.y-cy)*2<b.h+h);

    const overlapCost=(cx:number,cy:number,w:number,h:number)=>{
      let area=0;
      for(const b of occupied){
        const ox=(b.w+w)*0.5-Math.abs(b.x-cx);
        if(ox<=0)continue;
        const oy=(b.h+h)*0.5-Math.abs(b.y-cy);
        if(oy<=0)continue;
        area+=ox*oy;
      }
      return area;
    };

    const placeWithRepulsion=(anchorX:number,anchorY:number,w:number,h:number,preferDy:number)=>{
      const minX=w*0.5+sideSafe;
      const maxX=Math.max(minX,s.width-w*0.5-sideSafe);
      const minY=topSafe+h;
      const maxY=Math.max(minY,s.height-bottomSafe);
      const clampX=(v:number)=>Math.max(minX,Math.min(maxX,v));
      const clampY=(v:number)=>Math.max(minY,Math.min(maxY,v));

      const baseX=clampX(anchorX);
      const baseY=clampY(anchorY+preferDy);

      // 广域多圈螺旋 + 上下左右弹性候选位
      const candidates:[number,number][]=[
        [baseX,baseY],
        [clampX(anchorX-w*0.55),baseY],
        [clampX(anchorX+w*0.55),baseY],
        [baseX,clampY(anchorY+h+18)],
      ];
      const stepX=w*0.64+10;
      const stepY=h+9;
      const rings:[number,number][]=[[1.0,10],[1.75,14],[2.55,16],[3.35,18]];
      for(const [mult,steps] of rings){
        const rx=stepX*mult;
        const ry=stepY*mult;
        for(let i=0;i<steps;i++){
          // 从正上方(-PI/2)起顺逆交错发散，优先上方与左右两侧
          const signedIdx=i%2===0?i/2:-(i+1)/2;
          const ang=-Math.PI*0.5+(signedIdx/steps)*Math.PI*2;
          const cx=clampX(anchorX+Math.cos(ang)*rx);
          const cy=clampY(anchorY+preferDy*0.45+Math.sin(ang)*ry);
          candidates.push([cx,cy]);
        }
      }

      let bestX=baseX,bestY=baseY,bestScore=Infinity;
      for(const [cx,cy] of candidates){
        const centerY=cy-h*0.5;
        if(isFree(cx,centerY,w,h)){
          return {x:cx,y:cy};
        }
        const ov=overlapCost(cx,centerY,w,h);
        const dist=Math.hypot(cx-anchorX,centerY-anchorY);
        const score=ov*6+dist*0.75;
        if(score<bestScore){
          bestScore=score;
          bestX=cx;
          bestY=cy;
        }
      }
      return {x:bestX,y:bestY};
    };

    const leaders:string[]=[];
    const emitLeader=(
      el:HTMLElement,
      boxX:number,
      boxBottomY:number,
      w:number,
      h:number,
      anchorX:number,
      anchorY:number,
      kind:'battle'|'player'|'army',
    )=>{
      const boxCenterY=boxBottomY-h*0.5;
      const dx=anchorX-boxX;
      const dy=anchorY-boxCenterY;
      const dist=Math.hypot(dx,dy);
      el.style.setProperty('--leader-dx',`${dx.toFixed(1)}px`);
      el.style.setProperty('--leader-dy',`${dy.toFixed(1)}px`);
      if(dist>16){
        el.dataset.hasLeader='1';
        // 从卡片最贴近锚点的边缘中点连出，不穿过文字内部
        const clampEdgeX=Math.max(boxX-w*0.38,Math.min(boxX+w*0.38,anchorX));
        const edgeY=anchorY>=boxCenterY?boxBottomY:boxBottomY-h;
        const cls=kind==='battle'?'lt-leader-battle':kind==='player'?'lt-leader-player':'lt-leader-army';
        leaders.push(
          `<line class="lt-leader-shadow" x1="${clampEdgeX.toFixed(1)}" y1="${edgeY.toFixed(1)}" x2="${anchorX.toFixed(1)}" y2="${anchorY.toFixed(1)}" />`+
          `<line class="${cls}" x1="${clampEdgeX.toFixed(1)}" y1="${edgeY.toFixed(1)}" x2="${anchorX.toFixed(1)}" y2="${anchorY.toFixed(1)}" />`+
          `<circle class="lt-leader-dot ${cls}" cx="${anchorX.toFixed(1)}" cy="${anchorY.toFixed(1)}" r="${kind==='army'?'2.1':'2.5'}" />`,
        );
      }else{
        delete el.dataset.hasLeader;
      }
    };

    // 1. 优先放置跳动双剑激战气泡，并登记碰撞框，确保交战焦点绝不被其他铭牌压住
    for(const battle of this.theater.getActiveBattles()){
      const el=this.battleBubbles.get(battle.id);
      if(!el)continue;
      if(hideAll){el.hidden=true;continue;}
      const pos=s.battlePosition(battle.id)??s.projectGeo(battle.lon,battle.lat,.34);
      el.hidden=!pos.visible;
      if(!pos.visible)continue;
      const bw=el.offsetWidth||(isCompact?132:156),bh=el.offsetHeight||(isCompact?36:44);
      const {x,y}=placeWithRepulsion(pos.x,pos.y,bw,bh,isCompact?-24:-30);
      occupied.push({x,y:y-bh*0.5,w:bw+8,h:bh+8});
      el.style.transform=`translate(${x.toFixed(1)}px,${y.toFixed(1)}px) translate(-50%,-100%)`;
      emitLeader(el,x,y,bw,bh,pos.x,pos.y,'battle');
    }

    // 2. 独立军团铭牌：已卷入激战气泡的军团交由气泡汇总展示，其余军团按玩家优先做屏幕空间防叠排斥
    const orderedArmies=[...this.theater.armies].sort((a,b)=>(b.isPlayer?1:0)-(a.isPlayer?1:0));
    for(const army of orderedArmies){
      const el=this.armyTags.get(army.id);
      if(!el)continue;
      const inActiveBattle=army.state==='fighting'&&!!army.battleId&&this.battleBubbles.has(army.battleId);
      if(hideAll||inActiveBattle){el.hidden=true;continue;}
      const pos=s.armyPosition(army.id)??s.projectGeo(army.lon,army.lat,.36);
      el.hidden=!pos.visible;
      if(!pos.visible)continue;
      const aw=el.offsetWidth||(isCompact?94:126),ah=el.offsetHeight||(isCompact?24:34);
      const {x,y}=placeWithRepulsion(pos.x,pos.y,aw,ah,isCompact?-16:-20);
      occupied.push({x,y:y-ah*0.5,w:aw+6,h:ah+6});
      el.style.transform=`translate(${x.toFixed(1)}px,${y.toFixed(1)}px) translate(-50%,-100%)`;
      emitLeader(el,x,y,aw,ah,pos.x,pos.y,army.isPlayer?'player':'army');
    }

    if(this.leaderSvg){
      const markup=hideAll?'':leaders.join('');
      if(markup!==this.lastLeaderMarkup){
        this.lastLeaderMarkup=markup;
        this.leaderSvg.setAttribute('viewBox',`0 0 ${Math.max(1,Math.round(s.width))} ${Math.max(1,Math.round(s.height))}`);
        this.leaderSvg.innerHTML=markup;
      }
    }
  }

  private overlay(s:WarTable){
    const p=s.pose;
    const key=[p.x,p.z,p.distance,p.yaw,p.pitch,s.width,s.height,this.menuVisible?1:0].map(v=>v.toFixed(4)).join('/');
    if(key!==this.lastCamera){
      this.lastCamera=key;
      const isCompact=s.width<=640;
      const topTownSafe=isCompact?112:(s.height<=480?92:54);
      const bottomTownSafe=isCompact?76:(s.height<=480?44:16);
      const boxes:{x:number;y:number;w:number;h:number}[]=[];
      const townBoxes:{x:number;y:number;w:number;h:number}[]=[];
      const free=(x:number,y:number,w:number,h:number,extra:typeof boxes=[])=>
        !boxes.some(b=>Math.abs(b.x-x)*2<b.w+w&&Math.abs(b.y-y)*2<b.h+h) &&
        !extra.some(b=>Math.abs(b.x-x)*2<b.w+w&&Math.abs(b.y-y)*2<b.h+h);
      const place=(el:HTMLElement,x:number,y:number,scale=1)=>{
        el.style.transform='translate('+x.toFixed(1)+'px,'+y.toFixed(1)+'px) translate(-50%,-50%) scale('+scale.toFixed(2)+')';
      };
      const pieceBoxes:typeof boxes=[];
      const nodeViews=new Map<string,{x:number;y:number;visible:boolean}>();
      const pieceRadius=Math.max(14,s.height*.56/p.distance);
      if(!this.menuVisible&&p.distance<=37){
        for(const n of this.atlas!.chapter.nodes){
          const v=s.nodePosition(n.id)!;
          nodeViews.set(n.id,v);
          if(v.visible){
            pieceBoxes.push({x:v.x,y:v.y-pieceRadius*.22,w:2.35*pieceRadius,h:2.55*pieceRadius});
          }
        }
        const [bx,bz]=this.atlas!.terrain.geo(4.10,50.08);
        const outpostV=s.project(bx,this.atlas!.terrain.terrainHeightAtXZ(bx,bz)+.1,bz);
        if(outpostV.visible){
          pieceBoxes.push({x:outpostV.x,y:outpostV.y-pieceRadius*.22,w:2.3*pieceRadius,h:2.45*pieceRadius});
        }
      }
      const isNarrow=s.width<=600;
      const overlapArea=(x:number,y:number,w:number,h:number,list:typeof boxes)=>{
        let area=0;
        for(const b of list){
          const ox=Math.min(x+w/2,b.x+b.w/2)-Math.max(x-w/2,b.x-b.w/2);
          const oy=Math.min(y+h/2,b.y+b.h/2)-Math.max(y-h/2,b.y-b.h/2);
          if(ox>0&&oy>0)area+=ox*oy;
        }
        return area;
      };
      for(const n of this.atlas!.chapter.nodes){
        const el=this.buttons.get(n.id)!,v=nodeViews.get(n.id)??s.nodePosition(n.id)!;
        el.hidden=this.menuVisible||p.distance>37||!v.visible;
        if(el.hidden)continue;
        const dir=(n.labelOffset?.[0]??0)<0?-1:1;
        const labelEl=el.querySelector<HTMLElement>('.node-label');
        const measuredW=Math.max(el.offsetWidth,labelEl?.offsetWidth??0);
        const measuredH=Math.max(el.offsetHeight,labelEl?.offsetHeight??0);
        const estW=isNarrow
          ?Math.max(78,n.name.length*13+30)
          :Math.max(82,Math.max(n.name.length*14+34,n.nameFr.length*6.2+34));
        const w=Math.max(measuredW,estW)+(isNarrow?8:6);
        const h=Math.max(measuredH,isNarrow?26:32)+(isNarrow?6:4);
        const dx=Math.min(64,Math.max(isCompact?20:28,84/p.distance*6));
        const baseDy=['bruxelles','charleroi','quatre-bras','hougoumont'].includes(n.id)?-26:22;
        const candidates:[number,number][]=[
          [v.x+dir*(w*.5+dx),v.y+baseDy],
          [v.x+dir*(w*.5+dx),v.y-baseDy],
          [v.x+dir*(w*.5+dx),v.y+baseDy-36],
          [v.x+dir*(w*.5+dx),v.y+baseDy+36],
          [v.x-dir*(w*.5+dx),v.y+baseDy],
          [v.x-dir*(w*.5+dx),v.y-baseDy],
          [v.x,v.y-pieceRadius*1.45-h*.5],
          [v.x,v.y+pieceRadius*1.2+h*.5],
          ...(isNarrow?[
            [v.x+dir*(w*.5+dx*.6),v.y-h*1.45],
            [v.x+dir*(w*.5+dx*.6),v.y+h*1.45],
            [v.x-dir*(w*.5+dx*.6),v.y-h*1.45],
            [v.x-dir*(w*.5+dx*.6),v.y+h*1.45],
            [v.x,v.y-h*1.85],
            [v.x,v.y+h*1.85],
            [v.x+dir*(w*.42),v.y-h*2.55],
            [v.x+dir*(w*.42),v.y+h*2.55],
            [v.x-dir*(w*.42),v.y-h*2.55],
            [v.x-dir*(w*.42),v.y+h*2.55],
          ] as [number,number][]:[]),
        ];
        const clampPt=(cx:number,cy:number):[number,number]=>[
          Math.max(w/2+4,Math.min(s.width-w/2-4,cx)),
          Math.max(h/2+topTownSafe,Math.min(s.height-h/2-bottomTownSafe,cy)),
        ];
        let placed=false;
        let x=candidates[0][0],y=candidates[0][1];
        // Pass 1: avoid both existing town labels (boxes) and 3D piece footprints
        for(const [cx,cy] of candidates){
          const [clampedX,clampedY]=clampPt(cx,cy);
          if(free(clampedX,clampedY,w,h,pieceBoxes)){x=clampedX;y=clampedY;placed=true;break;}
        }
        // Pass 2: strictly guarantee 0 label-to-label overlap even in tight 390px clusters
        if(!placed){
          let bestScore=Infinity;
          for(const [cx,cy] of candidates){
            const [clampedX,clampedY]=clampPt(cx,cy);
            if(!free(clampedX,clampedY,w,h))continue;
            const score=overlapArea(clampedX,clampedY,w,h,pieceBoxes)*8+Math.hypot(clampedX-v.x,clampedY-v.y);
            if(score<bestScore){bestScore=score;x=clampedX;y=clampedY;placed=true;}
          }
        }
        // Pass 3: vertical stagger safety net so labels never collide with each other
        if(!placed){
          const [baseX,baseY]=clampPt(v.x,v.y);
          let bestPenalty=Infinity;
          for(let step=1;step<=8;step++){
            for(const sign of [-1,1]){
              for(const xOff of [0,dir*w*.45,-dir*w*.45]){
                const [clampedX,clampedY]=clampPt(baseX+xOff,baseY+sign*step*(h+2));
                const boxOverlap=overlapArea(clampedX,clampedY,w,h,boxes);
                const penalty=boxOverlap*1000+overlapArea(clampedX,clampedY,w,h,pieceBoxes)*4+Math.hypot(clampedX-v.x,clampedY-v.y);
                if(penalty<bestPenalty){bestPenalty=penalty;x=clampedX;y=clampedY;}
                if(boxOverlap===0){placed=true;break;}
              }
              if(placed)break;
            }
            if(placed)break;
          }
        }
        [x,y]=clampPt(x,y);
        boxes.push({x,y,w,h});
        townBoxes.push({x,y,w,h});
        place(el,x,y);el.style.setProperty('--leader-x',(v.x-x)+'px');el.style.setProperty('--leader-y',(v.y-y)+'px');
        const angle=Math.atan2(v.y-y,v.x-x);
        el.style.setProperty('--leader-angle',angle+'rad');el.style.setProperty('--leader-length',Math.hypot(v.x-x,v.y-y)+'px');
      }
      this.townLabelBoxes=townBoxes;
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
        const geoOffsets:[number,number][]=[
          [0,0],[0,-h*.72],[0,h*.78],[-w*.52,0],[w*.52,0],
          [-w*.45,h*.82],[w*.45,h*.82],[-w*.45,-h*.82],[w*.45,-h*.82],[0,h*1.45],[0,-h*1.45],
        ];
        for(const [dx,dy] of geoOffsets){
          const x=v.x+dx,y=v.y+dy;
          if(x<w/2+4||x>s.width-w/2-4||y<h/2+topTownSafe||y>s.height-h/2-bottomTownSafe||!free(x,y,w,h))continue;
          l.el.hidden=false;place(l.el,x,y,scale);boxes.push({x,y,w,h});break;
        }
      }
      this.scaleText.textContent=s.scaleKm();this.compass.style.transform='rotate('+p.yaw+'rad)';
      this.placeHover();
    }

    // Always project moving armies & pulsing battle bubbles every frame (after townLabelBoxes are up to date)
    this.projectLiveOverlays(s);
  }

  private installDebug(){
    Object.assign(window,{__campaignDebug:{
      isOpen:()=>this.visible,isMenuVisible:()=>this.menuVisible,getCamera:()=>this.table?.cam,
      setCamera:(x:number,y:number,z:number)=>this.table?.setMapCamera(x,y,z),
      project:(lon:number,lat:number)=>this.atlas?.projection([lon,lat]),
      getNodeCoords:()=>this.atlas?.chapter.nodes.map(n=>({id:n.id,lat:n.lat,lon:n.lon,px:this.atlas!.projection([n.lon,n.lat]),status:getNodeStatus(n,this.progress),owner:this.theater?.owners[n.id]}))??[],
      getProgress:()=>structuredClone(this.progress),
      getLiveTheater:()=>this.theater?.getSnapshot()??null,
      setLiveSpeed:(speed:TheaterSpeed)=>this.setSpeed(speed),
      orderPlayerArmy:(nodeId:string)=>this.theater?.orderPlayerArmy(nodeId)??{ok:false},
      openLiveBattle:(battleId:string)=>this.openBattleModal(battleId),
      triggerVictoryAnimPreview:(id:string,frac=.5)=>{
        if(!this.atlas?.chapter.nodes.some(n=>n.id===id))return;
        this.progress={...this.progress,conquered:[...new Set([...this.progress.conquered,id])]};
        if(this.theater)this.theater.owners[id]='france';
        this.table?.progress(this.buildVisualProgress(),id,frac);this.refresh();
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
