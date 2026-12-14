import { For, Index, Match, Show, Switch, createMemo } from "solid-js";
import * as stylex from "@stylexjs/stylex";

import type {
  CoverageDisclosure,
  PassengerGuideAlternative,
  RouteGuideFound,
} from "../../runtime/route-helper-contracts.js";
import { Icon } from "./icons.js";
import {
  directionPhrase,
  formatDistance,
  summarizeAlternative,
  timelineFor,
  type LineChip,
  type RouteOptionSummary,
  type TimelineRow,
} from "./route-presentation.js";

const ink = "#16202a";
const muted = "#5b6773";
const hairline = "#e4e8ec";
const accent = "#1a5fb4";
const accentSoft = "#e8f0fb";
const walkGray = "#8c98a4";
const destinationRed = "#d93025";

export function LineChips(props: {
  readonly steps: ReadonlyArray<ReadonlyArray<LineChip>>;
  readonly size?: "small" | "large";
}) {
  return (
    <span {...stylex.props(styles.chipRow)}>
      <Index each={props.steps}>
        {(chips, stepIndex) => (
          <>
            <Show when={stepIndex > 0}>
              <span aria-hidden="true" {...stylex.props(styles.chipArrow)}>
                <Icon name="chevronRight" size={14} />
              </span>
            </Show>
            <Index each={chips()}>
              {(chip, chipIndex) => (
                <>
                  <Show when={chipIndex > 0}>
                    <span {...stylex.props(styles.chipOr)}>atau</span>
                  </Show>
                  <span
                    {...stylex.props(styles.chip, props.size === "large" && styles.chipLarge)}
                    style={{ "background-color": chip().color, color: chip().textColor }}
                  >
                    <Show when={chipIndex === 0 && props.size === "large"}>
                      <Icon name="bus" size={14} />
                    </Show>
                    {chip().name}
                  </span>
                </>
              )}
            </Index>
          </>
        )}
      </Index>
    </span>
  );
}

export function RouteOptionCard(props: {
  readonly summary: RouteOptionSummary;
  readonly highlighted?: boolean;
  readonly onOpen?: () => void;
  readonly onPreview?: (active: boolean) => void;
}) {
  return (
    <button
      type="button"
      data-route-option={props.summary.id}
      aria-current={props.highlighted ? "true" : undefined}
      onClick={() => props.onOpen?.()}
      onMouseEnter={() => props.onPreview?.(true)}
      onMouseLeave={() => props.onPreview?.(false)}
      onFocus={() => props.onPreview?.(true)}
      onBlur={() => props.onPreview?.(false)}
      {...stylex.props(styles.card, props.highlighted && styles.cardHighlighted)}
    >
      <span {...stylex.props(styles.cardTop)}>
        <LineChips steps={props.summary.chipsByStep} />
        <Show when={props.summary.tag}>
          {(tag) => <span {...stylex.props(styles.tag)}>{tag()}</span>}
        </Show>
      </span>
      <span {...stylex.props(styles.cardHeadline)}>{props.summary.headline}</span>
      <span {...stylex.props(styles.cardMeta)}>
        {[props.summary.boardLine, ...props.summary.facts].join(" · ")}
      </span>
      <Show when={props.summary.walkNote}>
        {(note) => (
          <span {...stylex.props(styles.cardWalk)}>
            <Icon name="walk" size={15} />
            {note()}
          </span>
        )}
      </Show>
      <span aria-hidden="true" {...stylex.props(styles.cardChevron)}>
        <Icon name="chevronRight" size={18} />
      </span>
    </button>
  );
}

