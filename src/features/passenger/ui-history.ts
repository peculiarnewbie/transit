/**
 * Back-button support for transient passenger views (place search, route
 * detail, map picking). One history entry represents whichever view is open;
 * switching views replaces it, and closing a view pops it.
 *
 * The router keeps an index in `history.state`; entries preserve and advance it
 * so its back/forward bookkeeping stays consistent.
 */

export type HistoryView = "search" | "detail" | "pick";

const viewKey = "transitView";
const routerIndexKey = "__TSR_index";

const historyState = (): Record<string, unknown> =>
  typeof window === "undefined" ||
  typeof window.history.state !== "object" ||
  window.history.state === null
    ? {}
    : (window.history.state as Record<string, unknown>);

export const currentHistoryView = (): HistoryView | undefined => {
  const view = historyState()[viewKey];
  return view === "search" || view === "detail" || view === "pick" ? view : undefined;
};

export const enterHistoryView = (view: HistoryView): void => {
  if (typeof window === "undefined") return;
  const state = historyState();
  if (state[viewKey] === view) return;
  if (state[viewKey] !== undefined) {
    window.history.replaceState({ ...state, [viewKey]: view }, "");
    return;
  }
  const index = typeof state[routerIndexKey] === "number" ? state[routerIndexKey] : 0;
  const key = Math.random().toString(36).slice(2, 10);
  window.history.pushState(
    { ...state, [viewKey]: view, [routerIndexKey]: index + 1, key, __TSR_key: key },
    "",
  );
};

export const leaveHistoryView = (): void => {
  if (typeof window !== "undefined" && currentHistoryView() !== undefined) window.history.back();
};

export const replaceHistorySearch = (search: string): void => {
  if (typeof window === "undefined" || window.location.search === search) return;
  window.history.replaceState(
    window.history.state,
    "",
    `${window.location.pathname}${search}${window.location.hash}`,
  );
};
