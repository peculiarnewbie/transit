import type {
  GuideRideStepInstruction,
  PassengerGuideAlternative,
  RouteGuideFound,
} from "../../runtime/route-helper-contracts.js";

/**
 * Passenger-facing presentation of time-independent route guides.
 *
 * Everything here is derived from the guide response: no minutes, fares, or
 * walking routes are invented. Straight-line connectors stay labelled as such.
 */

export const fallbackLineColor = "#1a5fb4";

export interface LineChip {
  readonly name: string;
  readonly color: string;
  readonly textColor: string;
}

export interface LineDirection {
  readonly line: string;
  readonly direction: string;
  readonly stops: ReadonlyArray<string>;
}

export interface WalkLeg {
  readonly toName: string;
  readonly distanceMeters: number;
}

export type TimelineRow =
  | { readonly _tag: "Start"; readonly label: string }
  | { readonly _tag: "Walk"; readonly legs: ReadonlyArray<WalkLeg> }
  | {
      readonly _tag: "Board";
      readonly placeName: string;
      readonly platform?: string;
      /** Disclosed uncertainty, e.g. an unknown boarding point after a walk. */
      readonly note?: string;
      readonly color: string;
      readonly first: boolean;
    }
  | {
      readonly _tag: "Ride";
      readonly chips: ReadonlyArray<LineChip>;
      readonly directions: ReadonlyArray<LineDirection>;
      readonly color: string;
    }
  | {
      readonly _tag: "Transfer";
      readonly placeName: string;
      readonly alightPlatform?: string;
      readonly boardPlatform?: string;
      readonly platformKnown: boolean;
      readonly color: string;
    }
  | {
      readonly _tag: "Alight";
      readonly placeName: string;
      readonly platform?: string;
      readonly color: string;
      readonly last: boolean;
    }
  | { readonly _tag: "End"; readonly label: string };

const hexChannel = (hex: string, offset: number) =>
  parseInt(hex.slice(offset, offset + 2), 16) / 255;

const relativeLuminance = (hex: string) => {
  const linear = (channel: number) =>
    channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  return (
    0.2126 * linear(hexChannel(hex, 1)) +
    0.7152 * linear(hexChannel(hex, 3)) +
    0.0722 * linear(hexChannel(hex, 5))
  );
};

/** Dark text on light line colors (yellow, pink), white text on everything else. */
export const readableTextOn = (color: string): string =>
  /^#[0-9a-f]{6}$/i.test(color) && relativeLuminance(color) > 0.42 ? "#16202a" : "#ffffff";

export const stepColor = (step: GuideRideStepInstruction): string =>
  step.lineColor ?? fallbackLineColor;

export const lineChipsFor = (step: GuideRideStepInstruction): ReadonlyArray<LineChip> => {
  const color = stepColor(step);
  const textColor = readableTextOn(color);
  return step.lineBadges.map((name) => ({ name, color, textColor }));
};

export const platformLabel = (platformCode: string | undefined): string | undefined =>
  platformCode === undefined ? undefined : `Peron ${platformCode}`;

export const lineDirectionsFor = (step: GuideRideStepInstruction): ReadonlyArray<LineDirection> =>
  step.lineOptions.map((option) => ({
    line: option.passengerLineName,
    direction: option.directionLabel,
    stops:
      step.intermediatePlaceNamesByOption.find((entry) => entry.line === option.passengerLineName)
        ?.placeNames ?? option.intermediatePlaces.map((place) => place.placeName),
  }));

/** Directions collapse to one phrase when every interchangeable line shares it. */
export const directionPhrase = (directions: ReadonlyArray<LineDirection>): string => {
  const unique = [...new Set(directions.map((entry) => entry.direction))];
  if (unique.length === 1) return `arah ${unique[0]}`;
  return directions.map((entry) => `${entry.line} arah ${entry.direction}`).join(" · ");
};

export const formatDistance = (meters: number): string => {
  if (meters < 950) return `${Math.max(10, Math.round(meters / 10) * 10)} m`;
  const kilometers = meters / 1000;
  return `${kilometers < 10 ? kilometers.toFixed(1).replace(".", ",") : Math.round(kilometers)} km`;
};

const connectorLegsFor = (
  alternative: PassengerGuideAlternative,
  selectedLabel: string | undefined,
  edge: "origin" | "destination",
): ReadonlyArray<WalkLeg> => {
  const legs: Array<WalkLeg> = [];
  const place = edge === "origin" ? alternative.origin : alternative.destination;
  const candidateDistance =
    edge === "origin"
      ? alternative.metrics.originCandidateDistanceMeters
      : alternative.metrics.destinationCandidateDistanceMeters;
  const hasCandidateConnector =
    candidateDistance !== undefined &&
    candidateDistance >= 1 &&
    selectedLabel !== undefined &&
    selectedLabel !== place.placeName;
  const walk = edge === "origin" ? alternative.originWalk : alternative.destinationWalk;
  if (edge === "origin") {
    if (hasCandidateConnector)
      legs.push({ toName: place.placeName, distanceMeters: candidateDistance });
    if (walk !== undefined)
      legs.push({ toName: walk.to.placeName, distanceMeters: walk.distanceMeters });
  } else {
    if (walk !== undefined)
      legs.push({ toName: walk.to.placeName, distanceMeters: walk.distanceMeters });
    if (hasCandidateConnector && selectedLabel !== undefined)
      legs.push({ toName: selectedLabel, distanceMeters: candidateDistance });
  }
  return legs;
};

