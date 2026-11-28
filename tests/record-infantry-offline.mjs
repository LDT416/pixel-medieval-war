// node tests/record-infantry-offline.mjs builds a local capture page in node_modules/.cache.
// Open its HTML file in a WebGL browser. It downloads all three live canvas captures in one JSON file.
import {build} from 'esbuild';
import {readFileSync,writeFileSync,readdirSync,mkdirSync} from 'node:fs';
import {join,resolve,relative,extname} from 'node:path';
const root=process.cwd(),assets={};
function add(dir){
    for(const e of readdirSync(dir,{withFileTypes:true})){
        const p=join(dir,e.name);
        if(e.isDirectory()){add(p);continue;}
        const ext=extname(p), mime={'.png':'image/png','.webp':'image/webp','.json':'application/json','.glb':'model/gltf-binary'}[ext];
        if(mime)assets[relative('public',p).replaceAll('\\','/')]='data:'+mime+';base64,'+readFileSync(p).toString('base64');
    }
}
add('public');
const result=await build({stdin:{contents:`
    import * as T from 'three';
    import {capture} from './tests/scenarios/infantry-capture.mjs';
    const resources=window.t18Resources;
    const rewrite=u=>resources[String(u).replace(/^.*?((?:art|models)\\/)/,'$1').split('?')[0]]||u;
    T.DefaultLoadingManager.setURLModifier(rewrite);
    const nativeFetch=window.fetch.bind(window);
    window.fetch=(input,init)=>nativeFetch(typeof input==='string'?rewrite(input):input,init);
    async function run(){
      await import('./src/main.ts');
      const note=document.createElement('div');
      note.style.cssText='position:fixed;top:0;left:0;z-index:50000;background:#152027;color:white;padding:7px;font:16px sans-serif';
      document.body.append(note);
      const messages=[];
      for(let i=0;i<600 && !window.__arenaDebug;i++){note.textContent='等待 WebGL 游戏载入';await new Promise(r=>setTimeout(r,150));}
      if(!window.__arenaDebug)throw Error(document.querySelector('#notice')?.textContent || 'WebGL startup timed out');
      for(const name of ['S9','S11','S12']){
        note.textContent='正在录制 '+name;document.title='T18 录制 '+name;
        messages.push({name,...await capture(name)});
      }
      const a=document.createElement('a');
      a.href=URL.createObjectURL(new Blob([JSON.stringify(messages)],{type:'application/json'}));
      a.download='1815-t18-canvas-captures.json';
      a.textContent='保存三段游戏画布录屏';note.replaceChildren(a);document.title='T18 录屏完成';a.click();
    }
    run().catch(e=>{document.title='T18 录屏失败';document.body.insertAdjacentElement('afterbegin',Object.assign(document.createElement('pre'),{textContent:String(e.stack),style:'position:fixed;z-index:999999;inset:0;background:#fff;color:#000;white-space:pre-wrap'}));});
`,resolveDir:root},bundle:true,write:false,platform:'browser',format:'iife',minify:true,
loader:{'.css':'empty'},plugins:[{name:'project-absolute-import',setup(b){b.onResolve({filter:/^\/(src|tests)\//},a=>({path:resolve(root,a.path.slice(1))}));}}]});
const cssDir='dist/assets',style=readFileSync(join(cssDir,readdirSync(cssDir).find(f=>f.endsWith('.css'))),'utf8').replace(/url\((['"]?)(?:\.\/|\/)?(art\/[^)'"]+)\1\)/g,(str,q,k)=>assets[k]?'url('+assets[k]+')':str);
const js=result.outputFiles[0].text.replace(/<\/script/gi,'<\\/script');
const html=readFileSync('index.html','utf8').replace('</head>',()=>'<style>'+style+'</style></head>').replace(/<script type="module" src="\/src\/main.ts"><\/script>/,()=>'<script>window.t18Resources='+JSON.stringify(assets)+'</script><script>'+js+'</script>');
const dest='node_modules/.cache/t18-offline.html';mkdirSync('node_modules/.cache',{recursive:true});writeFileSync(dest,html);console.log(resolve(dest));
