import { For, Show, type JSX } from "solid-js";
import * as stylex from "@stylexjs/stylex";

import type {
  SelectedPlace,
  TransitEndpointCandidate,
} from "../../runtime/route-helper-contracts.js";
import { Icon } from "./icons.js";

const ink = "#16202a";
const muted = "#5b6773";
const hairline = "#e4e8ec";
const accent = "#1a5fb4";

export function RouteLoading(props: { readonly label: string }) {
  return (
    <div role="status" aria-live="polite" {...stylex.props(styles.loading)}>
      <p {...stylex.props(styles.loadingLabel)}>{props.label}</p>
      <For each={[0, 1, 2]}>
        {(index) => (
          <div aria-hidden="true" {...stylex.props(styles.skeletonCard)}>
            <span {...stylex.props(styles.skeletonLine, styles.skeletonChips)} />
            <span {...stylex.props(styles.skeletonLine)} style={{ width: `${70 - index * 12}%` }} />
            <span {...stylex.props(styles.skeletonLine, styles.skeletonShort)} />
          </div>
        )}
      </For>
    </div>
  );
}

export function ActionButton(props: {
  readonly onClick: () => void;
  readonly icon?: Parameters<typeof Icon>[0]["name"];
  readonly primary?: boolean;
  readonly children: JSX.Element;
}) {
  return (
    <button
      type="button"
      onClick={() => props.onClick()}
      {...stylex.props(styles.action, props.primary && styles.actionPrimary)}
    >
      <Show when={props.icon}>{(icon) => <Icon name={icon()} size={18} />}</Show>
      {props.children}
    </button>
  );
}

export function StatusMessage(props: {
  readonly title: string;
  readonly headingRef?: (element: HTMLHeadingElement) => void;
  readonly alert?: boolean;
  readonly children?: JSX.Element;
  readonly actions?: JSX.Element;
}) {
  return (
    <section role={props.alert ? "alert" : undefined} {...stylex.props(styles.status)}>
      <h2 ref={props.headingRef} tabIndex={-1} {...stylex.props(styles.statusTitle)}>
        {props.title}
      </h2>
      <div {...stylex.props(styles.statusBody)}>{props.children}</div>
      <div {...stylex.props(styles.actions)}>{props.actions}</div>
    </section>
  );
}

export function CheckedStops(props: {
  readonly label: string;
  readonly candidates: ReadonlyArray<TransitEndpointCandidate>;
}) {
  return (
    <p {...stylex.props(styles.checked)}>
      <strong>{props.label}:</strong>{" "}
      {props.candidates.length === 0
        ? "tidak ada"
        : props.candidates.map((candidate) => candidate.primaryName).join(", ")}
    </p>
  );
}

export function MissingEndpointPrompt(props: {
  readonly missing: "origin" | "destination";
  readonly known?: SelectedPlace;
  readonly canUseDeviceLocation: boolean;
  readonly onSearch: () => void;
  readonly onUseDeviceLocation: () => void;
  readonly onPickOnMap: () => void;
}) {
  return (
    <StatusMessage
      title={props.missing === "origin" ? "Berangkat dari mana?" : "Mau ke mana?"}
      actions={
        <>
          <Show when={props.canUseDeviceLocation && props.missing === "origin"}>
            <ActionButton primary icon="locate" onClick={props.onUseDeviceLocation}>
              Lokasi saya
            </ActionButton>
          </Show>
          <ActionButton onClick={props.onSearch}>Cari tempat</ActionButton>
          <ActionButton icon="tap" onClick={props.onPickOnMap}>
            Pilih di peta
          </ActionButton>
        </>
      }
    >
      <Show when={props.known}>
        {(known) => (
          <p>
            {props.missing === "origin" ? "Tujuan" : "Berangkat dari"}{" "}
            <strong>{known().displayLabel}</strong>. Pilih{" "}
            {props.missing === "origin" ? "titik awal" : "tujuan"} untuk melihat rute bus.
          </p>
        )}
      </Show>
    </StatusMessage>
  );
}

const shimmer = stylex.keyframes({
  "0%": { opacity: 0.55 },
  "50%": { opacity: 1 },
  "100%": { opacity: 0.55 },
});

const styles = stylex.create({
  loading: { display: "grid", gap: "0.5rem" },
  loadingLabel: { color: muted, fontSize: "0.8125rem", fontWeight: 600, margin: "0 0 0.1rem" },
  skeletonCard: {
    borderColor: hairline,
    borderRadius: "0.75rem",
    borderStyle: "solid",
    borderWidth: "1px",
    display: "grid",
    gap: "0.5rem",
    padding: "0.85rem",
  },
  skeletonLine: {
    animationDuration: "1.2s",
    animationIterationCount: "infinite",
    animationName: shimmer,
    backgroundColor: "#edf0f3",
    borderRadius: "0.3rem",
    display: "block",
    height: "0.8rem",
    width: "60%",
  },
  skeletonChips: { height: "1.4rem", width: "5.5rem" },
  skeletonShort: { width: "40%" },
  status: { color: ink, display: "grid", gap: "0.6rem" },
  statusTitle: { fontSize: "1.0625rem", lineHeight: 1.3, margin: 0, outline: "none" },
  statusBody: {
    color: muted,
    display: "grid",
    fontSize: "0.875rem",
    gap: "0.4rem",
    lineHeight: 1.45,
    ":empty": { display: "none" },
  },
  actions: { display: "flex", flexWrap: "wrap", gap: "0.5rem", ":empty": { display: "none" } },
  action: {
    alignItems: "center",
    backgroundColor: "#fff",
    borderColor: "#cfd6dd",
    borderRadius: "999px",
    borderStyle: "solid",
    borderWidth: "1px",
    color: accent,
    cursor: "pointer",
    display: "inline-flex",
    font: "inherit",
    fontSize: "0.875rem",
    fontWeight: 600,
    gap: "0.35rem",
    minHeight: "2.5rem",
    padding: "0 0.95rem",
    ":hover": { backgroundColor: "#f4f7fb" },
    ":focus-visible": { outline: `2px solid ${accent}`, outlineOffset: "2px" },
  },
  actionPrimary: {
    backgroundColor: accent,
    borderColor: accent,
    color: "#fff",
    ":hover": { backgroundColor: "#174f96" },
  },
  checked: { fontSize: "0.8125rem", margin: 0 },
});