export function CoverageNote(props: { readonly coverage: CoverageDisclosure }) {
  return (
    <footer {...stylex.props(styles.coverage)}>
      <span {...stylex.props(styles.coverageLead)}>
        <Icon name="info" size={15} />
        <span>
          <strong>Cakupan bus saja</strong> — TransJakarta tanpa jadwal, tarif, atau posisi bus.
          Jarak jalan kaki adalah garis lurus, bukan rute pejalan kaki.
        </span>
      </span>
      <details {...stylex.props(styles.coverageDetails)}>
        <summary>Sumber data</summary>
        <p>
          {props.coverage.freshnessNote}
          <br />
          Jaringan {props.coverage.networkArtifactVersion}
          <br />
          Tempat {props.coverage.placesArtifactVersion}
          <br />
          {props.coverage.attribution}
        </p>
      </details>
    </footer>
  );
}

export function RouteOptionList(props: {
  readonly result: RouteGuideFound;
  readonly highlightedId?: string;
  readonly headingRef?: (element: HTMLHeadingElement) => void;
  readonly onOpen?: (alternative: PassengerGuideAlternative) => void;
  readonly onPreview?: (alternative: PassengerGuideAlternative | undefined) => void;
}) {
  const summaries = createMemo(() =>
    props.result.alternatives.map((alternative, index) => ({
      alternative,
      summary: summarizeAlternative(alternative, index, props.result),
    })),
  );
  return (
    <section aria-labelledby="route-options-heading">
      <h2
        id="route-options-heading"
        ref={props.headingRef}
        tabIndex={-1}
        {...stylex.props(styles.listHeading)}
      >
        {summaries().length === 1 ? "1 rute bus" : `${summaries().length} pilihan rute bus`}
      </h2>
      <ol aria-label="Pilihan rute bus" {...stylex.props(styles.list)}>
        <For each={summaries()}>
          {(entry) => (
            <li>
              <RouteOptionCard
                summary={entry.summary}
                highlighted={props.highlightedId === entry.alternative.id}
                onOpen={() => props.onOpen?.(entry.alternative)}
                onPreview={(active) => props.onPreview?.(active ? entry.alternative : undefined)}
              />
            </li>
          )}
        </For>
      </ol>
      <CoverageNote coverage={props.result.coverage} />
    </section>
  );
}

type RailKind = { readonly style: "solid" | "dotted"; readonly color: string } | undefined;

const railAfter = (row: TimelineRow, next: TimelineRow | undefined): RailKind => {
  switch (row._tag) {
    case "Start":
    case "Walk":
      return { style: "dotted", color: walkGray };
    case "Board":
    case "Ride":
    case "Transfer":
      return { style: "solid", color: row.color };
    case "Alight":
      return next?._tag === "Walk" ? { style: "dotted", color: walkGray } : undefined;
    case "End":
      return undefined;
  }
};

function Rail(props: { readonly kind: RailKind; readonly grow?: boolean }) {
  return (
    <span
      {...stylex.props(
        styles.rail,
        props.grow ? styles.railGrow : styles.railStub,
        props.kind?.style === "dotted" && styles.railDotted,
        props.kind === undefined && styles.railNone,
      )}
      style={
        props.kind?.style === "solid"
          ? { "background-color": props.kind.color }
          : props.kind?.style === "dotted"
            ? { "border-color": props.kind.color }
            : undefined
      }
    />
  );
}

function TimelineNode(props: { readonly row: TimelineRow }) {
  // Plain boolean conditions keep this call compiled to static class names by StyleX.
  const row = props.row;
  const start = row._tag === "Start" || (row._tag === "Board" && row.first);
  const end = row._tag === "End" || (row._tag === "Alight" && row.last);
  return (
    <span
      {...stylex.props(
        styles.node,
        start && styles.nodeStart,
        end && styles.nodeEnd,
        !start && !end && styles.nodeStop,
      )}
      style={!start && !end && "color" in row ? { "border-color": row.color } : undefined}
    />
  );
}

