import { lineId, type Mode, type Preferences } from "./model.js";
import { trains } from "./rail-services.js";

export const railChoices = Object.values(trains);
type Service = (typeof railChoices)[number];
const railIds = new Set(railChoices.map(lineId));

export const otherExclusions = (prefs: Preferences) => prefs.avoid.filter((id) => !railIds.has(id));
export const selectedLines = (prefs: Preferences, mode: Mode) =>
  railChoices.filter(
    (line) =>
      line.mode === mode && prefs.modes.includes(mode) && !prefs.avoid.includes(lineId(line)),
  );

// Keep the persisted preferences and query format compatible with existing
// shared trips. An empty selection disables just this mode.
export function selectLines(
  prefs: Preferences,
  mode: Mode,
  selected: readonly Service[],
): Preferences {
  const lines = railChoices.filter((line) => line.mode === mode);
  const avoid = prefs.avoid.filter((id) => !lines.some((line) => lineId(line) === id));
  if (selected.length) avoid.push(...lines.filter((line) => !selected.includes(line)).map(lineId));
  const modes = prefs.modes.filter((m) => m !== mode);
  if (selected.length) modes.push(mode);
  return { ...prefs, modes, avoid };
}
