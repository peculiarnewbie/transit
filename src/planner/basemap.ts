import {
  GridLayer,
  type Coords,
  type DoneCallback,
  type GridLayerOptions,
  type Map as LeafletMap,
} from "leaflet";

import { tileSize } from "./local-map.js";
import { TileWorkQueue } from "./TripMap-worker-queue.js";
import type { TileJob, TileResult } from "./TripMap-render.js";

const makePainter = () => {
  if (
    typeof Worker === "undefined" ||
    typeof ImageBitmap === "undefined" ||
    typeof OffscreenCanvas === "undefined" ||
    typeof OffscreenCanvas.prototype.transferToImageBitmap !== "function"
  )
    return undefined;
  try {
    return new Worker(new URL("./TripMap.worker.ts", import.meta.url), { type: "module" });
  } catch {
    return undefined;
  }
};

interface Pending {
  readonly canvas: HTMLCanvasElement;
  readonly done: DoneCallback;
  readonly job: TileJob;
}

export class Streets extends GridLayer {
  declare options: GridLayerOptions;
  private readonly requests = new Map<number, Pending>();
  private worker = makePainter();
  private readonly fallback = new TileWorkQueue<TileJob>(async (job, signal, canPaint) => {
    const request = this.requests.get(job.id);
    if (!request) return;
    const { canvas, done } = request;
    try {
      const { drawTile } = await import("./TripMap-render.js");
      if (!signal.aborted) await drawTile(job, canvas, signal, canPaint);
      if (!signal.aborted) done(undefined, canvas);
    } catch {
      if (!signal.aborted) done(new Error("Map tile unavailable"), canvas);
    } finally {
      this.requests.delete(job.id);
    }
  }, 1);
  private nextRequest = 0;

  constructor() {
    super({
      tileSize,
      minNativeZoom: 10,
      maxNativeZoom: 16,
      minZoom: 9,
      maxZoom: 18,
      noWrap: true,
      keepBuffer: 0,
      updateWhenIdle: true,
      updateWhenZooming: false,
    });
    this.worker?.addEventListener("message", ({ data }: MessageEvent<TileResult>) => {
      const request = this.requests.get(data.id);
      if (!request) {
        if (data.type === "tile") data.bitmap.close();
        return;
      }
      this.requests.delete(data.id);
      const { canvas, done } = request;
      if (data.type === "error") {
        done(new Error("Map tile unavailable"), canvas);
        return;
      }
      const target = canvas.getContext("bitmaprenderer");
      if (target) target.transferFromImageBitmap(data.bitmap);
      else {
        canvas.getContext("2d")?.drawImage(data.bitmap, 0, 0);
        data.bitmap.close();
      }
      done(undefined, canvas);
    });
    this.worker?.addEventListener("error", (event) => {
      // A blocked or unavailable worker should not leave the map stuck.
      event.preventDefault();
      this.worker?.terminate();
      this.worker = undefined;
      for (const request of this.requests.values()) this.fallback.enqueue(request.job);
    });
    this.on("tileunload", ({ tile }) => {
      for (const [id, request] of this.requests) {
        if ((request.canvas as HTMLElement) !== tile) continue;
        this.requests.delete(id);
        if (this.worker) this.worker.postMessage({ type: "cancel", id });
        else this.fallback.cancel(id);
        break;
      }
    });
  }

  private readonly movement = (event: { type: string }) => {
    const moving = event.type === "zoomstart";
    this.worker?.postMessage({ type: "moving", moving });
    this.fallback.setMoving(moving);
  };

  // Leaflet 1.9 normally waits for new tiles to fade in before pruning
  // after a pan. Free the download slots immediately if the old ones are
  // still in flight. Its normal pruning keeps visible parent tiles intact.
  declare protected _pruneTiles: () => void;
  override onAdd(map: LeafletMap): this {
    super.onAdd(map);
    map.on("moveend", this._pruneTiles, this);
    map.on("zoomstart moveend", this.movement);
    return this;
  }

  override onRemove(map: LeafletMap): this {
    map.off("moveend", this._pruneTiles, this);
    map.off("zoomstart moveend", this.movement);
    this.worker?.terminate();
    this.worker = undefined;
    this.fallback.close();
    return super.onRemove(map);
  }

  override createTile(coords: Coords, done: DoneCallback) {
    const canvas = document.createElement("canvas");
    const scaleFactor = Math.min(1, 2 ** (this._map.getZoom() - coords.z));
    canvas.width = canvas.height =
      tileSize * Math.min(2, Math.max(0.5, scaleFactor * (window.devicePixelRatio || 1)));
    const job: TileJob = {
      type: "tile",
      id: ++this.nextRequest,
      x: coords.x,
      y: coords.y,
      z: coords.z - 2,
      scaleFactor,
      width: canvas.width,
    };
    const request = { canvas, done, job };
    this.requests.set(job.id, request);
    if (this.worker) this.worker.postMessage(job);
    else this.fallback.enqueue(job);
    return canvas;
  }
}
