import "maplibre-gl/dist/maplibre-gl.css";

import { createEffect, on, onCleanup, onMount } from "solid-js";
import {
  AttributionControl,
  Map,
  NavigationControl,
  type GeoJSONSource,
  type GeoJSONSourceSpecification,
  type MapGeoJSONFeature,
} from "maplibre-gl";
import * as stylex from "@stylexjs/stylex";

import type { Coordinate } from "../../runtime/route-helper-contracts.js";
import type {
  MapContextRequest,
  MapPadding,
  MapPickRequest,
  RouteMapRoute,
} from "./route-map-types.js";

export interface RouteMapCanvasProps {
  readonly styleUrl: string;
  readonly routes: ReadonlyArray<RouteMapRoute>;
  /** Route drawn in color; may follow hover previews. */
  readonly highlightedRouteId?: string;
  /** Route the camera frames; changes only on deliberate selection. */
  readonly focusRouteId?: string;
  readonly origin?: Coordinate;
  readonly originIsDevice?: boolean;
  readonly destination?: Coordinate;
  readonly picking: boolean;
  readonly padding: MapPadding;
  readonly onRouteSelect: (routeId: string) => void;
  readonly onPick: (request: MapPickRequest) => void;
  readonly onContextMenu: (request: MapContextRequest) => void;
  readonly onInteract: () => void;
  readonly onReady: () => void;
  readonly onFailure: () => void;
}

const jakartaCenter: [number, number] = [106.827, -6.205];
const ink = "#16202a";
const destinationRed = "#d93025";
const deviceBlue = "#1a73e8";
const alternativeGray = "#9aa7b4";
const longPressMilliseconds = 550;

const emptyCollection = { type: "FeatureCollection" as const, features: [] };

const routeMapUrlFrom = (value: unknown): string | undefined => {
  if (typeof value !== "object" || value === null || !("routeMapUrl" in value)) return undefined;
  return typeof value.routeMapUrl === "string" ? value.routeMapUrl : undefined;
};

const loadNetworkOverview = async (): Promise<GeoJSONSourceSpecification["data"] | undefined> => {
  const response = await fetch("/artifacts/active.json", { cache: "no-store" });
  if (!response.ok) return undefined;
  const routeMapUrl = routeMapUrlFrom(await response.json());
  if (routeMapUrl === undefined) return undefined;
  const routeResponse = await fetch(new URL(routeMapUrl, response.url));
  if (!routeResponse.ok) return undefined;
  const routeMap: unknown = await routeResponse.json();
  if (
    typeof routeMap !== "object" ||
    routeMap === null ||
    !("type" in routeMap) ||
    routeMap.type !== "FeatureCollection"
  )
    return undefined;
  return routeMap as GeoJSONSourceSpecification["data"];
};

const line = (coordinates: ReadonlyArray<readonly [number, number]>, properties: object) => ({
  type: "Feature" as const,
  properties,
  geometry: {
    type: "LineString" as const,
    coordinates: coordinates.map(([longitude, latitude]) => [longitude, latitude]),
  },
});

const point = (coordinate: readonly [number, number], properties: object) => ({
  type: "Feature" as const,
  properties,
  geometry: { type: "Point" as const, coordinates: [coordinate[0], coordinate[1]] },
});

const prefersReducedMotion = () =>
  typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

const stopNameFrom = (feature: MapGeoJSONFeature | undefined): string | undefined => {
  const name: unknown = feature?.properties?.["name"];
  return typeof name === "string" && name.trim() !== "" ? name : undefined;
};