/** Total disclosed straight-line connector distance, including nearby-candidate gaps. */
export const connectorDistanceFor = (
  alternative: PassengerGuideAlternative,
  originLabel: string | undefined,
  destinationLabel: string | undefined,
): number => {
  const transferWalks = alternative.transfers.reduce(
    (total, transfer) => total + (transfer.straightLineWalkDistanceMeters ?? 0),
    0,
  );
  return [
    ...connectorLegsFor(alternative, originLabel, "origin"),
    ...connectorLegsFor(alternative, destinationLabel, "destination"),
  ].reduce((total, leg) => total + leg.distanceMeters, transferWalks);
};

export const timelineFor = (
  alternative: PassengerGuideAlternative,
  originLabel: string | undefined,
  destinationLabel: string | undefined,
): ReadonlyArray<TimelineRow> => {
  const rows: Array<TimelineRow> = [];
  const originLegs = connectorLegsFor(alternative, originLabel, "origin");
  const destinationLegs = connectorLegsFor(alternative, destinationLabel, "destination");
  if (originLegs.length > 0) {
    rows.push({ _tag: "Start", label: originLabel ?? alternative.origin.placeName });
    rows.push({ _tag: "Walk", legs: originLegs });
  }

  alternative.rideSteps.forEach((step, index) => {
    const color = stepColor(step);
    const previousTransfer = index === 0 ? undefined : alternative.transfers[index - 1];
    const previousStep = alternative.rideSteps[index - 1];
    const joinedTransfer =
      previousTransfer !== undefined &&
      previousStep !== undefined &&
      previousTransfer.straightLineWalkDistanceMeters === undefined &&
      previousStep.alightingPlaceName === step.boardingPlaceName;

    if (joinedTransfer) {
      const alightPlatform = platformLabel(previousStep.alighting.member?.platformCode);
      const boardPlatform = platformLabel(step.boarding.member?.platformCode);
      rows.push({
        _tag: "Transfer",
        placeName: step.boardingPlaceName,
        ...(alightPlatform === undefined ? {} : { alightPlatform }),
        ...(boardPlatform === undefined ? {} : { boardPlatform }),
        platformKnown: previousTransfer.platformDetailKnown,
        color,
      });
    } else {
      if (previousStep !== undefined) {
        const platform = platformLabel(previousStep.alighting.member?.platformCode);
        rows.push({
          _tag: "Alight",
          placeName: previousStep.alightingPlaceName,
          ...(platform === undefined ? {} : { platform }),
          color: stepColor(previousStep),
          last: false,
        });
        if (previousTransfer?.straightLineWalkDistanceMeters !== undefined)
          rows.push({
            _tag: "Walk",
            legs: [
              {
                toName: step.boardingPlaceName,
                distanceMeters: previousTransfer.straightLineWalkDistanceMeters,
              },
            ],
          });
      }
      const platform = platformLabel(step.boarding.member?.platformCode);
      const unknownBoardingPoint =
        platform === undefined && previousTransfer?.platformDetailKnown === false;
      rows.push({
        _tag: "Board",
        placeName: step.boardingPlaceName,
        ...(platform === undefined ? {} : { platform }),
        ...(unknownBoardingPoint ? { note: "Titik naik spesifik belum diketahui" } : {}),
        color,
        first: index === 0 && originLegs.length === 0,
      });
    }
    rows.push({
      _tag: "Ride",
      chips: lineChipsFor(step),
      directions: lineDirectionsFor(step),
      color,
    });
  });

  const lastStep = alternative.rideSteps.at(-1);
  if (lastStep !== undefined) {
    const platform = platformLabel(lastStep.alighting.member?.platformCode);
    rows.push({
      _tag: "Alight",
      placeName: lastStep.alightingPlaceName,
      ...(platform === undefined ? {} : { platform }),
      color: stepColor(lastStep),
      last: destinationLegs.length === 0,
    });
  }
  if (destinationLegs.length > 0) {
    rows.push({ _tag: "Walk", legs: destinationLegs });
    rows.push({ _tag: "End", label: destinationLabel ?? alternative.destination.placeName });
  }
  return rows;
};

export interface RouteOptionSummary {
  readonly id: string;
  readonly chipsByStep: ReadonlyArray<ReadonlyArray<LineChip>>;
  readonly headline: string;
  readonly boardLine: string;
  readonly facts: ReadonlyArray<string>;
  readonly walkNote?: string;
  readonly tag?: string;
}

