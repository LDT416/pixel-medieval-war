// Run node tests/command-replay.mjs. Defaults to 24 seeds, 2400 units and full battles.
// Compare every 300th completed tick and the final tick after JSON serialization.
// Report mismatches as failed assertions. Both the journal and winner must also match.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {Worker,isMainThread,parentPort,workerData} from 'node:worker_threads';
import {build} from 'esbuild';

const count = Number(process.env.SEEDS || 24);
const scale = Number(process.env.SCALE || 2400);
const limit = Number(process.env.MAXTICK || 36500);
const workers = Math.min(count, Number(process.env.WORKERS || 4));

function checkpoints(world) {
    const result = [];
    while (!world.ended && world.tick < limit) {
        world.step();
        if (world.tick % 300 === 0 || world.ended || world.tick === limit)
            result.push([world.tick,world.stateHash()]);
    }
    return result;
}

async function verify(seed, SimWorld) {
    const recorded = new SimWorld(scale, seed);
    const expected = checkpoints(recorded);
    assert.ok(recorded.ended || process.env.MAXTICK);
    const json = JSON.stringify(recorded.commandLog);
    assert.ok(recorded.commandLog.length > 0, 'recording contains AI decisions');
    const replay = SimWorld.replay(seed, scale, JSON.parse(json));
    assert.deepEqual(checkpoints(replay), expected, 'state mismatch for seed '+seed);
    assert.equal(replay.winner, recorded.winner);
    const digest = text => createHash('sha256').update(text).digest('hex');
    assert.equal(digest(JSON.stringify(replay.commandLog)), digest(json), 'journal mismatch for seed '+seed);
    return {seed, tick:replay.tick, checkpoints:expected.length, commands:replay.commandLog.length, terminal:expected.at(-1)[1]};
}
if (isMainThread) {
    const {outputFiles} = await build({entryPoints:['src/sim/world.ts'],platform:'node',bundle:true,format:'esm',write:false});
    const code = outputFiles[0].text;
    let passed = 0;
    await Promise.all(Array.from({length:workers}, (_,i) => new Promise((resolve,reject) => {
        const worker = new Worker(new URL(import.meta.url), {workerData:{i,code}});
        worker.on('message', result => {passed++; console.log(JSON.stringify(result));});
        worker.on('error', reject);
        worker.on('exit', status => status ? reject(Error('worker exit '+status)) : resolve());
    })));
    assert.equal(passed, count);
    console.log(JSON.stringify({seeds:passed,scale,interval:300,limit}));
} else {
    const {SimWorld} = await import('data:text/javascript;base64,'+Buffer.from(workerData.code).toString('base64'));
    for (let i=workerData.i; i<count; i+=workers) parentPort.postMessage(await verify((i+1)*7919, SimWorld));
}
