import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { generate, evalParticle, TEX_W } from './generators.js';
import {
  NEBULA_DEFAULTS,
  isLowPowerOrMobileDevice,
  resolveParticleCounts,
  type NebulaDynamicState,
  type NebulaEngineOptions,
} from './config.js';
import type { WorkerRequest, WorkerResponse } from './worker.js';

const DPR_CAP = 2;
const MORPH_TIME = 2.6;

const NOISE_GLSL = /* glsl */ `
vec3 mod289(vec3 x){return x - floor(x*(1.0/289.0))*289.0;}
vec4 mod289(vec4 x){return x - floor(x*(1.0/289.0))*289.0;}
vec4 permute(vec4 x){return mod289(((x*34.0)+10.0)*x);}
vec4 taylorInvSqrt(vec4 r){return 1.79284291400159 - 0.85373472095314*r;}
float snoise(vec3 v){
  const vec2 C = vec2(1.0/6.0, 1.0/3.0);
  const vec4 D = vec4(0.0, 0.5, 1.0, 2.0);
  vec3 i = floor(v + dot(v, C.yyy));
  vec3 x0 = v - i + dot(i, C.xxx);
  vec3 g = step(x0.yzx, x0.xyz);
  vec3 l = 1.0 - g;
  vec3 i1 = min(g.xyz, l.zxy);
  vec3 i2 = max(g.xyz, l.zxy);
  vec3 x1 = x0 - i1 + C.xxx;
  vec3 x2 = x0 - i2 + C.yyy;
  vec3 x3 = x0 - D.yyy;
  i = mod289(i);
  vec4 p = permute(permute(permute(i.z + vec4(0.0, i1.z, i2.z, 1.0)) + i.y + vec4(0.0, i1.y, i2.y, 1.0)) + i.x + vec4(0.0, i1.x, i2.x, 1.0));
  float n_ = 0.142857142857;
  vec3 ns = n_ * D.wyz - D.xzx;
  vec4 j = p - 49.0 * floor(p * ns.z * ns.z);
  vec4 x_ = floor(j * ns.z);
  vec4 y_ = floor(j - 7.0 * x_);
  vec4 x = x_ * ns.x + ns.yyyy;
  vec4 y = y_ * ns.x + ns.yyyy;
  vec4 h = 1.0 - abs(x) - abs(y);
  vec4 b0 = vec4(x.xy, y.xy);
  vec4 b1 = vec4(x.zw, y.zw);
  vec4 s0 = floor(b0)*2.0 + 1.0;
  vec4 s1 = floor(b1)*2.0 + 1.0;
  vec4 sh = -step(h, vec4(0.0));
  vec4 a0 = b0.xzyw + s0.xzyw*sh.xxyy;
  vec4 a1 = b1.xzyw + s1.xzyw*sh.zzww;
  vec3 p0 = vec3(a0.xy, h.x);
  vec3 p1 = vec3(a0.zw, h.y);
  vec3 p2 = vec3(a1.xy, h.z);
  vec3 p3 = vec3(a1.zw, h.w);
  vec4 norm = taylorInvSqrt(vec4(dot(p0,p0), dot(p1,p1), dot(p2,p2), dot(p3,p3)));
  p0 *= norm.x; p1 *= norm.y; p2 *= norm.z; p3 *= norm.w;
  vec4 m = max(0.6 - vec4(dot(x0,x0), dot(x1,x1), dot(x2,x2), dot(x3,x3)), 0.0);
  m = m * m;
  return 42.0 * dot(m*m, vec4(dot(p0,x0), dot(p1,x1), dot(p2,x2), dot(p3,x3)));
}
vec3 snoiseVec(vec3 p){
  return vec3(snoise(p), snoise(p.yzx + vec3(31.4, -17.1, 9.2)), snoise(p.zxy + vec3(71.3, -3.3, 47.7)));
}`;

interface GenData {
  tex: Float32Array;
  H: number;
  aL: Float32Array;
  aU: Float32Array;
  aO: Float32Array;
  aR: Float32Array;
  motion: {
    label: string;
    gain: number;
    spin: number;
    wobble: number;
    pulse?: number;
    tilt: [number, number, number];
  };
}

const HOME_DISTANCE = 4.8;
const MIN_DISTANCE = 1.8;
const MAX_DISTANCE = 12;
const ZOOM_EASE = 9;

export class ParticleStudio {
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private controls: OrbitControls;
  private composer: EffectComposer;
  private bloom: UnrealBloomPass;
  private finish: ShaderPass;
  private material: THREE.ShaderMaterial;
  private dustMaterial: THREE.ShaderMaterial;
  private geometry: THREE.BufferGeometry;
  private dustGeometry: THREE.BufferGeometry;
  private points: THREE.Points;
  private tiltGroup: THREE.Group;
  private spinGroup: THREE.Group;
  private layoutTex: THREE.DataTexture | null = null;

  private settings: NebulaEngineOptions;
  private N = 0;
  private useBloom = true;
  private sizeMultiplier = 1.0;
  private userOpacity = 1.0;
  private paused = false;
  private reducedMotion = false;
  private gatherTarget = 1.0;
  private rafId: number | null = null;
  private disposed = false;
  private needsStaticRender = false;
  private buf: {
    prev: Float32Array;
    prevX: Float32Array;
    aL: Float32Array;
    aU: Float32Array;
    aO: Float32Array;
    aR: Float32Array;
  } | null = null;
  private curForm: GenData | null = null;

  private worker: Worker | null = null;
  private reqId = 0;
  private latestShown = 0;
  private pending = new Map<
    number,
    { resolve: (d: GenData) => void; reject: (err: Error) => void }
  >();

