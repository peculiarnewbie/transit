import { Latch, type Effect } from "effect";

export interface QueueJob {
  readonly id: number;
}

export type QueueRunner<Job extends QueueJob> = (
  job: Job,
  signal: AbortSignal,
  canPaint: Effect.Effect<void>,
) => Promise<void>;

/** Latest-visible tile work shares a small cancellable queue. */
export class TileWorkQueue<Job extends QueueJob> {
  private readonly queued: Job[] = [];
  private readonly active = new Map<number, AbortController>();
  private closed = false;
  private readonly idle = Latch.makeUnsafe(true);

  // Network reads can finish while zooming. Delay expensive painting until
  // Leaflet has pruned offscreen tiles and interrupted their waiting jobs.
  setMoving(moving: boolean) {
    if (moving) this.idle.closeUnsafe();
    else this.idle.openUnsafe();
  }

  constructor(
    private readonly run: QueueRunner<Job>,
    private readonly capacity = 3,
  ) {}

  get activeCount() {
    return this.active.size;
  }

  get queuedCount() {
    return this.queued.length;
  }

  enqueue(job: Job) {
    if (this.closed) return;
    this.queued.push(job);
    this.drain();
  }

  cancel(id: number) {
    const index = this.queued.findIndex((job) => job.id === id);
    if (index >= 0) this.queued.splice(index, 1);
    this.active.get(id)?.abort();
  }

  close() {
    this.closed = true;
    this.queued.length = 0;
    for (const controller of this.active.values()) controller.abort();
  }

  private drain() {
    while (!this.closed && this.active.size < this.capacity) {
      const job = this.queued.shift();
      if (!job) return;
      const controller = new AbortController();
      this.active.set(job.id, controller);
      void this.run(job, controller.signal, this.idle.await)
        .catch(() => undefined)
        .finally(() => {
          this.active.delete(job.id);
          this.drain();
        });
    }
  }
}
