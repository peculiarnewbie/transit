import type {
  GuideRideStepInstruction,
  GuideTransferStepInstruction,
  PassengerGuideAlternative,
  RouteGuideFound,
} from "../../runtime/route-helper-contracts.js";

/**
 * Hand-built passenger guide responses for presentation tests. They carry only
 * the fields the passenger UI reads; ids and evidence are illustrative.
 */

const place = (name: string, platformCode?: string) => ({
  transitPlaceId: `tp:${name.toLowerCase().replaceAll(" ", "-")}`,
  placeName: name,
  ...(platformCode === undefined
    ? {}
    : { member: { stopId: `stop:${name}`, stopName: name, platformCode } }),
});

export const rideStep = (input: {
  readonly lines: ReadonlyArray<{
    readonly name: string;
    readonly direction: string;
    readonly stops: ReadonlyArray<string>;
  }>;
  readonly board: string;
  readonly alight: string;
  readonly boardPlatform?: string;
  readonly alightPlatform?: string;
  readonly color?: string;
  readonly boardingCoordinate?: readonly [number, number];
  readonly alightingCoordinate?: readonly [number, number];
}): GuideRideStepInstruction =>
  ({
    summary: "Board and alight.",
    lineBadges: input.lines.map((line) => line.name),
    linePhrase: input.lines.map((line) => line.name).join(" atau "),
    directionSummaries: input.lines.map((line) => `${line.name} toward ${line.direction}`),
    boardingPlaceName: input.board,
    alightingPlaceName: input.alight,
    intermediatePlaceNamesByOption: input.lines.map((line) => ({
      line: line.name,
      placeNames: line.stops,
    })),
    lineOptions: input.lines.map((line) => ({
      routeId: `route:${line.name}`,
      passengerLineName: line.name,
      patternId: `pattern:${line.name}`,
      directionLabel: line.direction,
      directionLabelAuthority: "Authoritative",
      directionEvidenceClassification: "StableTripHeadsign",
      intermediatePlaces: line.stops.map((stop) => place(stop)),
    })),
    boarding: place(input.board, input.boardPlatform),
    alighting: place(input.alight, input.alightPlatform),
    ...(input.color === undefined ? {} : { lineColor: input.color }),
    ...(input.boardingCoordinate === undefined
      ? {}
      : { boardingCoordinate: input.boardingCoordinate }),
    ...(input.alightingCoordinate === undefined
      ? {}
      : { alightingCoordinate: input.alightingCoordinate }),
  }) as unknown as GuideRideStepInstruction;

export const transfer = (input: {
  readonly leave: string;
  readonly boardNext: string;
  readonly nextLines: ReadonlyArray<string>;
  readonly platformDetailKnown?: boolean;
  readonly walkMeters?: number;
}): GuideTransferStepInstruction =>
  ({
    summary: "Transfer.",
    leavePlaceName: input.leave,
    boardNextPlaceName: input.boardNext,
    nextLineBadges: input.nextLines,
    platformDetailKnown: input.platformDetailKnown ?? true,
    leavePlace: place(input.leave),
    boardNextPlace: place(input.boardNext),
    evidence:
      input.walkMeters === undefined
        ? { _tag: "SourceStation" }
        : { _tag: "StraightLineWalk", distanceMeters: input.walkMeters },
    ...(input.walkMeters === undefined ? {} : { straightLineWalkDistanceMeters: input.walkMeters }),
  }) as unknown as GuideTransferStepInstruction;

