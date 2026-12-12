import { meters, type Point, type Station } from "./model.js";
import type { RailLine } from "./network.js";

// InJourney's stop order and OSM station points. See docs/data/airport-rail.md.
export const airportStation = {
  id: "airport:bandara-soekarno-hatta",
  name: "Stasiun Bandara Soekarno-Hatta",
  lat: -6.12728,
  lon: 106.65252,
  detail: "Commuter Line Basoetta",
};
const terminal = (number: number, lat: number, lon: number) => ({
  id: "skytrain:" + number,
  name: "Soekarno-Hatta Terminal " + number,
  lat,
  lon,
  detail: "Kalayang Skytrain",
});
export const terminals = [
  terminal(1, -6.13013, 106.65608),
  terminal(2, -6.12322, 106.65294),
  terminal(3, -6.11955, 106.66595),
] as const;
const stations: readonly Station[] = [
  terminals[0],
  {
    id: "skytrain:station",
    name: "Kalayang Stasiun Kereta Bandara",
    lat: -6.12729,
    lon: 106.65306,
  },
  terminals[1],
  terminals[2],
];
export const skytrain: RailLine = {
  mode: "airport",
  code: "skytrain",
  name: "Kalayang Soekarno-Hatta",
  color: "#037a88",
  patterns: [stations, [...stations].reverse()],
};

// Road and airside barriers separate the terminal complexes. Allow short
// station interchanges, never a straight walk between different terminals.
const inAirport = (p: Point) =>
  p.lat >= -6.135 && p.lat <= -6.115 && p.lon >= 106.645 && p.lon <= 106.675;
export const walkDistance = (a: Point, b: Point) => {
  const distance = meters(a, b);
  return distance > 250 && (inAirport(a) || inAirport(b)) ? Infinity : distance;
};
