import * as T from 'three';

const PARTICLE_COUNT = 512;
const WIDTH = 95;
const HEIGHT = 42;
const VOLUME = new T.Vector3(WIDTH, HEIGHT, WIDTH);
const RAIN = new T.Color(0xa8bdd4);
const SNOW = new T.Color(0xdde4ec);

const vertexShader = /* glsl */ `
    #include <fog_pars_vertex>

    uniform vec3 uVolume;
    uniform vec3 uTravel;
    uniform float uPhase;
    uniform float uRain;
    uniform float uSize;

    varying vec2 vParticle;
    varying float vFade;

    void main() {
        vec3 seed = instanceMatrix[3].xyz;
        float phase = uPhase + seed.z * 1.7;
        vec3 drift = vec3(sin(phase) * 0.85, 0.0, cos(phase) * 0.55) * (1.0 - uRain);

        // Keep particles fixed in world space as the wrapping volume follows the target.
        vec3 local = mod(seed + uTravel + drift - modelMatrix[3].xyz + uVolume * 0.5, uVolume)
            - uVolume * 0.5;
        vec3 edge = uVolume * 0.5 - abs(local);
        vec3 fade = smoothstep(vec3(0.0), vec3(7.0, 3.0, 7.0), edge);
        vFade = fade.x * fade.y * fade.z;

        float size = mix(0.75, 1.25, fract(seed.x * 0.391)) * uSize;
        vec2 rainScale = vec2(min(0.068 * size, 0.085), 1.15 * size);
        vec2 scale = mix(vec2(0.27) * size, rainScale, uRain);
        vec2 corner = position.xy * scale;
        // Billboard the streak with its lower tip leaning 14 degrees downwind.
        float s = 0.241922 * uRain;
        float c = mix(1.0, 0.970296, uRain);
        vec4 mvPosition = modelViewMatrix * vec4(local, 1.0);
        float nearFade = smoothstep(10.0, 22.0, -mvPosition.z);
        vFade *= mix(1.0, nearFade, uRain);
        mvPosition.xy += mat2(c, s, -s, c) * corner;
        gl_Position = projectionMatrix * mvPosition;
        vParticle = position.xy * 2.0;

        #include <fog_vertex>
    }
`;

const fragmentShader = /* glsl */ `
    #include <fog_pars_fragment>

    uniform vec3 uColor;
    uniform float uOpacity;
    uniform float uRain;

    varying vec2 vParticle;
    varying float vFade;

    void main() {
        float snow = 1.0 - smoothstep(0.28, 1.0, length(vParticle));
        float rain = (1.0 - smoothstep(0.15, 1.0, abs(vParticle.x)))
            * (1.0 - smoothstep(0.20, 1.0, abs(vParticle.y)));
        float alpha = mix(snow, rain, uRain) * vFade * uOpacity;
        if (alpha < 0.004) discard;
        gl_FragColor = vec4(uColor, alpha);

        #include <colorspace_fragment>
        #include <fog_fragment>
    }
`;

export class WeatherPrecip3d {
    private readonly travel = new T.Vector3();
    private readonly uniforms = {
        ...T.UniformsUtils.clone(T.UniformsLib.fog),
        uVolume: { value: VOLUME },
        uTravel: { value: this.travel },
        uPhase: { value: 0 },
        uRain: { value: 0 },
        uSize: { value: 1 },
        uColor: { value: SNOW },
        uOpacity: { value: 0.58 },
    };
    private readonly mesh: T.InstancedMesh<T.PlaneGeometry, T.ShaderMaterial>;
    private disposed = false;

    constructor(scene: T.Scene) {
        const material = new T.ShaderMaterial({
            uniforms: this.uniforms,
            vertexShader,
            fragmentShader,
            transparent: true,
            depthWrite: false,
            fog: true,
            toneMapped: false,
        });
        this.mesh = new T.InstancedMesh(new T.PlaneGeometry(), material, PARTICLE_COUNT);
        this.mesh.visible = false;
        // The shader wraps instance centers independently of their static seed matrices.
        this.mesh.boundingSphere = new T.Sphere(new T.Vector3(), VOLUME.length() * 0.5 + 2);
        const seed = new T.Matrix4();
        for (let i = 0; i < PARTICLE_COUNT; i++) {
            seed.makeTranslation(Math.random() * WIDTH, Math.random() * HEIGHT, Math.random() * WIDTH);
            this.mesh.setMatrixAt(i, seed);
        }
        this.mesh.instanceMatrix.needsUpdate = true;
        scene.add(this.mesh);
    }

    update(target: T.Vector3, dt: number, lighting: string, biome: string, cameraDist: number): void {
        if (this.disposed) return;
        const rain = lighting === 'storm';
        this.mesh.visible = rain || biome === 'winter';
        if (!this.mesh.visible) return;

        // The camera target is on the terrain. Leave most of the volume overhead.
        this.mesh.position.set(target.x, target.y + 18, target.z);
        this.travel.x = (this.travel.x + (rain ? 6.5 : 0.65) * dt) % WIDTH;
        this.travel.y = (this.travel.y - (rain ? 26 : 1.55) * dt) % HEIGHT;
        this.travel.z = (this.travel.z + (rain ? 0 : 0.26) * dt) % WIDTH;
        if (!rain) this.uniforms.uPhase.value = (this.uniforms.uPhase.value + dt * 1.2) % (2 * Math.PI);
        this.uniforms.uRain.value = rain ? 1 : 0;
        this.uniforms.uColor.value = rain ? RAIN : SNOW;
        this.uniforms.uOpacity.value = rain ? 0.34 : 0.58;
        this.uniforms.uSize.value = T.MathUtils.clamp(cameraDist / 85, 0.85, 1.6);
    }

    dispose(): void {
        if (this.disposed) return;
        this.disposed = true;
        this.mesh.removeFromParent();
        this.mesh.dispose();
        this.mesh.geometry.dispose();
        this.mesh.material.dispose();
    }
}