export const alternative = (input: {
  readonly id: string;
  readonly rideSteps: ReadonlyArray<GuideRideStepInstruction>;
  readonly transfers?: ReadonlyArray<GuideTransferStepInstruction>;
  readonly origin?: string;
  readonly destination?: string;
  readonly journeyDistanceMeters?: number;
  readonly originCandidateDistanceMeters?: number;
  readonly destinationCandidateDistanceMeters?: number;
}): PassengerGuideAlternative => {
  const transfers = input.transfers ?? [];
  return {
    id: input.id,
    differenceSummary: "Rute utama",
    origin: place(input.origin ?? input.rideSteps[0]!.boardingPlaceName),
    destination: place(input.destination ?? input.rideSteps.at(-1)!.alightingPlaceName),
    transferCount: transfers.length,
    rideSteps: input.rideSteps,
    transfers,
    metrics: {
      transferCount: transfers.length,
      boardingCount: input.rideSteps.length,
      intermediateStopCount: 0,
      ...(input.journeyDistanceMeters === undefined
        ? {}
        : { journeyDistanceMeters: input.journeyDistanceMeters }),
      ...(input.originCandidateDistanceMeters === undefined
        ? {}
        : { originCandidateDistanceMeters: input.originCandidateDistanceMeters }),
      ...(input.destinationCandidateDistanceMeters === undefined
        ? {}
        : { destinationCandidateDistanceMeters: input.destinationCandidateDistanceMeters }),
      directionAmbiguityCount: 0,
      routeComplexity: 1,
      transferHubPenalty: 0,
      variantLinePenalty: 0,
    },
    rideGeometry: [],
    rideSegments: [],
    straightLineWalkSegments: [],
  } as unknown as PassengerGuideAlternative;
};

export const guideResult = (
  alternatives: ReadonlyArray<PassengerGuideAlternative>,
  labels: { readonly origin?: string; readonly destination?: string } = {},
): RouteGuideFound =>
  ({
    _tag: "GuidesFound",
    origin: { displayLabel: labels.origin ?? alternatives[0]!.origin.placeName },
    destination: { displayLabel: labels.destination ?? alternatives[0]!.destination.placeName },
    alternatives,
    coverage: {
      mode: "bus-only",
      networkArtifactVersion: "bus-v1",
      placesArtifactVersion: "places-v1",
      attribution: "© OpenStreetMap contributors",
      freshnessNote: "Data bus 2026-07-18; tanpa jadwal.",
    },
  }) as unknown as RouteGuideFound;

/** Cawang → Grogol on 9 or 9A: one ride step with interchangeable lines. */
export const interchangeableDirect = alternative({
  id: "guide:9-9a",
  journeyDistanceMeters: 11_400,
  rideSteps: [
    rideStep({
      lines: [
        { name: "9", direction: "Pluit", stops: ["Pancoran", "Semanggi"] },
        { name: "9A", direction: "Grogol via Semanggi", stops: ["Tebet", "Semanggi"] },
      ],
      board: "Cawang",
      alight: "Grogol Reformasi",
      boardPlatform: "A",
      color: "#1BAC47",
    }),
  ],
});

/** Ragunan → Harmoni: 6V, transfer at Rawa Barat across platforms, then 1. */
export const platformTransfer = alternative({
  id: "guide:6v-1",
  journeyDistanceMeters: 19_876,
  rideSteps: [
    rideStep({
      lines: [{ name: "6V", direction: "Senayan", stops: ["Jati Barat", "Duren Tiga"] }],
      board: "Ragunan",
      alight: "Rawa Barat",
      boardPlatform: "D-E",
      alightPlatform: "G-H-J",
      color: "#1BAC47",
      boardingCoordinate: [106.8195, -6.3058],
      alightingCoordinate: [106.8015, -6.2395],
    }),
    rideStep({
      lines: [{ name: "1", direction: "Kota", stops: ["Bundaran HI"] }],
      board: "Rawa Barat",
      alight: "Harmoni",
      boardPlatform: "D-E-F",
      alightPlatform: "G-H-J",
      color: "#D62126",
      boardingCoordinate: [106.8016, -6.2396],
      alightingCoordinate: [106.8205, -6.1657],
    }),
  ],
  transfers: [transfer({ leave: "Rawa Barat", boardNext: "Rawa Barat", nextLines: ["1"] })],
});

/** MH Thamrin → Sarinah is a disclosed straight-line walk between two rides. */
export const walkingTransfer = alternative({
  id: "guide:1-bw4",
  rideSteps: [
    rideStep({
      lines: [{ name: "1", direction: "Kota", stops: [] }],
      board: "Blok M",
      alight: "MH Thamrin",
    }),
    rideStep({
      lines: [{ name: "BW4", direction: "Pencakar Langit", stops: ["Monas 2"] }],
      board: "Sarinah",
      alight: "Monas 1",
      color: "#FFB6DB",
    }),
  ],
  transfers: [
    transfer({
      leave: "MH Thamrin",
      boardNext: "Sarinah",
      nextLines: ["BW4"],
      platformDetailKnown: false,
      walkMeters: 301,
    }),
  ],
});
