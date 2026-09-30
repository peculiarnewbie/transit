import { Deferred, Effect } from "effect";
import { describe, expect } from "vitest";

import { itEffect } from "../testing/effect.js";
import { GuideResultCache } from "./guide-result-cache.js";

const value = (reason: string): GuideResultCache.CachedGuide => ({
  _tag: "NoTopologicalRoute",
  reason,
});

/** In-memory stand-in for the Workers Cache API. */
const fakeSharedCache = () => {
  const entries = new Map<string, string>();
  const shared: GuideResultCache.SharedResponseCache = {
    match: async (request) => {
      const body = entries.get(request.url);
      return body === undefined ? undefined : new Response(body);
    },
    put: async (request, response) => {
      entries.set(request.url, await response.text());
    },
  };
  return { shared, entries };
};

const counted = (reason: string) => {
  let calls = 0;
  return {
    compute: Effect.sync(() => {
      calls += 1;
      return value(reason);
    }),
    calls: () => calls,
  };
};

describe("GuideResultCache", () => {
  itEffect(
    "computes once and then serves from memory",
    Effect.gen(function* () {
      const cache = GuideResultCache.make({ memoryEntries: 8 });
      const { compute, calls } = counted("a");
      const first = yield* cache.getOrCompute("key", compute);
      const second = yield* cache.getOrCompute("key", compute);
      expect(first.source).toBe("computed");
      expect(second).toEqual({ value: value("a"), source: "memory" });
      expect(calls()).toBe(1);
    }),
  );

  itEffect(
    "evicts the least recently used entry",
    Effect.gen(function* () {
      const cache = GuideResultCache.make({ memoryEntries: 2 });
      yield* cache.getOrCompute("a", Effect.succeed(value("a")));
      yield* cache.getOrCompute("b", Effect.succeed(value("b")));
      yield* cache.getOrCompute("a", Effect.succeed(value("a")));
      yield* cache.getOrCompute("c", Effect.succeed(value("c")));
      expect((yield* cache.getOrCompute("a", Effect.succeed(value("x")))).source).toBe("memory");
      expect((yield* cache.getOrCompute("b", Effect.succeed(value("x")))).source).toBe("computed");
    }),
  );

  itEffect(
    "shares results across isolates through the shared tier",
    Effect.gen(function* () {
      const { shared } = fakeSharedCache();
      const options = { memoryEntries: 8, shared, sharedKeyOrigin: "https://transit.test" };
      yield* GuideResultCache.make(options).getOrCompute("key", Effect.succeed(value("a")));
      const { compute, calls } = counted("b");
      const fresh = yield* GuideResultCache.make(options).getOrCompute("key", compute);
      expect(fresh).toEqual({ value: value("a"), source: "shared" });
      expect(calls()).toBe(0);
    }),
  );

  itEffect(
    "treats an undecodable shared entry as a miss",
    Effect.gen(function* () {
      const { shared, entries } = fakeSharedCache();
      const options = { memoryEntries: 8, shared, sharedKeyOrigin: "https://transit.test" };
      yield* GuideResultCache.make(options).getOrCompute("key", Effect.succeed(value("a")));
      for (const url of entries.keys()) entries.set(url, JSON.stringify({ _tag: "Nonsense" }));
      const result = yield* GuideResultCache.make(options).getOrCompute(
        "key",
        Effect.succeed(value("b")),
      );
      expect(result).toEqual({ value: value("b"), source: "computed" });
    }),
  );

  itEffect(
    "runs one computation for concurrent requests with the same key",
    Effect.gen(function* () {
      const cache = GuideResultCache.make({ memoryEntries: 8 });
      const gate = yield* Deferred.make<void>();
      let calls = 0;
      const compute = Effect.gen(function* () {
        calls += 1;
        yield* Deferred.await(gate);
        return value("a");
      });
      const results = yield* Effect.all(
        [
          cache.getOrCompute("key", compute),
          cache.getOrCompute("key", compute),
          Effect.andThen(Effect.yieldNow, Deferred.succeed(gate, undefined)),
        ],
        { concurrency: "unbounded" },
      );
      expect(calls).toBe(1);
      expect(results[0].value).toEqual(value("a"));
      expect(results[1].value).toEqual(value("a"));
      expect(cache.stats().joinedInFlight).toBe(1);
    }),
  );

  itEffect(
    "does not cache failures",
    Effect.gen(function* () {
      const cache = GuideResultCache.make({ memoryEntries: 8 });
      const failed = yield* cache
        .getOrCompute("key", Effect.fail("boom" as const))
        .pipe(Effect.flip);
      expect(failed).toBe("boom");
      const retried = yield* cache.getOrCompute("key", Effect.succeed(value("a")));
      expect(retried.source).toBe("computed");
    }),
  );

  itEffect(
    "keys ignore object key order but not values",
    Effect.sync(() => {
      const key = GuideResultCache.cacheKeyFor;
      expect(key({ a: 1, b: { c: 2, d: 3 } })).toBe(key({ b: { d: 3, c: 2 }, a: 1 }));
      expect(key({ a: 1 })).not.toBe(key({ a: 2 }));
      expect(key([1, 2])).not.toBe(key([2, 1]));
    }),
  );
});
