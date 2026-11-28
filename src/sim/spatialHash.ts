import {WIDTH,HEIGHT} from './maps';
import type {Soldier} from './arenaTypes';

const SIZE=64;
/** Row-major cell heads and insertion-ordered chains. Zero is the end sentinel. */
export class SpatialHash {
    private columns=0;
    private rows=0;
    private heads=new Int32Array();
    private tails=new Int32Array();
    private next=new Int32Array();
    private items:Soldier[]=[];
    private count=0;

    rebuild(units:Soldier[]){
        this.columns=Math.ceil(WIDTH/SIZE);
        this.rows=Math.ceil(HEIGHT/SIZE);
        const cells=this.columns*this.rows;
        if(this.heads.length!==cells){
            this.heads=new Int32Array(cells);this.tails=new Int32Array(cells);
        }else this.heads.fill(0);
        if(this.next.length<=units.length)this.next=new Int32Array(units.length+1);
        this.count=0;
        for(const unit of units)if(unit.hp>0)this.insert(unit);
        this.items.length=this.count+1;
    }
    insert(unit:Soldier){
        const cell=Math.floor(unit.y/SIZE)*this.columns+Math.floor(unit.x/SIZE);
        const index=++this.count;
        if(index===this.next.length){
            const grown=new Int32Array(Math.max(64,index*2));grown.set(this.next);this.next=grown;
        }
        this.items[index]=unit;this.next[index]=0;
        if(this.heads[cell])this.next[this.tails[cell]]=index;
        else this.heads[cell]=index;
        this.tails[cell]=index;
    }
    visit(x:number,y:number,r:number,fn:(u:Soldier)=>void){
        const left=Math.max(0,Math.floor((x-r)/SIZE)),right=Math.min(this.columns-1,Math.floor((x+r)/SIZE));
        const top=Math.max(0,Math.floor((y-r)/SIZE)),bottom=Math.min(this.rows-1,Math.floor((y+r)/SIZE));
        const radiusSq=r*r;
        for(let row=top;row<=bottom;row++)for(let col=left;col<=right;col++){
            for(let i=this.heads[row*this.columns+col];i;i=this.next[i]){
                const u=this.items[i],dx=u.x-x,dy=u.y-y;
                if(u.hp>0 && dx*dx+dy*dy<=radiusSq)fn(u);
            }
        }
    }
}
