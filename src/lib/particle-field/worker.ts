// @ts-nocheck
// Particle Field generation engine.
// Off-main-thread form generation. The engine falls back to main-thread `generate`
// if the worker can't be constructed (see engine.ts).
import { generate } from './generators.js';

export interface WorkerRequest {
  id: number;
  archetype: 'nebula';
  seed: number;
  count: number;
}

export interface WorkerSuccessResponse {
  id: number;
  ok: true;
  tex: ArrayBuffer;
  H: number;
  aL: ArrayBuffer;
  aU: ArrayBuffer;
  aO: ArrayBuffer;
  aR: ArrayBuffer;
  ambient: ArrayBuffer;
  gain: number;
  motion: {
    label: string;
    gain: number;
    spin: number;
    wobble: number;
    pulse?: number;
    tilt: [number, number, number];
  };
}

export interface WorkerErrorResponse {
  id: number;
  ok: false;
  error: string;
}

export type WorkerResponse = WorkerSuccessResponse | WorkerErrorResponse;

self.onmessage = (event: MessageEvent<WorkerRequest>) => {
  const data = event.data;
  const id = typeof data?.id === 'number' ? data.id : -1;
  try {
    if (
      !data ||
      typeof data.id !== 'number' ||
      data.archetype !== 'nebula' ||
      typeof data.seed !== 'number' ||
      !Number.isFinite(data.seed) ||
      typeof data.count !== 'number' ||
      !Number.isInteger(data.count) ||
      data.count <= 0
    ) {
      throw new Error('Invalid particle worker request parameters.');
    }

    const { archetype, seed, count } = data;
    const field = generate(archetype, seed, count);
    const texBuf = field.tex.buffer as ArrayBuffer;
    const aLBuf = field.aL.buffer as ArrayBuffer;
    const aUBuf = field.aU.buffer as ArrayBuffer;
    const aOBuf = field.aO.buffer as ArrayBuffer;
    const aRBuf = field.aR.buffer as ArrayBuffer;
    const ambBuf = field.ambient.buffer as ArrayBuffer;

    const payload: WorkerSuccessResponse = {
      id,
      ok: true,
      tex: texBuf,
      H: field.H,
      aL: aLBuf,
      aU: aUBuf,
      aO: aOBuf,
      aR: aRBuf,
      ambient: ambBuf,
      gain: field.gain,
      motion: field.motion,
    };

    const transferList: Transferable[] = [texBuf, aLBuf, aUBuf, aOBuf, aRBuf, ambBuf];
    (self as unknown as Worker).postMessage(payload, transferList);
  } catch (err) {
    const errPayload: WorkerErrorResponse = {
      id,
      ok: false,
      error: err instanceof Error ? err.message : 'Particle field generation failed.',
    };
    (self as unknown as Worker).postMessage(errPayload);
  }
};