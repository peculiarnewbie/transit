import { drawTile, type TileJob as Job, type TileResult } from "./TripMap-render.js";
import { TileWorkQueue, type QueueRunner } from "./TripMap-worker-queue.js";

// Keep Leaflet's center-first order and leave capacity for searches and route traces.
const maxConcurrent = 3;
type Movement = { readonly type: "moving"; readonly moving: boolean };
type Cancel = { readonly type: "cancel"; readonly id: number };
const scope = self as unknown as {
  onmessage: ((event: MessageEvent<Job | Cancel | Movement>) => void) | null;
  postMessage: (message: TileResult, transfer?: Transferable[]) => void;
};

const run: QueueRunner<Job> = async (job, signal, canPaint) => {
  try {
    const canvas = new OffscreenCanvas(job.width, job.width);
    await drawTile(job, canvas, signal, canPaint);
    if (signal.aborted) return;
    const bitmap = canvas.transferToImageBitmap();
    scope.postMessage({ type: "tile", id: job.id, bitmap }, [bitmap]);
  } catch {
    if (!signal.aborted) scope.postMessage({ type: "error", id: job.id });
  }
};

const queue = new TileWorkQueue<Job>(run, maxConcurrent);

scope.onmessage = (event: MessageEvent<Job | Cancel | Movement>) => {
  if (event.data.type === "moving") return queue.setMoving(event.data.moving);
  if (event.data.type === "cancel") {
    queue.cancel(event.data.id);
    return;
  }
  queue.enqueue(event.data);
};
