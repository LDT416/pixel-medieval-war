import assert from 'node:assert/strict';
import { existsSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { build } from 'esbuild';

const bundle = await build({
    stdin: {
        contents: "export { computeSpatialAcoustic } from './src/client/spatialAudio';",
        resolveDir: process.cwd(),
    },
    bundle: true,
    platform: 'node',
    format: 'esm',
    write: false,
});
const { computeSpatialAcoustic } = await import(
    'data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].text).toString('base64')
);

// 1. 校验 24 个真实 CC0 音效文件全部落盘且有效
const expectedSfx = [
    'cannon_fire_01.mp3', 'cannon_fire_02.mp3', 'cannon_fire_03.mp3', 'cannon_fire_04.mp3', 'cannon_fire_05.mp3',
    'cannon_impact_01.mp3', 'cannon_impact_02.mp3', 'cannon_impact_03.mp3', 'cannon_impact_04.mp3',
    'distant_boom_01.mp3', 'distant_boom_02.mp3',
    'musket_01.mp3', 'musket_02.mp3', 'musket_03.mp3', 'musket_04.mp3',
    'melee_01.mp3', 'melee_02.mp3', 'melee_03.mp3',
    'bounce_01.mp3', 'hit_01.mp3', 'hoof_01.mp3', 'hoof_02.mp3',
    'drum_01.mp3', 'drum_02.mp3',
];
for (const name of expectedSfx) {
    const p = join(process.cwd(), 'public', 'sfx', name);
    assert.ok(existsSync(p), `Missing SFX file: ${p}`);
    assert.ok(statSync(p).size > 2000, `SFX file too small: ${name}`);
}

// 2. 镜头拉得很近（特写）：枪声、炮声、近场白刃均清晰响亮，高频全开
const earClose = { x: 8000, y: 4000, distance: 65 };
const musketClose = computeSpatialAcoustic('musket', 8040, 4010, earClose);
const cannonClose = computeSpatialAcoustic('cannon', 8060, 4000, earClose);
const detailClose = computeSpatialAcoustic('detail', 8030, 4010, earClose);

assert.equal(musketClose.audible, true);
assert.ok(musketClose.gain > 0.75, `Expected loud close musket, got ${musketClose.gain}`);
assert.ok(musketClose.lowpassHz >= 13000, `Expected crisp close musket (>13kHz), got ${musketClose.lowpassHz}`);
assert.equal(cannonClose.audible, true);
assert.ok(cannonClose.lowpassHz >= 12000, `Expected crisp close cannon, got ${cannonClose.lowpassHz}`);
assert.equal(detailClose.audible, true);
assert.ok(detailClose.gain > 0.65, `Expected audible close detail, got ${detailClose.gain}`);

// 3. 镜头拉得很远（高空俯瞰）：声音显著变小且低通模糊（< 1100 Hz），近场细节彻底静默
const earHigh = { x: 8000, y: 4000, distance: 760 };
const musketHigh = computeSpatialAcoustic('musket', 8040, 4010, earHigh);
const cannonHigh = computeSpatialAcoustic('cannon', 8060, 4000, earHigh);
const detailHigh = computeSpatialAcoustic('detail', 8030, 4010, earHigh);

assert.ok(musketHigh.gain < musketClose.gain * 0.10, `High-altitude musket should be tiny: ${musketHigh.gain}`);
assert.ok(musketHigh.lowpassHz <= 900, `High-altitude musket must be blurred (<900Hz), got ${musketHigh.lowpassHz}`);
assert.equal(cannonHigh.audible, true, 'Distant high-altitude cannon should remain faintly audible');
assert.ok(cannonHigh.gain < cannonClose.gain * 0.30, `High-altitude cannon should attenuate strongly: ${cannonHigh.gain}`);
assert.ok(cannonHigh.lowpassHz <= 850, `High-altitude cannon must sound muffled (<850Hz), got ${cannonHigh.lowpassHz}`);
assert.ok(cannonHigh.distantMix > 0.6, `High-altitude cannon should blend distant boom layer: ${cannonHigh.distantMix}`);
assert.equal(detailHigh.audible, false, 'Close melee/hoof details must be silent when zoomed far out');

// 4. 枪声在远处（镜头停在左翼，枪声在右翼远处）：枪声变得极小且发闷，同距离重炮仍清晰保留远方炮雷
const earLeft = { x: 6000, y: 4000, distance: 180 };
const musketFarRight = computeSpatialAcoustic('musket', 8200, 4000, earLeft);
const musketVeryFar = computeSpatialAcoustic('musket', 10000, 4000, earLeft);
const cannonFarRight = computeSpatialAcoustic('cannon', 8200, 4000, earLeft);

assert.ok(musketFarRight.gain < 0.08, `Far-off musket must be very quiet (<0.08), got ${musketFarRight.gain}`);
assert.ok(musketFarRight.lowpassHz < 900, `Far-off musket must be muffled (<900Hz), got ${musketFarRight.lowpassHz}`);
assert.equal(musketVeryFar.audible, false, 'Extremely far musket should be silent');
assert.equal(cannonFarRight.audible, true, 'Far cannon should still carry across the battlefield');
assert.ok(cannonFarRight.gain > musketFarRight.gain * 2.5, 'Cannon must carry farther than musket');

// 5. 左右立体声声像校验
const musketLeftSide = computeSpatialAcoustic('musket', 7400, 4000, earClose);
const musketRightSide = computeSpatialAcoustic('musket', 8600, 4000, earClose);
assert.ok(musketLeftSide.pan < -0.5, `Expected left pan, got ${musketLeftSide.pan}`);
assert.ok(musketRightSide.pan > 0.5, `Expected right pan, got ${musketRightSide.pan}`);

console.log(
    JSON.stringify({
        sfxFilesVerified: expectedSfx.length,
        musketClose: { gain: +musketClose.gain.toFixed(3), hz: musketClose.lowpassHz },
        musketHigh: { gain: +musketHigh.gain.toFixed(3), hz: musketHigh.lowpassHz, audible: musketHigh.audible },
        musketFarRight: { gain: +musketFarRight.gain.toFixed(3), hz: musketFarRight.lowpassHz, pan: +musketFarRight.pan.toFixed(2) },
        cannonClose: { gain: +cannonClose.gain.toFixed(3), hz: cannonClose.lowpassHz },
        cannonHigh: { gain: +cannonHigh.gain.toFixed(3), hz: cannonHigh.lowpassHz, distantMix: +cannonHigh.distantMix.toFixed(2) },
        cannonFarRight: { gain: +cannonFarRight.gain.toFixed(3), hz: cannonFarRight.lowpassHz, pan: +cannonFarRight.pan.toFixed(2) },
        detailHighAudible: detailHigh.audible,
    })
);