function RideDetail(props: { readonly row: RowOf<"Ride"> }) {
  const stopCount = () => Math.max(...props.row.directions.map((entry) => entry.stops.length)) + 1;
  return (
    <div {...stylex.props(styles.rideBody)}>
      <p {...stylex.props(styles.rideLine)}>
        <LineChips steps={[props.row.chips]} size="large" />
        <span {...stylex.props(styles.rideDirection)}>{directionPhrase(props.row.directions)}</span>
      </p>
      <details {...stylex.props(styles.stops)}>
        <summary {...stylex.props(styles.stopsSummary)}>
          <span>{stopCount()} halte</span>
          <Icon name="chevronDown" size={16} />
        </summary>
        <For each={props.row.directions}>
          {(direction) => (
            <div {...stylex.props(styles.stopGroup)}>
              <Show when={props.row.directions.length > 1}>
                <p {...stylex.props(styles.stopGroupTitle)}>
                  Jalur {direction.line} · {direction.direction}
                </p>
              </Show>
              <Show
                when={direction.stops.length > 0}
                fallback={<p {...stylex.props(styles.stopEmpty)}>Tanpa halte antara.</p>}
              >
                <ol {...stylex.props(styles.stopList)}>
                  <For each={direction.stops}>{(stop) => <li>{stop}</li>}</For>
                </ol>
              </Show>
            </div>
          )}
        </For>
      </details>
    </div>
  );
}

type RowOf<Tag extends TimelineRow["_tag"]> = Extract<TimelineRow, { readonly _tag: Tag }>;

const inSentence = (platform: string) => platform.replace(/^Peron/, "peron");

const transferPlatformCopy = (transfer: RowOf<"Transfer">): string => {
  const { alightPlatform, boardPlatform } = transfer;
  if (alightPlatform !== undefined && boardPlatform !== undefined)
    return alightPlatform === boardPlatform
      ? `Tetap di ${inSentence(boardPlatform)}`
      : `Turun di ${inSentence(alightPlatform)}, naik di ${inSentence(boardPlatform)}`;
  return transfer.platformKnown
    ? "Pindah di halte yang sama"
    : "Titik pindah spesifik belum diketahui";
};

const stopDetail = (stop: RowOf<"Board"> | RowOf<"Alight">): string | undefined =>
  stop.platform ?? ("note" in stop ? stop.note : undefined);

function TimelineContent(props: { readonly row: TimelineRow }) {
  const narrow = <Tag extends TimelineRow["_tag"]>(tag: Tag) =>
    props.row._tag === tag ? (props.row as RowOf<Tag>) : undefined;
  return (
    <Switch>
      <Match when={narrow("Start") ?? narrow("End")}>
        {(place) => <p {...stylex.props(styles.placeTitle)}>{place().label}</p>}
      </Match>
      <Match when={narrow("Board") ?? narrow("Alight")}>
        {(stop) => (
          <>
            <p {...stylex.props(styles.placeTitle)}>
              {stop()._tag === "Board" ? "Naik di" : "Turun di"} {stop().placeName}
            </p>
            <Show when={stopDetail(stop())}>
              {(detail) => <p {...stylex.props(styles.placeSub)}>{detail()}</p>}
            </Show>
          </>
        )}
      </Match>
      <Match when={narrow("Transfer")}>
        {(transfer) => (
          <>
            <p {...stylex.props(styles.placeTitle)}>Pindah di {transfer().placeName}</p>
            <p {...stylex.props(styles.placeSub)}>{transferPlatformCopy(transfer())}</p>
          </>
        )}
      </Match>
      <Match when={narrow("Ride")}>{(ride) => <RideDetail row={ride()} />}</Match>
      <Match when={narrow("Walk")}>
        {(walk) => (
          <div {...stylex.props(styles.walkBody)}>
            <For each={walk().legs}>
              {(leg) => (
                <p {...stylex.props(styles.walkLine)}>
                  <Icon name="walk" size={16} />
                  <span>
                    Jalan ± {formatDistance(leg.distanceMeters)} ke {leg.toName}
                  </span>
                </p>
              )}
            </For>
            <p {...stylex.props(styles.walkNote)}>
              Jarak garis lurus — akses pejalan kaki belum diverifikasi.
            </p>
          </div>
        )}
      </Match>
    </Switch>
  );
}

