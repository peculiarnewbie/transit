import {
  Match,
  Show,
  Suspense,
  Switch,
  batch,
  createEffect,
  createMemo,
  createSignal,
  lazy,
  on,
  onCleanup,
  onMount,
  untrack,
} from "solid-js";
import * as stylex from "@stylexjs/stylex";
import { Effect, Schedule } from "effect";

import { PassengerPlaceId } from "../../domain/place/ids.js";
import type {
  ArtifactVersionsResponse,
  Coordinate,
  PassengerGuideAlternative,
  PassengerPlaceSearchResult,
  PlaceSearchResponse,
  RouteGuideFound,
  RouteGuideRequest,
  RouteGuideResponse,
  SelectedPlace,
} from "../../runtime/route-helper-contracts.js";
import type {
  MapContextRequest,
  MapPadding,
  MapPickRequest,
  RouteMapRoute,
} from "../../components/map/route-map-types.js";
import {
  candidatesForEndpoint,
  emptyPlaceEndpoint,
  invalidateEndpointVersion,
  resolveEndpointNearby,
  reverseEndpoints,
  selectedPlaceFromResult,
  type EndpointPair,
  type PlaceEndpointState,
} from "./place-endpoint-state.js";
import { routeHelperAdapter, type RouteHelperAdapter } from "./route-helper-adapter.js";
import { mergePlaceResults } from "./offline-place-search.js";
import RouteGuideResults from "./RouteGuideResults.js";
import PlaceSuggestions, {
  suggestionOptionId,
  suggestionOptions,
  type PlaceSearchState,
  type SuggestionOption,
} from "./PlaceSuggestions.js";
import {
  ActionButton,
  CheckedStops,
  MissingEndpointPrompt,
  RouteLoading,
  StatusMessage,
} from "./TripStatus.js";
import { Icon } from "./icons.js";
import { endpointConnectorsFor, mapStopsFor } from "./route-presentation.js";
import { readRecentPlaces, rememberRecentPlace } from "./recent-places.js";
import { decodeTripPlace, tripParameterNames, tripSearchFor } from "./trip-url.js";
import {
  currentHistoryView,
  enterHistoryView,
  leaveHistoryView,
  replaceHistorySearch,
  type HistoryView,
} from "./ui-history.js";

// The map boundary and MapLibre load after the controls; guidance never waits for them.
const LazyPassengerMapView = lazy(() => import("../../components/map/PassengerMapView.js"));
const defaultMapStyleUrl = "https://tiles.openfreemap.org/styles/positron";
const searchDelayMilliseconds = 250;
const wideLayoutQuery = "(min-width: 760px)";
const sidePanelWidth = 408;
const nearbyRetrySchedule = Schedule.exponential("100 millis").pipe(Schedule.upTo({ times: 2 }));
const guideRetrySchedule = Schedule.exponential("200 millis").pipe(Schedule.upTo({ times: 2 }));

const ink = "#16202a";
const muted = "#5b6773";
const hairline = "#e4e8ec";
const accent = "#1a5fb4";
const destinationRed = "#d93025";
const panelShadow = "0 1px 3px rgba(16, 24, 40, 0.12), 0 8px 24px rgba(16, 24, 40, 0.14)";

const resolveNearbyWithRetry = Effect.fn("Passenger.resolveNearby")(function* (
  adapter: RouteHelperAdapter,
  request: Parameters<RouteHelperAdapter["nearbyTransit"]>[0],
  signal: AbortSignal,
) {
  return yield* Effect.tryPromise({
    try: () => adapter.nearbyTransit(request, { signal }),
    catch: (error) => (error instanceof Error ? error : new Error("Halte terdekat gagal dimuat.")),
  }).pipe(
    Effect.retry({
      schedule: nearbyRetrySchedule,
      while: () => !signal.aborted,
    }),
  );
});

const resolveGuideWithRetry = Effect.fn("Passenger.resolveGuide")(function* (
  adapter: RouteHelperAdapter,
  request: RouteGuideRequest,
  signal: AbortSignal,
) {
  return yield* Effect.tryPromise({
    try: () => adapter.guide(request, { signal }),
    catch: (error) => (error instanceof Error ? error : new Error("Rute bus gagal dimuat.")),
  }).pipe(
    Effect.retry({
      schedule: guideRetrySchedule,
      while: () => !signal.aborted,
    }),
  );
});

type EndpointKind = "origin" | "destination";
type GuideState =
  | { readonly _tag: "Idle" }
  | { readonly _tag: "Searching" }
  | { readonly _tag: "Ready"; readonly response: RouteGuideResponse }
  | { readonly _tag: "Failed"; readonly message: string };
type SheetSnap = "peek" | "half" | "full";

export interface PlaceRouteHelperProps {
  readonly adapter?: RouteHelperAdapter;
  readonly mapStyleUrl?: string;
}

const otherEndpoint = (kind: EndpointKind): EndpointKind =>
  kind === "origin" ? "destination" : "origin";

export const schedulePlaceSearch = (
  query: string,
  search: (query: string) => void,
): (() => void) => {
  const timeout = setTimeout(() => search(query), searchDelayMilliseconds);
  return () => clearTimeout(timeout);
};

export const routeGuideRequestFor = (
  pair: EndpointPair,
  versions: ArtifactVersionsResponse | undefined,
): RouteGuideRequest | undefined => {
  const origin = pair.origin.selected;
  const destination = pair.destination.selected;
  const originCandidates = candidatesForEndpoint(pair.origin);
  const destinationCandidates = candidatesForEndpoint(pair.destination);
  if (
    versions === undefined ||
    origin === undefined ||
    destination === undefined ||
    origin.artifactVersion !== versions.placesArtifactVersion ||
    destination.artifactVersion !== versions.placesArtifactVersion ||
    originCandidates.length === 0 ||
    destinationCandidates.length === 0
  )
    return undefined;
  return {
    origin,
    destination,
    originCandidates,
    destinationCandidates,
    networkArtifactVersion: versions.networkArtifactVersion,
    placesArtifactVersion: versions.placesArtifactVersion,
    maximumTransfers: 3,
    maximumAlternatives: 4,
  };
};

export const guideRequestKeyFor = (request: RouteGuideRequest) =>
  JSON.stringify({
    origin: request.origin,
    destination: request.destination,
    originCandidates: request.originCandidates,
    destinationCandidates: request.destinationCandidates,
    networkArtifactVersion: request.networkArtifactVersion,
    placesArtifactVersion: request.placesArtifactVersion,
    maximumTransfers: request.maximumTransfers,
    maximumAlternatives: request.maximumAlternatives,
  });

interface DerivedGuideRequest {
  readonly key: string;
  readonly request: RouteGuideRequest;
}

const endpointFor = (place: SelectedPlace): PlaceEndpointState => ({
  typedText: place.displayLabel,
  selected: place,
  nearby: { _tag: "Loading" },
});

const coordinatePlace = (
  kind: "MapPoint" | "DeviceCoordinate",
  coordinate: Coordinate,
  label: string,
  artifactVersion: string,
): SelectedPlace => ({
  placeId: PassengerPlaceId.make(
    `coordinate:${kind === "MapPoint" ? "map" : "device"}:${coordinate.latitude.toFixed(5)},${coordinate.longitude.toFixed(5)}`,
  ),
  displayLabel: label,
  resultKind: kind,
  artifactVersion,
  coordinate,
});