  private time = 0;
  private morphT = 1;
  private morphRunning = false;
  private spin = 0.08;
  private gain = 1;
  private motionFrom = { wobble: 0.04, pulse: 0, gain: 1 };
  private motionTo = { wobble: 0.04, pulse: 0, gain: 1 };
  private qFrom = new THREE.Quaternion();
  private qTo = new THREE.Quaternion();
  private dpr = 1;
  private width = 1;
  private height = 1;
  private exportSaved: {
    width: number;
    height: number;
    dpr: number;
    time: number;
    morphT: number;
    morphRunning: boolean;
    gain: number;
    spinY: number;
    tilt: THREE.Quaternion;
    camPos: THREE.Vector3;
    camQuat: THREE.Quaternion;
    target: THREE.Vector3;
    uMorph: number;
    uWobble: number;
    uPulse: number;
    uStorm: number;
  } | null = null;

  label = '';

  constructor(container: HTMLElement, options: NebulaEngineOptions = {}) {
    this.settings = { ...options };
    this.sizeMultiplier =
      typeof options.intensity === 'number' && Number.isFinite(options.intensity)
        ? Math.max(0.2, Math.min(1.6, options.intensity))
        : 1.0;
    this.userOpacity =
      typeof options.opacity === 'number' && Number.isFinite(options.opacity)
        ? Math.max(0, Math.min(1, options.opacity))
        : 1.0;
    this.gatherTarget =
      typeof options.gather === 'number' && Number.isFinite(options.gather)
        ? Math.max(0.05, Math.min(1, options.gather))
        : 1.0;

    const { supported, softwareGl } = detectSoftwareWebGL();
    if (!supported) {
      options.onUnavailable?.('WebGL is unavailable on this device.');
      throw new Error('WebGL unavailable');
    }

    const quality = options.quality ?? 'hero';
    const mobile = isLowPowerOrMobileDevice();
    const { particleCount, ambientCount } = resolveParticleCounts(
      quality,
      options.particleCount,
      options.ambientCount,
    );
    const seed = options.seed ?? NEBULA_DEFAULTS.seed;
    const archetype = options.archetype ?? NEBULA_DEFAULTS.archetype;
    const colorA = new THREE.Color(options.colorA ?? NEBULA_DEFAULTS.colorA);
    const colorB = new THREE.Color(options.colorB ?? NEBULA_DEFAULTS.colorB);
    const bloomStrength = options.bloomStrength ?? NEBULA_DEFAULTS.bloomStrength;
    const bloomRadius = options.bloomRadius ?? NEBULA_DEFAULTS.bloomRadius;
    const bloomThreshold = options.bloomThreshold ?? NEBULA_DEFAULTS.bloomThreshold;
    this.useBloom = !softwareGl && !options.disableBloom && quality !== 'backdrop';

    const reduceMotionQuery = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    this.reducedMotion = reduceMotionQuery?.matches ?? false;

    this.renderer = new THREE.WebGLRenderer({
      antialias: !softwareGl && !mobile,
      alpha: true,
      powerPreference: 'high-performance',
      depth: false,
      stencil: false,
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.0;
    this.renderer.setClearColor(0x000000, 0);

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(42, 1, 0.1, 40);
    this.camera.position.set(0, 0, options.cameraDistance ?? (quality === 'hero' ? 3.9 : 4.2));
    this.camera.lookAt(0, 0, 0);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.06;
    this.controls.enablePan = false;
    this.controls.enableZoom = false;
    this.controls.minDistance = MIN_DISTANCE;
    this.controls.maxDistance = MAX_DISTANCE;
    this.controls.rotateSpeed = 0.7;
    this.controls.touches = { ONE: null, TWO: THREE.TOUCH.DOLLY_ROTATE };
    this.renderer.domElement.style.touchAction = 'pan-y';

    this.tiltGroup = new THREE.Group();
    this.spinGroup = new THREE.Group();
    this.tiltGroup.add(this.spinGroup);
    this.scene.add(this.tiltGroup);

    this.material = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uSize: { value: 1.95 },
        uScale: { value: 1 },
        uMorph: { value: 1 },
        uStorm: { value: 1 },
        uColorA: { value: colorA },
        uColorB: { value: colorB },
        uOpacity: { value: options.opacity ?? 1.0 },
        uWobble: { value: 0.04 },
        uPulse: { value: 0 },
        uTexW: { value: TEX_W },
        uTexH: { value: 1 },
        uLayout: { value: null },
      },
      vertexShader: /* glsl */ `
        uniform float uTime, uSize, uScale, uMorph, uStorm, uWobble, uPulse, uTexW, uTexH;
        uniform sampler2D uLayout;
        attribute vec2 aPrevX;
        attribute vec4 aL;
        attribute vec4 aU;
        attribute vec4 aO;
        attribute vec4 aR;
        varying float vMix;
        varying float vAlpha;
        ${NOISE_GLSL}

        // Nearest-filtered fetch of texel (x, row) — the three@0.158 GLSL1 stand-in
        // for the reference's texelFetch (needs no WebGL2 shader version bump).
        vec4 tf(float x, float row) { return texture2D(uLayout, vec2((x + 0.5) / uTexW, (row + 0.5) / uTexH)); }
        vec4 rowS(float row, float u, float closed) {
          if (closed > 0.5) {
            float x = fract(u) * uTexW;
            float i0 = min(floor(x), uTexW - 1.0);
            float i1 = mod(i0 + 1.0, uTexW);
            return mix(tf(i0, row), tf(i1, row), x - i0);
          }
          float x = clamp(u, 0.0, 1.0) * (uTexW - 1.0);
          float i0 = floor(x);
          return mix(tf(i0, row), tf(min(i0 + 1.0, uTexW - 1.0), row), x - i0);
        }
        vec4 evalForm(out float alpha) {
          float mode = aL.w;
          if (mode > 1.5) {
            alpha = 1.0;
            float t = uTime * aU.z, ph = aR.y * 6.2831853;
            vec3 d = vec3(sin(t + ph), sin(t * 0.83 + ph * 1.7 + 1.3), sin(t * 0.71 + ph * 2.3 + 2.1)) * aU.w;
            return vec4(aO.xyz + d, aU.y);
          }
          float u = fract(aU.x + aU.z * uTime);
          alpha = aR.w > 0.5 ? smoothstep(0.0, 0.07, u) * (1.0 - smoothstep(0.9, 1.0, u)) : 1.0;
          vec4 s;
          if (mode < 0.5) {
            s = rowS(aL.x, u, aL.z);
          } else {
            float v = clamp(aU.y + aU.w * sin(uTime * 0.5 + aR.y * 6.2831853), 0.0, 1.0);
            float y = v * (aL.y - 1.0);
            float j0 = floor(y);
            float j1 = min(j0 + 1.0, aL.y - 1.0);
            s = mix(rowS(aL.x + j0, u, aL.z), rowS(aL.x + j1, u, aL.z), y - j0);
          }
          return vec4(s.xyz + aO.xyz, s.w + aO.w);
        }

        void main() {
          float m = clamp((uMorph - aR.z * 0.45) / 0.55, 0.0, 1.0);
          m = m * m * (3.0 - 2.0 * m);
          float a1;
          vec4 f = evalForm(a1);
          vec3 p = mix(position, f.xyz, m);
          float storm = sin(m * 3.14159265) * uStorm;

          vec3 n = snoiseVec(p * 0.8 + vec3(0.0, uTime * 0.07, uTime * 0.04));
          p += n * (uWobble + storm * 0.45);
          p *= 1.0 + uPulse * 0.035 * sin(length(p) * 5.0 - uTime * 1.4);

          vec4 mv = modelViewMatrix * vec4(p, 1.0);
          gl_Position = projectionMatrix * mv;

          float px = uSize * aR.x * uScale / -mv.z;
          float fade = 1.0;
          if (px < 2.0) { fade = px * px * 0.25; px = 2.0; }
          gl_PointSize = px;

          vMix = mix(aPrevX.y, f.w, m);
          vAlpha = fade * mix(aPrevX.x, a1, m) * (1.0 + storm * 0.3);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 uColorA, uColorB;
        uniform float uOpacity;
        varying float vMix;
        varying float vAlpha;
        void main() {
          vec2 c = gl_PointCoord - 0.5;
          float d = length(c);
          if (d > 0.5) discard;
          float a = smoothstep(0.5, 0.0, d);
          a = a * a * (0.6 + 0.4 * a);
          vec3 col = mix(uColorA, uColorB, smoothstep(0.0, 1.0, vMix));
          gl_FragColor = vec4(col, a * vAlpha * uOpacity);
        }
      `,
      transparent: true,
      depthWrite: false,
      depthTest: false,
      blending: THREE.AdditiveBlending,
    });

