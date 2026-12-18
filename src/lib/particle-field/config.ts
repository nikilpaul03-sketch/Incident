export const NEBULA_DEFAULTS = {
  archetype: 'nebula' as const,
  seed: 1514593042,
  desktopParticles: 250_000,
  ambientDust: 2_600,
  colorA: '#25b8ff',
  colorB: '#b04dff',
  bloomStrength: 0.75,
  bloomRadius: 0.08,
  bloomThreshold: 0.21,
  speed: 0.45,
  autoRotate: false,
} as const;

export interface NebulaEngineOptions {
  archetype?: 'nebula';
  seed?: number;
  particleCount?: number;
  ambientCount?: number;
  colorA?: string;
  colorB?: string;
  bloomStrength?: number;
  bloomRadius?: number;
  bloomThreshold?: number;
  speed?: number;
  autoRotate?: boolean;
  /** Scales particle brightness (0.2..1.6). */
  intensity?: number;
  /** Controls spatial coherence (0 = dispersed, 1 = canonical Nebula form). */
  gather?: number;
  /** Subtle overall opacity multiplier (0..1). */
  opacity?: number;
  /** Explicit quality tier for lighter backdrops (e.g. AI Investigator). */
  quality?: 'hero' | 'backdrop' | 'progress';
  /** Skip bloom pass even on capable GPUs (used for lightweight backdrops). */
  disableBloom?: boolean;
  /** Override camera Z distance. */
  cameraDistance?: number;
  /** Called if WebGL cannot initialize. */
  onUnavailable?: (reason: string) => void;
  /** Called once worker buffers are uploaded and first frame draws. */
  onReady?: (meta: { particleCount: number; ambientCount: number; usedWorker: boolean; softwareGl: boolean }) => void;
}

export interface NebulaDynamicState {
  speed?: number;
  intensity?: number;
  gather?: number;
  opacity?: number;
  paused?: boolean;
}

export function isLowPowerOrMobileDevice(): boolean {
  if (typeof window === 'undefined') return false;
  const coarse = window.matchMedia?.('(pointer: coarse)').matches ?? false;
  const narrow = window.innerWidth < 768;
  const lowMem =
    typeof (navigator as Navigator & { deviceMemory?: number }).deviceMemory === 'number' &&
    ((navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? 8) <= 4;
  const lowCores = typeof navigator.hardwareConcurrency === 'number' && navigator.hardwareConcurrency <= 4;
  return narrow || coarse || lowMem || lowCores;
}

export function resolveParticleCounts(
  quality: 'hero' | 'backdrop' | 'progress',
  requestedCount?: number,
  requestedAmbient?: number,
): { particleCount: number; ambientCount: number } {
  const mobile = isLowPowerOrMobileDevice();

  if (quality === 'backdrop') {
    const base = mobile ? 24_000 : 65_000;
    const dust = mobile ? 450 : 900;
    return {
      particleCount: requestedCount ?? base,
      ambientCount: requestedAmbient ?? dust,
    };
  }

  if (quality === 'progress') {
    const base = mobile ? 40_000 : 110_000;
    const dust = mobile ? 700 : 1_400;
    return {
      particleCount: requestedCount ?? base,
      ambientCount: requestedAmbient ?? dust,
    };
  }

  // Hero: exact canonical 250,000 + 2,600 on desktop, adaptive reduction on mobile/low-power.
  return {
    particleCount: requestedCount ?? (mobile ? 75_000 : NEBULA_DEFAULTS.desktopParticles),
    ambientCount: requestedAmbient ?? (mobile ? 900 : NEBULA_DEFAULTS.ambientDust),
  };
}
