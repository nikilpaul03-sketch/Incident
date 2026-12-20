# Nebula 3D Particle Engine — Incident Intelligence AI

Documents the verified implementation of the decorative Three.js r158 Nebula particle background, page integrations, preservation rules, and fixes applied to `engine.ts` / `worker.ts` / `generators.d.ts`.

> **INDEPENDENCE GUARANTEE:** The real **Hindsight Memory Explorer** graph (`src/pages/MemoryExplorerPage.tsx`) renders an interactive `<svg>` graph backed by PostgreSQL/Hindsight data. It **must remain completely independent** and must **never** be replaced by or coupled to the decorative Nebula particle engine. Verified: `MemoryExplorerPage.tsx` does not import `NebulaCanvas`, `three`, or `particle-field`.

---

## 1. Core Specifications

- **Runtime:** `three: 0.158.0`, `@types/three: 0.158.3` (single runtime, exact version pin in `package.json`).
- **Archetype:** `'nebula'`
- **Deterministic Seed:** `1514593042` (`mulberry32` PRNG + seeded 3D Simplex noise)
- **Palette:** Cyan `#25b8ff` (`colorA`), Violet `#b04dff` (`colorB`)
- **Bloom defaults (`config.ts`):** `UnrealBloomPass` — `bloomStrength: 0.75`, `bloomRadius: 0.08`, `bloomThreshold: 0.21`
- **Post-processing chain (`engine.ts`):** `EffectComposer` → `RenderPass` → `UnrealBloomPass` (controlled by `this.bloom.enabled = this.useBloom`) → exposure/film-grain `ShaderPass` (`uExposure: 1.35`) → `OutputPass`
- **Adaptive Quality Tiers (`resolveParticleCounts()` in `config.ts`):**

| Quality Tier | Desktop | Mobile / Low-Power (`narrow <768`, `pointer: coarse`, `<=4GB RAM`, `<=4 cores`) |
|---|---|---|
| `hero` | `250,000` + `2,600` dust | `75,000` + `900` dust |
| `progress` | `110,000` + `1,400` dust | `40,000` + `700` dust |
| `backdrop` | `65,000` + `900` dust | `24,000` + `450` dust |

