// node tests/t20-layout.mjs. Inspect every heightfield cell. The bilinear surface
// gradient norm reaches its maximum at a corner. Frontage is max Y minus min Y
// of living soldiers in first-line companies, divided by map height at deployEnd.
// Report both sides independently, no averaging or removal of short fronts.
import {build} from 'esbuild';
import {writeFileSync} from 'node:fs';
import assert from 'node:assert/strict';
const result=await build({entryPoints:['src/sim/world.ts'],bundle:true,platform:'node',format:'esm',write:false});
const {SimWorld}=await import('data:text/javascript;base64,'+Buffer.from(result.outputFiles[0].text).toString('base64'));
const rows=[];
for(let i=1;i<=24;i++){
    const w=new SimWorld(8000,7919*i),l=w.layout;
    const {heights,columns,rows:count}=l.plain;
    let maxSlope=0;
    for(let j=0;j<count-1;j++)for(let i=0;i<columns-1;i++){
        const k=j*columns+i;
        for(const offsetY of [0,columns])for(const offsetX of [0,1]){
            const dx=(heights[k+offsetY+1]-heights[k+offsetY])*(columns-1)/l.width;
            const dy=(heights[k+offsetX+columns]-heights[k+offsetX])*(count-1)/l.height;
            maxSlope=Math.max(maxSlope,Math.atan(Math.hypot(dx,dy))*180/Math.PI);
        }
    }
    while(w.tick<w.deployEnd)w.step();
    const frontage=[0,1].map(f=>{
        const ys=w.units.filter(u=>u.hp>0 && u.faction===f && w.companies[u.company].line===0).map(u=>u.y);
        return (Math.max(...ys)-Math.min(...ys))/l.height;
    });
    const scenery=l.farms.length+l.woods.length+l.river.points.length+l.roads.length+l.bridges.length;
    assert.equal(w.units.length,8000);assert.equal(scenery,0);assert.ok(maxSlope<=8);
    // Pick a crest from the stored vertices independently of the sight implementation.
    // With clear weather both ends fall within the unchanged board-distance radius.
    let crest=null;
    for(let j=0;j<count&&!crest;j++)for(let i=0;i+24<columns;i++){
        const k=j*columns+i;
        if(heights[k+12]>(heights[k]+heights[k+24])/2+35){crest={i,j};break;}
    }
    assert.ok(crest);
    const a=w.companies.find(c=>c.faction===0&&c.alive),b=w.companies.find(c=>c.faction===1&&c.alive);
    w.weather='clear';
    a.x=crest.i*l.width/(columns-1);a.y=b.y=crest.j*l.height/(count-1);
    b.x=(crest.i+24)*l.width/(columns-1);
    const terrainOccluded=!w.sight.canSee(w,a,b);
    b.x=a.x+200;
    const terrainOpen=w.sight.canSee(w,a,b);
    assert.ok(terrainOccluded && terrainOpen);
    rows.push({seed:w.seed,width:l.width,height:l.height,units:w.units.length,alive:w.alive,scenery,maxSlope,frontage,terrainOccluded,terrainOpen});
}
writeFileSync('docs/shots/T20/layout.json',JSON.stringify(rows,null,2));
