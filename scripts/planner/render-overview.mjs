import { mkdir } from "node:fs/promises";
import { dirname } from "node:path";

import { VectorTile } from "@mapbox/vector-tile";
import Pbf from "pbf";
import sharp from "sharp";

const BOUNDS = Object.freeze({
  west: 106.35,
  south: -6.86,
  east: 107.25,
  north: -5.89,
});
const SOURCE_ZOOM = 10;
const DEFAULT_WIDTH = 1280;

const mercatorX = (longitude) => (longitude + 180) / 360;
const mercatorY = (latitude) =>
  (1 - Math.asinh(Math.tan((latitude * Math.PI) / 180)) / Math.PI) / 2;

const minX = mercatorX(BOUNDS.west);
const maxX = mercatorX(BOUNDS.east);
const minY = mercatorY(BOUNDS.north);
const maxY = mercatorY(BOUNDS.south);

const project = (tileX, tileY, point, extent, width, height) => ({
  x: (((tileX + point.x / extent) / 2 ** SOURCE_ZOOM - minX) / (maxX - minX)) * width,
  y: (((tileY + point.y / extent) / 2 ** SOURCE_ZOOM - minY) / (maxY - minY)) * height,
});

const number = (value) => Number(value.toFixed(1));

const pathFor = (feature, tileX, tileY, width, height, close) => {
  const extent = feature.extent;
  let path = "";
  for (const points of feature.loadGeometry()) {
    const first = points[0];
    if (!first) continue;
    const start = project(tileX, tileY, first, extent, width, height);
    path += `M${number(start.x)} ${number(start.y)}`;
    for (let index = 1; index < points.length; index += 1) {
      const point = points[index];
      if (!point) continue;
      const projected = project(tileX, tileY, point, extent, width, height);
      path += `L${number(projected.x)} ${number(projected.y)}`;
    }
    if (close) path += "Z";
  }
  return path;
};

const palette = {
  green: new Set([
    "park",
    "cemetery",
    "pitch",
    "grass",
    "stadium",
    "garden",
    "recreation_ground",
    "forest",
  ]),
  neutral: new Set(["commercial", "industrial", "retail", "railway"]),
  pale: new Set(["university", "school"]),
};

const areaColor = (layer, type) => {
  if (layer === "landcover") return "#c2e3bf";
  if (layer === "park") return "#c8e7c6";
  if (layer === "water") return "#a8d6f2";
  if (palette.green.has(type)) return "#cee7ce";
  if (palette.neutral.has(type)) return "#e7e9e8";
  if (type === "hospital") return "#f4e5e1";
  if (palette.pale.has(type)) return "#ede9df";
  return undefined;
};

const roadWidths = {
  path: 0.8,
  service: 1.1,
  minor: 1.6,
  tertiary: 2.5,
  secondary: 3.3,
  primary: 4.3,
  trunk: 5.2,
  motorway: 6,
};

const tileRange = (value, zoom) => {
  const projected = value * 2 ** zoom;
  return Math.floor(projected);
};

export const renderOverview = async (archive, output, width = DEFAULT_WIDTH) => {
  const height = Math.round(((maxY - minY) / (maxX - minX)) * width);
  const paths = [];
  const firstColumn = tileRange(minX, SOURCE_ZOOM);
  const lastColumn = tileRange(maxX - Number.EPSILON, SOURCE_ZOOM);
  const firstRow = tileRange(minY, SOURCE_ZOOM);
  const lastRow = tileRange(maxY - Number.EPSILON, SOURCE_ZOOM);
  for (let x = firstColumn; x <= lastColumn; x += 1) {
    for (let y = firstRow; y <= lastRow; y += 1) {
      const tile = await archive.getZxy(SOURCE_ZOOM, x, y);
      if (!tile) continue;
      const vector = new VectorTile(new Pbf(new Uint8Array(tile.data)));
      for (const layer of ["landuse", "landcover", "park", "water"]) {
        const source = vector.layers[layer];
        if (!source) continue;
        for (let index = 0; index < source.length; index += 1) {
          const feature = source.feature(index);
          const color = areaColor(layer, String(feature.properties.class ?? ""));
          if (!color) continue;
          const path = pathFor(feature, x, y, width, height, true);
          if (path) paths.push(`<path d="${path}" fill="${color}"/>`);
        }
      }
      const waterways = vector.layers.waterway;
      if (waterways) {
        for (let index = 0; index < waterways.length; index += 1) {
          const feature = waterways.feature(index);
          const path = pathFor(feature, x, y, width, height, false);
          if (!path) continue;
          const type = String(feature.properties.class ?? "");
          const strokeWidth = type === "river" ? 2.8 : type === "canal" ? 2.1 : 1.1;
          paths.push(
            `<path d="${path}" fill="none" stroke="#a8d6f2" stroke-width="${strokeWidth}" stroke-linecap="round" stroke-linejoin="round"/>`,
          );
        }
      }
      const roads = vector.layers.transportation;
      if (!roads) continue;
      for (let index = 0; index < roads.length; index += 1) {
        const feature = roads.feature(index);
        const type = String(feature.properties.class ?? "");
        const widthForRoad = roadWidths[type];
        if (!widthForRoad) continue;
        const path = pathFor(feature, x, y, width, height, false);
        if (!path) continue;
        if (widthForRoad > 3)
          paths.push(
            `<path d="${path}" fill="none" stroke="#d9dcd9" stroke-width="${number(widthForRoad + 1.3)}" stroke-linecap="round" stroke-linejoin="round"/>`,
          );
        paths.push(
          `<path d="${path}" fill="none" stroke="${type === "motorway" ? "#ffedc4" : "#fff"}" stroke-width="${widthForRoad}" stroke-linecap="round" stroke-linejoin="round"/>`,
        );
      }
    }
  }

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><rect width="100%" height="100%" fill="#f1f2ef"/>${paths.join("")}</svg>`;
  await mkdir(dirname(output), { recursive: true });
  await sharp(Buffer.from(svg)).webp({ quality: 38, effort: 6 }).toFile(output);
  return { width, height, featureCount: paths.length };
};
