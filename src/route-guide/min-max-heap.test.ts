import { describe, expect, it } from "vitest";

import { makeMinMaxHeap } from "./min-max-heap.js";

const seeded = (seed: number) => () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;

describe("makeMinMaxHeap", () => {
  it("pops by priority, then insertion order, from both ends", () => {
    const heap = makeMinMaxHeap<string>();
    for (const [value, priority] of [
      ["c", 3],
      ["a1", 1],
      ["e1", 5],
      ["a2", 1],
      ["b", 2],
      ["e2", 5],
      ["d", 4],
    ] as const)
      heap.push(value, priority);
    expect(heap.peekMax()?.value).toBe("e2");
    expect(heap.popMax()?.value).toBe("e2");
    expect(heap.popMax()?.value).toBe("e1");
    const popped: Array<string> = [];
    for (let entry = heap.popMin(); entry !== undefined; entry = heap.popMin())
      popped.push(entry.value);
    expect(popped).toEqual(["a1", "a2", "b", "c", "d"]);
    expect(heap.size).toBe(0);
    expect(heap.popMax()).toBeUndefined();
  });

  it("matches a sorted reference under random interleaved operations", () => {
    const random = seeded(7);
    const heap = makeMinMaxHeap<number>();
    const reference: Array<{ value: number; priority: number }> = [];
    const byOrder = (
      left: { value: number; priority: number },
      right: { value: number; priority: number },
    ) => left.priority - right.priority || left.value - right.value;
    for (let step = 0; step < 5_000; step += 1) {
      const roll = random();
      if (roll < 0.55 || reference.length === 0) {
        const entry = { value: step, priority: Math.floor(random() * 40) };
        heap.push(entry.value, entry.priority);
        reference.push(entry);
        reference.sort(byOrder);
      } else if (roll < 0.8) {
        expect(heap.popMin()).toEqual(reference.shift());
      } else {
        expect(heap.peekMax()).toEqual(reference.at(-1));
        expect(heap.popMax()).toEqual(reference.pop());
      }
      expect(heap.size).toBe(reference.length);
    }
    for (let entry = heap.popMin(); entry !== undefined; entry = heap.popMin())
      expect(entry).toEqual(reference.shift());
    expect(reference).toEqual([]);
  });
});
