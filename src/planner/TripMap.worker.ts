import { drawTile, type TileJob as Job, type TileResult } from "./TripMap-render.js";
import { TileWorkQueue } from "./TripMap-worker-queue.js";

// Keep Leaflet's center-first order and leave capacity for searches and route traces.
const maxConcurrent = 3;
type Cancel = { readonly type: "cancel"; readonly id: number };
const scope = self as unknown as {
  onmessage: ((event: MessageEvent<Job | Cancel>) => void) | null;
  postMessage: (message: TileResult, transfer?: Transferable[]) => void;
};

const run = async (job: Job, signal: AbortSignal) => {
  try {
    const canvas = new OffscreenCanvas(job.width, job.width);
    await drawTile(job, canvas, signal);
    if (signal.aborted) return;
    const bitmap = canvas.transferToImageBitmap();
    scope.postMessage({ type: "tile", id: job.id, bitmap }, [bitmap]);
  } catch {
    if (!signal.aborted) scope.postMessage({ type: "error", id: job.id });
  }
};

const queue = new TileWorkQueue<Job>(run, maxConcurrent);

scope.onmessage = (event: MessageEvent<Job | Cancel>) => {
  if (event.data.type === "cancel") {
    queue.cancel(event.data.id);
    return;
  }
  queue.enqueue(event.data);
};
