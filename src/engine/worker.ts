import {
  CompositorParams,
  CustomDensityMap,
  DensityFieldParams,
  GeneratedVectorDoc,
  GeneratorId,
  GlobalDistortionParams,
  ParamValues,
} from '../types';
import { generateCompositeDoc } from './compositor';

export type WorkerRequest =
  | {
      type: 'set-mask';
      mask: CustomDensityMap | null;
    }
  | {
      type: 'generate';
      id: number;
      primaryId: GeneratorId;
      width: number;
      height: number;
      seed: string;
      primaryParams: ParamValues;
      density: DensityFieldParams;
      distortion: GlobalDistortionParams;
      compositor: CompositorParams;
    };

export interface WorkerGenerateResponse {
  id: number;
  doc?: GeneratedVectorDoc;
  error?: string;
}

/** Cached custom uploaded density map so slider drags never re-clone 256KB buffers */
let cachedMask: CustomDensityMap | null = null;

self.onmessage = (ev: MessageEvent<WorkerRequest>) => {
  const msg = ev.data;
  if (msg.type === 'set-mask') {
    cachedMask = msg.mask;
    return;
  }

  try {
    const doc = generateCompositeDoc(
      msg.primaryId,
      msg.width,
      msg.height,
      msg.seed,
      msg.primaryParams,
      msg.density,
      cachedMask,
      msg.distortion,
      msg.compositor
    );
    const res: WorkerGenerateResponse = { id: msg.id, doc };
    self.postMessage(res);
  } catch (err) {
    const res: WorkerGenerateResponse = {
      id: msg.id,
      error: err instanceof Error ? err.message : String(err),
    };
    self.postMessage(res);
  }
};
