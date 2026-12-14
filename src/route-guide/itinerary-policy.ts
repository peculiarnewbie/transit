import { defaultGuidePolicy, guideCost, type GuidePolicy } from "./guide-policy.js";
import type { GuideAlternative } from "./model.js";

const knownDistance = (distance: number | undefined): number => distance ?? Number.MAX_SAFE_INTEGER;

/**
 * Passenger ordering: generalized cost first (see `guide-policy.ts`), then the
 * former lexicographic criteria as stable tie-breakers.
 */
export const compareAlternatives = (
  left: GuideAlternative,
  right: GuideAlternative,
  policy: GuidePolicy = defaultGuidePolicy,
): number =>
  guideCost(left.metrics, policy) - guideCost(right.metrics, policy) ||
  left.metrics.transferCount - right.metrics.transferCount ||
  (left.metrics.straightLineWalkDistanceMeters ?? 0) -
    (right.metrics.straightLineWalkDistanceMeters ?? 0) ||
  left.metrics.directionAmbiguityCount - right.metrics.directionAmbiguityCount ||
  knownDistance(left.metrics.journeyDistanceMeters) -
    knownDistance(right.metrics.journeyDistanceMeters) ||
  left.metrics.intermediateStopCount - right.metrics.intermediateStopCount ||
  left.metrics.routeComplexity - right.metrics.routeComplexity ||
  left.id.localeCompare(right.id);

const passengerLineIdentity = (name: string): string => name.trim().toLocaleLowerCase("en");

/** Direction and platform variants of the same ordered lines are one strategy. */
const lineSequenceKey = (alternative: GuideAlternative): string =>
  JSON.stringify(
    alternative.rideSteps.map((step) =>
      step.lineOptions.map((option) => passengerLineIdentity(option.passengerLineName)).sort(),
    ),
  );

/** A passenger should never be told to leave and later re-board the same line. */
const repeatsPassengerLine = (alternative: GuideAlternative): boolean => {
  const seen = new Set<string>();
  for (const step of alternative.rideSteps) {
    for (const option of step.lineOptions) {
      const line = passengerLineIdentity(option.passengerLineName);
      if (seen.has(line)) return true;
    }
    for (const option of step.lineOptions) {
      seen.add(passengerLineIdentity(option.passengerLineName));
    }
  }
  return false;
};

/**
 * Apply policy after valid paths have been projected into passenger actions.
 * Keep one best representative per ordered line strategy, drop strategies
 * that cost far more than the best, keep a reasonable fewest-transfer option,
 * then apply the result cap.
 */
export const selectPassengerAlternatives = (
  alternatives: ReadonlyArray<GuideAlternative>,
  maximumAlternatives: number,
  policy: GuidePolicy = defaultGuidePolicy,
): ReadonlyArray<GuideAlternative> => {
  const bestByLineSequence = new Map<string, GuideAlternative>();
  for (const alternative of alternatives) {
    if (repeatsPassengerLine(alternative)) continue;
    const key = lineSequenceKey(alternative);
    const current = bestByLineSequence.get(key);
    if (current === undefined || compareAlternatives(alternative, current, policy) < 0) {
      bestByLineSequence.set(key, alternative);
    }
  }
  const ranked = [...bestByLineSequence.values()].sort((left, right) =>
    compareAlternatives(left, right, policy),
  );
  const best = ranked[0];
  if (best === undefined) return [];
  const bestCost = guideCost(best.metrics, policy);
  const within = (alternative: GuideAlternative, ratio: number) =>
    guideCost(alternative.metrics, policy) <= bestCost * ratio + policy.maximumCostSlackMeters;

  const selected = ranked
    .filter((alternative) => within(alternative, policy.maximumCostRatio))
    .slice(0, maximumAlternatives);
  const fewestTransfers = Math.min(
    ...ranked.map((alternative) => alternative.metrics.transferCount),
  );
  if (selected.some((alternative) => alternative.metrics.transferCount === fewestTransfers))
    return selected;
  const fewest = ranked.find(
    (alternative) =>
      alternative.metrics.transferCount === fewestTransfers &&
      within(alternative, policy.fewestTransfersMaximumCostRatio),
  );
  if (fewest === undefined) return selected;
  return [...selected.slice(0, Math.max(0, maximumAlternatives - 1)), fewest];
};
