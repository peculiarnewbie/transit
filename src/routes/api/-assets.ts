// A stable function identity lets the runtime pool reuse artifact services.
// Resolve the binding at call time instead of retaining a request's environment.
export const fetchAsset: typeof globalThis.fetch = async (input, init) => {
  const { env } = await import("cloudflare:workers");
  return env.ASSETS.fetch(input, init);
};