    this.geometry = new THREE.BufferGeometry();
    this.points = new THREE.Points(this.geometry, this.material);
    this.points.frustumCulled = false;
    this.points.visible = false;
    this.spinGroup.add(this.points);

    // Ambient dust around the specimen.
    this.dustMaterial = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uScale: { value: 1 },
        uColor: { value: new THREE.Color('#9a9ab8') },
        uOpacity: { value: 0.7 },
      },
      vertexShader: /* glsl */ `
        uniform float uTime, uScale;
        attribute float aSeed;
        varying float vA;
        void main() {
          vec3 p = position;
          float t = uTime * 0.03;
          p.x += sin(t + aSeed * 12.0) * 0.3;
          p.y += cos(t * 0.8 + aSeed * 7.0) * 0.3;
          vec4 mv = modelViewMatrix * vec4(p, 1.0);
          gl_Position = projectionMatrix * mv;
          float px = (0.6 + aSeed * 1.4) * uScale / -mv.z;
          vA = clamp(px * px * 0.25, 0.0, 1.0) * (0.35 + 0.5 * aSeed);
          gl_PointSize = max(px, 2.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 uColor;
        uniform float uOpacity;
        varying float vA;
        void main() {
          float d = length(gl_PointCoord - 0.5);
          if (d > 0.5) discard;
          float a = smoothstep(0.5, 0.0, d);
          gl_FragColor = vec4(uColor, a * vA * uOpacity);
        }
      `,
      transparent: true,
      depthWrite: false,
      depthTest: false,
      blending: THREE.AdditiveBlending,
    });
    {
      const DUST = ambientCount;
      let a = 4242;
      const rng = () => {
        a |= 0;
        a = (a + 0x6d2b79f5) | 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
      };
      const p = new Float32Array(DUST * 3);
      const s = new Float32Array(DUST);
      for (let i = 0; i < DUST; i++) {
        const z = rng() * 2 - 1;
        const ang = rng() * Math.PI * 2;
        const r = 3 + Math.pow(rng(), 0.6) * 9;
        const q = Math.sqrt(1 - z * z);
        p[i * 3] = Math.cos(ang) * q * r;
        p[i * 3 + 1] = z * r;
        p[i * 3 + 2] = Math.sin(ang) * q * r;
        s[i] = rng();
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(p, 3));
      g.setAttribute('aSeed', new THREE.BufferAttribute(s, 1));
      this.dustGeometry = g;
      const dust = new THREE.Points(g, this.dustMaterial);
      dust.frustumCulled = false;
      this.scene.add(dust);
    }

    this.composer = new EffectComposer(this.renderer);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.bloom = new UnrealBloomPass(
      new THREE.Vector2(1, 1),
      bloomStrength,
      bloomRadius,
      bloomThreshold,
    );
    this.bloom.enabled = this.useBloom;
    this.composer.addPass(this.bloom);
    // Soft exposure curve keeps dense regions colourful + adds faint film grain.
    this.finish = new ShaderPass({
      uniforms: {
        tDiffuse: { value: null },
        uExposure: { value: 1.35 },
      },
      vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: /* glsl */ `
        uniform sampler2D tDiffuse;
        uniform float uExposure;
        varying vec2 vUv;
        float hash(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
        void main() {
          vec3 c = texture2D(tDiffuse, vUv).rgb;
          c = 1.0 - exp(-c * uExposure);
          c += (hash(gl_FragCoord.xy) - 0.5) / 255.0;
          gl_FragColor = vec4(c, 1.0);
        }
      `,
    });
    this.composer.addPass(this.finish);
    this.composer.addPass(new OutputPass());

    // Off-main-thread generation, with a main-thread fallback.
    try {
      this.worker = new Worker(new URL('./worker.ts', import.meta.url), {
        type: 'module',
      });
      this.worker.onmessage = (e: MessageEvent<WorkerResponse>) => {
        const msg = e.data;
        if (!msg || typeof msg.id !== 'number') return;
        const job = this.pending.get(msg.id);
        if (!job) return;
        this.pending.delete(msg.id);
        if (msg.ok !== true) {
          job.reject(new Error(msg.error || 'Particle worker generation failed.'));
          return;
        }
        try {
          job.resolve(reconstructWorkerField(msg, this.N));
        } catch (err) {
          job.reject(
            err instanceof Error ? err : new Error('Invalid particle worker payload.'),
          );
        }
      };
      this.worker.onerror = (err) => {
        err.preventDefault?.();
        this.rejectAllPending(new Error('Particle worker crashed.'));
        this.worker?.terminate();
        this.worker = null;
      };
    } catch {
      this.worker = null;
    }

    this.allocate(particleCount);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, mobile ? 1.5 : 2));
    this.renderer.setSize(container.clientWidth, container.clientHeight, false);
    this.composer.setPixelRatio(this.renderer.getPixelRatio());
    this.composer.setSize(container.clientWidth, container.clientHeight);
    this.bloom.resolution.set(container.clientWidth, container.clientHeight);
    this.camera.aspect = container.clientWidth / container.clientHeight;
    this.camera.updateProjectionMatrix();

    const canvas = this.renderer.domElement;
    canvas.style.width = '100%';
    canvas.style.height = '100%';
    canvas.style.display = 'block';
    canvas.setAttribute('aria-hidden', 'true');
    container.appendChild(canvas);

    const handleResize = () => {
      if (this.disposed) return;
      this.width = Math.max(container.clientWidth, 1);
      this.height = Math.max(container.clientHeight, 1);
      this.applySize(this.width, this.height, Math.min(window.devicePixelRatio || 1, mobile ? 1.5 : DPR_CAP));
      if (this.reducedMotion) {
        this.needsStaticRender = true;
      }
    };

    const resizeObserver =
      typeof ResizeObserver !== 'undefined' ? new ResizeObserver(handleResize) : null;
    resizeObserver?.observe(container);

    // Off-screen pause via IntersectionObserver
    let inViewport = true;
    const intersectionObserver =
      typeof IntersectionObserver !== 'undefined'
        ? new IntersectionObserver(
            (entries) => {
              inViewport = entries.some((entry) => entry.isIntersecting);
            },
            { threshold: 0.01 },
          )
        : null;
    intersectionObserver?.observe(container);

    let pageVisible = !document.hidden;
    const handleVisibility = () => {
      pageVisible = !document.hidden;
    };
    document.addEventListener('visibilitychange', handleVisibility);

    const handleReduceMotionChange = (event: MediaQueryListEvent) => {
      this.reducedMotion = event.matches;
      this.needsStaticRender = true;
      if (!this.reducedMotion && this.rafId === null && !this.disposed) {
        startLoop();
      }
    };
    reduceMotionQuery?.addEventListener?.('change', handleReduceMotionChange);

    let contextLost = false;
    const handleContextLost = (event: Event) => {
      event.preventDefault();
      contextLost = true;
    };
    const handleContextRestored = () => {
      contextLost = false;
      this.needsStaticRender = true;
    };
    canvas.addEventListener('webglcontextlost', handleContextLost);
    canvas.addEventListener('webglcontextrestored', handleContextRestored);

    const startLoop = () => {
      if (this.disposed) return;
      if (this.rafId !== null) {
        cancelAnimationFrame(this.rafId);
        this.rafId = null;
      }

      // Respect prefers-reduced-motion: render one canonical static frame, no loop.
      if (this.reducedMotion) {
        this.morphT = this.gatherTarget;
        this.morphRunning = false;
        this.step(0);
        this.composer.render();
        return;
      }

      let lastTs = performance.now();
      const animate = (now: number) => {
        if (this.disposed) {
          this.rafId = null;
          return;
        }
        const dt = Math.min(0.05, Math.max(0.001, (now - lastTs) / 1000));
        lastTs = now;

        if (this.reducedMotion) {
          if (this.needsStaticRender && !contextLost) {
            this.needsStaticRender = false;
            this.step(0);
            this.composer.render();
          }
          this.rafId = null;
          return;
        }

        if (!contextLost && pageVisible && inViewport && !this.paused) {
          this.step(dt);
          this.composer.render();
        } else if (this.needsStaticRender && !contextLost) {
          this.needsStaticRender = false;
          this.step(0);
          this.composer.render();
        }
        this.rafId = requestAnimationFrame(animate);
      };
      this.rafId = requestAnimationFrame(animate);
    };

    const initialMode = this.gatherTarget < 0.99 ? 'gather' : 'morph';
    // Start generation
    this.showForm(archetype, seed, initialMode)
      .then(() => {
        if (this.disposed) return;
        startLoop();
        options.onReady?.({
          particleCount,
          ambientCount,
          usedWorker: !!this.worker,
          softwareGl,
        });
      })
      .catch((err) => {
        if (this.disposed) return;
        options.onUnavailable?.(
          err instanceof Error ? err.message : 'Particle generation failed',
        );
      });

    // Store cleanup refs
    this._cleanup = {
      resizeObserver,
      intersectionObserver,
      reduceMotionQuery,
      handleReduceMotionChange,
      handleVisibility,
      handleContextLost,
      handleContextRestored,
      canvas,
      container,
    };
  }

  private allocate(count: number): void {
    this.N = count;
    this.buf = {
      prev: new Float32Array(count * 3),
      prevX: new Float32Array(count * 2),
      aL: new Float32Array(count * 4),
      aU: new Float32Array(count * 4),
      aO: new Float32Array(count * 4),
      aR: new Float32Array(count * 4),
    };
    this.curForm = null;
    this.geometry.dispose();
    const attrs: [string, keyof NonNullable<typeof this.buf>, number][] = [
      ['position', 'prev', 3],
      ['aPrevX', 'prevX', 2],
      ['aL', 'aL', 4],
      ['aU', 'aU', 4],
      ['aO', 'aO', 4],
      ['aR', 'aR', 4],
    ];
    for (const [name, key, size] of attrs) {
      this.geometry.deleteAttribute(name);
      this.geometry.setAttribute(
        name,
        new THREE.BufferAttribute(this.buf[key], size),
      );
    }
    this.geometry.setDrawRange(0, count);
    this.points.visible = false;
  }

  private setLayoutTexture(tex: Float32Array, H: number): void {
    const t = new THREE.DataTexture(
      tex as unknown as BufferSource,
      TEX_W,
      H,
      THREE.RGBAFormat,
      THREE.FloatType,
    );
    t.minFilter = THREE.NearestFilter;
    t.magFilter = THREE.NearestFilter;
    t.generateMipmaps = false;
    t.needsUpdate = true;
    this.layoutTex?.dispose();
    this.layoutTex = t;
    this.material.uniforms.uLayout.value = t;
    this.material.uniforms.uTexH.value = H;
  }

  private ev = [0, 0, 0, 0, 0];
  private smooth01(x: number): number {
    const k = Math.min(1, Math.max(0, x));
    return k * k * (3 - 2 * k);
  }

  private snapshotCurrent(): void {
    if (!this.curForm || !this.buf) return;
    const { prev, prevX, aR } = this.buf;
    const mt = this.morphT;
    for (let i = 0; i < this.N; i++) {
      evalParticle(this.curForm, i, this.time, this.ev);
      const m = mt >= 1 ? 1 : this.smooth01((mt - aR[i * 4 + 2] * 0.45) / 0.55);
      const i3 = i * 3, i2 = i * 2;
      prev[i3] += (this.ev[0] - prev[i3]) * m;
      prev[i3 + 1] += (this.ev[1] - prev[i3 + 1]) * m;
      prev[i3 + 2] += (this.ev[2] - prev[i3 + 2]) * m;
      prevX[i2] += (this.ev[4] - prevX[i2]) * m;
      prevX[i2 + 1] += (this.ev[3] - prevX[i2 + 1]) * m;
    }
  }

  private scatterPrev(scale: number): void {
    if (!this.curForm || !this.buf) return;
    let a = 0x1234 ^ (this.reqId * 2654435761);
    const rng = () => {
      a |= 0;
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    const { prev, prevX } = this.buf;
    for (let i = 0; i < this.N; i++) {
      evalParticle(this.curForm, i, this.time, this.ev);
      const i3 = i * 3;
      if (scale < 1) {
        prev[i3] = this.ev[0] * scale;
        prev[i3 + 1] = this.ev[1] * scale;
        prev[i3 + 2] = this.ev[2] * scale;
      } else {
        const z = rng() * 2 - 1, ang = rng() * Math.PI * 2, r = scale * (0.6 + rng());
        const q = Math.sqrt(1 - z * z);
        prev[i3] = Math.cos(ang) * q * r;
        prev[i3 + 1] = z * r;
        prev[i3 + 2] = Math.sin(ang) * q * r;
      }
      prevX[i * 2] = 0;
      prevX[i * 2 + 1] = this.ev[3];
    }
  }

  private _cleanup: {
    resizeObserver: ResizeObserver | null;
    intersectionObserver: IntersectionObserver | null;
    reduceMotionQuery: MediaQueryList | undefined;
    handleReduceMotionChange: (event: MediaQueryListEvent) => void;
    handleVisibility: () => void;
    handleContextLost: (event: Event) => void;
    handleContextRestored: () => void;
    canvas: HTMLCanvasElement;
    container: HTMLElement;
  } | null = null;

  private rejectAllPending(err: Error): void {
    for (const [, job] of this.pending) {
      job.reject(err);
    }
    this.pending.clear();
  }

  async showForm(
    archetype: 'nebula',
    seed: number,
    mode: 'morph' | 'implode' | 'gather' = 'morph',
  ): Promise<void> {
    if (!this.buf || this.disposed) return;
    const id = ++this.reqId;
    const count = this.N;
    const data = await new Promise<GenData>((resolve, reject) => {
      if (this.worker) {
        this.pending.set(id, { resolve, reject });
        const req: WorkerRequest = { id, archetype, seed, count };
        this.worker.postMessage(req);
      } else {
        setTimeout(() => {
          try {
            const generated = generate(archetype, seed, count);
            resolve(validateGeneratedField(generated, count));
          } catch (err) {
            reject(
              err instanceof Error ? err : new Error('Main-thread generation failed.'),
            );
          }
        }, 0);
      }
    });
    if (this.disposed || id < this.latestShown) return;
    this.latestShown = id;
    if (data.aL.length !== this.N * 4) {
      throw new Error('Generated particle buffer length mismatch.');
    }

    if (mode === 'morph' && this.curForm) this.snapshotCurrent();
    this.buf.aL.set(data.aL);
    this.buf.aU.set(data.aU);
    this.buf.aO.set(data.aO);
    this.buf.aR.set(data.aR);
    this.curForm = {
      ...data,
      aL: this.buf.aL,
      aU: this.buf.aU,
      aO: this.buf.aO,
      aR: this.buf.aR,
    };
    this.setLayoutTexture(data.tex, data.H);
    if (mode === 'implode' || (!this.points.visible && mode === 'morph'))
      this.scatterPrev(0.15);
    if (mode === 'gather') this.scatterPrev(4);
    for (const name of ['position', 'aPrevX', 'aL', 'aU', 'aO', 'aR'])
      this.geometry.getAttribute(name).needsUpdate = true;

    this.qFrom.copy(this.tiltGroup.quaternion);
    const tl = data.motion.tilt || [0, 0, 0];
    this.qTo.setFromEuler(new THREE.Euler(tl[0], tl[1], tl[2]));
    this.motionFrom.wobble = this.material.uniforms.uWobble.value;
    this.motionFrom.pulse = this.material.uniforms.uPulse.value;
    this.motionFrom.gain = this.gain;
    this.motionTo.wobble = data.motion.wobble;
    this.motionTo.pulse = data.motion.pulse || 0;
    this.motionTo.gain = data.motion.gain || 1;
    this.spin = data.motion.spin;
    this.label = data.motion.label;
    this.morphT = 0;
    this.morphRunning = true;
    this.points.visible = true;
    this.material.uniforms.uStorm.value = mode === 'morph' ? 1 : 0.5;
  }

  setCount(count: number): void {
    if (count === this.N) return;
    this.allocate(count);
  }
  setSize(size: number): void {
    if (Number.isFinite(size) && size > 0) {
      this.sizeMultiplier = Math.max(0.2, Math.min(1.6, size / 1.95));
      this.material.uniforms.uSize.value = 1.95 * this.sizeMultiplier;
    }
  }
  setIntensity(intensity: number): void {
    if (Number.isFinite(intensity)) {
      this.sizeMultiplier = Math.max(0.2, Math.min(1.6, intensity));
      this.material.uniforms.uSize.value = 1.95 * this.sizeMultiplier;
      this.needsStaticRender = true;
    }
  }
  setColors(colorA: string, colorB: string): void {
    this.material.uniforms.uColorA.value.set(colorA);
    this.material.uniforms.uColorB.value.set(colorB);
    this.needsStaticRender = true;
  }
  setBloom(strength: number, radius: number, threshold: number): void {
    this.bloom.strength = strength;
    this.bloom.radius = radius;
    this.bloom.threshold = threshold;
    this.bloom.enabled = this.useBloom;
  }
  setOpacity(opacity: number): void {
    if (Number.isFinite(opacity)) {
      this.userOpacity = Math.max(0, Math.min(1, opacity));
      this.settings.opacity = this.userOpacity;
      this.material.uniforms.uOpacity.value = this.computeEffectiveOpacity();
      this.needsStaticRender = true;
    }
  }
  setSpeed(speed: number): void {
    if (Number.isFinite(speed)) {
      this.settings.speed = Math.max(0, speed);
    }
  }
  setGather(gather: number): void {
    if (!Number.isFinite(gather)) return;
    const clamped = Math.max(0.05, Math.min(1, gather));
    if (Math.abs(clamped - this.gatherTarget) < 0.005) return;
    this.gatherTarget = clamped;
    if (this.curForm && this.points.visible) {
      if (clamped < this.morphT) {
        this.scatterPrev(2.8);
        this.geometry.getAttribute('position').needsUpdate = true;
        this.geometry.getAttribute('aPrevX').needsUpdate = true;
        this.morphT = clamped;
        this.material.uniforms.uMorph.value = clamped;
      } else {
        this.morphRunning = true;
      }
      this.needsStaticRender = true;
    }
  }
  setPaused(paused: boolean): void {
    this.paused = paused;
  }
  setAutorotate(on: boolean): void {
    this.settings.autoRotate = on;
  }
  private computeEffectiveOpacity(): number {
    return (
      this.gain *
      this.userOpacity *
      Math.min(2.2, Math.max(0.3, Math.sqrt(160000 / Math.max(1, this.N)))) *
      0.8
    );
  }

  resetView(): void {
    this.camera.position.set(0, 0, HOME_DISTANCE);
    this.distance = HOME_DISTANCE;
    this.distanceGoal = HOME_DISTANCE;
    this.controls.target.set(0, 0, 0);
    this.controls.update();
  }

  private distance = HOME_DISTANCE;
  private distanceGoal = HOME_DISTANCE;

  zoomBy(factor: number): void {
    this.distanceGoal = THREE.MathUtils.clamp(
      this.distanceGoal * factor,
      MIN_DISTANCE,
      MAX_DISTANCE,
    );
  }

  zoomRange(): { canIn: boolean; canOut: boolean } {
    return {
      canIn: this.distanceGoal > MIN_DISTANCE + 0.001,
      canOut: this.distanceGoal < MAX_DISTANCE - 0.001,
    };
  }

  private stepZoom(dt: number, snap = false): void {
    const gap = this.distanceGoal - this.distance;
    if (gap === 0) return;
    this.distance =
      snap || Math.abs(gap) < 0.0001
        ? this.distanceGoal
        : this.distance + gap * (1 - Math.exp(-dt * ZOOM_EASE));
    const t = this.controls.target;
    this.camera.position.sub(t).setLength(this.distance).add(t);
  }

  resize(width: number, height: number, dpr: number): void {
    if (this.exportSaved) {
      this.exportSaved.width = width;
      this.exportSaved.height = height;
      this.exportSaved.dpr = dpr;
      return;
    }
    this.applySize(width, height, dpr);
  }

  private applySize(width: number, height: number, dpr: number): void {
    this.dpr = dpr;
    this.width = width;
    this.height = height;
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(width, height, false);
    this.composer.setPixelRatio(dpr);
    this.composer.setSize(width, height);
    this.bloom.resolution.set(width, height);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    const scale = dpr * height * 0.0045;
    this.material.uniforms.uScale.value = scale;
    this.dustMaterial.uniforms.uScale.value = scale;
  }

  renderFrame(dt: number): void {
    if (this.exportSaved) return;
    this.step(dt);
  }

  private step(dt: number): void {
    const speed = this.settings.speed ?? NEBULA_DEFAULTS.speed;
    this.time += dt * speed;
    const u = this.material.uniforms;

    if (this.morphRunning) {
      const target = this.gatherTarget;
      const stepDelta = dt / MORPH_TIME;
      if (this.morphT < target) {
        this.morphT = Math.min(target, this.morphT + stepDelta);
      } else {
        this.morphT = Math.max(target, this.morphT - stepDelta);
      }
      const e =
        this.morphT < 0.5
          ? 4 * this.morphT ** 3
          : 1 - Math.pow(-2 * this.morphT + 2, 3) / 2;
      u.uMorph.value = this.morphT;
      this.tiltGroup.quaternion.slerpQuaternions(this.qFrom, this.qTo, e);
      u.uWobble.value =
        this.motionFrom.wobble + (this.motionTo.wobble - this.motionFrom.wobble) * e;
      u.uPulse.value =
        this.motionFrom.pulse + (this.motionTo.pulse - this.motionFrom.pulse) * e;
      this.gain = this.motionFrom.gain + (this.motionTo.gain - this.motionFrom.gain) * e;
      if (Math.abs(this.morphT - target) < 0.001) this.morphRunning = false;
    }

    this.spinGroup.rotation.y += this.spin * dt * speed;
    this.controls.autoRotate = this.settings.autoRotate ?? false;
    this.controls.autoRotateSpeed = 0.35 * Math.max(speed, 0.001);
    this.stepZoom(dt);
    this.controls.update();

    u.uTime.value = this.time;
    u.uSize.value = 1.95 * this.sizeMultiplier;
    u.uOpacity.value = this.computeEffectiveOpacity();
    this.dustMaterial.uniforms.uTime.value = this.time;
  }

  get aspect(): number {
    return this.width / Math.max(1, this.height);
  }

  beginExport(width: number, height: number): void {
    if (this.exportSaved) this.endExport();
    this.stepZoom(0, true);
    const u = this.material.uniforms;
    this.exportSaved = {
      width: this.width,
      height: this.height,
      dpr: this.dpr,
      time: this.time,
      morphT: this.morphT,
      morphRunning: this.morphRunning,
      gain: this.gain,
      spinY: this.spinGroup.rotation.y,
      tilt: this.tiltGroup.quaternion.clone(),
      camPos: this.camera.position.clone(),
      camQuat: this.camera.quaternion.clone(),
      target: this.controls.target.clone(),
      uMorph: u.uMorph.value,
      uWobble: u.uWobble.value,
      uPulse: u.uPulse.value,
      uStorm: u.uStorm.value,
    };
    this.applySize(width, height, 1);
  }

  exportFrame(out: CanvasRenderingContext2D, dt: number): void {
    if (!this.exportSaved) throw new Error('No export in progress.');
    this.step(dt);
    out.drawImage(this.renderer.domElement, 0, 0, out.canvas.width, out.canvas.height);
  }

  endExport(): void {
    const s = this.exportSaved;
    if (!s) return;
    this.exportSaved = null;
    const u = this.material.uniforms;
    this.time = s.time;
    this.morphT = s.morphT;
    this.morphRunning = s.morphRunning;
    this.gain = s.gain;
    this.spinGroup.rotation.y = s.spinY;
    this.tiltGroup.quaternion.copy(s.tilt);
    this.camera.position.copy(s.camPos);
    this.camera.quaternion.copy(s.camQuat);
    this.controls.target.copy(s.target);
    u.uMorph.value = s.uMorph;
    u.uWobble.value = s.uWobble;
    u.uPulse.value = s.uPulse;
    u.uStorm.value = s.uStorm;
    this.applySize(s.width, s.height, s.dpr);
    this.step(0);
  }

  get canvas(): HTMLCanvasElement {
    return this.renderer.domElement;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    const cleanup = this._cleanup;
    if (cleanup) {
      cleanup.resizeObserver?.disconnect();
      cleanup.intersectionObserver?.disconnect();
      cleanup.reduceMotionQuery?.removeEventListener?.(
        'change',
        cleanup.handleReduceMotionChange,
      );
      document.removeEventListener('visibilitychange', cleanup.handleVisibility);
      cleanup.canvas.removeEventListener('webglcontextlost', cleanup.handleContextLost);
      cleanup.canvas.removeEventListener('webglcontextrestored', cleanup.handleContextRestored);
      if (cleanup.canvas.parentElement === cleanup.container) {
        cleanup.container.removeChild(cleanup.canvas);
      }
      this._cleanup = null;
    }
    this.exportSaved = null;
    this.rejectAllPending(new Error('Particle engine disposed.'));
    this.worker?.terminate();
    this.worker = null;
    this.controls.dispose();
    this.geometry.dispose();
    this.dustGeometry.dispose();
    this.material.dispose();
    this.dustMaterial.dispose();
    this.layoutTex?.dispose();
    this.layoutTex = null;
    this.bloom.dispose();
    this.finish.dispose();
    this.composer.dispose();
    this.renderer.dispose();
  }
}

