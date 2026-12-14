import "leaflet/dist/leaflet.css";
import "./map-labels.css";
import * as L from "leaflet";
import { createEffect, createSignal, onCleanup, onMount, Show } from "solid-js";
import Crosshair from "lucide-solid/icons/crosshair";
import Layers from "lucide-solid/icons/layers";
import Maximize from "lucide-solid/icons/maximize-2";
import Minimize from "lucide-solid/icons/minimize-2";
import Minus from "lucide-solid/icons/minus";
import Plus from "lucide-solid/icons/plus";
import Route from "lucide-solid/icons/route";
import X from "lucide-solid/icons/x";

import { layoutLabels, type MapLabel, type MapStop } from "./TripMap-labels.js";
import { wheelZoom } from "./TripMap-zoom.js";
import { Streets } from "./basemap.js";
import { extendsWest, mapExtent } from "./local-map.js";
import {
  meters,
  type Itinerary,
  type Point,
  type Line,
  type Station,
  type StopSuggestion,
} from "./model.js";
import type { PlannerPlace } from "./places.js";
import { badge, routeColor, type Translate } from "./display.js";
import { loadShape, prefetchShapes } from "./shapes.js";

interface Props {
  origin?: PlannerPlace;
  destination?: PlannerPlace;
  journey?: Itinerary;
  comparison: readonly Itinerary[];
  nearby?: readonly StopSuggestion[];
  onNearby: (choice: StopSuggestion) => void;
  planning: boolean;
  stops: readonly Station[];
  picking: boolean;
  full: boolean;
  t: Translate;
  onFull: () => void;
  onPoint: (point: Point) => void;
  onLocate: () => void;
}

const position = (p: Point): L.LatLngTuple => [p.lat, p.lon];
const label = (where: Point, name: string, className: string, layer: L.LayerGroup, offset = 0) => {
  const content = document.createElement("div");
  content.className = className;
  content.textContent = name;
  L.marker(position(where), {
    keyboard: false,
    interactive: false,
    zIndexOffset: offset,
    icon: L.divIcon({ className: "map-label", html: content, iconSize: [0, 0] }),
  }).addTo(layer);
  return content;
};
const stationName = (name: string) => name.replace(/^Stasiun\s+/i, "").toLowerCase();
const stopName = (stop: Station, ride: Line) => {
  const row = document.createElement("div");
  row.className = "stop-label";
  const code = document.createElement("b");
  code.textContent = badge(ride);
  code.style.background = routeColor(ride);
  row.appendChild(code);
  row.appendChild(document.createTextNode(stop.name));
  return row;
};

