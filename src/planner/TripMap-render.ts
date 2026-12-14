import type { VectorTile, VectorTileFeature } from "@mapbox/vector-tile";

import { Effect } from "effect";
import { makeTileLoader } from "./map-tiles.js";
import { tileSize } from "./local-map.js";

const loadTile = Effect.runSync(makeTileLoader());

export interface TileJob {
  readonly type: "tile";
  readonly id: number;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly scaleFactor: number;
  readonly width: number;
}

export type TileResult =
  | { readonly type: "tile"; readonly id: number; readonly bitmap: ImageBitmap }
  | { readonly type: "error"; readonly id: number };

export const renderTile = Effect.fn("Basemap.renderTile")(function* (
  job: TileJob,
  canvas: PaintCanvas,
  canPaint: Effect.Effect<void>,
) {
  const tile = yield* loadTile(job);
  yield* canPaint;
  paint(canvas, tile, job.z + 2, job.scaleFactor);
});

export const drawTile = (
  job: TileJob,
  canvas: PaintCanvas,
  signal: AbortSignal,
  canPaint: Effect.Effect<void>,
) => Effect.runPromise(renderTile(job, canvas, canPaint), { signal });

export type PaintCanvas = HTMLCanvasElement | OffscreenCanvas;

const paint = (canvas: PaintCanvas, tile: VectorTile, zoom: number, scaleFactor: number) => {
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Map canvas unavailable");
  ctx.scale(canvas.width / tileSize, canvas.width / tileSize);
  ctx.fillStyle = "#f1f2ef";
  ctx.fillRect(0, 0, tileSize, tileSize);
  ctx.lineJoin = ctx.lineCap = "round";
  const each = (layer: string, draw: (feature: VectorTileFeature, type: string) => void) => {
    const source = tile.layers[layer];
    if (!source) return;
    for (let i = 0; i < source.length; i++) {
      const f = source.feature(i);
      draw(f, String(f.properties.class));
    }
  };
  const trace = (f: VectorTileFeature, path: Path2D) => {
    const scale = tileSize / f.extent;
    for (const points of f.loadGeometry()) {
      const first = points[0];
      if (!first) continue;
      path.moveTo(first.x * scale, first.y * scale);
      // loadGeometry already repeats the first vertex of a polygon. An
      // extra Path2D.closePath per building is very expensive in Chromium.
      for (let i = 1; i < points.length; i++) {
        const p = points[i]!;
        path.lineTo(p.x * scale, p.y * scale);
      }
    }
  };
  const area = (f: VectorTileFeature, color: string) => {
    const path = new Path2D();
    trace(f, path);
    ctx.fillStyle = color;
    ctx.fill(path, "evenodd");
  };
  const stroke = (path: Path2D, color: string, width: number) => {
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.stroke(path);
  };
  const greens = new Set([
    "park",
    "cemetery",
    "pitch",
    "grass",
    "stadium",
    "garden",
    "recreation_ground",
    "forest",
  ]);
  each("landuse", (f, type) => {
    if (greens.has(type)) area(f, "#cee7ce");
    else if (["commercial", "industrial", "retail", "railway"].includes(type)) area(f, "#e7e9e8");
    else if (type === "hospital") area(f, "#f4e5e1");
    else if (["university", "school"].includes(type)) area(f, "#ede9df");
  });
  each("landcover", (f) => area(f, "#c2e3bf"));
  each("park", (f) => area(f, "#c8e7c6"));
  each("water", (f) => area(f, "#a8d6f2"));
  each("waterway", (f, type) => {
    const path = new Path2D();
    trace(f, path);
    stroke(path, "#a8d6f2", type === "river" ? 4 : type === "canal" ? 3 : 1.6);
  });
  if (zoom >= 16) each("building", (f) => area(f, "#e3e4df"));

  const widths = {
    path: 1,
    service: 1.4,
    minor: 2,
    tertiary: 3.3,
    secondary: 4.1,
    primary: 5.4,
    trunk: 6,
    motorway: 7,
  };
  // At city scale thousands of tiny round caps and double strokes on
  // secondary streets dominate raster time. Keep the detailed style up close.
  const overview = zoom <= 14;
  if (overview) {
    ctx.lineJoin = "bevel";
    ctx.lineCap = "butt";
  }
  const roads = new Map<string, Path2D>();
  each("transportation", (f, type) => {
    if (type !== "rail" && !Object.hasOwn(widths, type)) return;
    const path = roads.get(type) ?? new Path2D();
    trace(f, path);
    roads.set(type, path);
  });
  for (const [type, w] of Object.entries(widths)) {
    const path = roads.get(type);
    if (!path) continue;
    const width = w * (zoom > 14 ? 1.3 : Math.max(1, Math.min(1.85, 1 / Math.sqrt(scaleFactor))));
    if (overview ? w >= widths.primary : width > 3) stroke(path, "#d9dcd9", width + 1.65);
    stroke(path, type === "motorway" ? "#ffedc4" : "#fff", width);
  }
  const rail = roads.get("rail");
  if (rail) {
    stroke(rail, "#c4c8c9", 2.5);
    ctx.setLineDash([4, 4]);
    stroke(rail, "#fff", 1.1);
    ctx.setLineDash([]);
  }

  ctx.lineJoin = ctx.lineCap = "round";
  const boxes: number[][] = [];
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  const label = (name: string, x: number, y: number, font: string, color: string, angle = 0) => {
    ctx.font = font;
    const w = ctx.measureText(name).width / 2 + 6;
    if (x < w || x > tileSize - w || y < 12 / scaleFactor || y > tileSize - 12 / scaleFactor)
      return;
    if (
      boxes.some(
        ([cx = 0, cy = 0, r = 0]) =>
          Math.abs(cx - x) < r + w && Math.abs(cy - y) < 38 / scaleFactor,
      )
    )
      return;
    boxes.push([x, y, w]);
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle);
    ctx.lineWidth = 3 / scaleFactor;
    ctx.strokeStyle = "rgba(255,255,255,.94)";
    ctx.strokeText(name, 0, 0);
    ctx.fillStyle = color;
    ctx.fillText(name, 0, 0);
    ctx.restore();
  };
  each("place", (f, type) => {
    if (!["village", "city", "town", "suburb", "neighbourhood"].includes(type)) return;
    const p = f.loadGeometry()[0]?.[0];
    const name = f.properties.name;
    if (!p || typeof name !== "string") return;
    const large = type === "city" || type === "town";
    if (large && zoom >= 14) return;
    const scale = tileSize / f.extent;
    const fontSize = (large ? 19 : scaleFactor < 0.55 ? 10 : 12) / scaleFactor;
    label(
      name.toLocaleUpperCase("id"),
      p.x * scale,
      p.y * scale,
      `530 ${fontSize}px Inter, sans-serif`,
      "#8b939e",
    );
  });
  if (zoom >= 15)
    each("transportation_name", (f) => {
      if (f.type !== 2 || typeof f.properties.name !== "string") return;
      const points = f.loadGeometry()[0];
      if (!points) return;
      const a = points[0],
        b = points.at(-1);
      if (!a || !b) return;
      const scale = tileSize / f.extent;
      if (Math.hypot(a.x - b.x, a.y - b.y) * scale < 75) return;
      const angle = Math.atan((b.y - a.y) / (b.x - a.x || 0.1));
      label(
        f.properties.name.replace(/^Jalan /, "Jl. "),
        ((a.x + b.x) * scale) / 2,
        ((a.y + b.y) * scale) / 2,
        "12px Inter, sans-serif",
        "#757c84",
        angle,
      );
    });
};