function validateMotion(raw: unknown): GenData['motion'] {
  if (!raw || typeof raw !== 'object') {
    throw new Error('Invalid particle field motion metadata.');
  }
  const m = raw as Record<string, unknown>;
  const hasValidPulse =
    m.pulse === undefined || (typeof m.pulse === 'number' && Number.isFinite(m.pulse));
  if (
    typeof m.label !== 'string' ||
    typeof m.gain !== 'number' ||
    !Number.isFinite(m.gain) ||
    typeof m.spin !== 'number' ||
    !Number.isFinite(m.spin) ||
    typeof m.wobble !== 'number' ||
    !Number.isFinite(m.wobble) ||
    !hasValidPulse ||
    !Array.isArray(m.tilt) ||
    m.tilt.length !== 3 ||
    !m.tilt.every((v) => typeof v === 'number' && Number.isFinite(v))
  ) {
    throw new Error('Particle field motion metadata failed validation.');
  }
  return {
    label: m.label,
    gain: m.gain,
    spin: m.spin,
    wobble: m.wobble,
    pulse: typeof m.pulse === 'number' ? m.pulse : 0,
    tilt: [m.tilt[0], m.tilt[1], m.tilt[2]],
  };
}

function validateGeneratedField(raw: unknown, expectedCount: number): GenData {
  if (!raw || typeof raw !== 'object') {
    throw new Error('Invalid generated particle field.');
  }
  const f = raw as Record<string, unknown>;
  const H = f.H;
  if (typeof H !== 'number' || !Number.isInteger(H) || H <= 0) {
    throw new Error('Invalid particle layout texture height.');
  }
  const expectedAttrLen = expectedCount * 4;
  const expectedTexLen = TEX_W * H * 4;
  if (
    !(f.tex instanceof Float32Array) ||
    f.tex.length !== expectedTexLen ||
    !(f.aL instanceof Float32Array) ||
    f.aL.length !== expectedAttrLen ||
    !(f.aU instanceof Float32Array) ||
    f.aU.length !== expectedAttrLen ||
    !(f.aO instanceof Float32Array) ||
    f.aO.length !== expectedAttrLen ||
    !(f.aR instanceof Float32Array) ||
    f.aR.length !== expectedAttrLen
  ) {
    throw new Error('Particle field Float32Array buffer dimensions are invalid.');
  }
  return {
    tex: f.tex,
    H,
    aL: f.aL,
    aU: f.aU,
    aO: f.aO,
    aR: f.aR,
    motion: validateMotion(f.motion),
  };
}

