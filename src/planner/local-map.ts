/**
 * The z12 tiles covering the normal Jakarta planner viewport are bundled so
 * the first map render does not depend on a remote tile request. The west
 * edge includes the airport rail station and the east edge reaches central
 * Jakarta. Ocean tiles are intentionally included because Leaflet can ask
 * for them while fitting an airport journey, even when they contain no road
 * features.
 */
export const isBundledTile = (x: number, y: number, z: number): boolean =>
  z === 12 && x >= 3260 && x <= 3264 && y >= 2116 && y <= 2120;