export function RouteTimeline(props: {
  readonly alternative: PassengerGuideAlternative;
  readonly originLabel?: string;
  readonly destinationLabel?: string;
}) {
  const rows = createMemo(() =>
    timelineFor(props.alternative, props.originLabel, props.destinationLabel),
  );
  return (
    <ol aria-label="Langkah perjalanan" {...stylex.props(styles.timeline)}>
      <For each={rows()}>
        {(row, index) => {
          const hasNode = row._tag !== "Ride" && row._tag !== "Walk";
          const incoming = () => {
            const previous = rows()[index() - 1];
            return previous === undefined ? undefined : railAfter(previous, row);
          };
          const outgoing = () => railAfter(row, rows()[index() + 1]);
          return (
            <li {...stylex.props(styles.timelineRow, !hasNode && styles.timelineSpan)}>
              <span aria-hidden="true" {...stylex.props(styles.railColumn)}>
                <Show when={hasNode} fallback={<Rail kind={outgoing()} grow />}>
                  <Rail kind={incoming()} />
                  <TimelineNode row={row} />
                  <Rail kind={outgoing()} grow />
                </Show>
              </span>
              <div {...stylex.props(styles.timelineContent)}>
                <TimelineContent row={row} />
              </div>
            </li>
          );
        }}
      </For>
    </ol>
  );
}

export function RouteDetail(props: {
  readonly result: RouteGuideFound;
  readonly alternative: PassengerGuideAlternative;
  readonly headingRef?: (element: HTMLHeadingElement) => void;
  readonly onBack?: () => void;
}) {
  const summary = createMemo(() =>
    summarizeAlternative(
      props.alternative,
      props.result.alternatives.findIndex((entry) => entry.id === props.alternative.id),
      props.result,
    ),
  );
  return (
    <article aria-labelledby="route-detail-heading" {...stylex.props(styles.detail)}>
      <header {...stylex.props(styles.detailHeader)}>
        <Show when={props.onBack}>
          <button
            type="button"
            onClick={() => props.onBack?.()}
            aria-label="Kembali ke pilihan rute"
            {...stylex.props(styles.backButton)}
          >
            <Icon name="back" />
          </button>
        </Show>
        <div {...stylex.props(styles.detailHeaderText)}>
          <LineChips steps={summary().chipsByStep} />
          <h2
            id="route-detail-heading"
            ref={props.headingRef}
            tabIndex={-1}
            {...stylex.props(styles.detailHeading)}
          >
            {summary().headline}
          </h2>
          <p {...stylex.props(styles.cardMeta)}>
            {[
              ...summary().facts,
              ...(summary().walkNote === undefined ? [] : [summary().walkNote]),
            ].join(" · ")}
          </p>
        </div>
      </header>
      <RouteTimeline
        alternative={props.alternative}
        originLabel={props.result.origin.displayLabel}
        destinationLabel={props.result.destination.displayLabel}
      />
      <CoverageNote coverage={props.result.coverage} />
    </article>
  );
}

/** Route options, or the step-by-step guide for the opened option. */
export default function RouteGuideResults(props: {
  readonly result: RouteGuideFound;
  readonly openedAlternativeId?: string;
  readonly highlightedId?: string;
  readonly headingRef?: (element: HTMLHeadingElement) => void;
  readonly onOpen?: (alternative: PassengerGuideAlternative) => void;
  readonly onPreview?: (alternative: PassengerGuideAlternative | undefined) => void;
  readonly onBack?: () => void;
}) {
  const opened = () =>
    props.result.alternatives.find((alternative) => alternative.id === props.openedAlternativeId);
  return (
    <Show
      when={opened()}
      fallback={
        <RouteOptionList
          result={props.result}
          highlightedId={props.highlightedId ?? props.result.alternatives[0]?.id}
          headingRef={props.headingRef}
          onOpen={props.onOpen}
          onPreview={props.onPreview}
        />
      }
    >
      {(alternative) => (
        <RouteDetail
          result={props.result}
          alternative={alternative()}
          headingRef={props.headingRef}
          onBack={props.onBack}
        />
      )}
    </Show>
  );
}