const geolocationAvailable = () =>
  typeof navigator !== "undefined" && navigator.geolocation !== undefined;

export default function PlaceRouteHelper(props: PlaceRouteHelperProps) {
  const adapter = () => props.adapter ?? routeHelperAdapter;

  // Trip data
  const [originEndpoint, setOriginEndpoint] = createSignal(emptyPlaceEndpoint());
  const [destinationEndpoint, setDestinationEndpoint] = createSignal(emptyPlaceEndpoint());
  const endpoints = createMemo<EndpointPair>(() => ({
    origin: originEndpoint(),
    destination: destinationEndpoint(),
  }));
  const [versions, setVersions] = createSignal<ArtifactVersionsResponse>();
  const [guideState, setGuideState] = createSignal<GuideState>({ _tag: "Idle" });
  const [guideAttempt, setGuideAttempt] = createSignal(0);

  // Place search
  const [editing, setEditing] = createSignal<EndpointKind>();
  const [draft, setDraft] = createSignal("");
  const [draftDirty, setDraftDirty] = createSignal(false);
  const [searchState, setSearchState] = createSignal<PlaceSearchState>({ _tag: "Idle" });
  const [searchAttempt, setSearchAttempt] = createSignal(0);
  const [activeOption, setActiveOption] = createSignal(-1);
  const [recentPlaces, setRecentPlaces] = createSignal<ReadonlyArray<SelectedPlace>>([]);

  // View
  const [highlightedId, setHighlightedId] = createSignal<string>();
  const [previewId, setPreviewId] = createSignal<string>();
  const [openedId, setOpenedId] = createSignal<string>();
  const [picking, setPicking] = createSignal<EndpointKind>();
  const [contextMenu, setContextMenu] = createSignal<MapContextRequest>();
  const [locating, setLocating] = createSignal<EndpointKind>();
  const [notice, setNotice] = createSignal<string>();
  const [canUseDeviceLocation, setCanUseDeviceLocation] = createSignal(false);
  const [locationGranted, setLocationGranted] = createSignal(false);
  const [wide, setWide] = createSignal(false);
  const [sheetSnap, setSheetSnap] = createSignal<SheetSnap>("half");
  const [sheetDragHeight, setSheetDragHeight] = createSignal<number>();
  const [viewportHeight, setViewportHeight] = createSignal(800);
  const [topCardHeight, setTopCardHeight] = createSignal(120);
  const [sheetHeight, setSheetHeight] = createSignal(0);

  const inputs: Partial<Record<EndpointKind, HTMLInputElement>> = {};
  let resultsHeading: HTMLHeadingElement | undefined;
  let topCard: HTMLDivElement | undefined;
  let sheet: HTMLDivElement | undefined;

  const endpoint = (kind: EndpointKind) =>
    kind === "origin" ? originEndpoint() : destinationEndpoint();
  const setEndpoint = (kind: EndpointKind, next: PlaceEndpointState) =>
    kind === "origin" ? setOriginEndpoint(next) : setDestinationEndpoint(next);
  const updateEndpoint = (
    kind: EndpointKind,
    update: (current: PlaceEndpointState) => PlaceEndpointState,
  ) => (kind === "origin" ? setOriginEndpoint(update) : setDestinationEndpoint(update));
  const updateEndpoints = (update: (current: EndpointPair) => EndpointPair) => {
    const next = update(endpoints());
    batch(() => {
      setOriginEndpoint(next.origin);
      setDestinationEndpoint(next.destination);
    });
  };

  const showNotice = (message: string) => {
    setNotice(message);
    setTimeout(() => setNotice((current) => (current === message ? undefined : current)), 5000);
  };

  // ---------------------------------------------------------------- versions

  const adoptVersions = (next: ArtifactVersionsResponse) => {
    const previous = versions();
    const compatible =
      previous?.networkArtifactVersion === next.networkArtifactVersion &&
      previous.placesArtifactVersion === next.placesArtifactVersion;
    if (compatible) return;
    batch(() => {
      if (previous !== undefined) {
        updateEndpoints((pair) => ({
          origin: invalidateEndpointVersion(pair.origin, next.placesArtifactVersion),
          destination: invalidateEndpointVersion(pair.destination, next.placesArtifactVersion),
        }));
        setGuideState({ _tag: "Idle" });
      }
      setVersions(next);
    });
  };

  const adoptSearchVersions = (response: PlaceSearchResponse) =>
    adoptVersions({
      networkArtifactVersion: response.networkArtifactVersion,
      placesArtifactVersion: response.placesArtifactVersion,
      coverage: {
        mode: "bus-only",
        networkArtifactVersion: response.networkArtifactVersion,
        placesArtifactVersion: response.placesArtifactVersion,
        attribution: "© OpenStreetMap contributors",
        freshnessNote: "Panduan bus tanpa jadwal.",
      },
    });

  const ensureVersions = async (): Promise<ArtifactVersionsResponse> => {
    const current = versions();
    if (current !== undefined) return current;
    const loaded = await adapter().versions();
    adoptVersions(loaded);
    return versions() ?? loaded;
  };

  onMount(() => {
    void adapter()
      .warmLocalPlaces?.()
      .catch(() => undefined);
    setCanUseDeviceLocation(geolocationAvailable());
    void navigator.permissions
      ?.query({ name: "geolocation" })
      .then((status) => {
        setLocationGranted(status.state === "granted");
        status.addEventListener("change", () => setLocationGranted(status.state === "granted"));
      })
      .catch(() => undefined);

    const media = window.matchMedia(wideLayoutQuery);
    const syncLayout = () => {
      setWide(media.matches);
      setViewportHeight(window.innerHeight);
    };
    syncLayout();
    media.addEventListener("change", syncLayout);
    window.addEventListener("resize", syncLayout);
    onCleanup(() => {
      media.removeEventListener("change", syncLayout);
      window.removeEventListener("resize", syncLayout);
    });

    const observer = new ResizeObserver(() => {
      if (topCard !== undefined) setTopCardHeight(topCard.getBoundingClientRect().bottom);
      setSheetHeight(sheet?.getBoundingClientRect().height ?? 0);
    });
    if (topCard !== undefined) observer.observe(topCard);
    if (sheet !== undefined) observer.observe(sheet);
    onCleanup(() => observer.disconnect());

    const parameters = new URLSearchParams(window.location.search);
    const restored = {
      origin: decodeTripPlace(parameters.get(tripParameterNames.origin)),
      destination: decodeTripPlace(parameters.get(tripParameterNames.destination)),
    };
    void ensureVersions()
      .then((loaded) => {
        setRecentPlaces(readRecentPlaces(loaded.placesArtifactVersion));
        batch(() => {
          for (const kind of ["origin", "destination"] as const) {
            const place = restored[kind];
            if (
              place !== undefined &&
              place.artifactVersion === loaded.placesArtifactVersion &&
              endpoint(kind).selected === undefined
            )
              setEndpoint(kind, endpointFor(place));
          }
        });
      })
      .catch(() => undefined);

    const onPopState = () => {
      const view = currentHistoryView();
      batch(() => {
        if (view !== "pick") setPicking(undefined);
        if (view !== "search") closeSearch();
        if (view === undefined) setOpenedId(undefined);
        setContextMenu(undefined);
      });
    };
    window.addEventListener("popstate", onPopState);
    onCleanup(() => window.removeEventListener("popstate", onPopState));
  });

  // ------------------------------------------------------------ place search

  createEffect(() => {
    const kind = editing();
    const query = draft().trim();
    const dirty = draftDirty();
    searchAttempt();
    if (kind === undefined || !dirty || query.length < 2) {
      setSearchState(dirty && query.length === 1 ? { _tag: "Short" } : { _tag: "Idle" });
      return;
    }
    const controller = new AbortController();
    setSearchState((current) => (current._tag === "Ready" ? current : { _tag: "Searching" }));
    const cancel = schedulePlaceSearch(query, (scheduledQuery) => {
      void (async () => {
        let localResults: ReadonlyArray<PassengerPlaceSearchResult> = [];
        let localVersions: PlaceSearchResponse | undefined;
        try {
          const localResponse = await adapter().searchLocalPlaces?.(scheduledQuery);
          if (controller.signal.aborted) return;
          const current = versions();
          const compatible =
            current === undefined ||
            localResponse === undefined ||
            (current.placesArtifactVersion === localResponse.placesArtifactVersion &&
              current.networkArtifactVersion === localResponse.networkArtifactVersion);
          if (localResponse !== undefined && compatible) {
            localVersions = localResponse;
            adoptSearchVersions(localResponse);
            localResults = localResponse._tag === "Matches" ? localResponse.results : [];
            if (localResults.length > 0)
              setSearchState({ _tag: "Ready", results: localResults, source: "local" });
          }
        } catch {
          // The server search below remains available when the offline cache is cold or corrupt.
        }
        try {
          const response = await adapter().searchPlaces(scheduledQuery, {
            signal: controller.signal,
          });
          if (controller.signal.aborted) return;
          adoptSearchVersions(response);
          if (
            localVersions?.placesArtifactVersion !== response.placesArtifactVersion ||
            localVersions.networkArtifactVersion !== response.networkArtifactVersion
          )
            localResults = [];
          const serverResults = response._tag === "Matches" ? response.results : [];
          const results = mergePlaceResults(localResults, serverResults);
          setSearchState(
            results.length > 0 ? { _tag: "Ready", results, source: "combined" } : { _tag: "Empty" },
          );
        } catch (error) {
          if (controller.signal.aborted) return;
          setSearchState(
            localResults.length > 0
              ? { _tag: "Ready", results: localResults, source: "offline" }
              : {
                  _tag: "Failed",
                  message: error instanceof Error ? error.message : "Pencarian tempat gagal.",
                },
          );
        }
      })();
    });
    onCleanup(() => {
      cancel();
      controller.abort();
    });
  });

  const showRecents = () => !draftDirty() || draft().trim() === "";
  const options = createMemo(() =>
    suggestionOptions({
      canUseDeviceLocation: canUseDeviceLocation(),
      showRecents: showRecents(),
      recents: recentPlaces().filter(
        (place) =>
          place.placeId !== endpoint(otherEndpoint(editing() ?? "origin")).selected?.placeId,
      ),
      searchState: searchState(),
    }),
  );
  createEffect(
    on(options, (current) => {
      const firstResult = current.findIndex((option) => option._tag === "Result");
      setActiveOption(showRecents() ? -1 : firstResult);
    }),
  );

  const labelFor = (kind: EndpointKind) =>
    locating() === kind ? "Mencari lokasi…" : (endpoint(kind).selected?.displayLabel ?? "");

  const openSearch = (kind: EndpointKind, options?: { readonly focus?: boolean }) => {
    batch(() => {
      if (editing() !== kind) {
        setDraft(labelFor(kind));
        setDraftDirty(false);
      }
      setEditing(kind);
      setPicking(undefined);
      setContextMenu(undefined);
    });
    if (options?.focus !== false)
      queueMicrotask(() => {
        const input = inputs[kind];
        if (input !== undefined && document.activeElement !== input) {
          input.focus();
          input.select();
        }
      });
  };

  const closeSearch = () => {
    const kind = untrack(editing);
    if (kind === undefined) return;
    batch(() => {
      setEditing(undefined);
      setDraft("");
      setDraftDirty(false);
      setSearchState({ _tag: "Idle" });
    });
    inputs[kind]?.blur();
  };

  const placeChosen = (
    kind: EndpointKind,
    place: SelectedPlace,
    state: PlaceEndpointState = endpointFor(place),
  ) => {
    rememberRecentPlace(place);
    setRecentPlaces(readRecentPlaces(place.artifactVersion));
    const other = otherEndpoint(kind);
    batch(() => {
      setEndpoint(kind, state);
      setOpenedId(undefined);
      setPicking(undefined);
      setContextMenu(undefined);
      if (endpoint(other).selected !== undefined || locating() === other) {
        closeSearch();
        return;
      }
      if (other === "origin" && locationGranted()) {
        closeSearch();
        void useDeviceLocation("origin");
        return;
      }
      closeSearch();
      openSearch(other);
    });
  };

  const chooseOption = (option: SuggestionOption) => {
    const kind = editing() ?? picking();
    if (kind === undefined) return;
    switch (option._tag) {
      case "DeviceLocation":
        closeSearch();
        void useDeviceLocation(kind);
        return;
      case "PickOnMap":
        startPicking(kind);
        return;
      case "Recent":
        placeChosen(kind, option.place);
        return;
      case "Result": {
        const current = versions();
        if (current === undefined) return;
        placeChosen(kind, selectedPlaceFromResult(option.result, current.placesArtifactVersion));
        return;
      }
    }
  };

  const onFieldKeyDown = (event: KeyboardEvent) => {
    const count = options().length;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActiveOption((index) => (index + 1) % count);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActiveOption((index) => (index <= 0 ? count - 1 : index - 1));
    } else if (event.key === "Enter") {
      event.preventDefault();
      const option =
        options()[activeOption()] ?? options().find((candidate) => candidate._tag === "Result");
      if (option !== undefined) chooseOption(option);
    } else if (event.key === "Escape") {
      event.preventDefault();
      closeSearch();
    }
  };

  // --------------------------------------------------- location and map picks

  let locationAttempt = 0;
  onCleanup(() => {
    locationAttempt += 1;
  });

  const useDeviceLocation = async (kind: EndpointKind) => {
    const attempt = ++locationAttempt;
    const isCurrent = () => attempt === locationAttempt;
    if (!geolocationAvailable()) {
      showNotice("Lokasi perangkat tidak tersedia. Cari tempat dengan nama.");
      return;
    }
    setLocating(kind);
    let current: ArtifactVersionsResponse;
    try {
      current = await ensureVersions();
    } catch {
      if (isCurrent()) {
        setLocating(undefined);
        showNotice("Data rute belum dapat dimuat. Coba lagi.");
      }
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (position) => {
        if (!isCurrent()) return;
        setLocating(undefined);
        setLocationGranted(true);
        placeChosen(
          kind,
          coordinatePlace(
            "DeviceCoordinate",
            { latitude: position.coords.latitude, longitude: position.coords.longitude },
            "Lokasi saya",
            current.placesArtifactVersion,
          ),
        );
      },
      () => {
        if (!isCurrent()) return;
        setLocating(undefined);
        showNotice("Lokasi tidak bisa dipakai. Izinkan akses lokasi atau cari tempat.");
      },
      { enableHighAccuracy: false, timeout: 10_000, maximumAge: 300_000 },
    );
  };

  const startPicking = (kind: EndpointKind) => {
    batch(() => {
      closeSearch();
      setOpenedId(undefined);
      setContextMenu(undefined);
      setPicking(kind);
    });
  };

  /** Names a map point after its nearest stop, reusing that lookup as the nearby choices. */
  const mapPointEndpoint = async (request: MapPickRequest): Promise<PlaceEndpointState> => {
    const current = await ensureVersions();
    const artifactVersion = current.placesArtifactVersion;
    const nearby = await adapter()
      .nearbyTransit({
        coordinate: request.coordinate,
        radiusMeters: 800,
        maxCount: 6,
        artifactVersion,
      })
      .then((response) =>
        response.placesArtifactVersion === artifactVersion ? response : undefined,
      )
      .catch(() => undefined);
    const nearestName =
      request.nearbyStopName ??
      (nearby?._tag === "Choices" ? nearby.choices[0]?.primaryName : undefined);
    const place = coordinatePlace(
      "MapPoint",
      request.coordinate,
      nearestName === undefined ? "Titik pada peta" : `Dekat ${nearestName}`,
      artifactVersion,
    );
    return nearby === undefined
      ? endpointFor(place)
      : resolveEndpointNearby(endpointFor(place), place, nearby);
  };

  const choosePoint = (kind: EndpointKind, request: MapPickRequest) => {
    batch(() => {
      setPicking(undefined);
      setContextMenu(undefined);
    });
    void mapPointEndpoint(request).then(
      (state) => placeChosen(kind, state.selected!, state),
      () => showNotice("Data rute belum dapat dimuat. Coba lagi."),
    );
  };

  // ------------------------------------------------------------ nearby stops

  const observeNearby = (kind: EndpointKind) =>
    createEffect(() => {
      const selected = endpoint(kind);
      const place = selected.selected;
      if (place === undefined || selected.nearby._tag !== "Loading") return;
      const controller = new AbortController();
      void Effect.runPromise(
        resolveNearbyWithRetry(
          adapter(),
          {
            // Map and device points have synthetic ids the place index does not know.
            ...(place.resultKind === "MapPoint" || place.resultKind === "DeviceCoordinate"
              ? {}
              : { placeId: place.placeId }),
            ...(place.coordinate === undefined ? {} : { coordinate: place.coordinate }),
            ...(place.bounds === undefined ? {} : { bounds: place.bounds }),
            radiusMeters: 800,
            maxCount: 6,
            artifactVersion: place.artifactVersion,
          },
          controller.signal,
        ),
      ).then(
        (response) => {
          if (controller.signal.aborted) return;
          updateEndpoint(kind, (current) => resolveEndpointNearby(current, place, response));
        },
        (error) => {
          if (controller.signal.aborted) return;
          updateEndpoint(kind, (current) =>
            current.selected === place
              ? {
                  ...current,
                  nearby: {
                    _tag: "Failed",
                    message:
                      error instanceof Error ? error.message : "Halte terdekat gagal dimuat.",
                  },
                }
              : current,
          );
        },
      );
      onCleanup(() => controller.abort());
    });

  observeNearby("origin");
  observeNearby("destination");

  // ------------------------------------------------------------ route guide

  const guideRequest = createMemo<DerivedGuideRequest | undefined>((previous) => {
    const request = routeGuideRequestFor(endpoints(), versions());
    if (request === undefined) return undefined;
    const key = guideRequestKeyFor(request);
    return previous?.key === key ? previous : { key, request };
  });

  createEffect(() => {
    guideAttempt();
    const derived = guideRequest();
    if (derived === undefined) {
      batch(() => {
        setGuideState({ _tag: "Idle" });
        setHighlightedId(undefined);
        setOpenedId(undefined);
      });
      return;
    }
    const controller = new AbortController();
    batch(() => {
      setGuideState({ _tag: "Searching" });
      setHighlightedId(undefined);
      setPreviewId(undefined);
      setOpenedId(undefined);
      if (untrack(sheetSnap) === "peek") setSheetSnap("half");
    });
    void Effect.runPromise(
      resolveGuideWithRetry(adapter(), derived.request, controller.signal),
    ).then(
      (response) => {
        if (controller.signal.aborted) return;
        batch(() => {
          setGuideState({ _tag: "Ready", response });
          setHighlightedId(
            response._tag === "GuidesFound" ? response.alternatives[0]?.id : undefined,
          );
        });
        queueMicrotask(() => resultsHeading?.focus({ preventScroll: true }));
      },
      (error) => {
        if (controller.signal.aborted) return;
        setGuideState({
          _tag: "Failed",
          message: error instanceof Error ? error.message : "Rute bus gagal dimuat.",
        });
      },
    );
    onCleanup(() => controller.abort());
  });

  const unresolvedEndpoint = createMemo(() => {
    const pair = endpoints();
    if (pair.origin.selected === undefined || pair.destination.selected === undefined)
      return undefined;
    return (["origin", "destination"] as const).find((kind) => {
      const current = pair[kind];
      return (
        candidatesForEndpoint(current).length === 0 &&
        (current.nearby._tag === "Failed" || current.nearby._tag === "None")
      );
    });
  });

  const retryRouting = () => {
    let retriedNearby = false;
    const resetUnresolved = (current: PlaceEndpointState): PlaceEndpointState => {
      if (
        current.selected === undefined ||
        (current.nearby._tag !== "Failed" && current.nearby._tag !== "None")
      )
        return current;
      retriedNearby = true;
      return { ...current, nearby: { _tag: "Loading" } };
    };
    updateEndpoints((current) => ({
      origin: resetUnresolved(current.origin),
      destination: resetUnresolved(current.destination),
    }));
    if (!retriedNearby) setGuideAttempt((attempt) => attempt + 1);
  };

  const refreshStaleSelection = () => {
    batch(() => {
      updateEndpoints(() => ({ origin: emptyPlaceEndpoint(), destination: emptyPlaceEndpoint() }));
      setGuideState({ _tag: "Idle" });
      setVersions(undefined);
    });
    void ensureVersions()
      .then((loaded) => setRecentPlaces(readRecentPlaces(loaded.placesArtifactVersion)))
      .catch(() => undefined);
    openSearch("destination");
  };

  const reverse = () => {
    batch(() => {
      updateEndpoints((pair) => reverseEndpoints(pair));
      if (editing() !== undefined) closeSearch();
    });
  };

  const found = createMemo((): RouteGuideFound | undefined => {
    const state = guideState();
    return state._tag === "Ready" && state.response._tag === "GuidesFound"
      ? state.response
      : undefined;
  });

  const openAlternative = (alternative: PassengerGuideAlternative) => {
    batch(() => {
      setHighlightedId(alternative.id);
      setOpenedId(alternative.id);
      setPreviewId(undefined);
      if (sheetSnap() === "peek") setSheetSnap("half");
    });
  };

  // ------------------------------------------------------- history and URL

  const historyView = createMemo<HistoryView | undefined>(() =>
    picking() !== undefined
      ? "pick"
      : editing() !== undefined
        ? "search"
        : openedId() !== undefined
          ? "detail"
          : undefined,
  );
  createEffect(
    on(
      historyView,
      (view) => {
        if (view === undefined) leaveHistoryView();
        else enterHistoryView(view);
      },
      { defer: true },
    ),
  );

  createEffect(
    on(
      () => [originEndpoint().selected, destinationEndpoint().selected] as const,
      ([origin, destination]) => {
        if (versions() === undefined) return;
        replaceHistorySearch(
          tripSearchFor(window.location.search, {
            ...(origin === undefined ? {} : { origin }),
            ...(destination === undefined ? {} : { destination }),
          }),
        );
      },
      { defer: true },
    ),
  );

  // ------------------------------------------------------------ map and sheet

  const bothSelected = () =>
    originEndpoint().selected !== undefined && destinationEndpoint().selected !== undefined;
  const missingEndpoint = (): EndpointKind | undefined => {
    const origin = originEndpoint().selected !== undefined || locating() === "origin";
    const destination =
      destinationEndpoint().selected !== undefined || locating() === "destination";
    if (origin === destination) return undefined;
    return origin ? "destination" : "origin";
  };
  const hasSheetContent = createMemo(
    () =>
      editing() === undefined &&
      picking() === undefined &&
      (bothSelected() || missingEndpoint() !== undefined),
  );

  const mapRoutes = createMemo(
    (): ReadonlyArray<RouteMapRoute> =>
      (found()?.alternatives ?? []).map((alternative) => ({
        id: alternative.id,
        segments: alternative.rideSegments,
        walks: [
          ...alternative.straightLineWalkSegments,
          ...endpointConnectorsFor(
            alternative,
            originEndpoint().selected?.coordinate,
            destinationEndpoint().selected?.coordinate,
          ),
        ],
        stops: mapStopsFor(alternative),
      })),
  );

  const sheetSnapHeights = createMemo(() => {
    const full = Math.max(260, viewportHeight() - topCardHeight() - 12);
    return {
      peek: Math.min(168, full),
      half: Math.min(Math.round(viewportHeight() * 0.46), full),
      full,
    };
  });
  const sheetMaxHeight = () =>
    sheetDragHeight() ?? sheetSnapHeights()[hasSheetContent() ? sheetSnap() : "half"];

  const mapPadding = createMemo((): MapPadding => {
    if (wide()) return { top: 56, right: 64, bottom: 56, left: sidePanelWidth + 56 };
    const bottom = picking() !== undefined ? 24 : Math.min(sheetHeight(), sheetSnapHeights().half);
    return { top: topCardHeight() + 28, right: 36, bottom: bottom + 28, left: 36 };
  });

  let dragStart: { readonly y: number; readonly height: number; readonly time: number } | undefined;
  const onSheetPointerDown = (event: PointerEvent) => {
    if (wide()) return;
    dragStart = { y: event.clientY, height: sheetMaxHeight(), time: event.timeStamp };
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
  };
  const onSheetPointerMove = (event: PointerEvent) => {
    if (dragStart === undefined) return;
    const heights = sheetSnapHeights();
    setSheetDragHeight(
      Math.min(heights.full, Math.max(96, dragStart.height + dragStart.y - event.clientY)),
    );
  };
  const onSheetPointerUp = (event: PointerEvent) => {
    const start = dragStart;
    dragStart = undefined;
    const height = sheetDragHeight();
    setSheetDragHeight(undefined);
    if (start === undefined) return;
    const moved = start.y - event.clientY;
    if (height === undefined || Math.abs(moved) < 6) {
      setSheetSnap((snap) => (snap === "peek" ? "half" : snap === "half" ? "peek" : "half"));
      return;
    }
    const velocity = moved / Math.max(1, event.timeStamp - start.time);
    const heights = sheetSnapHeights();
    const order: ReadonlyArray<SheetSnap> = ["peek", "half", "full"];
    const nearest = order.reduce((best, snap) =>
      Math.abs(heights[snap] - height) < Math.abs(heights[best] - height) ? snap : best,
    );
    if (Math.abs(velocity) > 0.5) {
      const index = order.indexOf(nearest);
      const direction = velocity > 0 ? 1 : -1;
      const flung = order[Math.min(order.length - 1, Math.max(0, index + direction))]!;
      setSheetSnap(
        (direction > 0 && heights[flung] > height) || (direction < 0 && heights[flung] < height)
          ? flung
          : nearest,
      );
    } else setSheetSnap(nearest);
  };

  // ------------------------------------------------------------ rendering

  const field = (kind: EndpointKind) => {
    const listId = `${kind}-place-options`;
    const active = () => editing() === kind;
    return (
      <div {...stylex.props(styles.fieldRow, active() && styles.fieldRowActive)}>
        <span
          aria-hidden="true"
          {...stylex.props(
            styles.fieldMarker,
            kind === "origin" ? styles.originMarker : styles.destinationMarker,
          )}
        />
        <label for={`${kind}-place`} {...stylex.props(styles.visuallyHidden)}>
          {kind === "origin" ? "Dari" : "Ke"}
        </label>
        <input
          ref={(element) => (inputs[kind] = element)}
          id={`${kind}-place`}
          type="text"
          role="combobox"
          aria-autocomplete="list"
          aria-controls={listId}
          aria-expanded={active()}
          aria-activedescendant={
            active() && activeOption() >= 0 ? suggestionOptionId(listId, activeOption()) : undefined
          }
          autocomplete="off"
          autocapitalize="off"
          spellcheck={false}
          enterkeyhint="search"
          maxlength={80}
          value={active() ? draft() : labelFor(kind)}
          placeholder={kind === "origin" ? "Dari mana?" : "Mau ke mana?"}
          onFocus={(event) => {
            if (editing() === kind) return;
            openSearch(kind, { focus: false });
            event.currentTarget.select();
          }}
          onInput={(event) => {
            batch(() => {
              setDraft(event.currentTarget.value);
              setDraftDirty(true);
            });
          }}
          onKeyDown={onFieldKeyDown}
          {...stylex.props(
            styles.input,
            endpoint(kind).selected !== undefined && styles.inputChosen,
          )}
        />
        <Show when={active() && draft() !== ""}>
          <button
            type="button"
            aria-label="Hapus teks"
            onPointerDown={(event) => event.preventDefault()}
            onClick={() => {
              batch(() => {
                setDraft("");
                setDraftDirty(true);
              });
              inputs[kind]?.focus();
            }}
            {...stylex.props(styles.iconButton, styles.clearButton)}
          >
            <Icon name="close" size={18} />
          </button>
        </Show>
      </div>
    );
  };

  const guideBody = () => (
    <Switch>
      <Match when={missingEndpoint()}>
        {(missing) => (
          <MissingEndpointPrompt
            missing={missing()}
            known={endpoint(otherEndpoint(missing())).selected}
            canUseDeviceLocation={canUseDeviceLocation()}
            onSearch={() => openSearch(missing())}
            onUseDeviceLocation={() => void useDeviceLocation(missing())}
            onPickOnMap={() => startPicking(missing())}
          />
        )}
      </Match>
      <Match when={unresolvedEndpoint() !== undefined && guideRequest() === undefined}>
        <StatusMessage
          alert
          headingRef={(element) => (resultsHeading = element)}
          title={
            endpoint(unresolvedEndpoint()!).nearby._tag === "Failed"
              ? "Halte terdekat belum bisa dicari"
              : `Belum ada halte bus di sekitar ${unresolvedEndpoint() === "origin" ? "titik awal" : "tujuan"}`
          }
          actions={
            <>
              <ActionButton primary onClick={() => openSearch(unresolvedEndpoint()!)}>
                Ubah {unresolvedEndpoint() === "origin" ? "titik awal" : "tujuan"}
              </ActionButton>
              <ActionButton onClick={retryRouting}>Coba lagi</ActionButton>
            </>
          }
        >
          <p>
            {(() => {
              const nearby = endpoint(unresolvedEndpoint()!).nearby;
              return nearby._tag === "Failed"
                ? `${nearby.message} Tempat yang dipilih tetap tersimpan.`
                : "Tidak ada halte TransJakarta dalam 800 m. Pilih tempat lain yang lebih dekat ke jalur bus.";
            })()}
          </p>
        </StatusMessage>
      </Match>
      <Match when={guideState()._tag === "Failed" ? guideState() : undefined}>
        {(failed) => (
          <StatusMessage
            alert
            headingRef={(element) => (resultsHeading = element)}
            title="Rute belum bisa dimuat"
            actions={
              <ActionButton primary onClick={retryRouting}>
                Coba lagi
              </ActionButton>
            }
          >
            <p>{(failed() as Extract<GuideState, { _tag: "Failed" }>).message}</p>
            <p>Tempat yang dipilih tetap tersimpan.</p>
          </StatusMessage>
        )}
      </Match>
      <Match when={guideState()._tag === "Ready" ? guideState() : undefined}>
        {(ready) => {
          const response = () => (ready() as Extract<GuideState, { _tag: "Ready" }>).response;
          return (
            <Switch>
              <Match when={found()}>
                {(result) => (
                  <RouteGuideResults
                    result={result()}
                    openedAlternativeId={openedId()}
                    highlightedId={highlightedId()}
                    headingRef={(element) => (resultsHeading = element)}
                    onOpen={openAlternative}
                    onPreview={(alternative) => setPreviewId(alternative?.id)}
                    onBack={() => setOpenedId(undefined)}
                  />
                )}
              </Match>
              <Match
                when={(() => {
                  const current = response();
                  return current._tag === "NoTopologicalRoute" ? current : undefined;
                })()}
              >
                {(noRoute) => (
                  <StatusMessage
                    headingRef={(element) => (resultsHeading = element)}
                    title="Belum ada rute bus untuk perjalanan ini"
                    actions={
                      <>
                        <ActionButton onClick={() => openSearch("origin")}>
                          Ubah titik awal
                        </ActionButton>
                        <ActionButton onClick={() => openSearch("destination")}>
                          Ubah tujuan
                        </ActionButton>
                      </>
                    }
                  >
                    <p>
                      Jaringan bus TransJakarta belum menghubungkan halte di sekitar kedua tempat
                      ini dengan maksimal 3 kali pindah.
                    </p>
                    <CheckedStops
                      label="Halte awal yang dicek"
                      candidates={noRoute().originCandidates}
                    />
                    <CheckedStops
                      label="Halte tujuan yang dicek"
                      candidates={noRoute().destinationCandidates}
                    />
                  </StatusMessage>
                )}
              </Match>
              <Match when={response()._tag === "StaleSelection"}>
                <StatusMessage
                  headingRef={(element) => (resultsHeading = element)}
                  title="Data rute baru saja diperbarui"
                  actions={
                    <ActionButton primary onClick={refreshStaleSelection}>
                      Cari ulang
                    </ActionButton>
                  }
                >
                  <p>Pilih ulang tempat asal dan tujuan agar cocok dengan data terbaru.</p>
                </StatusMessage>
              </Match>
              <Match when={response()._tag === "InvalidCandidateSet"}>
                <StatusMessage
                  alert
                  headingRef={(element) => (resultsHeading = element)}
                  title="Halte di sekitar tempat ini belum bisa dipakai"
                  actions={
                    <>
                      <ActionButton onClick={() => openSearch("origin")}>
                        Ubah titik awal
                      </ActionButton>
                      <ActionButton onClick={() => openSearch("destination")}>
                        Ubah tujuan
                      </ActionButton>
                    </>
                  }
                />
              </Match>
            </Switch>
          );
        }}
      </Match>
      <Match when={bothSelected()}>
        <RouteLoading label="Mencari rute bus…" />
      </Match>
    </Switch>
  );

  const homeIntro = () => (
    <div {...stylex.props(styles.intro)}>
      <p {...stylex.props(styles.introLead)}>
        Petunjuk naik bus TransJakarta: halte naik, jalur, arah, tempat pindah, dan halte turun.
      </p>
      <ul {...stylex.props(styles.introList)}>
        <li>Klik kanan atau tekan lama peta untuk memilih titik.</li>
      </ul>
      <p {...stylex.props(styles.introCoverage)}>
        Cakupan bus saja — tanpa jadwal, tarif, atau posisi bus langsung.
      </p>
    </div>
  );

  return (
    <main {...stylex.props(styles.page)}>
      <Suspense
        fallback={
          <div role="status" {...stylex.props(styles.mapLoading)}>
            Memuat peta…
          </div>
        }
      >
        <LazyPassengerMapView
          styleUrl={props.mapStyleUrl ?? import.meta.env.VITE_MAP_STYLE_URL ?? defaultMapStyleUrl}
          routes={mapRoutes()}
          highlightedRouteId={previewId() ?? openedId() ?? highlightedId()}
          focusRouteId={openedId() ?? highlightedId()}
          origin={originEndpoint().selected?.coordinate}
          originIsDevice={originEndpoint().selected?.resultKind === "DeviceCoordinate"}
          destination={destinationEndpoint().selected?.coordinate}
          picking={picking() !== undefined}
          padding={mapPadding()}
          onRouteSelect={(routeId) => {
            const alternative = found()?.alternatives.find((entry) => entry.id === routeId);
            if (alternative === undefined) return;
            if (openedId() !== undefined) openAlternative(alternative);
            else setHighlightedId(routeId);
            document
              .querySelector(`[data-route-option="${CSS.escape(routeId)}"]`)
              ?.scrollIntoView({ block: "nearest", behavior: "smooth" });
          }}
          onPick={(request) => {
            const kind = picking();
            if (kind !== undefined) choosePoint(kind, request);
          }}
          onContextMenu={(request) => {
            closeSearch();
            setContextMenu(request);
          }}
          onInteract={() => {
            setContextMenu(undefined);
            if (wide() && editing() !== undefined) closeSearch();
          }}
        />
      </Suspense>

      <div
        {...stylex.props(styles.panel, editing() !== undefined && styles.panelSearching)}
        onFocusOut={(event) => {
          const next = event.relatedTarget;
          if (wide() && !(next instanceof Node && event.currentTarget.contains(next)))
            closeSearch();
        }}
      >
        <div
          ref={(element) => (topCard = element)}
          {...stylex.props(
            styles.topCard,
            editing() !== undefined && styles.topCardSearching,
            picking() !== undefined && styles.hiddenOnPhone,
          )}
        >
          <header {...stylex.props(styles.brand)}>
            <span aria-hidden="true" {...stylex.props(styles.brandMark)}>
              <Icon name="bus" size={18} />
            </span>
            <span>
              <h1 {...stylex.props(styles.brandTitle)}>Transit Jakarta</h1>
              <span {...stylex.props(styles.brandSub)}>Panduan bus TransJakarta</span>
            </span>
          </header>
          <div {...stylex.props(styles.fieldsRow)}>
            <Show when={editing() !== undefined}>
              <button
                type="button"
                aria-label="Tutup pencarian"
                onClick={closeSearch}
                {...stylex.props(styles.iconButton, styles.phoneOnly)}
              >
                <Icon name="back" />
              </button>
            </Show>
            <div role="group" aria-label="Rute" {...stylex.props(styles.fields)}>
              {field("origin")}
              <span aria-hidden="true" {...stylex.props(styles.fieldConnector)} />
              {field("destination")}
            </div>
            <button
              type="button"
              aria-label="Tukar tempat asal dan tujuan"
              onPointerDown={(event) => event.preventDefault()}
              onClick={reverse}
              {...stylex.props(styles.iconButton, styles.swapButton)}
            >
              <Icon name="swap" />
            </button>
          </div>
        </div>

        <Show when={editing()}>
          {(kind) => (
            <div {...stylex.props(styles.suggestions)}>
              <PlaceSuggestions
                listId={`${kind()}-place-options`}
                query={draft()}
                options={options()}
                activeIndex={activeOption()}
                showRecents={showRecents()}
                searchState={searchState()}
                onChoose={chooseOption}
                onActive={setActiveOption}
                onRetry={() => setSearchAttempt((attempt) => attempt + 1)}
              />
            </div>
          )}
        </Show>

        <div
          ref={(element) => (sheet = element)}
          aria-label="Rute bus"
          role="region"
          {...stylex.props(
            styles.sheet,
            picking() !== undefined && styles.sheetHiddenOnPhone,
            editing() !== undefined && styles.hidden,
            sheetDragHeight() !== undefined && styles.sheetDragging,
          )}
          style={{ "--sheet-max": `${sheetMaxHeight()}px` }}
        >
          <div
            aria-hidden="true"
            onPointerDown={onSheetPointerDown}
            onPointerMove={onSheetPointerMove}
            onPointerUp={onSheetPointerUp}
            onPointerCancel={onSheetPointerUp}
            {...stylex.props(styles.grabberZone)}
          >
            <span {...stylex.props(styles.grabber)} />
          </div>
          <div {...stylex.props(styles.sheetBody)}>
            <Show when={hasSheetContent()} fallback={homeIntro()}>
              {guideBody()}
            </Show>
          </div>
        </div>
      </div>

      <Show when={picking()}>
        {(kind) => (
          <div role="status" {...stylex.props(styles.pickBanner)}>
            <Icon name="tap" size={18} />
            <span {...stylex.props(styles.pickText)}>
              Ketuk peta untuk memilih {kind() === "origin" ? "titik awal" : "tujuan"}
            </span>
            <button
              type="button"
              onClick={() => setPicking(undefined)}
              {...stylex.props(styles.pickCancel)}
            >
              Batal
            </button>
          </div>
        )}
      </Show>

      <Show when={contextMenu()}>
        {(menu) => (
          <div
            role="menu"
            aria-label="Pilih titik ini"
            {...stylex.props(styles.contextMenu)}
            style={{ left: `${menu().x}px`, top: `${menu().y}px` }}
          >
            <Show when={menu().nearbyStopName}>
              {(name) => <p {...stylex.props(styles.contextTitle)}>Dekat {name()}</p>}
            </Show>
            <button
              type="button"
              role="menuitem"
              onClick={() => choosePoint("origin", menu())}
              {...stylex.props(styles.contextItem)}
            >
              <span aria-hidden="true" {...stylex.props(styles.fieldMarker, styles.originMarker)} />
              Berangkat dari sini
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={() => choosePoint("destination", menu())}
              {...stylex.props(styles.contextItem)}
            >
              <span
                aria-hidden="true"
                {...stylex.props(styles.fieldMarker, styles.destinationMarker)}
              />
              Pergi ke sini
            </button>
          </div>
        )}
      </Show>

      <Show when={notice()}>
        {(message) => (
          <div role="status" aria-live="polite" {...stylex.props(styles.notice)}>
            {message()}
          </div>
        )}
      </Show>
    </main>
  );
}

