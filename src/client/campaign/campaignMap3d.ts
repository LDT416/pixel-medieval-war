import {CampaignMapScreen,type CampaignMapCallbacks} from './campaignMap';
import {BriefingDossier} from './briefingDossier';
import {openEldritchSealDossier} from './eldritchTease';
import {
  campaignMenuMarkup,
  liveArmyDockMarkup,
  liveArmyInspectorMarkup,
  liveArmyTagMarkup,
  liveBattleBubbleMarkup,
  liveBattleModalMarkup,
  liveOutcomeBannerMarkup,
  liveTelegraphListMarkup,
  liveTheaterChromeMarkup,
  liveTownInspectorMarkup,
  mountMapSwitch,
  type CampaignViewState,
} from './campaignMapUi';
import type {LoadingProgress} from '../ui/loadingProgress';
import {
  getCampaignMedalStats,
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
  private readonly hoverPill=div('hoi-hover-pill');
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
  private launchTimer=0;
  private labelsGeo:Label[]=[];
  private buttons=new Map<string,HTMLButtonElement>();
  private armyTags=new Map<string,HTMLButtonElement>();
  private battleBubbles=new Map<string,HTMLButtonElement>();
  private townLabelBoxes:{x:number;y:number;w:number;h:number}[]=[];
  private scaleText!:HTMLElement;
  private compass!:HTMLElement;
  private lastCamera='';
  private overviewPin!:HTMLButtonElement;

  // Clean HOI4 / Mount&Blade selection state
  private selectedArmyId:string|null='fr_imperial';
  private inspectedTownId:string|null=null;
  private openBattleModalId:string|null=null;
  private pendingLiveBattleId:string|null=null;
  private preBattleSpeed:TheaterSpeed=1;
  private lastNonZeroSpeed:TheaterSpeed=1;
  private telegraphOpen=false;
  private telegraphDirty=true;
  private hudAccum=0;
  private toastTimer=0;
  private toastText='';

  constructor(private cb:CampaignMapCallbacks,switchMode?:()=>void) {
    this.root.id='campaign-screen';this.root.className='campaign-screen mode-3d';this.root.hidden=true;
    this.root.setAttribute('aria-label','1815 欧洲实时战略沙盘');
    this.hoverPill.hidden=true;
    this.viewport.append(this.labels,this.liveOverlay,this.hoverPill);
    this.root.append(this.viewport,this.chrome,this.menu);
    this.dossier=new BriefingDossier(this.root,{onLaunch:n=>{
      this.theater?.setSpeed(0);
      this.pendingLiveBattleId=null;
      this.launchTimer=window.setTimeout(()=>{this.close();this.cb.onStartCampaignBattle(n);},260);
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
        onTownOwnerChange:(nodeId,newOwner)=>{
          this.syncBoardOwnership(nodeId);
          this.showToast(
            newOwner==='france'
              ?`🚩 战线推进！我军已攻占 ${this.theater!.getNodeName(nodeId)}！`
              :`⚠️ 警报：${this.theater!.getNodeName(nodeId)} 已被联军夺回！`,
            3.6,
          );
          this.refreshLiveHud(true);
        },
        onBattleStarted:(b)=>{
          this.showToast(`⚔️ ${this.theater!.getNodeName(b.nodeId)} 爆发激战！点击战区气泡可亲临 3D 指挥`,3.5);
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
    return {...base,conquered,failed};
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
      this.chrome.innerHTML=liveTheaterChromeMarkup();
      this.scaleText=this.chrome.querySelector('#cm-scale-text')!;
      this.compass=this.chrome.querySelector('.campaign-compass')!;
      const north=document.createElement('button');
      north.type='button';north.id='cm-north';north.setAttribute('aria-label','复位正北并调节俯仰角');north.title='复位正北 · 俯视 / 斜视';north.textContent='北';
      this.chrome.querySelector('.campaign-zoom-controls')!.append(north);
      this.syncTelegraphDrawer();
      this.buildLabels(atlas);
      this.buildLiveOverlayNodes();
      this.bind();
      this.table=new WarTable(
        atlas,
        this.viewport,
        visualProgress,
        {
          hover:id=>this.setHover(id),
          select:id=>this.onTownClick(id),
          rightClickNode:id=>this.onTownRightClick(id),
          rightClickEmpty:()=>this.onDeselectAll(),
          overlay:s=>this.overlay(s),
          tick:(s,dt,t)=>this.onSceneTick(s,dt,t),
          selectArmy:armyId=>this.onSelectArmy(armyId,false),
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
    onProgress?.(0.2,'正在展开实时战略沙盘…');
    await this.open({showMenu:!direct,playIntro:!direct,focusNodeId:u.focus??u.brief??u.hover});
    onProgress?.(0.92,'实时战线与军团已就位');
    if(!this.table){onProgress?.(1,'战略地图已就绪');return;}
    if(u.hover){this.setHover(u.hover);}
    if(u.brief)this.brief(u.brief,true);
    onProgress?.(1,'1815 实时战略地图已就绪');
  }

  close(){
    ++this.epoch;this.visible=false;
    clearTimeout(this.launchTimer);this.events?.abort();this.events=undefined;
    this.table?.dispose();this.table=null;
    this.dossier.close();this.closeBattleModal();
    this.hoverPill.hidden=true;this.hovered=null;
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
    this.inspectedTownId=null;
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
    this.inspectedTownId=null;
    this.pendingLiveBattleId=null;
    this.closeBattleModal();
    this.renderOutcomeBanner('ongoing');
    this.dossier.close();
    this.syncBoardOwnership();
    this.refresh();
    this.telegraphDirty=true;
    this.showToast('战局已重置 · 选中下方将领头像或直接点击红色敌城发起进攻',3.5);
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
    const toggleHidden=(sel:string,h:boolean)=>{
      const el=this.chrome.querySelector<HTMLElement>(sel);
      if(el)el.hidden=h;
    };
    toggleHidden('#lt-topbar',show);
    toggleHidden('#lt-army-dock',show);
    toggleHidden('#lt-inspector',show||(!this.selectedArmyId&&!this.inspectedTownId));
    toggleHidden('#lt-telegraph-panel',show||!this.telegraphOpen);
    toggleHidden('#lt-toast',show||!this.toastText);
    if(show){
      if(this.theater&&this.theater.speed>0){
        this.lastNonZeroSpeed=this.theater.speed;
        this.theater.setSpeed(0);
      }
      this.closeBattleModal();
    }else if(this.theater&&this.theater.outcome==='ongoing'&&this.theater.speed===0){
      this.theater.setSpeed(this.lastNonZeroSpeed||1);
    }
    this.setHover(null);this.refresh();
  }

  private refreshTownButtons(){
    if(!this.atlas)return;
    for(const n of this.atlas.chapter.nodes){
      const b=this.buttons.get(n.id);
      if(!b)continue;
      const owner=this.theater?.owners[n.id]??'coalition';
      b.dataset.owner=owner;
      b.dataset.status=owner==='france'?'conquered':'available';
      b.classList.toggle('is-inspected',this.inspectedTownId===n.id);
      b.setAttribute('aria-disabled','false');
    }
  }

  private syncTelegraphDrawer(){
    const panel=this.chrome.querySelector<HTMLElement>('#lt-telegraph-panel');
    const toggleBtn=this.chrome.querySelector<HTMLButtonElement>('#lt-telegraph-toggle');
    if(panel){
      panel.hidden=this.menuVisible||!this.telegraphOpen;
      panel.classList.toggle('collapsed',!this.telegraphOpen);
    }
    if(toggleBtn){
      toggleBtn.classList.toggle('active',this.telegraphOpen);
      toggleBtn.setAttribute('aria-expanded',String(this.telegraphOpen));
    }
  }

  private refresh(){
    if(!this.atlas)return;
    const chapter=this.atlas.chapter;
    const counts=this.theater?.getTownCounts()??{frTowns:this.progress.conquered.length,coTowns:chapter.nodes.length-this.progress.conquered.length,totalTowns:chapter.nodes.length};
    this.menu.innerHTML=campaignMenuMarkup(counts.frTowns,chapter.nodes.length,
      !!localStorage.getItem('1815-last-replay')&&!!this.cb.onReplayLast,document.body.classList.contains('in-battle'));
    this.syncTelegraphDrawer();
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

  private showToast(text:string,duration=2.8){
    this.toastText=text;
    this.toastTimer=duration;
    const el=this.chrome.querySelector<HTMLElement>('#lt-toast');
    if(el){
      el.textContent=text;
      el.hidden=this.menuVisible||!text;
    }
  }

  private onSceneTick(scene:WarTable,dt:number,t:number){
    if(!this.theater)return;
    const showLive=!this.menuVisible&&scene.pose.distance<=48;
    scene.setLiveVisible(showLive);
    if(!this.menuVisible){
      this.theater.tick(dt);
    }
    scene.syncLiveTheater(this.theater,this.selectedArmyId,this.hovered,t,dt);
    if(this.toastTimer>0){
      this.toastTimer-=dt;
      if(this.toastTimer<=0){
        this.toastText='';
        const el=this.chrome.querySelector<HTMLElement>('#lt-toast');
        if(el)el.hidden=true;
      }
    }
    this.hudAccum+=dt;
    if(this.hudAccum>=0.22){
      this.hudAccum=0;
      this.refreshLiveHud(false);
    }
  }

  private renderInspector(){
    const el=this.chrome.querySelector<HTMLElement>('#lt-inspector');
    if(!el||!this.theater||!this.atlas)return;
    if(this.menuVisible){el.hidden=true;return;}
    if(this.selectedArmyId){
      const army=this.theater.getArmy(this.selectedArmyId);
      if(army){
        el.innerHTML=liveArmyInspectorMarkup(army,this.theater);
        el.hidden=false;
        return;
      }
    }
    if(this.inspectedTownId){
      const node=this.atlas.chapter.nodes.find(n=>n.id===this.inspectedTownId);
      if(node){
        const regName=this.atlas.chapter.regions[node.region]?.name??node.name;
        el.innerHTML=liveTownInspectorMarkup(node,regName,this.theater,this.selectedArmyId);
        el.hidden=false;
        return;
      }
    }
    el.hidden=true;
    el.innerHTML='';
  }

  private refreshLiveHud(force:boolean){
    if(!this.theater||!this.atlas)return;
    const clock=formatTheaterClock(this.theater.elapsedHours);
    const counts=this.theater.getTownCounts();

    const clockTextEl=this.chrome.querySelector('#lt-clock-text');
    if(clockTextEl)clockTextEl.textContent=clock.clockText;
    const clockShortEl=this.chrome.querySelector('#lt-clock-text-short');
    if(clockShortEl)clockShortEl.textContent=`${clock.month}/${clock.day} ${clock.timeLabel}`;
    const dotEl=this.chrome.querySelector('#lt-clock-dot');
    if(dotEl)dotEl.classList.toggle('running',this.theater.speed>0);

    const ratioFr=this.chrome.querySelector('#lt-ratio-fr');
    const ratioCo=this.chrome.querySelector('#lt-ratio-co');
    const ratioFill=this.chrome.querySelector<HTMLElement>('#lt-ratio-fill');
    if(ratioFr)ratioFr.textContent=`法军 ${counts.frTowns}`;
    if(ratioCo)ratioCo.textContent=`${counts.coTowns} 联军`;
    if(ratioFill)ratioFill.style.width=`${Math.round((counts.frTowns/Math.max(1,counts.totalTowns))*100)}%`;

    this.chrome.querySelectorAll<HTMLButtonElement>('[data-lt-speed]').forEach(btn=>{
      const s=Number(btn.dataset.ltSpeed);
      btn.classList.toggle('active',s===this.theater!.speed);
    });

    // Bottom HOI4 general portrait bar
    const dockBar=this.chrome.querySelector<HTMLElement>('#lt-army-bar');
    if(dockBar){
      dockBar.innerHTML=liveArmyDockMarkup(this.theater.armies,this.selectedArmyId,this.theater);
    }

    // Left inspector card
    this.renderInspector();

    // Update on-map compact army counters (with portraits!)
    for(const army of this.theater.armies){
      const el=this.armyTags.get(army.id);
      if(!el)continue;
      const isSel=this.selectedArmyId===army.id;
      el.classList.toggle('is-selected',isSel);
      el.classList.toggle('is-fighting',army.state==='fighting');
      el.classList.toggle('is-retreating',army.state==='retreating');
      const destName=army.targetNodeId?this.theater.getNodeName(army.targetNodeId):undefined;
      el.innerHTML=liveArmyTagMarkup(army,isSel,destName);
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

    // Update telegraph drawer when dirty
    if(this.telegraphDirty||force){
      this.telegraphDirty=false;
      const list=this.chrome.querySelector('#lt-telegraph-list');
      const countEl=this.chrome.querySelector('#lt-telegraph-count');
      if(list)list.innerHTML=liveTelegraphListMarkup(this.theater.telegraphs);
      if(countEl)countEl.textContent=String(this.theater.telegraphs.length);
    }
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

  private onSelectArmy(armyId:string,focusCamera:boolean){
    if(!this.theater||this.menuVisible)return;
    const army=this.theater.getArmy(armyId);
    if(!army)return;
    this.selectedArmyId=army.id;
    this.inspectedTownId=null;
    this.refreshTownButtons();
    if(focusCamera)this.table?.focusGeo(army.lon,army.lat,14.2);
    this.refreshLiveHud(true);
  }

  private issueOrderToTown(armyId:string,nodeId:string){
    if(!this.theater)return;
    const army=this.theater.getArmy(armyId);
    if(!army||army.faction!=='france')return;
    const activeBattleHere=this.theater.getBattleAtNode(nodeId);
    if(army.state==='fighting'&&activeBattleHere&&army.battleId===activeBattleHere.id){
      this.openBattleModal(activeBattleHere.id);
      return;
    }
    const res=this.theater.orderArmy(armyId,nodeId);
    if(res.ok){
      const isAttack=this.theater.owners[nodeId]!=='france';
      this.table?.spawnOrderPulse(nodeId,isAttack);
      const eta=res.etaHours?`（约 ${res.etaHours.toFixed(1)} 小时）`:'';
      const pauseNote=this.theater.speed===0?' · 已暂停，按空格开始推进':'';
      this.showToast(
        `${isAttack?'⚔️':'➤'} ${army.shortName} 已规划${isAttack?'进攻':'开赴'} ${this.theater.getNodeName(nodeId)}${eta}${pauseNote}`,
        2.8,
      );
      this.refreshLiveHud(true);
    }else if(res.reason){
      this.showToast(res.reason,2.4);
    }
  }

  private onTownClick(id:string){
    if(this.menuVisible){this.enterChapter1();return;}
    if(!this.theater)return;
    const activeBattle=this.theater.getBattleAtNode(id);
    const selArmy=this.selectedArmyId?this.theater.getArmy(this.selectedArmyId):undefined;

    // If player has a French army selected, clicking another town immediately orders a march/attack!
    if(selArmy&&selArmy.faction==='france'&&selArmy.state!=='fighting'&&selArmy.state!=='retreating'){
      if(!(selArmy.state==='idle'&&selArmy.nodeId===id)){
        this.issueOrderToTown(selArmy.id,id);
        return;
      }
    }

    // Otherwise if a battle is raging at this town, open intervention modal
    if(activeBattle){
      this.openBattleModal(activeBattle.id);
      return;
    }

    // Inspect town card in the left panel!
    this.selectedArmyId=null;
    this.inspectedTownId=id;
    this.refreshTownButtons();
    this.refreshLiveHud(true);
  }

  private onTownRightClick(id:string){
    if(this.menuVisible||!this.theater)return;
    const selArmy=this.selectedArmyId?this.theater.getArmy(this.selectedArmyId):undefined;
    if(selArmy&&selArmy.faction==='france'){
      this.issueOrderToTown(selArmy.id,id);
    }else{
      this.selectedArmyId='fr_imperial';
      this.issueOrderToTown('fr_imperial',id);
    }
  }

  private onDeselectAll(){
    if(this.menuVisible)return;
    this.selectedArmyId=null;
    this.inspectedTownId=null;
    this.refreshTownButtons();
    this.refreshLiveHud(true);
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
      'lt-telegraph-toggle':()=>{
        this.telegraphOpen=!this.telegraphOpen;
        this.syncTelegraphDrawer();
      },
      'cm-command':()=>leave(this.cb.onOpenCustomCommand),'cm-sandbox':()=>leave(this.cb.onOpenSandbox),
      'cm-spectator':()=>leave(this.cb.onOpenSpectator),'cm-settings':()=>leave(this.cb.onOpenSettings),
      'cm-replay':()=>leave(this.cb.onReplayLast),'cm-resume':()=>leave(this.cb.onResumeBattle),
      'cm-eldritch':()=>openEldritchSealDossier(()=>leave(this.cb.onStartEldritch)),
    };

    this.root.addEventListener('click',e=>{
      const target=e.target as Element;

      if(target.closest('[data-tg-close]')){
        this.telegraphOpen=false;
        this.syncTelegraphDrawer();
        return;
      }

      if(target.closest('[data-inspector-close]')){
        this.onDeselectAll();
        return;
      }

      const speedBtn=target.closest<HTMLElement>('[data-lt-speed]');
      if(speedBtn){
        this.setSpeed(Number(speedBtn.dataset.ltSpeed) as TheaterSpeed);
        return;
      }

      const tgBtn=target.closest<HTMLElement>('[data-telegraph-node]');
      if(tgBtn?.dataset.telegraphNode){
        this.table?.focusNode(tgBtn.dataset.telegraphNode);
        return;
      }

      const interveneBtn=target.closest<HTMLElement>('[data-lt-intervene]');
      if(interveneBtn?.dataset.ltIntervene){
        this.launchLiveBattleIntervention(interveneBtn.dataset.ltIntervene);
        return;
      }
      if(target.closest('[data-lt-modal-close]')||target.id==='lt-battle-modal'){
        this.closeBattleModal();
        return;
      }

      const bubbleBtn=target.closest<HTMLElement>('[data-battle-id]');
      if(bubbleBtn?.dataset.battleId){
        this.openBattleModal(bubbleBtn.dataset.battleId);
        return;
      }

      const haltBtn=target.closest<HTMLElement>('[data-army-halt]');
      if(haltBtn?.dataset.armyHalt&&this.theater){
        const res=this.theater.haltArmy(haltBtn.dataset.armyHalt);
        if(res.reason)this.showToast(res.reason,2.4);
        this.refreshLiveHud(true);
        return;
      }

      const aiBtn=target.closest<HTMLElement>('[data-army-ai]');
      if(aiBtn?.dataset.armyAi&&this.theater){
        const a=this.theater.getArmy(aiBtn.dataset.armyAi);
        if(a){
          this.theater.setArmyAiControlled(a.id,!a.aiControlled);
          this.showToast(`${a.shortName} 已切换为 ${a.aiControlled?'AI 自动协防':'玩家直属指挥'}`,2.2);
          this.refreshLiveHud(true);
        }
        return;
      }

      const attackNodeBtn=target.closest<HTMLElement>('[data-attack-node]');
      if(attackNodeBtn?.dataset.attackNode&&this.theater){
        const p=this.theater.getPlayerArmy();
        this.selectedArmyId=p.id;
        this.inspectedTownId=null;
        this.issueOrderToTown(p.id,attackNodeBtn.dataset.attackNode);
        return;
      }

      const dispatchNodeBtn=target.closest<HTMLElement>('[data-dispatch-node]');
      if(dispatchNodeBtn?.dataset.dispatchNode&&this.theater){
        const sel=this.selectedArmyId?this.theater.getArmy(this.selectedArmyId):undefined;
        const cmdArmy=sel&&sel.faction==='france'?sel:this.theater.getPlayerArmy();
        this.selectedArmyId=cmdArmy.id;
        this.inspectedTownId=null;
        this.issueOrderToTown(cmdArmy.id,dispatchNodeBtn.dataset.dispatchNode);
        return;
      }

      const focusArmyBtn=target.closest<HTMLElement>('[data-focus-army]');
      const armyBtn=target.closest<HTMLElement>('[data-army-id]');
      if(armyBtn?.dataset.armyId){
        this.onSelectArmy(armyBtn.dataset.armyId,!!focusArmyBtn);
        return;
      }
      if(focusArmyBtn?.dataset.focusArmy){
        const a=this.theater?.getArmy(focusArmyBtn.dataset.focusArmy);
        if(a)this.table?.focusGeo(a.lon,a.lat,13.6);
        return;
      }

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
      if(id)this.setHover(id);
    },options);
    this.labels.addEventListener('pointerout',e=>{
      const related=e.relatedTarget as Element|null;
      if(!related?.closest('[data-node-id]'))this.setHover(null);
    },options);

    window.addEventListener('keydown',e=>{
      if(!this.visible)return;
      if(e.key==='Escape'){
        if(this.openBattleModalId){this.closeBattleModal();return;}
        if(this.dossier.isOpen){this.dossier.close();return;}
        if(this.selectedArmyId||this.inspectedTownId){this.onDeselectAll();return;}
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
      this.lastCamera='';
    },options);
  }

  private brief(id:string,snap=false,focus=true){
    const chapter=this.atlas?.chapter,n=chapter?.nodes.find(n=>n.id===id);if(!chapter||!n)return;
    this.setHover(null);
    this.closeBattleModal();
    const owner=this.theater?.owners[n.id];
    const effectiveStatus=owner?(owner==='france'?'conquered':'available'):getNodeStatus(n,this.progress);
    this.dossier.open(n,chapter,effectiveStatus,this.progress);
    if(focus)this.table?.focusNode(id,true,snap);
  }

  private setHover(id:string|null){
    if(!this.table)return;
    if(this.menuVisible||this.dossier.isOpen||this.openBattleModalId)id=null;
    if(this.hovered===id)return;
    const n=this.atlas?.chapter.nodes.find(n=>n.id===id);
    this.hovered=this.table.hovered=n?.id??null;
    this.viewport.classList.toggle('over-piece',!!n);
    if(n&&this.theater){
      const owner=this.theater.owners[n.id]??'coalition';
      const sel=this.selectedArmyId?this.theater.getArmy(this.selectedArmyId):undefined;
      const preview=sel&&sel.faction==='france'?this.theater.previewRoute(sel.id,n.id):null;
      const actionLine=preview
        ?`${preview.willAttack?'⚔️ 点击发起进攻':'➤ 点击调兵前往'} · 约 ${preview.etaHours.toFixed(1)}h`
        :`点击查看 ${n.name} 驻防态势`;
      this.hoverPill.innerHTML=`
        <span class="hp-dot owner-${owner}"></span>
        <strong>${n.name}</strong>
        <span class="hp-act ${preview?.willAttack?'is-attack':''}">${actionLine}</span>
      `;
      this.hoverPill.hidden=false;
      this.placeHover();
    }else{
      this.hoverPill.hidden=true;
    }
  }

  private placeHover(){
    if(!this.hovered||!this.table)return;
    const p=this.table.nodePosition(this.hovered);if(!p){this.hoverPill.hidden=true;return;}
    this.hoverPill.hidden=!p.visible;
    const w=this.hoverPill.offsetWidth||180,h=this.hoverPill.offsetHeight||32;
    const x=Math.max(12,Math.min(this.table.width-w-12,p.x-w*0.5));
    const y=Math.max(66,p.y-h-28);
    this.hoverPill.style.transform=`translate(${x.toFixed(1)}px,${y.toFixed(1)}px)`;
  }

  private buildLiveOverlayNodes(){
    this.liveOverlay.replaceChildren();
    this.armyTags.clear();
    this.battleBubbles.clear();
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
    for(const {properties:p} of borders)label(p.name,p.nameFr,p.labelLon,p.labelLat,'country faction-'+p.faction,34,210);
    for(const n of atlas.chapter.seaLabels)label(n.name,n.nameFr,n.lon,n.lat,'sea',24,215);
    for(const n of atlas.chapter.futureChapters)label(n.name,n.nameFr,n.lon,n.lat,'future-chapter',32,115);

    // Clean, ultra-readable HOI4 town badges (zero spiderweb leader lines!)
    for(const n of atlas.chapter.nodes){
      const el=document.createElement('button');
      el.type='button';
      el.className='campaign-node hoi-town-pill';
      el.dataset.nodeId=n.id;
      el.setAttribute('aria-label',n.name+' · '+KIND_LABEL[n.kind]);
      el.innerHTML=`<i class="hoi-town-dot" aria-hidden="true"></i><b>${n.name}</b>`;
      this.labels.append(el);
      this.buttons.set(n.id,el);
    }

    this.overviewPin=document.createElement('button');this.overviewPin.type='button';this.overviewPin.id='cm-area';
    this.overviewPin.className='theatre-pin';this.overviewPin.textContent='进入比利时实时战线';this.labels.append(this.overviewPin);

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
    const hideAll=this.menuVisible||s.pose.distance>48;
    const topSafe=64;
    const bottomSafe=96;
    const sideSafe=10;

    const occupied:{x:number;y:number;w:number;h:number}[]=this.townLabelBoxes.map(b=>({
      x:b.x,y:b.y,w:b.w+4,h:b.h+4,
    }));

    const isFree=(cx:number,cy:number,w:number,h:number)=>
      !occupied.some(b=>Math.abs(b.x-cx)*2<b.w+w&&Math.abs(b.y-cy)*2<b.h+h);

    // Gentle local offset placement (stays right on top of each army — no flying across the screen!)
    const placeNearby=(ax:number,ay:number,w:number,h:number,preferDy:number)=>{
      const minX=w*0.5+sideSafe,maxX=Math.max(minX,s.width-w*0.5-sideSafe);
      const minY=topSafe+h,maxY=Math.max(minY,s.height-bottomSafe);
      const clampX=(v:number)=>Math.max(minX,Math.min(maxX,v));
      const clampY=(v:number)=>Math.max(minY,Math.min(maxY,v));
      const offsets:[number,number][]=[
        [0,preferDy],
        [w*0.65,preferDy],
        [-w*0.65,preferDy],
        [0,preferDy-h-8],
        [w*0.72,h+14],
        [-w*0.72,h+14],
        [0,h+18],
        [w*0.9,0],
        [-w*0.9,0],
        [0,preferDy-h*2-14],
      ];
      for(const [dx,dy] of offsets){
        const cx=clampX(ax+dx),cy=clampY(ay+dy);
        if(isFree(cx,cy-h*0.5,w,h))return {x:cx,y:cy};
      }
      return {x:clampX(ax),y:clampY(ay+preferDy)};
    };

    // 1. Active battles first (high priority!)
    for(const battle of this.theater.getActiveBattles()){
      const el=this.battleBubbles.get(battle.id);
      if(!el)continue;
      if(hideAll){el.hidden=true;continue;}
      const pos=s.battlePosition(battle.id)??s.projectGeo(battle.lon,battle.lat,.32);
      el.hidden=!pos.visible;
      if(!pos.visible)continue;
      const bw=el.offsetWidth||144,bh=el.offsetHeight||40;
      const {x,y}=placeNearby(pos.x,pos.y,bw,bh,-22);
      occupied.push({x,y:y-bh*0.5,w:bw+6,h:bh+6});
      el.style.transform=`translate(${x.toFixed(1)}px,${y.toFixed(1)}px) translate(-50%,-100%)`;
    }

    // 2. Compact portrait army counters
    const ordered=[...this.theater.armies].sort((a,b)=>(b.id===this.selectedArmyId?2:b.isPlayer?1:0)-(a.id===this.selectedArmyId?2:a.isPlayer?1:0));
    for(const army of ordered){
      const el=this.armyTags.get(army.id);
      if(!el)continue;
      const inActiveBattle=army.state==='fighting'&&!!army.battleId&&this.battleBubbles.has(army.battleId);
      if(hideAll||inActiveBattle){el.hidden=true;continue;}
      const pos=s.armyPosition(army.id)??s.projectGeo(army.lon,army.lat,.34);
      el.hidden=!pos.visible;
      if(!pos.visible)continue;
      const aw=el.offsetWidth||108,ah=el.offsetHeight||32;
      const {x,y}=placeNearby(pos.x,pos.y,aw,ah,-14);
      occupied.push({x,y:y-ah*0.5,w:aw+4,h:ah+4});
      el.style.transform=`translate(${x.toFixed(1)}px,${y.toFixed(1)}px) translate(-50%,-100%)`;
    }
  }

  private overlay(s:WarTable){
    const p=s.pose;
    const key=[p.x,p.z,p.distance,p.yaw,p.pitch,s.width,s.height,this.menuVisible?1:0].map(v=>v.toFixed(4)).join('/');
    if(key!==this.lastCamera){
      this.lastCamera=key;
      const boxes:{x:number;y:number;w:number;h:number}[]=[];
      const townBoxes:{x:number;y:number;w:number;h:number}[]=[];
      const free=(x:number,y:number,w:number,h:number)=>
        !boxes.some(b=>Math.abs(b.x-x)*2<b.w+w&&Math.abs(b.y-y)*2<b.h+h);
      const place=(el:HTMLElement,x:number,y:number,scale=1)=>{
        el.style.transform='translate('+x.toFixed(1)+'px,'+y.toFixed(1)+'px) translate(-50%,-50%) scale('+scale.toFixed(2)+')';
      };

      // Place clean town pills with directional bias matching Belgium geography so 0 labels collide
      const dirPref:Record<string,[number,number]>={
        bruxelles:[0,-26],
        hougoumont:[-54,0],
        'mont-saint-jean':[58,-4],
        'quatre-bras':[-54,2],
        ligny:[48,-12],
        namur:[48,6],
        charleroi:[-54,18],
        gilly:[48,18],
      };
      for(const n of this.atlas!.chapter.nodes){
        const el=this.buttons.get(n.id)!,v=s.nodePosition(n.id)!;
        el.hidden=this.menuVisible||p.distance>48||!v.visible;
        if(el.hidden)continue;
        const w=Math.max(el.offsetWidth||68,58);
        const h=Math.max(el.offsetHeight||22,20);
        const [pdx,pdy]=dirPref[n.id]??[0,22];
        const candidates:[number,number][]=[
          [v.x+pdx,v.y+pdy],
          [v.x+pdx,v.y-pdy],
          [v.x-pdx,v.y+pdy],
          [v.x,v.y+24],
          [v.x,v.y-24],
          [v.x+w*0.72,v.y],
          [v.x-w*0.72,v.y],
          [v.x+w*0.72,v.y+26],
          [v.x-w*0.72,v.y+26],
          [v.x+w*0.72,v.y-26],
          [v.x-w*0.72,v.y-26],
        ];
        let fx=candidates[0][0],fy=candidates[0][1];
        for(const [cx,cy] of candidates){
          const clampedX=Math.max(w/2+10,Math.min(s.width-w/2-10,cx));
          const clampedY=Math.max(h/2+60,Math.min(s.height-h/2-96,cy));
          if(free(clampedX,clampedY,w+6,h+6)){fx=clampedX;fy=clampedY;break;}
        }
        boxes.push({x:fx,y:fy,w:w+6,h:h+6});
        townBoxes.push({x:fx,y:fy,w:w+6,h:h+6});
        place(el,fx,fy);
      }
      this.townLabelBoxes=townBoxes;

      const b=s.nodePosition('charleroi')!;
      this.overviewPin.hidden=!b.visible||p.distance<=48;
      if(!this.overviewPin.hidden){place(this.overviewPin,b.x,b.y-12);boxes.push({x:b.x,y:b.y-12,w:120,h:32});}

      if(this.menuVisible){
        const rect=this.menu.querySelector('.empire-menu-stack')?.getBoundingClientRect();
        if(rect)boxes.push({x:rect.x+rect.width/2,y:rect.y+rect.height/2,w:rect.width+8,h:rect.height+8});
      }

      const scale=Math.max(.68,Math.min(1.03,1.02-(p.distance-42)*.0018));
      for(const l of this.labelsGeo){
        const v=s.project(l.x,l.y,l.z);
        const w=l.w*scale,h=l.h*scale;
        l.el.hidden=true;
        if(!v.visible||p.distance<l.min||p.distance>l.max)continue;
        if(v.x<w/2+8||v.x>s.width-w/2-8||v.y<h/2+60||v.y>s.height-h/2-92||!free(v.x,v.y,w,h))continue;
        l.el.hidden=false;place(l.el,v.x,v.y,scale);boxes.push({x:v.x,y:v.y,w,h});
      }
      this.scaleText.textContent=s.scaleKm();this.compass.style.transform='rotate('+p.yaw+'rad)';
      this.placeHover();
    }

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
      orderArmy:(armyId:string,nodeId:string)=>this.theater?.orderArmy(armyId,nodeId)??{ok:false},
      selectArmy:(armyId:string)=>this.onSelectArmy(armyId,false),
      openLiveBattle:(battleId:string)=>this.openBattleModal(battleId),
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
