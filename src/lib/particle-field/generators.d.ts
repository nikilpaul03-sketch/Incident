export const TEX_W: number;

export interface ParticleMotion {
  label: string;
  gain: number;
  spin: number;
  wobble: number;
  pulse?: number;
  tilt: [number, number, number];
}

export interface GeneratedParticleField {
  tex: Float32Array;
  H: number;
  aL: Float32Array;
  aU: Float32Array;
  aO: Float32Array;
  aR: Float32Array;
  ambient: Uint8Array;
  gain: number;
  motion: ParticleMotion;
}

export const ARCHETYPES: Record<
  string,
  {
    fn: (layout: unknown) => void;
    label: string;
    noAccent?: boolean;
    noDeform?: boolean;
  }
>;

export function mulberry32(seed: number): () => number;

export function generate(
  kind: 'nebula',
  seed: number,
  N: number,
): GeneratedParticleField;

export interface EvalParticleField {
  tex: Float32Array;
  aL: Float32Array;
  aU: Float32Array;
  aO: Float32Array;
  aR: Float32Array;
}

export function evalParticle(
  F: EvalParticleField,
  i: number,
  t: number,
  out: number[],
): number[];