export default function TripMap(props: Props) {
  let host!: HTMLDivElement;
  let map: L.Map;
  let topTools!: HTMLDivElement;
  let mapTools!: HTMLDivElement;
  const [ready, setReady] = createSignal(false);
  const [transit, setTransit] = createSignal(false);
  const [error, setError] = createSignal(false);
  const missing = new Set<HTMLElement>();
  let streets: Streets | undefined;
  let extent = L.latLngBounds(mapExtent(false));
  const showStreets = () => {
    const layer = new Streets();
    // Clip the grid as well as the camera. Even a partially visible tile is
    // requested by Leaflet when zooming out or moving along the boundary.
    layer.options.bounds = extent;
    layer
      .on("tileerror", ({ tile }) => {
        missing.add(tile);
        setError(true);
      })
      .on("tileunload", ({ tile }) => {
        if (missing.delete(tile)) setError(missing.size > 0);
      })
      .addTo(map);
    streets = layer;
  };
  const retryMap = () => {
    if (!missing.size) return;
    // Recreate the layer so Leaflet reselects the integer native tile zoom.
    streets?.remove();
    showStreets();
  };
  const [sizeVersion, setSizeVersion] = createSignal(0);
  const [notice, setNotice] = createSignal<Point>();
  const overlay = L.layerGroup(),
    context = L.layerGroup(),
    network = L.layerGroup();
  let selectedFrame: L.LatLngBounds | undefined;
  let lastSize: L.Point | undefined;
  let lastFrame: L.LatLngBounds | undefined;
  const fit = (frame: L.LatLngBounds | undefined, force = false) => {
    if (!frame?.isValid()) return;
    const { x, y } = map.getSize();
    // The user may have panned or zoomed to compare a particular transfer.
    // Leave that view alone until the trip changes or they press Fit trip.
    if (!force && lastFrame && frame.equals(lastFrame) && lastSize?.x === x && lastSize.y === y)
      return;
    // Resize and unusually long journeys can require a wider view. Compute
    // the zoom floor after fitting so every stop still fits on narrow phones.
    map.setMinZoom(9);
    const phone = window.innerWidth < 760 || window.innerHeight <= 500;
    map.fitBounds(frame, {
      paddingTopLeft: [Math.min(x * 0.21, 155), Math.min(y * (phone ? 0.18 : 0.25), 104)],
      paddingBottomRight: [Math.min(x * 0.22, 165), Math.min(y * (phone ? 0.16 : 0.21), 94)],
      maxZoom: 16,
      animate: false,
    });
    map.setMinZoom(Math.min(map.getZoom(), map.getBoundsZoom(extent, true)));
    lastFrame = frame;
    lastSize = map.getSize();
  };

  onMount(() => {
    map = L.map(host, {
      trackResize: false, // ResizeObserver also catches panel and fullscreen changes.
      zoomControl: false,
      attributionControl: false,
      minZoom: 9,
      maxZoom: 18,
      zoomSnap: 0.1,
      zoomDelta: 1,
      maxBounds: extent,
      maxBoundsViscosity: 1,
    }).setView([-6.217, 106.813], 13.5);
    map.setMinZoom(map.getBoundsZoom(extent, true));
    const stopWheel = wheelZoom(map);
    // A single small image fills newly visible ground during a zoom-out,
    // while the detailed tiles for the final view are still in flight.
    L.imageOverlay("/artifacts/planner/map/overview.webp", extent, {
      pane: "tilePane",
      className: "map-overview",
      zIndex: 0,
    }).addTo(map);
    const attribution = L.control.attribution({ prefix: false }).addTo(map);
    attribution.addAttribution(
      '<a href="https://openfreemap.org/">OpenFreeMap</a> · <a href="https://openmaptiles.org/">© OpenMapTiles</a> · <a href="https://www.openstreetmap.org/copyright">© OpenStreetMap contributors</a>',
    );
    L.control.scale({ imperial: false, maxWidth: 88 }).addTo(map);
    window.addEventListener("online", retryMap);
    network.addTo(map);
    overlay.addTo(map);
    context.addTo(map);
    const selectPoint = (event: L.LeafletMouseEvent) => {
      const point = { lat: event.latlng.lat, lon: event.latlng.lng };
      if (props.picking) props.onPoint(point);
      else setNotice(point);
    };
    map.on("click", selectPoint).on("contextmenu", selectPoint);
    map.on("movestart", () => setNotice(undefined));
    const resize = new ResizeObserver(() => {
      const size = map.getSize();
      if (size.x === host.clientWidth && size.y === host.clientHeight) return;
      map.invalidateSize({ animate: false });
      if (!selectedFrame?.isValid()) map.setMinZoom(map.getBoundsZoom(extent, true));
      setSizeVersion((n) => n + 1);
    });
    resize.observe(host);
    setReady(true);
    onCleanup(() => {
      window.removeEventListener("online", retryMap);
      resize.disconnect();
      stopWheel();
      map.remove();
    });
  });

  createEffect(() => {
    const controller = new AbortController();
    void prefetchShapes(
      props.comparison.flatMap((trip) => trip.rides),
      globalThis.fetch,
      controller.signal,
    );
    onCleanup(() => controller.abort());
  });

  createEffect(() => {
    if (!ready()) return;
    const stops = props.stops;
    const visible = transit();
    const drawStops = () => {
      network.clearLayers();
      if (!visible) return;
      const bounds = map.getBounds();
      const showBus = map.getZoom() >= 15;
      for (const s of stops) {
        const train = /^(mrt|lrt|krl|airport|skytrain):/.test(s.id);
        if ((!train && !showBus) || !bounds.contains(position(s))) continue;
        const name = document.createElement("span");
        name.textContent = s.name;
        L.circleMarker(position(s), {
          radius: train ? 5 : 3.5,
          fillOpacity: 1,
          color: train ? "#32456b" : "#5f779d",
          weight: 2,
          fillColor: "#fff",
        })
          .bindTooltip(name)
          .on("click", () => props.onPoint(s))
          .addTo(network);
      }
    };
    drawStops();
    map.on("moveend", drawStops);
    onCleanup(() => {
      map.off("moveend", drawStops);
    });
  });

  createEffect(() => {
    if (!ready()) return;
    sizeVersion();
    const { origin, destination, journey } = props;
    const controller = new AbortController();
    onCleanup(() => controller.abort());
    overlay.clearLayers();
    setNotice(undefined);
    const points = [origin, destination].flatMap((p) => (p ? [position(p)] : []));
    selectedFrame = L.latLngBounds(points);
    for (const ride of journey?.rides ?? [])
      for (const stop of ride.stops) selectedFrame.extend(position(stop));
    const alternatives = journey ? [] : (props.nearby ?? []);
    for (const choice of alternatives)
      for (const item of [choice.origin, choice.destination])
        if (item) selectedFrame.extend(position(item.place));
    // One camera for the first page. A later result can extend the frame
    // if it takes a detour beyond the original choices.
    const comparisonFrame = L.latLngBounds(points);
    for (const option of props.comparison)
      for (const ride of option.rides)
        for (const stop of ride.stops) comparisonFrame.extend(position(stop));
    if (selectedFrame.isValid()) comparisonFrame.extend(selectedFrame);
    // Don't request the default Jakarta view, the endpoint-only view and then
    // the actual routes in quick succession while the planner is running.
    if (!props.planning) {
      const westernRail =
        [origin, destination].some((p) => p && extendsWest(p)) ||
        journey?.rides.some((ride) => ride.stops.some(extendsWest)) ||
        alternatives.some((choice) =>
          [choice.origin, choice.destination].some((s) => s && extendsWest(s.place)),
        );
      const bounds = L.latLngBounds(mapExtent(!!westernRail));
      if (!extent.equals(bounds)) {
        extent = bounds;
        if (streets) streets.options.bounds = extent;
        map.setMaxBounds(extent);
      }
      fit(comparisonFrame);
      if (!streets) showStreets();
    }
    const walk = (a: Point, b: Point) => {
      L.polyline([position(a), position(b)], {
        interactive: false,
        color: "#fff",
        weight: 6,
      }).addTo(overlay);
      L.polyline([position(a), position(b)], {
        interactive: false,
        color: "#364966",
        weight: 4,
        dashArray: "1 8",
        lineCap: "round",
      }).addTo(overlay);
    };
    let previous: Point | undefined = origin;
    const labels: MapLabel[] = [];
    const stops: MapStop[] = [];
    const compact = map.getSize().y <= 420 || (window.innerWidth < 760 && !props.full);
    const rides = journey?.rides ?? [];
    const callout = (place: PlannerPlace | Station, parent: HTMLElement, text?: string) => {
      const box = document.createElement("div");
      box.className = "map-callout";
      if (text) {
        const title = document.createElement("span");
        title.textContent = text;
        box.appendChild(title);
      }
      parent.appendChild(box);
      const item: MapLabel = { point: place, element: box, kind: text ? "endpoint" : "stop" };
      labels.push(item);
      return item;
    };
    const pin = (place: PlannerPlace, terminal: boolean) => {
      const marker = label(place, "", terminal ? "marker finish" : "marker start", overlay, 2000);
      const item = callout(place, marker, place.name);
      item.terminal = terminal;
      return item;
    };
    const start = origin && pin(origin, false);
    const finish = destination && pin(destination, true);
    const addStop = (stop: Station, ride: Line, near?: MapLabel) => {
      if (
        near &&
        meters(near.point, stop) < 100 &&
        stationName(near.point.name) === stationName(stop.name)
      )
        return;
      const item = callout(stop, label(stop, "", "stop-anchor", overlay, 1500));
      const row = stopName(stop, ride);
      item.element.appendChild(row);
      if (near) item.merge = { near, row };
      return item;
    };
    for (const choice of alternatives) {
      for (const item of [choice.origin, choice.destination]) {
        if (!item) continue;
        const { place, line } = item;
        const marker = L.circleMarker(position(place), {
          radius: 6,
          color: routeColor(line),
          weight: 3,
          fillColor: "#fff",
          fillOpacity: 1,
          bubblingMouseEvents: props.picking,
        }).addTo(overlay);
        stops.push({ point: place, end: true, circle: marker });
        const box = callout(place, label(place, "", "stop-anchor", overlay, 1500)).element;
        const row = stopName(place, line);
        if (props.picking || (choice.origin && choice.destination)) box.appendChild(row);
        else {
          const use = () => props.onNearby(choice);
          marker.on("click", use);
          const button = document.createElement("button");
          button.type = "button";
          button.className = "map-suggestion";
          button.setAttribute(
            "aria-label",
            (choice.origin === item
              ? props.t("Start at ", "Mulai dari ")
              : props.t("End at ", "Akhiri di ")) + place.name,
          );
          button.appendChild(row);
          box.appendChild(button);
          L.DomEvent.disableClickPropagation(button);
          button.onclick = use;
        }
      }
    }
    for (const [rideIndex, ride] of rides.entries()) {
      const color = routeColor(ride);
      const first = ride.stops[0],
        last = ride.stops.at(-1);
      if (!first || !last) continue;
      if (!rideIndex) addStop(first, ride, start);
      else {
        const arriving = rides[rideIndex - 1]!;
        const alight = arriving.stops.at(-1);
        // A walk across the interchange can have different stop names at
        // either end. Label both, grouping them when the pins are close.
        const transfer = addStop(first, ride);
        if (alight) addStop(alight, arriving, transfer);
      }
      if (rideIndex === rides.length - 1) addStop(last, ride, finish);
      if (previous && ride.walkBefore > 0) walk(previous, first);
      previous = last;
      const lines = [
        [compact ? 8 : 12, "#fff"],
        [compact ? 4.5 : 7, color],
      ] as const;
      const strokes = lines.map(([weight, stroke]) =>
        L.polyline(ride.stops.map(position), {
          color: stroke,
          weight,
          lineJoin: "round",
          lineCap: "round",
          interactive: false,
        }).addTo(overlay),
      );
      void loadShape(ride, controller.signal)
        .then((shape) => {
          if (!controller.signal.aborted && shape.length > 1)
            for (const line of strokes) line.setLatLngs(shape.map(position));
        })
        .catch(() => undefined);
      ride.stops.forEach((stop, i) => {
        const end = i === 0 || i === ride.stops.length - 1;
        const circle = L.circleMarker(position(stop), {
          bubblingMouseEvents: props.picking,
          radius: end ? (compact ? 5 : 6) : compact ? 3 : 4.5,
          color,
          fillColor: "#fff",
          fillOpacity: 1,
          weight: end ? 3 : compact ? 2 : 2.5,
        });
        const tooltip = document.createElement("span");
        tooltip.textContent = stop.name;
        circle.bindTooltip(tooltip).addTo(overlay);
        stops.push({ point: stop, end, circle });
        if (!end && !compact) {
          const text = stop.name.replace(
            / (Mastercard|Astra|Headquarters|BNI|Mandiri|Bank Jakarta)$/i,
            "",
          );
          labels.push({
            point: stop,
            element: label(stop, text, "station-name", overlay),
            kind: "name",
          });
        }
      });
      const mid = ride.stops[Math.floor((ride.stops.length - 1) / 2)];
      if (mid && !compact && ride.stops.length > 3) {
        const marker = label(mid, badge(ride), "line-tag", overlay, 1000);
        marker.style.backgroundColor = color;
        labels.push({ point: mid, element: marker, kind: "line" });
      }
    }
    if (previous && destination && journey && journey.walkAfter > 0) walk(previous, destination);
    const positionLabels = () => layoutLabels(map, labels, stops, [topTools, mapTools]);
    positionLabels();
    if (document.fonts.status === "loading") {
      void document.fonts.ready.then(() => {
        if (!controller.signal.aborted) positionLabels();
      });
    }
    map.on("moveend", positionLabels);
    onCleanup(() => map.off("moveend", positionLabels));
  });

  createEffect(() => {
    const point = notice();
    context.clearLayers();
    if (point)
      L.circleMarker(position(point), {
        radius: 7,
        weight: 3,
        color: "#fff",
        fillColor: "#172333",
        fillOpacity: 1,
      }).addTo(context);
  });
  return (
    <div class="map-area" classList={{ picking: props.picking }}>
      <div
        class="leaflet-host"
        ref={(el) => {
          host = el;
        }}
        aria-label={props.t("Trip map", "Peta perjalanan")}
      />
      <div
        class="top-tools"
        ref={(el) => {
          topTools = el;
        }}
      >
        <button
          type="button"
          class="map-btn map-layers"
          aria-pressed={transit()}
          onClick={() => setTransit(!transit())}
        >
          <Layers size={17} />
          {props.t("Transit stops", "Halte & stasiun")}
        </button>
        <button
          type="button"
          class="map-btn mobile-expand"
          aria-label={
            props.full
              ? props.t("Exit fullscreen", "Keluar dari layar penuh")
              : props.t("Fullscreen map", "Peta layar penuh")
          }
          aria-pressed={props.full}
          onClick={props.onFull}
        >
          <Show when={props.full} fallback={<Maximize size={18} />}>
            <Minimize size={18} />
          </Show>
        </button>
      </div>
      <div
        class="map-tools"
        ref={(el) => {
          mapTools = el;
        }}
      >
        <button
          class="map-btn"
          type="button"
          title={props.t("Fit trip", "Lihat seluruh rute")}
          onClick={() => fit(selectedFrame, true)}
        >
          <Route size={20} />
        </button>
        <button
          class="map-btn"
          type="button"
          title={props.t("Use my location as origin", "Pakai lokasi saya untuk asal")}
          onClick={props.onLocate}
        >
          <Crosshair size={20} />
        </button>
        <div class="zoom-tools">
          <button type="button" title={props.t("Zoom in", "Perbesar")} onClick={() => map.zoomIn()}>
            <Plus size={21} />
          </button>
          <button
            type="button"
            title={props.t("Zoom out", "Perkecil")}
            onClick={() => map.zoomOut()}
          >
            <Minus size={21} />
          </button>
        </div>
      </div>
      <Show when={notice()} keyed>
        {(point) => (
          <div class="map-notice">
            <button
              type="button"
              onClick={() => {
                props.onPoint(point);
                setNotice(undefined);
              }}
            >
              {props.t("Use this point", "Pilih titik ini")}
            </button>
            <button
              type="button"
              aria-label={props.t("Cancel", "Batal")}
              onClick={() => setNotice(undefined)}
            >
              <X size={17} />
            </button>
          </div>
        )}
      </Show>
      <Show when={error() && !notice()}>
        <button type="button" class="map-btn tile-error" onClick={retryMap}>
          {props.t("Map incomplete · Retry", "Peta belum lengkap · Coba lagi")}
        </button>
      </Show>
    </div>
  );
}