- **Camera / Renderer (`engine.ts`):** `PerspectiveCamera(42, aspect, 0.1, 40)`, `HOME_DISTANCE = 4.8`, `MIN_DISTANCE = 1.8`, `MAX_DISTANCE = 12`, `DPR_CAP = 2` (mobile capped at `1.5`), `ACESFilmicToneMapping`, `SRGBColorSpace`, `depth: false`, `stencil: false`, `alpha: true`.
- **Integrity:** `src/lib/particle-field/generators.js` is byte-for-byte identical to `public/assets/aistudio/generators_b0825a80.js` (SHA-256: `B0825A80E58E8C6E9DF779AF014E6C2BDB675877FE2570A2CDDB4ED0BF54BF88`). Do **not** modify `generators.js` or original shader behavior.
- **Verified Determinism (`node` execution of `generate('nebula', 1514593042, 4000)` × 2):**
  - `H = 177` (exact match; prior report's `127` was inaccurate)
  - `gain = 0.9039701931338473` (exact match)
  - `motion = { label: "Nebula", gain: 0.9039701931338473, spin: 0.08623226521536709, wobble: 0.05008902662433684, tilt: [0, 0, 0.1575816581491381] }` — note **`pulse` is NOT emitted by `generators.js`** and is optional (`pulse?: number`) in `generators.d.ts`, `worker.ts`, and `engine.ts` (defaults to `0`).
  - Identical SHA-256 digests across both runs: `tex` (`b052d74367cee197`, len `181248`), `aL` (`b4e06bfea9aa8496`, len `16000`), `aU` (`79df77b7cd41fa49`, len `16000`), `aO` (`aa353d074628b6c5`, len `16000`), `aR` (`ff1a05ef9443da8b`, len `16000`), `ambient` (`fc19b19971194257`, len `4000`).

---

## 2. File Inventory

| File | Role |
|---|---|
| `src/lib/particle-field/generators.js` | Verbatim deterministic generator (564 lines, untouched). |
| `src/lib/particle-field/generators.d.ts` | TypeScript declarations (`pulse?: number` accurately optional). |
| `src/lib/particle-field/config.ts` | `NEBULA_DEFAULTS`, `NebulaEngineOptions`, `NebulaDynamicState`, `isLowPowerOrMobileDevice()`, `resolveParticleCounts()`. |
| `src/lib/particle-field/worker.ts` | Strict `WorkerRequest` / `WorkerResponse` union, input validation, invokes `generate(archetype, seed, count)` and transfers 6 zero-copy `ArrayBuffer`s (`tex`, `aL`, `aU`, `aO`, `aR`, `ambient`). |
| `src/lib/particle-field/engine.ts` | `ParticleStudio` class (GLSL1 `NOISE_GLSL` shaders, `OrbitControls`, `EffectComposer` bloom pipeline, worker + main-thread fallback, buffer reconstruction & validation, `prefers-reduced-motion`, `useBloom`, `pause`/`resume`, `gather`, lifecycle observers, full GPU disposal) + `detectSoftwareWebGL()` + `createNebulaEngine()`. |
| `src/components/NebulaCanvas.tsx` | React wrapper that dynamically imports `engine.ts`, renders a CSS radial gradient fallback matching `#25b8ff`/`#b04dff`, manages scrims (`hero`, `soft`, `none`), and disposes on unmount. |

The repository also contains archived reference copies in `nebula_ts_upload/` and `reference/nebula-original/`. They are not runtime dependencies and are omitted from the submission ZIP.

---

## 3. Page Integrations

| Page | Tier | Key Props |
|---|---|---|
| `src/pages/LandingPage.tsx` | `hero` | `scrim="hero"`, `opacity={0.88}`, `intensity={1.0}`, `gather={1.0}`, `speed={0.45}` (alongside `MemoryNetworkVisual`) |
| `src/pages/InvestigatorWorkspacePage.tsx` | `backdrop` | `disableBloom`, `scrim="soft"`, toggleable (`showBackdrop`), dynamic `speed`/`intensity`/`gather`/`opacity` driven by `isInvestigating` / `hasExistingResults` |
| `src/pages/DemoPage.tsx` | `progress` | `scrim="hero"`, `cameraDistance={4.1}`, dynamic `gather`/`speed`/`intensity`/`opacity` driven by 5-stage demo state |
| `src/pages/MemoryExplorerPage.tsx` | **None** | Preserved independent `<svg>` Hindsight memory graph |

---

## 4. Fixes Applied to `engine.ts`, `worker.ts` & `generators.d.ts`

1. **Worker request contract:** Standardized on `archetype` (`WorkerRequest`) in both `engine.ts` and `worker.ts`; added runtime request validation in `worker.ts`.
2. **Buffer reconstruction & validation:** Added `reconstructWorkerField()`, `validateGeneratedField()`, and `validateMotion()` verifying `ArrayBuffer` types, 4-byte alignment, `H > 0`, `tex.length === TEX_W * H * 4`, attribute lengths (`count * 4`), and finite motion metadata (`pulse` optional, defaults to `0`).
3. **Encapsulation & casing:** Removed direct access to `private material` in `createNebulaEngine`; added public `setIntensity()`, `setGather()`, `setPaused()` methods; standardized on `autoRotate`.
4. **Rendering lifecycle & disposal:** Tracked `rafId` and `disposed` flag; `dispose()` cancels `requestAnimationFrame`, disconnects `ResizeObserver` and `IntersectionObserver`, removes `visibilitychange`, `prefers-reduced-motion` `change`, and WebGL context listeners, rejects pending worker promises, terminates worker, removes canvas, and disposes `controls`, `geometry`, `dustGeometry`, `material`, `dustMaterial`, `layoutTex`, `bloom`, `finish`, `composer`, and `renderer`.
5. **Completed features:**
   - `prefers-reduced-motion`: renders one static canonical frame without a continuous rAF loop and reacts live to media query changes.
   - `useBloom`: controls `this.bloom.enabled` (off for `backdrop`, `disableBloom`, and software WebGL).
   - `pause` / `resume`: cleanly gates frame stepping/rendering.
   - `gather`: drives `gatherTarget` / `morphT` coherence smoothly without overwriting.
   - `setSize` / `setIntensity` / `setOpacity`: persist via `sizeMultiplier` / `userOpacity` so `step()` no longer clobbers them.
