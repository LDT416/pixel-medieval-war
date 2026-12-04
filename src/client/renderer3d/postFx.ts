import * as T from 'three';
import { getAtmosphereState } from './lightingPresets';

export class PostFx {
    private target = new T.WebGLRenderTarget(1, 1, {
        type: T.HalfFloatType,
        minFilter: T.LinearFilter,
        magFilter: T.LinearFilter,
    });
    private scene = new T.Scene();
    private camera = new T.Camera();
    private uniforms = {
        frame: { value: this.target.texture },
        pixel: { value: new T.Vector2(1 / 1280, 1 / 720) },
        bloomBoost: { value: 1.0 },
        distortion: { value: 0.0 },
        vignetteTint: { value: new T.Color(0x1e160d) },
        time: { value: 0.0 },
    };

    constructor() {
        const mat = new T.ShaderMaterial({
            uniforms: this.uniforms,
            depthTest: false,
            depthWrite: false,
            vertexShader: 'varying vec2 v;void main(){v=uv;gl_Position=vec4(position.xy,0.,1.);}',
            fragmentShader: `
                uniform sampler2D frame;
                uniform vec2 pixel;
                uniform float bloomBoost, distortion, time;
                uniform vec3 vignetteTint;
                varying vec2 v;

                void main() {
                    vec2 uv = v;
                    vec3 center;
                    if (distortion > 0.005) {
                        vec2 d = uv - 0.5;
                        // 极克制边缘微偏（≤1px），杜绝 6~10px 赛博色散花屏，保持像素士兵锐利轮廓
                        float edge = smoothstep(0.36, 0.82, length(d));
                        float pulse = 1.0 + 0.12 * sin(time * 1.8 + length(d) * 7.5);
                        vec2 shift = d * pixel * (1.35 * distortion * edge * pulse);
                        center.r = texture2D(frame, uv + shift * 0.55).r;
                        center.g = texture2D(frame, uv).g;
                        center.b = texture2D(frame, uv - shift * 0.55).b;
                    } else {
                        center = texture2D(frame, uv).rgb;
                    }

                    float defocus = max(1.0 - smoothstep(0.0, 0.11, uv.y), smoothstep(0.86, 1.0, uv.y));
                    vec3 sum = center * 2.0;
                    vec3 glow = vec3(0.0);
                    for (int k = 0; k < 6; k++) {
                        float a = float(k) * 1.04719755;
                        vec2 off = vec2(cos(a), sin(a)) * pixel;
                        sum += texture2D(frame, uv + off * 2.2 * defocus).rgb;
                        vec3 c1 = texture2D(frame, uv + off * 3.0).rgb;
                        vec3 c2 = texture2D(frame, uv + off * 5.8).rgb;
                        // 仅针对真正的高能炮口焰心/爆裂火星提取克制 Bloom，严防炮手与炮架过曝冲白
                        float luma1 = dot(c1, vec3(0.299, 0.587, 0.114));
                        float luma2 = dot(c2, vec3(0.299, 0.587, 0.114));
                        glow += max(c1 - vec3(1.48), vec3(0.0)) * smoothstep(1.35, 2.75, luma1) * 0.52;
                        glow += max(c2 - vec3(1.75), vec3(0.0)) * smoothstep(1.60, 3.20, luma2) * 0.34;
                    }
                    vec3 rgb = mix(center, sum * 0.125, defocus) + glow * (0.028 * bloomBoost);

                    float vig = smoothstep(0.24, 0.86, length((uv - 0.5) * vec2(0.92, 1.0)));
                    rgb = mix(rgb, vignetteTint * 0.42, vig * 0.14);
                    rgb *= 1.0 - 0.14 * vig;
                    if (distortion > 0.005) {
                        vec2 d = uv - .5;
                        float band = max(abs(d.x), abs(d.y));
                        float a = atan(d.y, d.x);
                        float tendril = sin(a * 31. + band * 16. + .8 * sin(a * 13. - time * .55));
                        float edge = smoothstep(.38 + .037 * tendril, .51, band);
                        rgb = mix(rgb, vec3(.034, .011, .058), edge * distortion * (.36 + .14 * tendril));
                    }

                    gl_FragColor = vec4(rgb, 1.0);
                    #include <tonemapping_fragment>
                    #include <colorspace_fragment>
                }
            `,
        });
        this.scene.add(new T.Mesh(new T.PlaneGeometry(2, 2), mat));
    }

    size(w: number, h: number) {
        this.target.setSize(Math.max(1, w), Math.max(1, h));
        this.uniforms.pixel.value.set(1 / Math.max(1, w), 1 / Math.max(1, h));
    }

    draw(r: T.WebGLRenderer, s: T.Scene, c: T.Camera, dread = 0) {
        const atmo = getAtmosphereState();
        this.uniforms.bloomBoost.value = atmo.bloomBoost;
        this.uniforms.distortion.value = Math.min(1, atmo.sanityDistortion + .66 * dread);
        this.uniforms.vignetteTint.value.copy(atmo.vignetteTint);
        this.uniforms.time.value = performance.now() * 0.001;

        r.setRenderTarget(this.target);
        r.render(s, c);
        r.setRenderTarget(null);
        r.render(this.scene, this.camera);
    }
}
