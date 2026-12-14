import type { Line } from "./model.js";

// Passenger codes follow the Jakarta integration map (see docs/planner.md).
// The planner keeps a separate ID for each branch, even on the same map line.
// The colors are darkened where needed to keep white badge text readable.
const service = (
  mode: "mrt" | "lrt" | "krl",
  code: string,
  mapCode: string,
  name: string,
  color: string,
) => ({ mode, code, mapCode, name, color }) satisfies Line;

export const trains = {
  mrt: service("mrt", "mrt-north-south", "M", "MRT Jakarta North–South Line", "#bd123b"),
  bogor: service("krl", "krl-bogor", "B", "KRL Bogor", "#cc2028"),
  nambo: service("krl", "krl-nambo", "B", "KRL Nambo", "#cc2028"),
  cikarang: service("krl", "krl-cikarang", "C", "KRL Cikarang loop", "#007994"),
  rangkasbitung: service("krl", "krl-rangkasbitung", "R", "KRL Rangkasbitung", "#477809"),
  tangerang: service("krl", "krl-tangerang", "T", "KRL Tangerang", "#ad4310"),
  priok: service("krl", "krl-tanjung-priok", "TP", "KRL Tanjung Priuk", "#c10c75"),
  jakarta: service("lrt", "lrt-jakarta", "S", "LRT Jakarta", "#c43c09"),
  cibubur: service("lrt", "lrt-jabodebek-cibubur", "CB", "LRT Jabodebek Cibubur", "#182d91"),
  bekasi: service("lrt", "lrt-jabodebek-bekasi", "BK", "LRT Jabodebek Bekasi", "#136139"),
};
