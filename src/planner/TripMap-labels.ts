import type { CircleMarker, Map as LeafletMap } from "leaflet";
import type { Point } from "./model.js";

interface Pixel {
  x: number;
  y: number;
}
interface Rect extends Pixel {
  width: number;
  height: number;
}

export interface MapLabel {
  point: Point & { name: string };
  element: HTMLElement;
  kind: "endpoint" | "stop" | "line" | "name";
  terminal?: boolean;
  merge?: { near: MapLabel; row: HTMLElement };
}

export interface MapStop {
  point: Point;
  end: boolean;
  circle: CircleMarker;
}

const intersects = (a: Rect, b: Rect) =>
  a.x < b.x + b.width + 4 &&
  a.y < b.y + b.height + 4 &&
  a.x + a.width + 4 > b.x &&
  a.y + a.height + 4 > b.y;
const inside = (p: Pixel, r: Rect, gap: number) =>
  p.x > r.x - gap && p.x < r.x + r.width + gap && p.y > r.y - gap && p.y < r.y + r.height + gap;
const near = (a: Pixel, b: Pixel, radius: number) =>
  (a.x - b.x) ** 2 + (a.y - b.y) ** 2 < radius ** 2;
const priority = { endpoint: 0, stop: 1, line: 2, name: 3 };

export interface LabelBox extends Rect {
  kind: MapLabel["kind"];
}

// For each name, try the sides, above and below its stop. A few diagonal
// positions let a multi-line label dodge a control or a neighbouring pin.
function candidates(
  item: LabelBox,
  viewport: Pixel,
  occupied: readonly Rect[],
  pins: readonly Pixel[],
  path: readonly Pixel[],
) {
  const { x, y, width, height, kind } = item;
  if (
    x < 0 ||
    x > viewport.x ||
    y < 0 ||
    y > viewport.y ||
    width > viewport.x - 14 ||
    height > viewport.y - 27
  )
    return [];
  const key = kind === "endpoint" || kind === "stop";
  const gap = kind === "endpoint" ? 20 : 12;
  const horizontal = [x + gap, x - width - gap];
  if (kind === "line") horizontal.reverse();
  const boxes: { rect: Rect; cost: number }[] = [];
  const add = (left: number, top: number, penalty: number) => {
    const rect = {
      x: Math.max(7, Math.min(viewport.x - width - 7, Math.round(left))),
      y: Math.max(6, Math.min(viewport.y - height - 21, Math.round(top))),
      width,
      height,
    };
    if (inside(item, rect, 8) || occupied.some((r) => intersects(rect, r))) return;
    if (boxes.some((b) => b.rect.x === rect.x && b.rect.y === rect.y)) return;
    const cost =
      penalty +
      pins.filter((p) => inside(p, rect, 9)).length * 50 +
      path.filter((p) => inside(p, rect, 4)).length * 3 +
      (Math.abs(left - rect.x) + Math.abs(top - rect.y)) / 20;
    if (key || cost < 2) boxes.push({ rect, cost });
  };
  for (const left of horizontal) add(left, y - height / 2, 0);
  for (const left of [x - width / 2, x - width + 8, x - 8]) {
    add(left, y - height - gap, 1);
    add(left, y + gap, 1);
  }
  if (key)
    for (const left of horizontal) {
      add(left, y - height + 4, 1);
      add(left, y - 4, 1);
      add(left, y - height - 9, 2);
      add(left, y + 9, 2);
      add(left, y - height - 16, 3);
      add(left, y + 16, 3);
      const shift = left < x ? -24 : 24;
      add(left + shift, y - height / 2, 3);
      add(left + shift, y - height + 4, 3);
    }
  return boxes.sort((a, b) => a.cost - b.cost);
}