const transferPhrase = (count: number) =>
  count === 0 ? "Langsung tanpa pindah" : `${count}× pindah`;

export const summarizeAlternative = (
  alternative: PassengerGuideAlternative,
  index: number,
  result: Pick<RouteGuideFound, "alternatives" | "origin" | "destination">,
): RouteOptionSummary => {
  const stops = alternative.rideSteps.reduce(
    (total, step) =>
      total + Math.max(...step.lineOptions.map((option) => option.intermediatePlaces.length)) + 1,
    0,
  );
  const busDistance =
    alternative.metrics.journeyDistanceMeters === undefined
      ? undefined
      : alternative.metrics.journeyDistanceMeters -
        (alternative.metrics.straightLineWalkDistanceMeters ?? 0);
  const walk = connectorDistanceFor(
    alternative,
    result.origin.displayLabel,
    result.destination.displayLabel,
  );
  const transferPlaces = alternative.transfers.map((transfer) => transfer.leavePlaceName);
  const fewestTransfers = Math.min(...result.alternatives.map((entry) => entry.transferCount));
  const firstStep = alternative.rideSteps[0];
  return {
    id: alternative.id,
    chipsByStep: alternative.rideSteps.map(lineChipsFor),
    headline:
      transferPlaces.length === 0
        ? transferPhrase(0)
        : `${transferPhrase(transferPlaces.length)} di ${transferPlaces.join(", ")}`,
    boardLine: `Naik di ${firstStep?.boardingPlaceName ?? alternative.origin.placeName}`,
    facts: [
      `${stops} halte`,
      ...(busDistance === undefined || busDistance <= 0
        ? []
        : [`± ${formatDistance(busDistance)} naik bus`]),
    ],
    ...(walk >= 1 ? { walkNote: `Jalan ± ${formatDistance(walk)} garis lurus` } : {}),
    ...(index === 0
      ? { tag: "Disarankan" }
      : alternative.transferCount === fewestTransfers &&
          result.alternatives[0]!.transferCount > fewestTransfers
        ? { tag: "Paling sedikit pindah" }
        : {}),
  };
};

export interface RouteMapStop {
  readonly coordinate: readonly [number, number];
  readonly name: string;
  readonly role: "board" | "transfer" | "alight";
}

/** Boarding, transfer, and alighting points for the selected route on the map. */
export const mapStopsFor = (
  alternative: PassengerGuideAlternative,
): ReadonlyArray<RouteMapStop> => {
  const stops: Array<RouteMapStop> = [];
  alternative.rideSteps.forEach((step, index) => {
    const last = index === alternative.rideSteps.length - 1;
    if (step.boardingCoordinate !== undefined)
      stops.push({
        coordinate: step.boardingCoordinate,
        name: step.boardingPlaceName,
        role: index === 0 ? "board" : "transfer",
      });
    if (step.alightingCoordinate !== undefined)
      stops.push({
        coordinate: step.alightingCoordinate,
        name: step.alightingPlaceName,
        role: last ? "alight" : "transfer",
      });
  });
  return stops.filter(
    (stop, index) =>
      stops.findIndex(
        (other) =>
          other.name === stop.name &&
          Math.abs(other.coordinate[0] - stop.coordinate[0]) < 0.002 &&
          Math.abs(other.coordinate[1] - stop.coordinate[1]) < 0.002,
      ) === index,
  );
};

const approximateMeters = (from: readonly [number, number], to: readonly [number, number]) => {
  const latitude = ((from[1] + to[1]) / 2) * (Math.PI / 180);
  const x = (to[0] - from[0]) * Math.cos(latitude) * 111_320;
  const y = (to[1] - from[1]) * 110_540;
  return Math.hypot(x, y);
};

/** Dotted straight-line links from the chosen places to the first and last bus stops. */
export const endpointConnectorsFor = (
  alternative: PassengerGuideAlternative,
  origin: { readonly latitude: number; readonly longitude: number } | undefined,
  destination: { readonly latitude: number; readonly longitude: number } | undefined,
): ReadonlyArray<{ readonly coordinates: ReadonlyArray<readonly [number, number]> }> => {
  const links: Array<{ readonly coordinates: ReadonlyArray<readonly [number, number]> }> = [];
  const board = alternative.rideSteps[0]?.boardingCoordinate;
  const alight = alternative.rideSteps.at(-1)?.alightingCoordinate;
  if (origin !== undefined && board !== undefined) {
    const from = [origin.longitude, origin.latitude] as const;
    if (approximateMeters(from, board) > 15) links.push({ coordinates: [from, board] });
  }
  if (destination !== undefined && alight !== undefined) {
    const to = [destination.longitude, destination.latitude] as const;
    if (approximateMeters(alight, to) > 15) links.push({ coordinates: [alight, to] });
  }
  return links;
};