function reconstructWorkerField(
  msg: Extract<WorkerResponse, { ok: true }>,
  expectedCount: number,
): GenData {
  if (
    !(msg.tex instanceof ArrayBuffer) ||
    !(msg.aL instanceof ArrayBuffer) ||
    !(msg.aU instanceof ArrayBuffer) ||
    !(msg.aO instanceof ArrayBuffer) ||
    !(msg.aR instanceof ArrayBuffer) ||
    !(msg.ambient instanceof ArrayBuffer)
  ) {
    throw new Error('Worker response did not contain valid transferable ArrayBuffers.');
  }
  if (
    msg.tex.byteLength % 4 !== 0 ||
    msg.aL.byteLength % 4 !== 0 ||
    msg.aU.byteLength % 4 !== 0 ||
    msg.aO.byteLength % 4 !== 0 ||
    msg.aR.byteLength % 4 !== 0
  ) {
    throw new Error('Worker ArrayBuffer byteLength is not 4-byte aligned.');
  }
  return validateGeneratedField(
    {
      tex: new Float32Array(msg.tex),
      H: msg.H,
      aL: new Float32Array(msg.aL),
      aU: new Float32Array(msg.aU),
      aO: new Float32Array(msg.aO),
      aR: new Float32Array(msg.aR),
      motion: msg.motion,
    },
    expectedCount,
  );
}