export default function RouteMapCanvas(props: RouteMapCanvasProps) {
  let container: HTMLDivElement | undefined;
  let map: Map | undefined;
  let ready = false;
  let readinessTimeout: ReturnType<typeof setTimeout> | undefined;
  let userMovedSinceFit = false;
  let lastFitPadding: MapPadding | undefined;

  const highlighted = () =>
    props.routes.find((route) => route.id === props.highlightedRouteId) ?? props.routes[0];

  const renderRoutes = () => {
    if (map === undefined || !ready) return;
    const selected = highlighted();
    map.getSource<GeoJSONSource>("guide-alternatives")?.setData({
      type: "FeatureCollection",
      features: props.routes
        .filter((route) => route.id !== selected?.id)
        .flatMap((route) =>
          route.segments.map((segment) => line(segment.coordinates, { routeId: route.id })),
        ),
    });
    map.getSource<GeoJSONSource>("guide-selected")?.setData({
      type: "FeatureCollection",
      features: (selected?.segments ?? []).map((segment) =>
        line(segment.coordinates, { color: segment.color }),
      ),
    });
    map.getSource<GeoJSONSource>("guide-walks")?.setData({
      type: "FeatureCollection",
      features: (selected?.walks ?? []).map((walk) => line(walk.coordinates, {})),
    });
    map.getSource<GeoJSONSource>("guide-stops")?.setData({
      type: "FeatureCollection",
      features: (selected?.stops ?? []).map((stop) =>
        point(stop.coordinate, { name: stop.name, role: stop.role }),
      ),
    });
    const showNetwork = props.routes.length === 0;
    for (const layer of ["network-routes", "network-stops", "network-stop-labels"])
      if (map.getLayer(layer) !== undefined)
        map.setLayoutProperty(layer, "visibility", showNetwork ? "visible" : "none");
  };

  const renderEndpoints = () => {
    if (map === undefined || !ready) return;
    const features = [
      ...(props.origin === undefined
        ? []
        : [
            point([props.origin.longitude, props.origin.latitude], {
              kind: props.originIsDevice ? "device" : "origin",
            }),
          ]),
      ...(props.destination === undefined
        ? []
        : [
            point([props.destination.longitude, props.destination.latitude], {
              kind: "destination",
            }),
          ]),
    ];
    map.getSource<GeoJSONSource>("endpoints")?.setData({ type: "FeatureCollection", features });
  };

  const frame = () => {
    if (map === undefined || !ready) return;
    const route = props.routes.find((entry) => entry.id === props.focusRouteId);
    const coordinates: Array<readonly [number, number]> = [
      ...(route?.segments.flatMap((segment) => segment.coordinates) ?? []),
      ...(route?.walks.flatMap((walk) => walk.coordinates) ?? []),
      ...[props.origin, props.destination].flatMap((coordinate) =>
        coordinate === undefined ? [] : [[coordinate.longitude, coordinate.latitude] as const],
      ),
    ];
    const duration = prefersReducedMotion() ? 0 : 600;
    userMovedSinceFit = false;
    lastFitPadding = props.padding;
    if (coordinates.length === 0) return;
    if (coordinates.length === 1) {
      // `offset`, not `padding`: easeTo padding persists on the camera and would be added to
      // every later fitBounds padding.
      const { top, right, bottom, left } = props.padding;
      map.easeTo({
        center: [coordinates[0]![0], coordinates[0]![1]],
        zoom: Math.max(map.getZoom(), 13),
        offset: [(left - right) / 2, (top - bottom) / 2],
        duration,
      });
      return;
    }
    const longitudes = coordinates.map(([longitude]) => longitude);
    const latitudes = coordinates.map(([, latitude]) => latitude);
    try {
      map.fitBounds(
        [
          [Math.min(...longitudes), Math.min(...latitudes)],
          [Math.max(...longitudes), Math.max(...latitudes)],
        ],
        { padding: props.padding, maxZoom: 15, duration, linear: true },
      );
    } catch {
      // A panel taller than the viewport leaves no room to frame; keep the current camera.
    }
  };

  onMount(() => {
    if (container === undefined) return;
    try {
      map = new Map({
        container,
        style: props.styleUrl,
        center: jakartaCenter,
        zoom: 11.6,
        minZoom: 9.5,
        maxZoom: 18,
        maxBounds: [
          [106.4, -6.6],
          [107.25, -5.9],
        ],
        renderWorldCopies: false,
        pitch: 0,
        maxPitch: 0,
        pitchWithRotate: false,
        dragRotate: false,
        touchPitch: false,
        canvasContextAttributes: { antialias: false },
        pixelRatio: Math.min(window.devicePixelRatio, 2),
        attributionControl: false,
      });
      map.touchZoomRotate.disableRotation();
      map.addControl(new AttributionControl({ compact: true }), "bottom-right");
      map.addControl(new NavigationControl({ showCompass: false }), "bottom-right");
    } catch {
      props.onFailure();
      return;
    }
    const current = map;
    readinessTimeout = setTimeout(() => {
      if (!ready) props.onFailure();
    }, 15_000);

    current.once("style.load", () => {
      current.addSource("network", { type: "geojson", data: emptyCollection });
      current.addLayer({
        id: "network-routes",
        type: "line",
        source: "network",
        filter: ["!=", ["get", "kind"], "stop"],
        paint: {
          "line-color": ["coalesce", ["get", "color"], "#31556f"],
          "line-opacity": ["interpolate", ["linear"], ["zoom"], 10, 0.22, 14, 0.4],
          "line-width": ["interpolate", ["linear"], ["zoom"], 10, 0.6, 14, 2],
        },
      });
      current.addLayer({
        id: "network-stops",
        type: "circle",
        source: "network",
        minzoom: 14,
        filter: ["==", ["get", "kind"], "stop"],
        paint: {
          "circle-color": "#ffffff",
          "circle-radius": ["interpolate", ["linear"], ["zoom"], 14, 3, 17, 5.5],
          "circle-stroke-color": "#50606f",
          "circle-stroke-width": 1.4,
        },
      });
      current.addLayer({
        id: "network-stop-labels",
        type: "symbol",
        source: "network",
        minzoom: 15.2,
        filter: ["==", ["get", "kind"], "stop"],
        layout: {
          "text-field": ["get", "name"],
          "text-font": ["Noto Sans Regular"],
          "text-size": 11,
          "text-offset": [0, 1.1],
          "text-anchor": "top",
          "text-optional": true,
        },
        paint: { "text-color": "#3d4a57", "text-halo-color": "#ffffff", "text-halo-width": 1.4 },
      });

      current.addSource("guide-alternatives", { type: "geojson", data: emptyCollection });
      current.addLayer({
        id: "guide-alternatives-casing",
        type: "line",
        source: "guide-alternatives",
        layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": "#ffffff", "line-width": 8 },
      });
      current.addLayer({
        id: "guide-alternatives",
        type: "line",
        source: "guide-alternatives",
        layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": alternativeGray, "line-width": 5 },
      });

      current.addSource("guide-walks", { type: "geojson", data: emptyCollection });
      current.addLayer({
        id: "guide-walks",
        type: "line",
        source: "guide-walks",
        layout: { "line-cap": "round" },
        paint: { "line-color": "#5b6773", "line-dasharray": [0.1, 1.8], "line-width": 4.5 },
      });

      current.addSource("guide-selected", { type: "geojson", data: emptyCollection });
      current.addLayer({
        id: "guide-selected-casing",
        type: "line",
        source: "guide-selected",
        layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": "#ffffff", "line-width": 10 },
      });
      current.addLayer({
        id: "guide-selected",
        type: "line",
        source: "guide-selected",
        layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": ["coalesce", ["get", "color"], "#1a5fb4"], "line-width": 6.5 },
      });

      current.addSource("guide-stops", { type: "geojson", data: emptyCollection });
      current.addLayer({
        id: "guide-stops",
        type: "circle",
        source: "guide-stops",
        paint: {
          "circle-color": "#ffffff",
          "circle-radius": ["match", ["get", "role"], "transfer", 6.5, 5.5],
          "circle-stroke-color": ink,
          "circle-stroke-width": 2.5,
        },
      });
      current.addLayer({
        id: "guide-stop-labels",
        type: "symbol",
        source: "guide-stops",
        layout: {
          "text-field": ["get", "name"],
          "text-font": ["Noto Sans Regular"],
          "text-size": 12.5,
          "text-variable-anchor": ["left", "right", "top", "bottom"],
          "text-radial-offset": 0.9,
          "text-justify": "auto",
          "text-max-width": 9,
        },
        paint: { "text-color": ink, "text-halo-color": "#ffffff", "text-halo-width": 1.8 },
      });

      current.addSource("endpoints", { type: "geojson", data: emptyCollection });
      current.addLayer({
        id: "endpoint-device-halo",
        type: "circle",
        source: "endpoints",
        filter: ["==", ["get", "kind"], "device"],
        paint: { "circle-color": deviceBlue, "circle-opacity": 0.18, "circle-radius": 18 },
      });
      current.addLayer({
        id: "endpoints",
        type: "circle",
        source: "endpoints",
        paint: {
          "circle-color": [
            "match",
            ["get", "kind"],
            "destination",
            destinationRed,
            "device",
            deviceBlue,
            "#ffffff",
          ],
          "circle-radius": ["match", ["get", "kind"], "destination", 9, 7.5],
          "circle-stroke-color": ["match", ["get", "kind"], "origin", ink, "#ffffff"],
          "circle-stroke-width": ["match", ["get", "kind"], "origin", 4, 3],
        },
      });

      current.on("click", "guide-alternatives", (event) => {
        const routeId: unknown = event.features?.[0]?.properties?.["routeId"];
        if (!props.picking && typeof routeId === "string") props.onRouteSelect(routeId);
      });
      current.on("mouseenter", "guide-alternatives", () => {
        current.getCanvas().style.cursor = "pointer";
      });
      current.on("mouseleave", "guide-alternatives", () => {
        current.getCanvas().style.cursor = props.picking ? "crosshair" : "";
      });

      void loadNetworkOverview()
        .then((overview) => {
          if (overview !== undefined)
            current.getSource<GeoJSONSource>("network")?.setData(overview);
        })
        .catch(() => undefined);

      ready = true;
      clearTimeout(readinessTimeout);
      renderRoutes();
      renderEndpoints();
      frame();
      props.onReady();
    });

    const pickAt = (x: number, y: number) => {
      const lngLat = current.unproject([x, y]);
      const stop = ready
        ? current.queryRenderedFeatures(
            [
              [x - 8, y - 8],
              [x + 8, y + 8],
            ],
            { layers: ["network-stops"] },
          )[0]
        : undefined;
      const stopName = stopNameFrom(stop);
      return {
        coordinate: { latitude: lngLat.lat, longitude: lngLat.lng },
        ...(stopName === undefined ? {} : { nearbyStopName: stopName }),
      };
    };

    // A long-press ends with a synthetic tap that would immediately dismiss its menu.
    let suppressClickUntil = 0;
    current.on("click", (event) => {
      if (performance.now() < suppressClickUntil) return;
      if (props.picking) props.onPick(pickAt(event.point.x, event.point.y));
      else props.onInteract();
    });
    current.on("contextmenu", (event) => {
      event.preventDefault();
      props.onContextMenu({
        ...pickAt(event.point.x, event.point.y),
        x: event.point.x,
        y: event.point.y,
      });
    });
    current.on("movestart", (event) => {
      if (event.originalEvent === undefined) return;
      userMovedSinceFit = true;
      props.onInteract();
    });

    let pressTimer: ReturnType<typeof setTimeout> | undefined;
    let pressStart: { readonly x: number; readonly y: number } | undefined;
    const cancelPress = () => {
      clearTimeout(pressTimer);
      pressTimer = undefined;
      pressStart = undefined;
    };
    const canvasContainer = current.getCanvasContainer();
    canvasContainer.addEventListener(
      "touchstart",
      (event) => {
        cancelPress();
        const touch = event.touches[0];
        if (event.touches.length !== 1 || touch === undefined) return;
        const bounds = canvasContainer.getBoundingClientRect();
        pressStart = { x: touch.clientX - bounds.left, y: touch.clientY - bounds.top };
        pressTimer = setTimeout(() => {
          if (pressStart === undefined) return;
          suppressClickUntil = performance.now() + 700;
          props.onContextMenu({ ...pickAt(pressStart.x, pressStart.y), ...pressStart });
          cancelPress();
        }, longPressMilliseconds);
      },
      { passive: true },
    );
    canvasContainer.addEventListener(
      "touchmove",
      (event) => {
        const touch = event.touches[0];
        if (pressStart === undefined || touch === undefined) return;
        const bounds = canvasContainer.getBoundingClientRect();
        if (
          Math.hypot(
            touch.clientX - bounds.left - pressStart.x,
            touch.clientY - bounds.top - pressStart.y,
          ) > 10
        )
          cancelPress();
      },
      { passive: true },
    );
    canvasContainer.addEventListener("touchend", cancelPress, { passive: true });
    canvasContainer.addEventListener("touchcancel", cancelPress, { passive: true });
    onCleanup(cancelPress);
  });

  createEffect(
    on(
      () => [props.routes, props.highlightedRouteId] as const,
      () => renderRoutes(),
    ),
  );

  createEffect(
    on(
      () => [props.origin, props.destination, props.originIsDevice] as const,
      () => renderEndpoints(),
    ),
  );

  createEffect(
    on(
      () =>
        [
          props.focusRouteId,
          props.origin?.latitude,
          props.origin?.longitude,
          props.destination?.latitude,
          props.destination?.longitude,
        ] as const,
      () => frame(),
      { defer: true },
    ),
  );

  createEffect(
    on(
      () => props.padding,
      (padding) => {
        const previous = lastFitPadding;
        if (userMovedSinceFit || previous === undefined) return;
        const shift = Math.max(
          Math.abs(padding.top - previous.top),
          Math.abs(padding.bottom - previous.bottom),
          Math.abs(padding.left - previous.left),
        );
        if (shift > 48) frame();
      },
      { defer: true },
    ),
  );

  createEffect(() => {
    const canvas = map?.getCanvas();
    if (canvas !== undefined) canvas.style.cursor = props.picking ? "crosshair" : "";
  });

  onCleanup(() => {
    clearTimeout(readinessTimeout);
    map?.remove();
  });

  return (
    <div
      ref={(element) => (container = element)}
      aria-label="Peta rute Jakarta"
      {...stylex.props(styles.canvas)}
    />
  );
}

const styles = stylex.create({
  canvas: { height: "100%", inset: 0, position: "absolute", width: "100%" },
});
