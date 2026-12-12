// A Leaflet tile spans four standard 256px tiles per axis.
export const tileSize = 1024;

/**
 * Bundle the z10 and z11 parents of the normal z12 Jakarta and airport
 * rectangle. The z12 rectangle remains in the original x-y filenames. Parent
 * tiles use z-x-y filenames because the same x/y can occur at another zoom.
 */
export const isBundledTile = (x: number, y: number, z: number): boolean => {
  if (z === 12) return x >= 3260 && x <= 3264 && y >= 2116 && y <= 2120;
  if (z === 11) return x >= 1630 && x <= 1632 && y >= 1058 && y <= 1060;
  if (z === 10) return x >= 815 && x <= 816 && y >= 529 && y <= 530;
  return false;
};

export const bundledTilePath = (x: number, y: number, z: number): string =>
  z === 12 ? `${x}-${y}.pbf.gz` : `${z}-${x}-${y}.pbf.gz`;

// The only passenger stations west of the PMTiles extract are two KRL
// stops. Open the western edge for trips that actually use those stops.
export const extendsWest = (stop: { readonly id: string }) =>
  stop.id === "krl:citeras" || stop.id === "krl:rangkasbitung";

export const mapExtent = (westernRail: boolean): [[number, number], [number, number]] => [
  // Keep the whole Rangkasbitung pin visible even at the phone zoom floor.
  [-6.86, westernRail ? 106.19 : 106.35],
  [-5.89, 107.25],
];
