import {
  CompositorParams,
  CustomDensityMap,
  DensityFieldParams,
  GeneratedVectorDoc,
  GeneratorId,
  GlobalDistortionParams,
  ParamValues,
} from '../types';
import { generateCompositeDoc } from '../engine/compositor';
import type { WorkerGenerateResponse, WorkerRequest } from '../engine/worker';

export interface GeneratePayload {
  primaryId: GeneratorId;
  width: number;
  height: number;
  seed: string;
  primaryParams: ParamValues;
  density: DensityFieldParams;
  distortion: GlobalDistortionParams;
  compositor: CompositorParams;
}

/**
 * Offloads vector generation to a dedicated Web Worker with:
 * - Cached custom image density mask (transferred once on upload/clear, zero per-tick buffer cloning)
 * - Latest-request-wins coalescing for live slider dragging (zero backlog, 60fps UI)
 * - Crash-safe fallback: if the worker ever errors mid-job, pending promises & live renders
 *   recover seamlessly via synchronous execution instead of hanging
 */
export class GeneratorWorkerClient {
  private worker: Worker | null = null;
  private cachedMask: CustomDensityMap | null = null;
  private nextId = 1;
  private busy = false;
  private latestJob: { payload: GeneratePayload; onResult: (doc: GeneratedVectorDoc) => void } | null = null;
  private inFlightCallbacks = new Map<
    number,
    {
      payload: GeneratePayload;
      resolve: (doc: GeneratedVectorDoc) => void;
      reject: (err: Error) => void;
    }
  >();
  private activeLatest: {
    id: number;
    payload: GeneratePayload;
    onResult: (doc: GeneratedVectorDoc) => void;
  } | null = null;

  constructor() {
    if (typeof Worker !== 'undefined') {
      try {
        this.worker = new Worker(new URL('../engine/worker.ts', import.meta.url), {
          type: 'module',
        });
        this.worker.onmessage = (ev: MessageEvent<WorkerGenerateResponse>) => {
          this.handleMessage(ev.data);
        };
        this.worker.onerror = () => {
          this.handleWorkerFailure();
        };
      } catch {
        this.worker = null;
      }
    }
  }

  /** Syncs uploaded custom density mask once into the worker */
  setCustomMask(mask: CustomDensityMap | null): void {
    this.cachedMask = mask;
    if (this.worker) {
      const msg: WorkerRequest = { type: 'set-mask', mask };
      this.worker.postMessage(msg);
    }
  }

  private handleWorkerFailure(): void {
    this.worker?.terminate();
    this.worker = null;
    this.busy = false;

    // Recover all in-flight batch promises synchronously so batch export never hangs
    const pendingBatch = [...this.inFlightCallbacks.values()];
    this.inFlightCallbacks.clear();
    for (const cb of pendingBatch) {
      try {
        cb.resolve(this.runSync(cb.payload));
      } catch (err) {
        cb.reject(err instanceof Error ? err : new Error(String(err)));
      }
    }

    // Recover the latest interactive render cleanly
    const targetLatest = this.latestJob ?? this.activeLatest;
    this.latestJob = null;
    this.activeLatest = null;
    if (targetLatest) {
      targetLatest.onResult(this.runSync(targetLatest.payload));
    }
  }

  private handleMessage(res: WorkerGenerateResponse): void {
    const promiseCb = this.inFlightCallbacks.get(res.id);
    if (promiseCb) {
      this.inFlightCallbacks.delete(res.id);
      if (res.doc) promiseCb.resolve(res.doc);
      else promiseCb.reject(new Error(res.error ?? 'Worker generation failed'));
      return;
    }

    if (this.activeLatest && res.id === this.activeLatest.id) {
      const handler = this.activeLatest.onResult;
      this.activeLatest = null;
      this.busy = false;

      if (res.doc) {
        handler(res.doc);
      }

      if (this.latestJob) {
        const next = this.latestJob;
        this.latestJob = null;
        this.dispatchLatest(next.payload, next.onResult);
      }
    }
  }

  private dispatchLatest(payload: GeneratePayload, onResult: (doc: GeneratedVectorDoc) => void): void {
    if (!this.worker) {
      onResult(this.runSync(payload));
      return;
    }
    this.busy = true;
    const id = this.nextId++;
    this.activeLatest = { id, payload, onResult };
    const msg: WorkerRequest = { type: 'generate', id, ...payload };
    this.worker.postMessage(msg);
  }

  renderLatest(payload: GeneratePayload, onResult: (doc: GeneratedVectorDoc) => void): void {
    if (!this.worker) {
      onResult(this.runSync(payload));
      return;
    }
    if (this.busy) {
      this.latestJob = { payload, onResult };
      return;
    }
    this.dispatchLatest(payload, onResult);
  }

  generateOnce(payload: GeneratePayload): Promise<GeneratedVectorDoc> {
    if (!this.worker) {
      return Promise.resolve(this.runSync(payload));
    }
    const id = this.nextId++;
    return new Promise<GeneratedVectorDoc>((resolve, reject) => {
      this.inFlightCallbacks.set(id, { payload, resolve, reject });
      const msg: WorkerRequest = { type: 'generate', id, ...payload };
      this.worker!.postMessage(msg);
    });
  }

  private runSync(p: GeneratePayload): GeneratedVectorDoc {
    return generateCompositeDoc(
      p.primaryId,
      p.width,
      p.height,
      p.seed,
      p.primaryParams,
      p.density,
      this.cachedMask,
      p.distortion,
      p.compositor
    );
  }

  dispose(): void {
    this.worker?.terminate();
    this.worker = null;
  }
}
