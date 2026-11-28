// node tests/finish-infantry-video.mjs <downloaded capture JSON>
// Converts browser timestamps into subtitles and indexes each recording for normal video players.
import {readFileSync,writeFileSync,unlinkSync} from 'node:fs';
import {resolve,join} from 'node:path';
import {execFileSync} from 'node:child_process';
import assert from 'node:assert/strict';
const records=JSON.parse(readFileSync(process.argv[2],'utf8')),dir=resolve('docs/shots/T18');
assert.deepEqual(records.map(r=>r.name),['S9','S11','S12']);
const names={S9:'行进与轮射',S11:'侧转支援',S12:'近身单挑'}, phases={march:'行进',halt:'停步',dress:'整队',present:'举枪',aim:'瞄准',fire:'齐射口令',load:'装填'};
function timestamp(s){const ms=Math.max(0,Math.floor(s*1000));return [ms/3600000,ms/60000%60,ms/1000%60].map(v=>String(Math.floor(v)).padStart(2,'0')).join(':')+','+String(ms%1000).padStart(3,'0');}
for(const {bytes,name,...e} of records){
    assert.equal(e.scale,2400);assert.ok(e.end>e.start);
    const raw=join(dir,name+'.webm');writeFileSync(raw,Buffer.from(bytes,'base64'));
    const packets=JSON.parse(execFileSync('ffprobe',['-v','error','-select_streams','v:0','-show_entries','packet=pts_time','-of','json',raw]));
    const pts=packets.packets.map(packet=>Number(packet.pts_time)).filter(Number.isFinite);
    const duration=Math.max(...pts);
    assert.ok(duration>=30,name+' capture is short: '+duration);
    const marks=e.changes.map(c=>({time:c.seconds,text:names[name]+'    '+(c.wheel?'整营侧转':phases[c.phase]??'行进')+(name==='S12'?'    单挑中 '+c.duels+' 人':'')}));
    const compact=[];
    for(const mark of marks){if(compact.at(-1)?.text!==mark.text)compact.push(mark);}
    const srt=compact.map((m,i)=>[i+1,timestamp(i?m.time:0)+' --> '+timestamp(compact[i+1]?.time??duration+.1),m.text,''].join('\n')).join('\n');
    writeFileSync(join(dir,name+'.srt'),srt);
    const caption="subtitles="+name+".srt:force_style='FontName=Microsoft YaHei,FontSize=16,Outline=1,MarginV=12'";
    const crop=name==='S12'?'trunc(iw*.15/2)*2:trunc(ih*.20/2)*2:iw*.385:ih*.355':'trunc(iw*.12/2)*2:trunc(ih*.17/2)*2:iw*.43:ih*.47';
    const inset=name==='S11'?'':"split[base][detail];[detail]crop="+crop+",scale=iw*2:ih*2:flags=neighbor,drawbox=x=0:y=0:w=iw:h=ih:color=white@0.8:t=2[close];[base][close]overlay=14:14,";
    const filters=inset+"pad=ceil(iw/2)*2:ceil(ih/2)*2,"+caption;
    execFileSync('ffmpeg',['-y','-v','error','-i',name+'.webm','-filter_threads','2','-vf',filters,'-c:v','libx264','-threads','3','-pix_fmt','yuv420p','-preset','veryfast','-crf','21','-movflags','+faststart',name+'.mp4'],{cwd:dir});
    const details=JSON.parse(execFileSync('ffprobe',['-v','error','-show_entries','format=duration:stream=width,height,nb_frames,codec_name','-of','json',join(dir,name+'.mp4')]));
    assert.ok(Number(details.format.duration)>=30);
    writeFileSync(join(dir,name+'-record.json'),JSON.stringify({...e,details},null,2));unlinkSync(raw);unlinkSync(join(dir,name+'.srt'));
    console.log(JSON.stringify({name,duration:details.format.duration,camera:e.camera,frames:details.streams[0].nb_frames,shots:e.shots,duels:e.peak}));
}
