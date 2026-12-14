import { Effect, Latch } from "effect";
import { describe, expect, it } from "vitest";

import { TileWorkQueue, type QueueJob } from "./TripMap-worker-queue.js";

const flush = () => new Promise<void>((resolve) => queueMicrotask(resolve));

interface Controlled extends QueueJob {
  readonly label?: string;
}

describe("TripMap tile work queue", () => {
  it("caps active work and drops queued tiles before they start", async () => {
    const started: number[] = [];
    const aborted: number[] = [];
    const finish = new Map<number, () => void>();
    const queue = new TileWorkQueue<Controlled>(
      (job, signal) =>
        new Promise<void>((resolve) => {
          started.push(job.id);
          finish.set(job.id, resolve);
          signal.addEventListener("abort", () => {
            aborted.push(job.id);
            resolve();
          });
        }),
      2,
    );

    queue.enqueue({ id: 1 });
    queue.enqueue({ id: 2 });
    queue.enqueue({ id: 3 });
    expect(started).toEqual([1, 2]);
    expect(queue.activeCount).toBe(2);
    expect(queue.queuedCount).toBe(1);

    queue.cancel(3);
    finish.get(1)?.();
    await flush();
    expect(started).toEqual([1, 2]);
    expect(queue.queuedCount).toBe(0);

    finish.get(2)?.();
    await flush();
    expect(queue.activeCount).toBe(0);
    expect(aborted).toEqual([]);
  });

  it("aborts active work and admits the newest visible tile", async () => {
    const started: number[] = [];
    const aborted: number[] = [];
    const finish = new Map<number, () => void>();
    const queue = new TileWorkQueue<Controlled>((job, signal) => {
      return new Promise<void>((resolve) => {
        started.push(job.id);
        finish.set(job.id, resolve);
        signal.addEventListener("abort", () => {
          aborted.push(job.id);
          resolve();
        });
      });
    }, 1);

    queue.enqueue({ id: 10 });
    queue.enqueue({ id: 11 });
    queue.cancel(10);
    await flush();
    expect(aborted).toEqual([10]);
    expect(started).toEqual([10, 11]);
    expect(queue.activeCount).toBe(1);

    queue.cancel(11);
    await flush();
    queue.enqueue({ id: 12, label: "new visible tile" });
    expect(started).toEqual([10, 11, 12]);
    expect(aborted).toEqual([10, 11]);
    finish.get(12)?.();
    await flush();
    expect(queue.activeCount).toBe(0);
  });

  it("holds painting during zoom and cancels the old viewport before resuming", async () => {
    const painted: number[] = [];
    const released = Latch.makeUnsafe();
    const queue = new TileWorkQueue<Controlled>((job, signal, canPaint) =>
      Effect.runPromise(
        Effect.gen(function* () {
          yield* canPaint;
          painted.push(job.id);
          if (job.id === 2) released.openUnsafe();
        }),
        { signal },
      ),
    );
    queue.setMoving(true);
    queue.enqueue({ id: 1 });
    queue.enqueue({ id: 2 });
    await flush();
    expect(painted).toEqual([]);
    queue.cancel(1);
    queue.setMoving(false);
    await Effect.runPromise(released.await);
    expect(painted).toEqual([2]);
    queue.close();
  });

  it("closes without starting work submitted after teardown", async () => {
    const started: number[] = [];
    const aborted: number[] = [];
    const queue = new TileWorkQueue<Controlled>((job, signal) => {
      started.push(job.id);
      return new Promise<void>((resolve) => {
        signal.addEventListener("abort", () => {
          aborted.push(job.id);
          resolve();
        });
      });
    }, 2);

    queue.enqueue({ id: 20 });
    queue.enqueue({ id: 21 });
    queue.enqueue({ id: 22 });
    queue.close();
    queue.enqueue({ id: 23 });
    await flush();
    expect(started).toEqual([20, 21]);
    expect(aborted.sort()).toEqual([20, 21]);
    expect(queue.activeCount).toBe(0);
    expect(queue.queuedCount).toBe(0);
  });
});
