import { useEffect, useRef, useState } from 'react';
import {
  NEBULA_DEFAULTS,
  type NebulaEngineOptions,
} from '../lib/particle-field/config.ts';
import type { NebulaEngineInstance } from '../lib/particle-field/engine.ts';

export interface NebulaCanvasProps {
  className?: string;
  quality?: NebulaEngineOptions['quality'];
  seed?: number;
  particleCount?: number;
  ambientCount?: number;
  speed?: number;
  intensity?: number;
  gather?: number;
  opacity?: number;
  disableBloom?: boolean;
  cameraDistance?: number;
  paused?: boolean;
  /** Subtle radial contrast mask for text readability over hero/backdrop. */
  scrim?: 'hero' | 'soft' | 'none';
}

export function NebulaCanvas({
  className = '',
  quality = 'hero',
  seed = NEBULA_DEFAULTS.seed,
  particleCount,
  ambientCount,
  speed = NEBULA_DEFAULTS.speed,
  intensity = 1.0,
  gather = 1.0,
  opacity = 1.0,
  disableBloom,
  cameraDistance,
  paused = false,
  scrim = 'none',
}: NebulaCanvasProps) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<NebulaEngineInstance | null>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'fallback'>('loading');

  // Keep latest dynamic values in a ref so the WebGL lifecycle runs once per mount/quality/seed.
  const latestRef = useRef({ speed, intensity, gather, opacity, paused });
  latestRef.current = { speed, intensity, gather, opacity, paused };

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    let cancelled = false;
    setStatus('loading');

    // Dynamic import keeps Three.js r158 + postprocessing out of the initial route bundle.
    import('../lib/particle-field/engine.ts')
      .then(({ createNebulaEngine }) => {
        if (cancelled || !mountRef.current) return;
        const instance = createNebulaEngine(mountRef.current, {
          archetype: NEBULA_DEFAULTS.archetype,
          seed,
          particleCount,
          ambientCount,
          colorA: NEBULA_DEFAULTS.colorA,
          colorB: NEBULA_DEFAULTS.colorB,
          bloomStrength: NEBULA_DEFAULTS.bloomStrength,
          bloomRadius: NEBULA_DEFAULTS.bloomRadius,
          bloomThreshold: NEBULA_DEFAULTS.bloomThreshold,
          autoRotate: NEBULA_DEFAULTS.autoRotate,
          quality,
          disableBloom,
          cameraDistance,
          speed: latestRef.current.speed,
          intensity: latestRef.current.intensity,
          gather: latestRef.current.gather,
          opacity: latestRef.current.opacity,
          onReady: () => {
            if (!cancelled) setStatus('ready');
          },
          onUnavailable: () => {
            if (!cancelled) setStatus('fallback');
          },
        });
        if (!instance) {
          if (!cancelled) setStatus('fallback');
          return;
        }
        engineRef.current = instance;
        if (latestRef.current.paused) {
          instance.updateState({ paused: true });
        }
      })
      .catch(() => {
        if (!cancelled) setStatus('fallback');
      });

    return () => {
      cancelled = true;
      engineRef.current?.dispose();
      engineRef.current = null;
    };
  }, [quality, seed, particleCount, ambientCount, disableBloom, cameraDistance]);

  useEffect(() => {
    engineRef.current?.updateState({ speed, intensity, gather, opacity, paused });
  }, [speed, intensity, gather, opacity, paused]);

  const scrimBackground =
    scrim === 'hero'
      ? 'radial-gradient(ellipse 68% 72% at 24% 48%, rgba(250, 248, 244, 0.96) 0%, rgba(250, 248, 244, 0.84) 55%, rgba(250, 248, 244, 0.94) 100%)'
      : scrim === 'soft'
        ? 'radial-gradient(ellipse 75% 75% at 50% 50%, rgba(250, 248, 244, 0.9) 0%, rgba(250, 248, 244, 0.97) 100%)'
        : undefined;

  return (
    <div
      className={`pointer-events-none select-none overflow-hidden ${className}`}
      aria-hidden="true"
    >
      {/* Keep the fallback decorative and quiet against the light workspace palette. */}
      <div
        className={`absolute inset-0 transition-opacity duration-700 ${
          status === 'ready' ? 'opacity-25' : 'opacity-100'
        }`}
        style={{
          background:
            'radial-gradient(circle at 68% 42%, rgba(37, 99, 235, 0.08) 0%, rgba(37, 99, 235, 0.035) 32%, rgba(250, 248, 244, 0) 68%), radial-gradient(circle at 28% 66%, rgba(15, 118, 110, 0.045) 0%, rgba(37, 99, 235, 0.025) 36%, rgba(250, 248, 244, 0) 64%)',
        }}
      />

      {/* Isolated empty WebGL container */}
      <div
        ref={mountRef}
        className={`absolute inset-0 transition-opacity duration-700 ${
          status === 'ready' ? 'opacity-100' : 'opacity-0'
        }`}
      />

      {/* Subtle radial contrast mask behind foreground copy */}
      {scrimBackground && (
        <div className="absolute inset-0" style={{ background: scrimBackground }} />
      )}
    </div>
  );
}
