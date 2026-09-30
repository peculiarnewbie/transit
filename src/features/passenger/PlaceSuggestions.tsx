import { For, Match, Show, Switch } from "solid-js";
import * as stylex from "@stylexjs/stylex";

import type {
  PassengerPlaceSearchResult,
  SelectedPlace,
} from "../../runtime/route-helper-contracts.js";
import { Icon } from "./icons.js";

const ink = "#16202a";
const muted = "#5b6773";
const hairline = "#eef1f4";
const accent = "#1a5fb4";

export type PlaceSearchState =
  | { readonly _tag: "Idle" }
  | { readonly _tag: "Short" }
  | { readonly _tag: "Searching" }
  | {
      readonly _tag: "Ready";
      readonly results: ReadonlyArray<PassengerPlaceSearchResult>;
      readonly source: "local" | "combined" | "offline";
    }
  | { readonly _tag: "Empty" }
  | { readonly _tag: "Failed"; readonly message: string };

export type SuggestionOption =
  | { readonly _tag: "DeviceLocation" }
  | { readonly _tag: "PickOnMap" }
  | { readonly _tag: "Recent"; readonly place: SelectedPlace }
  | { readonly _tag: "Result"; readonly result: PassengerPlaceSearchResult };

type PlaceKind = SelectedPlace["resultKind"] | PassengerPlaceSearchResult["resultKind"];

/** Suggestions only list named places; map and device points never reach this label. */
export const placeKindLabel = (kind: PlaceKind): string =>
  kind === "Area" ? "Kawasan" : kind === "TransitPlace" ? "Halte" : "Tempat";

const placeIcon = (kind: PlaceKind) =>
  kind === "Area"
    ? "area"
    : kind === "Landmark"
      ? "landmark"
      : kind === "TransitPlace"
        ? "bus"
        : "mapPin";

/** Locality part of server or offline context ("Transit place · Jakarta" → "Jakarta"). */
export const localityFrom = (context: string | undefined): string | undefined => {
  const parts = context
    ?.split("·")
    .map((part) => part.trim())
    .filter(Boolean);
  return parts === undefined || parts.length === 0 ? undefined : parts.at(-1);
};

export const suggestionOptions = (input: {
  readonly canUseDeviceLocation: boolean;
  readonly showRecents: boolean;
  readonly recents: ReadonlyArray<SelectedPlace>;
  readonly searchState: PlaceSearchState;
}): ReadonlyArray<SuggestionOption> => [
  ...(input.canUseDeviceLocation ? [{ _tag: "DeviceLocation" as const }] : []),
  { _tag: "PickOnMap" as const },
  ...(input.showRecents
    ? input.recents.map((place) => ({ _tag: "Recent" as const, place }))
    : input.searchState._tag === "Ready"
      ? input.searchState.results.map((result) => ({ _tag: "Result" as const, result }))
      : []),
];

export const suggestionOptionId = (listId: string, index: number) => `${listId}-option-${index}`;