const phone = "@media (max-width: 759.98px)";
const desktop = "@media (min-width: 760px)";

const styles = stylex.create({
  page: {
    color: ink,
    height: "100dvh",
    inset: 0,
    overflow: "hidden",
    position: "fixed",
    width: "100vw",
  },
  mapLoading: {
    backgroundColor: "#eef0f2",
    color: "#5b6773",
    display: "grid",
    fontSize: "0.8125rem",
    inset: 0,
    placeItems: "center",
    position: "absolute",
  },
  visuallyHidden: {
    clipPath: "inset(50%)",
    height: "1px",
    overflow: "hidden",
    position: "absolute",
    whiteSpace: "nowrap",
    width: "1px",
  },
  hidden: { display: "none" },
  hiddenOnPhone: { display: { default: "block", [phone]: "none" } },
  phoneOnly: { display: { default: "none", [phone]: "flex" } },

  // Desktop: one side panel. Phone: floating top card plus a bottom sheet.
  panel: {
    backgroundColor: { default: "transparent", [desktop]: "#fff" },
    bottom: { default: null, [desktop]: 0 },
    boxShadow: { default: null, [desktop]: panelShadow },
    display: { default: "contents", [desktop]: "flex" },
    flexDirection: "column",
    left: { default: null, [desktop]: 0 },
    position: { default: null, [desktop]: "absolute" },
    top: { default: null, [desktop]: 0 },
    width: { default: null, [desktop]: `${sidePanelWidth}px` },
    zIndex: 10,
  },
  panelSearching: {
    backgroundColor: "#fff",
    bottom: 0,
    boxShadow: { default: null, [desktop]: panelShadow },
    display: "flex",
    left: 0,
    position: { default: "fixed", [desktop]: "absolute" },
    right: { default: 0, [desktop]: null },
    top: 0,
    zIndex: 30,
  },
  topCard: {
    backgroundColor: "#fff",
    borderBottomColor: hairline,
    borderBottomStyle: { default: "none", [desktop]: "solid" },
    borderBottomWidth: "1px",
    borderRadius: { default: "1rem", [desktop]: 0 },
    boxShadow: { default: panelShadow, [desktop]: "none" },
    left: { default: "0.5rem", [desktop]: null },
    padding: { default: "0.375rem 0.25rem 0.375rem 0.5rem", [desktop]: "1rem 0.75rem 1rem 1rem" },
    position: { default: "fixed", [desktop]: "static" },
    right: { default: "0.5rem", [desktop]: null },
    top: { default: "0.5rem", [desktop]: null },
    zIndex: 20,
  },
  topCardSearching: {
    borderBottomStyle: "solid",
    borderRadius: 0,
    boxShadow: "none",
    left: null,
    padding: { default: "0.5rem 0.25rem 0.5rem 0.25rem", [desktop]: "1rem 0.75rem 1rem 1rem" },
    position: "static",
    right: null,
    top: null,
  },
  brand: {
    alignItems: "center",
    display: { default: "none", [desktop]: "flex" },
    gap: "0.625rem",
    marginBottom: "0.875rem",
  },
  brandMark: {
    alignItems: "center",
    backgroundColor: accent,
    borderRadius: "0.625rem",
    color: "#fff",
    display: "flex",
    height: "2.125rem",
    justifyContent: "center",
    width: "2.125rem",
  },
  brandTitle: { fontSize: "1rem", fontWeight: 700, lineHeight: 1.2, margin: 0 },
  brandSub: { color: muted, display: "block", fontSize: "0.75rem" },
  fieldsRow: { alignItems: "center", display: "flex", gap: "0.25rem" },
  fields: { display: "grid", flexGrow: 1, minWidth: 0, position: "relative" },
  fieldRow: {
    alignItems: "center",
    borderRadius: "0.625rem",
    display: "flex",
    gap: "0.25rem",
    paddingLeft: "0.625rem",
    transition: "background-color 120ms ease",
  },
  fieldRowActive: { backgroundColor: "#f0f3f6" },
  fieldConnector: {
    borderLeftColor: "#b7c0c9",
    borderLeftStyle: "dotted",
    borderLeftWidth: "2px",
    height: "0.875rem",
    left: "calc(0.625rem + 4px)",
    position: "absolute",
    top: "calc(50% - 0.4375rem)",
  },
  fieldMarker: { borderRadius: "999px", flexShrink: 0, height: "0.625rem", width: "0.625rem" },
  originMarker: { borderColor: ink, borderStyle: "solid", borderWidth: "2.5px" },
  destinationMarker: { backgroundColor: destinationRed },
  input: {
    backgroundColor: "transparent",
    borderWidth: 0,
    color: ink,
    flexGrow: 1,
    font: "inherit",
    fontSize: "1rem",
    minHeight: "2.75rem",
    minWidth: 0,
    outline: "none",
    padding: "0 0.5rem",
    textOverflow: "ellipsis",
    "::placeholder": { color: "#7c8894" },
  },
  inputChosen: { fontWeight: 550 },
  iconButton: {
    alignItems: "center",
    backgroundColor: "transparent",
    borderRadius: "999px",
    borderWidth: 0,
    color: muted,
    cursor: "pointer",
    display: "flex",
    flexShrink: 0,
    height: "2.5rem",
    justifyContent: "center",
    width: "2.5rem",
    ":hover": { backgroundColor: "#eef1f4", color: ink },
    ":focus-visible": { outline: `2px solid ${accent}`, outlineOffset: "1px" },
  },
  clearButton: { height: "2.25rem", width: "2.25rem" },
  swapButton: { color: ink },
  suggestions: {
    flexGrow: 1,
    overflowY: "auto",
    overscrollBehavior: "contain",
    padding: { default: "0.5rem 0.5rem 1.5rem", [desktop]: "0.5rem 0.75rem 1.5rem" },
  },
  sheet: {
    backgroundColor: "#fff",
    borderRadius: { default: "1rem 1rem 0 0", [desktop]: 0 },
    bottom: { default: 0, [desktop]: null },
    boxShadow: { default: "0 -2px 16px rgba(16, 24, 40, 0.16)", [desktop]: "none" },
    display: "flex",
    flexDirection: "column",
    flexGrow: 1,
    left: { default: 0, [desktop]: null },
    maxHeight: { default: "var(--sheet-max)", [desktop]: "none" },
    minHeight: 0,
    position: { default: "fixed", [desktop]: "static" },
    right: { default: 0, [desktop]: null },
    transition: {
      default: "max-height 220ms cubic-bezier(0.2, 0.8, 0.2, 1)",
      [desktop]: "none",
      "@media (prefers-reduced-motion: reduce)": "none",
    },
    zIndex: 15,
  },
  sheetDragging: { transition: "none" },
  sheetHiddenOnPhone: { display: { default: "none", [desktop]: "flex" } },
  grabberZone: {
    alignItems: "center",
    cursor: "grab",
    display: { default: "flex", [desktop]: "none" },
    flexShrink: 0,
    justifyContent: "center",
    minHeight: "1.5rem",
    touchAction: "none",
  },
  grabber: {
    backgroundColor: "#cdd4db",
    borderRadius: "999px",
    height: "0.25rem",
    width: "2.25rem",
  },
  sheetBody: {
    flexGrow: 1,
    minHeight: 0,
    overflowY: "auto",
    overscrollBehavior: "contain",
    padding: { default: "0 1rem calc(1rem + env(safe-area-inset-bottom))", [desktop]: "1rem" },
  },
  intro: { color: muted, display: "grid", fontSize: "0.875rem", gap: "0.75rem", lineHeight: 1.5 },
  introLead: { color: ink, margin: 0 },
  introList: {
    display: { default: "none", [desktop]: "grid" },
    gap: "0.25rem",
    margin: 0,
    paddingLeft: "1.1rem",
  },
  introCoverage: { fontSize: "0.8125rem", margin: 0 },
  pickBanner: {
    alignItems: "center",
    backgroundColor: ink,
    borderRadius: "999px",
    boxShadow: panelShadow,
    color: "#fff",
    display: "flex",
    fontSize: "0.875rem",
    gap: "0.5rem",
    left: {
      default: "50%",
      [desktop]: `calc(${sidePanelWidth}px + (100vw - ${sidePanelWidth}px) / 2)`,
    },
    maxWidth: "calc(100vw - 1rem)",
    padding: "0.4rem 0.4rem 0.4rem 0.9rem",
    position: "fixed",
    top: "0.75rem",
    transform: "translateX(-50%)",
    zIndex: 25,
  },
  pickText: { whiteSpace: "nowrap" },
  pickCancel: {
    backgroundColor: "rgba(255, 255, 255, 0.16)",
    borderRadius: "999px",
    borderWidth: 0,
    color: "#fff",
    cursor: "pointer",
    font: "inherit",
    fontWeight: 600,
    minHeight: "2rem",
    padding: "0 0.8rem",
  },
  contextMenu: {
    backgroundColor: "#fff",
    borderRadius: "0.75rem",
    boxShadow: panelShadow,
    display: "grid",
    minWidth: "12rem",
    padding: "0.3rem",
    position: "fixed",
    transform: "translate(-50%, 0.5rem)",
    zIndex: 26,
  },
  contextTitle: { color: muted, fontSize: "0.75rem", margin: 0, padding: "0.35rem 0.6rem" },
  contextItem: {
    alignItems: "center",
    backgroundColor: "transparent",
    borderRadius: "0.5rem",
    borderWidth: 0,
    color: ink,
    cursor: "pointer",
    display: "flex",
    font: "inherit",
    fontSize: "0.9375rem",
    gap: "0.6rem",
    minHeight: "2.5rem",
    padding: "0 0.6rem",
    textAlign: "left",
    ":hover": { backgroundColor: "#f0f3f6" },
  },
  notice: {
    backgroundColor: ink,
    borderRadius: "0.625rem",
    bottom: { default: "calc(var(--notice-offset, 0px) + 1rem)", [desktop]: "1.5rem" },
    color: "#fff",
    fontSize: "0.875rem",
    left: {
      default: "50%",
      [desktop]: `calc(${sidePanelWidth}px + (100vw - ${sidePanelWidth}px) / 2)`,
    },
    maxWidth: "min(26rem, calc(100vw - 2rem))",
    padding: "0.7rem 1rem",
    position: "fixed",
    transform: "translateX(-50%)",
    zIndex: 40,
  },
});