// Keep a few alternative layouts for the boarding, transfer and end stops.
// Placing the first label on its preferred side can otherwise leave no space
// for a nearby transfer. Optional intermediate stop names are placed last.
export function positionNames(
  items: readonly LabelBox[],
  viewport: Pixel,
  controls: Rect[],
  pins: Pixel[],
  path: Pixel[],
) {
  let layouts: { cost: number; boxes: (Rect | undefined)[] }[] = [{ cost: 0, boxes: [] }];
  const ordered = [...items].sort((a, b) => priority[a.kind] - priority[b.kind]);
  const positions = new Map<LabelBox, Rect>();
  for (const item of ordered) {
    if (item.kind === "name" || item.kind === "line") break;
    const options = candidates(item, viewport, controls, pins, path);
    layouts = layouts
      .flatMap(({ cost, boxes }) => {
        const available = options.filter(
          ({ rect }) => !boxes.some((box) => box && intersects(box, rect)),
        );
        if (!available.length)
          return [
            {
              cost: cost + (item.kind === "endpoint" ? 10000 : 1000),
              boxes: [...boxes, undefined],
            },
          ];
        return available.map((option) => ({
          cost: cost + option.cost,
          boxes: [...boxes, option.rect],
        }));
      })
      .sort((a, b) => a.cost - b.cost)
      .slice(0, 32);
  }
  const chosen = layouts[0]!.boxes;
  const occupied = [...controls];
  ordered.forEach((item, i) => {
    const box =
      i < chosen.length ? chosen[i] : candidates(item, viewport, occupied, pins, path)[0]?.rect;
    if (box) {
      positions.set(item, box);
      occupied.push(box);
    }
  });
  return positions;
}

export function layoutLabels(
  map: LeafletMap,
  labels: MapLabel[],
  stops: MapStop[],
  controls: HTMLElement[],
) {
  const size = map.getSize();
  const project = (p: Point) => map.latLngToContainerPoint([p.lat, p.lon]);
  const host = map.getContainer().getBoundingClientRect();
  const occupied: Rect[] = controls.flatMap((control) => {
    const box = control.getBoundingClientRect();
    return box.width
      ? [{ x: box.left - host.left, y: box.top - host.top, width: box.width, height: box.height }]
      : [];
  });
  const pins = labels
    .filter((l) => l.kind === "endpoint")
    .flatMap((label) => {
      const p = project(label.point);
      // The destination pin extends above its geographical point.
      return label.terminal ? [p, { x: p.x, y: p.y - 15 }, { x: p.x, y: p.y - 24 }] : [p];
    });
  const path = stops.map((stop) => project(stop.point));
  const keys = stops.flatMap((stop, i) => (stop.end ? [path[i]!] : []));
  // Closely spaced stops otherwise obscure the line in the overview.
  let previous: Pixel | undefined;
  stops.forEach(({ circle, end }, i) => {
    const point = path[i]!;
    const hide =
      !end && ((previous && near(previous, point, 14)) || keys.some((p) => near(p, point, 16)));
    const el = circle.getElement();
    if (el) el.setAttribute("visibility", hide ? "hidden" : "visible");
    if (!hide) previous = point;
  });
  const merged = new Set<MapLabel>();
  for (const item of labels) {
    if (!item.merge) continue;
    const { near: other, row } = item.merge;
    const together = near(project(item.point), project(other.point), 42);
    const parent = together ? other.element : item.element;
    if (parent !== row.parentElement) {
      if (together && other.kind === "stop") parent.insertBefore(row, parent.firstChild);
      else parent.appendChild(row);
    }
    if (together) merged.add(item);
  }
  // Batch the DOM reads. Marker positions are updated by Leaflet itself
  // during a gesture, so no text measurement runs on animation frames.
  const items = labels
    .filter((l) => !merged.has(l))
    .map((label) => {
      const { element, kind } = label;
      const anchor = project(label.point);
      return {
        element,
        kind,
        anchor,
        x: anchor.x,
        y: anchor.y - (label.terminal ? 15 : 0),
        width: element.offsetWidth,
        height: element.offsetHeight,
      };
    });
  // Include the stretches between stops when scoring label positions.
  const route = path.flatMap((a, i) => {
    const b = path[i + 1];
    return b && !near(a, b, 18) ? [a, { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }] : [a];
  });
  const positions = positionNames(items, size, occupied, [...pins, ...keys], route);
  for (const label of merged) label.element.style.visibility = "hidden";
  for (const item of items) {
    const { element, anchor } = item;
    const rect = positions.get(item);
    element.style.visibility = rect ? "visible" : "hidden";
    if (rect)
      element.style.transform =
        "translate(" + (rect.x - anchor.x) + "px," + (rect.y - anchor.y) + "px)";
  }
}
