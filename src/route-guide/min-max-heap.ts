/**
 * Double-ended priority queue (min-max heap) keyed by a numeric priority.
 * Entries are totally ordered by priority, then insertion order, so searches
 * stay deterministic: `popMin` returns the earliest of the cheapest entries
 * and `popMax` the latest of the costliest, i.e. the entry `popMin` would
 * return last.
 */
export interface MinMaxHeap<A> {
  readonly size: number;
  readonly push: (value: A, priority: number) => void;
  readonly popMin: () => HeapEntry<A> | undefined;
  readonly popMax: () => HeapEntry<A> | undefined;
  readonly peekMax: () => HeapEntry<A> | undefined;
}

export interface HeapEntry<A> {
  readonly value: A;
  readonly priority: number;
}

interface Entry<A> extends HeapEntry<A> {
  readonly order: number;
}

// Even depths hold minima of their subtrees, odd depths maxima.
const onMinLevel = (index: number) => ((31 - Math.clz32(index + 1)) & 1) === 0;

export const makeMinMaxHeap = <A>(): MinMaxHeap<A> => {
  const entries: Array<Entry<A>> = [];
  let inserted = 0;
  const less = (left: number, right: number) => {
    const a = entries[left]!;
    const b = entries[right]!;
    return a.priority < b.priority || (a.priority === b.priority && a.order < b.order);
  };
  const swap = (left: number, right: number) => {
    const entry = entries[left]!;
    entries[left] = entries[right]!;
    entries[right] = entry;
  };

  /** Move `index` up its min (or max) levels while it beats its grandparent. */
  const bubbleUpLevels = (index: number, towardMin: boolean) => {
    while (index > 2) {
      const grandparent = (((index - 1) >> 1) - 1) >> 1;
      if (!(towardMin ? less(index, grandparent) : less(grandparent, index))) break;
      swap(index, grandparent);
      index = grandparent;
    }
  };

  const bubbleUp = (index: number) => {
    if (index === 0) return;
    const parent = (index - 1) >> 1;
    const min = onMinLevel(index);
    if (min ? less(parent, index) : less(index, parent)) {
      swap(index, parent);
      bubbleUpLevels(parent, !min);
    } else {
      bubbleUpLevels(index, min);
    }
  };

  const trickleDown = (index: number) => {
    const min = onMinLevel(index);
    const beats = (left: number, right: number) => (min ? less(left, right) : less(right, left));
    for (;;) {
      const firstChild = index * 2 + 1;
      if (firstChild >= entries.length) return;
      // The extreme among children and grandchildren.
      let extreme = firstChild;
      const lastGrandchild = Math.min(firstChild * 2 + 4, entries.length - 1);
      if (firstChild + 1 <= lastGrandchild && beats(firstChild + 1, extreme))
        extreme = firstChild + 1;
      for (let candidate = firstChild * 2 + 1; candidate <= lastGrandchild; candidate += 1) {
        if (beats(candidate, extreme)) extreme = candidate;
      }
      if (!beats(extreme, index)) return;
      swap(extreme, index);
      if (extreme <= firstChild + 1) return;
      const parent = (extreme - 1) >> 1;
      if (beats(parent, extreme)) swap(extreme, parent);
      index = extreme;
    }
  };

  const removeAt = (index: number): HeapEntry<A> | undefined => {
    const entry = entries[index];
    if (entry === undefined) return undefined;
    const last = entries.pop()!;
    if (index < entries.length) {
      entries[index] = last;
      trickleDown(index);
    }
    return { value: entry.value, priority: entry.priority };
  };

  const maxIndex = () => (entries.length <= 1 ? 0 : entries.length === 2 || less(2, 1) ? 1 : 2);

  return {
    get size() {
      return entries.length;
    },
    push: (value, priority) => {
      entries.push({ value, priority, order: inserted++ });
      bubbleUp(entries.length - 1);
    },
    popMin: () => removeAt(0),
    popMax: () => removeAt(maxIndex()),
    peekMax: () => {
      const entry = entries[maxIndex()];
      return entry === undefined ? undefined : { value: entry.value, priority: entry.priority };
    },
  };
};