function detectSoftwareWebGL(): { supported: boolean; softwareGl: boolean } {
  if (typeof document === 'undefined') return { supported: false, softwareGl: true };
  try {
    const probe = document.createElement('canvas');
    const gl =
      (probe.getContext('webgl2') as WebGL2RenderingContext | null) ??
      (probe.getContext('webgl') as WebGLRenderingContext | null);
    if (!gl) return { supported: false, softwareGl: true };
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) ?? '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    const softwareGl = /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
    return { supported: true, softwareGl };
  } catch {
    return { supported: false, softwareGl: true };
  }
}

export interface NebulaEngineInstance {
  updateState: (next: NebulaDynamicState) => void;
  dispose: () => void;
}

export function createNebulaEngine(
  container: HTMLElement,
  options: NebulaEngineOptions = {},
): NebulaEngineInstance | null {
  try {
    const studio = new ParticleStudio(container, options);

    return {
      updateState(next: NebulaDynamicState) {
        if (typeof next.speed === 'number') studio.setSpeed(next.speed);
        if (typeof next.intensity === 'number') studio.setIntensity(next.intensity);
        if (typeof next.gather === 'number') studio.setGather(next.gather);
        if (typeof next.opacity === 'number') studio.setOpacity(next.opacity);
        if (typeof next.paused === 'boolean') studio.setPaused(next.paused);
      },
      dispose() {
        studio.dispose();
      },
    };
  } catch (err) {
    options.onUnavailable?.(err instanceof Error ? err.message : 'Failed to create engine');
    return null;
  }
}