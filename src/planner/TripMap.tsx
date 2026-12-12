import "leaflet/dist/leaflet.css";
import "./map-labels.css";
import * as L from "leaflet";
import { createEffect, createSignal, onCleanup, onMount, Show } from "solid-js";
import Crosshair from "lucide-solid/icons/crosshair";
import Layers from "lucide-solid/icons/layers";
import Maximize from "lucide-solid/icons/maximize";
import Minimize from "lucide-solid/icons/minimize";
import Minus from "lucide-solid/icons/minus";
import Plus from "lucide-solid/icons/plus";
import Scan from "lucide-solid/icons/scan";
import X from "lucide-solid/icons/x";

import { Streets } from "./basemap.js";
import type { Itinerary, Point, Station } from "./model.js";
import type { PlannerPlace } from "./places.js";
import { badge, routeColor, type Translate } from "./display.js";
import { loadShape, prefetchShapes } from "./shapes.js";

interface Props {
  origin?: PlannerPlace;
  destination?: PlannerPlace;
  journey?: Itinerary;
  comparison: readonly Itinerary[];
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
const endpoint = (place: PlannerPlace, terminal: boolean, layer: L.LayerGroup) => {
  const content = label(place, "", terminal ? "marker finish" : "marker start", layer, 2000);
  const title = document.createElement("span");
  title.textContent = place.name
    .replace(/^Soekarno-Hatta Terminal /, "Terminal ")
    .replace(/^Stasiun Bandara Soekarno-Hatta$/, "Stasiun Bandara")
    .replace(/^Jakarta International Stadium$/, "JIS");
  title.title = place.name;
  content.appendChild(title);
  return content;
};

export default function TripMap(props: Props) {
  let host!: HTMLDivElement;
  let map: L.Map;
  const [ready, setReady] = createSignal(false);
  const [transit, setTransit] = createSignal(false);
  const [error, setError] = createSignal(false);
  const missing = new Map<HTMLElement, Streets>();
  const retryMap = () => {
    // GridLayer.redraw() uses fractional zoom as a tile URL and can activate
    // a hidden layer. Remount only the failed layers to reuse normal zoom selection.
    for (const layer of new Set(missing.values())) layer.remove().addTo(map);
  };
  const [sizeVersion, setSizeVersion] = createSignal(0);
  const [notice, setNotice] = createSignal<Point>();
  const overlay = L.layerGroup(),
    context = L.layerGroup(),
    network = L.layerGroup();
  let selectedFrame: L.LatLngBounds | undefined;
  let streetsMounted = false;
  let lastSize: L.Point | undefined;
  let lastFrame: L.LatLngBounds | undefined;
  const fit = (frame: L.LatLngBounds | undefined, force = false) => {
    if (!frame?.isValid()) return;
    const { x, y } = map.getSize();
    // The user may have panned or zoomed to compare a particular transfer.
    // Leave that view alone until the trip changes or they press Fit trip.
    if (!force && lastFrame && frame.equals(lastFrame) && lastSize?.x === x && lastSize.y === y)
      return;
    map.fitBounds(frame, {
      paddingTopLeft: [Math.min(x * 0.21, 155), Math.min(y * 0.25, 104)],
      paddingBottomRight: [Math.min(x * 0.22, 165), Math.min(y * 0.21, 94)],
      maxZoom: 16,
      animate: false,
    });
    lastFrame = frame;
    lastSize = map.getSize();
  };

  const showStreets = () => {
    if (streetsMounted) return;
    streetsMounted = true;
    for (const layer of [new Streets(false), new Streets(true)]) {
      layer
        .on("tileerror", ({ tile }) => {
          missing.set(tile, layer);
          setError(true);
        })
        .on("tileunload", ({ tile }) => {
          if (missing.delete(tile)) setError(missing.size > 0);
        })
        .addTo(map);
    }
  };

  onMount(() => {
    map = L.map(host, {
      zoomControl: false,
      attributionControl: false,
      minZoom: 9,
      maxZoom: 18,
      zoomSnap: 0.1,
      zoomDelta: 1,
      maxBounds: [
        [-7.23, 105.44],
        [-5.48, 107.82],
      ],
      maxBoundsViscosity: 1,
    }).setView([-6.217, 106.813], 13.5);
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
      map.invalidateSize({ animate: false });
      setSizeVersion((n) => n + 1);
    });
    resize.observe(host);
    setReady(true);
    onCleanup(() => {
      window.removeEventListener("online", retryMap);
      resize.disconnect();
      map.remove();
    });
  });

  createEffect(() => {
    void prefetchShapes(props.comparison.flatMap((trip) => trip.rides));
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
      fit(comparisonFrame);
      showStreets();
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
    let lastLabel: L.Point | undefined;
    for (const ride of journey?.rides ?? []) {
      const color = routeColor(ride);
      const first = ride.stops[0],
        last = ride.stops.at(-1);
      if (!first || !last) continue;
      if (previous && ride.walkBefore > 0) walk(previous, first);
      previous = last;
      const lines = [
        [12, "#fff"],
        [7, color],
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
          radius: end ? 6 : 4.5,
          color,
          fillColor: "#fff",
          fillOpacity: 1,
          weight: end ? 3.5 : 2.5,
        });
        const tooltip = document.createElement("span");
        tooltip.textContent = stop.name;
        circle.bindTooltip(tooltip).addTo(overlay);
        const pt = map.latLngToContainerPoint(position(stop));
        if (
          !end &&
          map.getSize().y > 420 &&
          (!lastLabel || lastLabel.distanceTo(pt) > 46) &&
          points.every((point) => pt.distanceTo(map.latLngToContainerPoint(point)) > 54)
        ) {
          const text = stop.name.replace(
            / (Mastercard|Astra|Headquarters|BNI|Mandiri|Bank Jakarta)$/i,
            "",
          );
          label(stop, text, "station-name", overlay);
          lastLabel = pt;
        }
      });
      const mid = ride.stops[Math.floor((ride.stops.length - 1) / 2)];
      if (mid && ride.stops.length > 3) {
        const marker = label(mid, badge(ride), "line-tag", overlay, 1000);
        marker.style.backgroundColor = color;
      }
    }
    if (previous && destination && journey && journey.walkAfter > 0) walk(previous, destination);
    const start = origin && endpoint(origin, false, overlay);
    const finish = destination && endpoint(destination, true, overlay);
    const positionLabels = () => {
      const width = map.getSize().x;
      if (start && origin) {
        const x = map.latLngToContainerPoint(position(origin)).x;
        const labelWidth = (start.firstElementChild?.clientWidth ?? 0) + 38;
        const access = journey?.rides[0]?.stops[0];
        start.classList.toggle(
          "east",
          x < labelWidth || (x + labelWidth + 40 < width && !!access && origin.lon > access.lon),
        );
      }
      if (finish && destination) {
        const x = map.latLngToContainerPoint(position(destination)).x;
        finish.classList.toggle(
          "west",
          x + (finish.firstElementChild?.clientWidth ?? 0) + 72 > width,
        );
      }
    };
    positionLabels();
    map.on("moveend", positionLabels);
    onCleanup(() => {
      map.off("moveend", positionLabels);
    });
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
      <div class="top-tools">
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
          aria-label={props.t("Toggle full map", "Ubah ukuran peta")}
          onClick={props.onFull}
        >
          <Show when={props.full} fallback={<Maximize size={18} />}>
            <Minimize size={18} />
          </Show>
        </button>
      </div>
      <div class="map-tools">
        <button
          class="map-btn"
          type="button"
          title={props.t("Fit trip", "Lihat seluruh rute")}
          onClick={() => fit(selectedFrame, true)}
        >
          <Scan size={20} />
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