const styles = stylex.create({
  chipRow: { alignItems: "center", display: "inline-flex", flexWrap: "wrap", gap: "0.25rem" },
  chipArrow: { color: muted, display: "inline-flex" },
  chipOr: { color: muted, fontSize: "0.75rem" },
  chip: {
    alignItems: "center",
    borderRadius: "0.375rem",
    display: "inline-flex",
    fontSize: "0.8125rem",
    fontVariantNumeric: "tabular-nums",
    fontWeight: 700,
    gap: "0.25rem",
    justifyContent: "center",
    lineHeight: 1,
    minHeight: "1.5rem",
    minWidth: "1.75rem",
    paddingInline: "0.4rem",
  },
  chipLarge: { fontSize: "0.9375rem", minHeight: "1.75rem", paddingInline: "0.5rem" },
  list: { display: "grid", gap: "0.5rem", listStyle: "none", margin: 0, padding: 0 },
  listHeading: {
    color: muted,
    fontSize: "0.8125rem",
    fontWeight: 600,
    margin: "0 0 0.5rem",
    outline: "none",
  },
  card: {
    backgroundColor: "#fff",
    borderColor: hairline,
    borderRadius: "0.75rem",
    borderStyle: "solid",
    borderWidth: "1px",
    color: ink,
    cursor: "pointer",
    display: "grid",
    font: "inherit",
    gap: "0.3rem",
    padding: "0.75rem 2.25rem 0.75rem 0.875rem",
    position: "relative",
    textAlign: "left",
    transition: "border-color 120ms ease, box-shadow 120ms ease, background-color 120ms ease",
    width: "100%",
    ":hover": { borderColor: "#c5ced6", backgroundColor: "#fafbfc" },
    ":focus-visible": { outline: `2px solid ${accent}`, outlineOffset: "2px" },
  },
  cardHighlighted: {
    borderColor: accent,
    boxShadow: `0 0 0 1px ${accent}`,
    ":hover": { borderColor: accent, backgroundColor: "#fff" },
  },
  cardTop: {
    alignItems: "center",
    display: "flex",
    gap: "0.5rem",
    justifyContent: "space-between",
  },
  tag: {
    backgroundColor: accentSoft,
    borderRadius: "999px",
    color: accent,
    flexShrink: 0,
    fontSize: "0.6875rem",
    fontWeight: 700,
    padding: "0.15rem 0.5rem",
  },
  cardHeadline: { fontSize: "1rem", fontWeight: 650, lineHeight: 1.3 },
  cardMeta: { color: muted, fontSize: "0.8125rem", lineHeight: 1.35, margin: 0 },
  cardWalk: {
    alignItems: "center",
    color: muted,
    display: "flex",
    fontSize: "0.8125rem",
    gap: "0.3rem",
  },
  cardChevron: {
    color: "#9aa5b0",
    display: "flex",
    position: "absolute",
    right: "0.625rem",
    top: "50%",
    transform: "translateY(-50%)",
  },
  coverage: {
    borderTopColor: hairline,
    borderTopStyle: "solid",
    borderTopWidth: "1px",
    color: muted,
    display: "grid",
    fontSize: "0.75rem",
    gap: "0.4rem",
    lineHeight: 1.45,
    marginTop: "1rem",
    paddingTop: "0.75rem",
  },
  coverageLead: { alignItems: "flex-start", display: "flex", gap: "0.4rem" },
  coverageDetails: { paddingLeft: "1.35rem" },
  detail: { display: "grid", gap: "0.75rem" },
  detailHeader: { alignItems: "flex-start", display: "flex", gap: "0.5rem" },
  detailHeaderText: { display: "grid", gap: "0.35rem", minWidth: 0 },
  detailHeading: { fontSize: "1.125rem", lineHeight: 1.3, margin: 0, outline: "none" },
  backButton: {
    alignItems: "center",
    backgroundColor: "transparent",
    borderRadius: "999px",
    borderWidth: 0,
    color: ink,
    cursor: "pointer",
    display: "flex",
    flexShrink: 0,
    height: "2.25rem",
    justifyContent: "center",
    marginLeft: "-0.4rem",
    width: "2.25rem",
    ":hover": { backgroundColor: "#eef1f4" },
  },
  timeline: { listStyle: "none", margin: 0, padding: 0 },
  timelineRow: {
    display: "grid",
    gap: "0.75rem",
    gridTemplateColumns: "1.5rem minmax(0, 1fr)",
    minHeight: "2.75rem",
  },
  timelineSpan: { minHeight: "2rem" },
  railColumn: { alignItems: "center", display: "flex", flexDirection: "column" },
  rail: { width: "0.3rem" },
  railStub: { flexShrink: 0, height: "0.35rem" },
  railGrow: { flexGrow: 1, minHeight: "0.5rem" },
  railDotted: {
    backgroundColor: "transparent",
    borderLeftStyle: "dotted",
    borderLeftWidth: "0.2rem",
    width: 0,
  },
  railNone: { backgroundColor: "transparent" },
  node: {
    borderRadius: "999px",
    borderStyle: "solid",
    boxSizing: "border-box",
    flexShrink: 0,
  },
  nodeStop: { backgroundColor: "#fff", borderWidth: "0.2rem", height: "0.9rem", width: "0.9rem" },
  nodeStart: {
    backgroundColor: "#fff",
    borderColor: ink,
    borderWidth: "0.25rem",
    height: "1.05rem",
    width: "1.05rem",
  },
  nodeEnd: {
    backgroundColor: destinationRed,
    borderColor: "#fff",
    borderWidth: "0.2rem",
    boxShadow: `0 0 0 1px ${destinationRed}`,
    height: "1.05rem",
    width: "1.05rem",
  },
  timelineContent: { minWidth: 0, paddingBottom: "0.75rem" },
  placeTitle: { fontSize: "0.9375rem", fontWeight: 650, lineHeight: 1.35, margin: 0 },
  placeSub: { color: muted, fontSize: "0.8125rem", margin: "0.1rem 0 0" },
  rideBody: { display: "grid", gap: "0.35rem", justifyItems: "start", paddingBlock: "0.25rem" },
  rideLine: {
    alignItems: "center",
    columnGap: "0.5rem",
    display: "flex",
    flexWrap: "wrap",
    margin: 0,
    rowGap: "0.25rem",
  },
  rideDirection: { fontSize: "0.875rem", fontWeight: 550 },
  stops: { color: muted, fontSize: "0.8125rem" },
  stopsSummary: {
    alignItems: "center",
    cursor: "pointer",
    display: "inline-flex",
    gap: "0.2rem",
    listStyle: "none",
    paddingBlock: "0.2rem",
    "::-webkit-details-marker": { display: "none" },
  },
  stopGroup: { marginTop: "0.25rem" },
  stopGroupTitle: { color: ink, fontWeight: 600, margin: "0.25rem 0" },
  stopEmpty: { margin: "0.25rem 0" },
  stopList: { display: "grid", gap: "0.2rem", margin: "0.25rem 0 0", paddingLeft: "1.1rem" },
  walkBody: { display: "grid", gap: "0.15rem", paddingBlock: "0.2rem" },
  walkLine: {
    alignItems: "center",
    color: ink,
    display: "flex",
    fontSize: "0.875rem",
    gap: "0.35rem",
    margin: 0,
  },
  walkNote: { color: muted, fontSize: "0.75rem", margin: 0 },
});
