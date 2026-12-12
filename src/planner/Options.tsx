import { For, Show, createSignal, onMount, type JSX } from "solid-js";
import BusFront from "lucide-solid/icons/bus-front";
import Check from "lucide-solid/icons/check";
import ChevronDown from "lucide-solid/icons/chevron-down";
import Footprints from "lucide-solid/icons/footprints";
import TrainFront from "lucide-solid/icons/train-front";
import X from "lucide-solid/icons/x";

import { defaults, type Mode, type Preferences } from "./model.js";
import { distance, isRail, operator, type Translate } from "./display.js";

export function Modal(props: {
  title: string;
  close: () => void;
  children: JSX.Element;
  t: Translate;
}) {
  let dialog!: HTMLDialogElement;
  onMount(() => dialog.showModal());
  return (
    <dialog
      class="planner-dialog"
      ref={(el) => {
        dialog = el;
      }}
      aria-label={props.title}
      onCancel={(e) => {
        e.preventDefault();
        props.close();
      }}
      onClick={(e) => {
        if (e.target === dialog) props.close();
      }}
    >
      <div class="modal-inner">
        <header>
          <h2>{props.title}</h2>
          <button class="icon-btn" aria-label={props.t("Close", "Tutup")} onClick={props.close}>
            <X size={21} />
          </button>
        </header>
        {props.children}
      </div>
    </dialog>
  );
}

export const withMode = (prefs: Preferences, mode: Mode) => ({
  ...prefs,
  modes: prefs.modes.includes(mode)
    ? prefs.modes.filter((m) => m !== mode)
    : [...prefs.modes, mode],
});

export const modeTitle = (mode: Mode, t: Translate) => {
  if (mode === "airport") return t("Airport train & Skytrain", "KA Bandara & Kalayang");
  if (mode === "jak") return "Mikrotrans (JakLingko)";
  if (mode === "bus") return "TransJakarta non-BRT";
  if (mode === "lrt") return t("LRT Jakarta & Jabodebek", "LRT Jakarta & Jabodebek");
  return operator[mode];
};

export function Options(props: {
  current: Preferences;
  t: Translate;
  close: () => void;
  apply: (p: Preferences) => void;
}) {
  const [draft, setDraft] = createSignal(props.current);
  const t = props.t;
  const modes: readonly Mode[] = ["brt", "bus", "jak", "mrt", "krl", "lrt", "airport"];
  return (
    <Modal title={t("Route filters", "Filter rute")} close={props.close} t={t}>
      <section class="options-body">
        <div class="heading-row">
          <h3>{t("Transport modes", "Moda transportasi")}</h3>
          <button
            class="link"
            onClick={() =>
              setDraft({ ...draft(), modes: draft().modes.length === modes.length ? [] : modes })
            }
          >
            {draft().modes.length === modes.length
              ? t("Clear all", "Hapus semua")
              : t("Select all", "Pilih semua")}
          </button>
        </div>
        <For each={modes}>
          {(mode) => (
            <button
              type="button"
              class="mode-toggle"
              aria-pressed={draft().modes.includes(mode)}
              onClick={() => setDraft(withMode(draft(), mode))}
            >
              <Show when={isRail(mode)} fallback={<BusFront size={19} />}>
                <TrainFront size={19} />
              </Show>
              <span>{modeTitle(mode, t)}</span>
              <i>
                <Check size={14} strokeWidth={3} />
              </i>
            </button>
          )}
        </For>
        <p class="note">
          {t(
            "Walking is always available. Turn off all modes for walking only.",
            "Jalan kaki selalu tersedia. Nonaktifkan semua moda untuk berjalan kaki saja.",
          )}
        </p>
        <h3>
          <Footprints size={18} />
          {t("Walk to or from transit", "Batas jalan kaki tiap ujung")}
        </h3>
        <div class="segments">
          <For each={[300, 600, 1000, 1500, 2000] as const}>
            {(walk) => (
              <button
                aria-pressed={draft().walk === walk}
                onClick={() => setDraft({ ...draft(), walk })}
              >
                {distance(walk)}
              </button>
            )}
          </For>
        </div>
        <p class="note">
          {t("Between rides, walks are capped at", "Jarak jalan kaki saat transit maksimal")}{" "}
          {distance(Math.min(draft().walk, 500))}.
        </p>
        <h3>{t("Maximum transfers", "Maksimal transit")}</h3>
        <div class="segments">
          <For each={[0, 1, 2, 3] as const}>
            {(changes) => (
              <button
                aria-pressed={draft().changes === changes}
                onClick={() => setDraft({ ...draft(), changes })}
              >
                {changes || t("Direct", "Langsung")}
              </button>
            )}
          </For>
        </div>
        <Show when={draft().avoid.length}>
          <h3>{t("Excluded lines", "Rute yang dihindari")}</h3>
          <div class="tags">
            <For each={draft().avoid}>
              {(line) => (
                <button
                  onClick={() =>
                    setDraft({ ...draft(), avoid: draft().avoid.filter((x) => x !== line) })
                  }
                >
                  {line.split(":")[1]?.toUpperCase()} <X size={14} />
                </button>
              )}
            </For>
          </div>
        </Show>
      </section>
      <footer>
        <button class="link" onClick={() => setDraft(defaults)}>
          {t("Reset", "Atur ulang")}
        </button>
        <button class="primary" onClick={() => props.apply(draft())}>
          {t("Apply filters", "Terapkan filter")}
        </button>
      </footer>
    </Modal>
  );
}

export function Sort(props: {
  t: Translate;
  value: Preferences["sort"];
  apply: (sort: Preferences["sort"]) => void;
}) {
  const t = props.t;
  const choices = () => ({
    best: t("Recommended", "Rekomendasi"),
    walk: t("Least walking", "Paling sedikit jalan"),
    changes: t("Fewest transfers", "Paling sedikit transit"),
  });
  return (
    <label class="picker">
      {choices()[props.value]}
      <ChevronDown size={16} />
      <select
        aria-label={t("Sort routes", "Urutkan rute")}
        value={props.value}
        onChange={(e) => {
          const sort = e.currentTarget.value;
          if (sort === "best" || sort === "walk" || sort === "changes") props.apply(sort);
        }}
      >
        <For each={["best", "walk", "changes"] as const}>
          {(sort) => <option value={sort}>{choices()[sort]}</option>}
        </For>
      </select>
    </label>
  );
}