export default function PlaceSuggestions(props: {
  readonly listId: string;
  readonly query: string;
  readonly options: ReadonlyArray<SuggestionOption>;
  readonly activeIndex: number;
  readonly showRecents: boolean;
  readonly searchState: PlaceSearchState;
  readonly onChoose: (option: SuggestionOption) => void;
  readonly onActive: (index: number) => void;
  readonly onRetry: () => void;
}) {
  const firstPlaceIndex = () =>
    props.options.findIndex((option) => option._tag === "Recent" || option._tag === "Result");
  return (
    <div {...stylex.props(styles.root)}>
      <ul id={props.listId} role="listbox" aria-label="Saran tempat" {...stylex.props(styles.list)}>
        <For each={props.options}>
          {(option, index) => (
            <>
              <Show when={index() === firstPlaceIndex() && option._tag === "Recent"}>
                <li role="presentation" {...stylex.props(styles.sectionLabel)}>
                  Terakhir dicari
                </li>
              </Show>
              <li
                id={suggestionOptionId(props.listId, index())}
                role="option"
                aria-selected={index() === props.activeIndex}
                onPointerDown={(event) => event.preventDefault()}
                onClick={() => props.onChoose(option)}
                onMouseMove={() => index() !== props.activeIndex && props.onActive(index())}
                {...stylex.props(
                  styles.option,
                  index() === props.activeIndex && styles.optionActive,
                  index() === firstPlaceIndex() && styles.optionAfterActions,
                )}
              >
                <Switch>
                  <Match when={option._tag === "DeviceLocation"}>
                    <span {...stylex.props(styles.iconBubble, styles.iconAccent)}>
                      <Icon name="locate" size={18} />
                    </span>
                    <span {...stylex.props(styles.text)}>
                      <span {...stylex.props(styles.primary, styles.primaryAccent)}>
                        Lokasi saya
                      </span>
                    </span>
                  </Match>
                  <Match when={option._tag === "PickOnMap"}>
                    <span {...stylex.props(styles.iconBubble)}>
                      <Icon name="tap" size={18} />
                    </span>
                    <span {...stylex.props(styles.text)}>
                      <span {...stylex.props(styles.primary)}>Pilih di peta</span>
                    </span>
                  </Match>
                  <Match when={option._tag === "Recent" ? option.place : undefined}>
                    {(place) => (
                      <>
                        <span {...stylex.props(styles.iconBubble)}>
                          <Icon name="history" size={18} />
                        </span>
                        <span {...stylex.props(styles.text)}>
                          <span {...stylex.props(styles.primary)}>{place().displayLabel}</span>
                          <span {...stylex.props(styles.secondary)}>
                            {[
                              placeKindLabel(place().resultKind),
                              localityFrom(place().disambiguatingContext),
                            ]
                              .filter(Boolean)
                              .join(" · ")}
                          </span>
                        </span>
                      </>
                    )}
                  </Match>
                  <Match when={option._tag === "Result" ? option.result : undefined}>
                    {(result) => (
                      <>
                        <span {...stylex.props(styles.iconBubble)}>
                          <Icon name={placeIcon(result().resultKind)} size={18} />
                        </span>
                        <span {...stylex.props(styles.text)}>
                          <span {...stylex.props(styles.primary)}>{result().displayLabel}</span>
                          <span {...stylex.props(styles.secondary)}>
                            {[
                              placeKindLabel(result().resultKind),
                              localityFrom(result().disambiguatingContext),
                            ]
                              .filter(Boolean)
                              .join(" · ")}
                          </span>
                        </span>
                      </>
                    )}
                  </Match>
                </Switch>
              </li>
            </>
          )}
        </For>
      </ul>
      <Show when={!props.showRecents}>
        <p role="status" aria-live="polite" {...stylex.props(styles.status)}>
          <Switch>
            <Match when={props.searchState._tag === "Short"}>Ketik minimal 2 huruf.</Match>
            <Match
              when={
                props.searchState._tag === "Searching" ||
                (props.searchState._tag === "Ready" && props.searchState.source === "local")
              }
            >
              <span aria-hidden="true" {...stylex.props(styles.spinner)} />
              Mencari…
            </Match>
            <Match when={props.searchState._tag === "Empty"}>
              Tidak ada tempat untuk “{props.query.trim()}”. Coba nama lain.
            </Match>
            <Match when={props.searchState._tag === "Failed" ? props.searchState : undefined}>
              {(failed) => (
                <>
                  {failed().message}{" "}
                  <button
                    type="button"
                    onClick={() => props.onRetry()}
                    {...stylex.props(styles.retry)}
                  >
                    Coba lagi
                  </button>
                </>
              )}
            </Match>
            <Match
              when={props.searchState._tag === "Ready" && props.searchState.source === "offline"}
            >
              Hasil offline — server tidak terjangkau.
            </Match>
          </Switch>
        </p>
      </Show>
      <Show when={props.showRecents && firstPlaceIndex() === -1}>
        <p {...stylex.props(styles.hint)}>
          Cari halte, stasiun, mal, kampus, rumah sakit, atau kawasan di Jakarta.
        </p>
      </Show>
    </div>
  );
}

const styles = stylex.create({
  root: { display: "grid" },
  list: { listStyle: "none", margin: 0, padding: 0 },
  sectionLabel: {
    color: muted,
    fontSize: "0.75rem",
    fontWeight: 600,
    letterSpacing: "0.02em",
    padding: "0.9rem 0.25rem 0.35rem",
  },
  option: {
    alignItems: "center",
    borderRadius: "0.625rem",
    color: ink,
    cursor: "pointer",
    display: "flex",
    gap: "0.75rem",
    minHeight: "3.25rem",
    padding: "0.4rem 0.5rem",
  },
  optionActive: { backgroundColor: "#f0f3f6" },
  optionAfterActions: { marginTop: "0.25rem" },
  iconBubble: {
    alignItems: "center",
    backgroundColor: hairline,
    borderRadius: "999px",
    color: muted,
    display: "flex",
    flexShrink: 0,
    height: "2.25rem",
    justifyContent: "center",
    width: "2.25rem",
  },
  iconAccent: { backgroundColor: "#e8f0fb", color: accent },
  text: { display: "grid", gap: "0.1rem", minWidth: 0 },
  primary: {
    fontSize: "0.9375rem",
    fontWeight: 550,
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  },
  primaryAccent: { color: accent },
  secondary: {
    color: muted,
    fontSize: "0.8125rem",
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  },
  status: {
    alignItems: "center",
    color: muted,
    display: "flex",
    flexWrap: "wrap",
    fontSize: "0.8125rem",
    gap: "0.4rem",
    margin: 0,
    minHeight: "1rem",
    padding: "0.6rem 0.5rem",
    ":empty": { display: "none" },
  },
  spinner: {
    animationDuration: "700ms",
    animationIterationCount: "infinite",
    animationName: stylex.keyframes({ to: { transform: "rotate(360deg)" } }),
    animationTimingFunction: "linear",
    borderColor: "#c9d1d9",
    borderRadius: "999px",
    borderStyle: "solid",
    borderTopColor: accent,
    borderWidth: "2px",
    display: "inline-block",
    height: "0.9rem",
    width: "0.9rem",
  },
  retry: {
    backgroundColor: "transparent",
    borderWidth: 0,
    color: accent,
    cursor: "pointer",
    fontWeight: 600,
    padding: 0,
  },
  hint: {
    color: muted,
    fontSize: "0.8125rem",
    lineHeight: 1.45,
    margin: 0,
    padding: "0.75rem 0.5rem",
  },
});
