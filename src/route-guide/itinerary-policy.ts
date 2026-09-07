import type { GuideAlternative } from "./model.js";

const knownDistance = (distance: number | undefined): number => distance ?? Number.MAX_SAFE_INTEGER;

const endpointConnectorDistance = (alternative: GuideAlternative): number =>
  (alternative.metrics.originCandidateDistanceMeters ?? 0) +
  (alternative.metrics.destinationCandidateDistanceMeters ?? 0);

/**
 * Stable passenger-first ordering for genuinely different line strategies.
 *
 * Access/egress burden is considered before distance spent aboard a bus. This
 * matters when nearby-stop discovery finds two places on the same service: a
 * downstream boarding point must not win merely because it shortens the part
 * of the route spent inside the bus.
 */
export const compareAlternatives = (left: GuideAlternative, right: GuideAlternative): number =>
  left.metrics.transferCount - right.metrics.transferCount ||
  left.metrics.boardingCount - right.metrics.boardingCount ||
  (left.metrics.straightLineWalkDistanceMeters ?? 0) -
    (right.metrics.straightLineWalkDistanceMeters ?? 0) ||
  endpointConnectorDistance(left) - endpointConnectorDistance(right) ||
  left.metrics.directionAmbiguityCount - right.metrics.directionAmbiguityCount ||
  left.metrics.transferHubPenalty - right.metrics.transferHubPenalty ||
  left.metrics.variantLinePenalty - right.metrics.variantLinePenalty ||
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

/**
 * When the passenger would take the same lines either way, make the transfer
 * at the stronger interchange before shaving tiny geometry differences. Raw
 * stop coordinates often make adjacent shared-corridor stops differ by only a
 * few metres, while the operational quality of their interchange differs a
 * lot.
 */
const compareSameLineStrategy = (left: GuideAlternative, right: GuideAlternative): number =>
  left.metrics.transferCount - right.metrics.transferCount ||
  (left.metrics.straightLineWalkDistanceMeters ?? 0) -
    (right.metrics.straightLineWalkDistanceMeters ?? 0) ||
  endpointConnectorDistance(left) - endpointConnectorDistance(right) ||
  left.metrics.directionAmbiguityCount - right.metrics.directionAmbiguityCount ||
  left.metrics.transferHubPenalty - right.metrics.transferHubPenalty ||
  left.metrics.variantLinePenalty - right.metrics.variantLinePenalty ||
  knownDistance(left.metrics.journeyDistanceMeters) -
    knownDistance(right.metrics.journeyDistanceMeters) ||
  left.metrics.intermediateStopCount - right.metrics.intermediateStopCount ||
  left.id.localeCompare(right.id);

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
 * Search is allowed to discover pattern and direction variants; this stage
 * keeps exactly one best representative for an ordered passenger line
 * strategy, then applies the requested result cap.
 */
export const selectPassengerAlternatives = (
  alternatives: ReadonlyArray<GuideAlternative>,
  maximumAlternatives: number,
): ReadonlyArray<GuideAlternative> => {
  const bestByLineSequence = new Map<string, GuideAlternative>();
  for (const alternative of alternatives) {
    if (repeatsPassengerLine(alternative)) continue;
    const key = lineSequenceKey(alternative);
    const current = bestByLineSequence.get(key);
    if (current === undefined || compareSameLineStrategy(alternative, current) < 0) {
      bestByLineSequence.set(key, alternative);
    }
  }
  return [...bestByLineSequence.values()].sort(compareAlternatives).slice(0, maximumAlternatives);
};
