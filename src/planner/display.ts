import { lineId, type Mode, type Line, walkSeconds } from "./model.js";
import { trains } from "./rail-services.js";

export type Translate = (en: string, id: string) => string;
export const operator: Record<Mode, string> = {
  brt: "TransJakarta BRT",
  bus: "TransJakarta",
  jak: "Mikrotrans",
  mrt: "MRT Jakarta",
  lrt: "LRT",
  krl: "KRL Commuter Line",
  airport: "Airport rail",
};
export const isRail = (mode: Mode) =>
  mode === "mrt" || mode === "lrt" || mode === "krl" || mode === "airport";
export const badge = (line: Line) =>
  line.mapCode ??
  (line.mode === "airport"
    ? line.code === "skytrain"
      ? "Skytrain"
      : "Basoetta"
    : isRail(line.mode)
      ? line.mode.toUpperCase()
      : line.code);
// The B code covers both Bogor and Nambo. Include the branch in the trip
// summary so two different services never have identical labels.
export const serviceTitle = (line: Line) => {
  if (!line.mapCode) return badge(line);
  if (line.mode === "mrt") return "MRT";
  if (line.mapCode === "B") return line.name;
  return line.mode.toUpperCase() + " " + line.mapCode;
};
const trainTitles = new Map(
  Object.values(trains).map((line) => [lineId(line), serviceTitle(line)]),
);
export const savedLineTitle = (id: string) =>
  trainTitles.get(id) ?? id.split(":")[1]?.toUpperCase();

export const routeColor = (line: Line) => {
  if (line.mode === "airport") return line.code === "skytrain" ? "#037a88" : "#b94d15";
  if (isRail(line.mode)) return line.color;
  if (line.mode === "jak") return "#067a71";
  if (line.mode === "bus") return "#126f86";
  const rgb = parseInt(line.color.slice(1), 16);
  return (rgb >> 16) * 0.299 + ((rgb >> 8) & 255) * 0.587 + (rgb & 255) * 0.114 > 150
    ? "#29628b"
    : line.color;
};
export const distance = (m: number) =>
  m >= 1000 ? (m / 1000).toFixed(1).replace(/\.0$/, "") + " km" : m + " m";
export const walkingTime = (m: number) => Math.max(1, Math.round(walkSeconds(m) / 60));
export const changesText = (rides: number, t: Translate) =>
  rides === 0
    ? t("Walk only", "Jalan kaki")
    : rides === 1
      ? t("Direct", "Langsung")
      : rides - 1 + t(rides === 2 ? " transfer" : " transfers", " transit");
