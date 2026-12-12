import { For, Show, createMemo, createSignal } from "solid-js";
import BusFront from "lucide-solid/icons/bus-front";
import Check from "lucide-solid/icons/check";
import ChevronDown from "lucide-solid/icons/chevron-down";
import Footprints from "lucide-solid/icons/footprints";
import TrainFront from "lucide-solid/icons/train-front";
import Minus from "lucide-solid/icons/minus";
import X from "lucide-solid/icons/x";

import { otherExclusions, railChoices, selectLines, selectedLines } from "./rail-filters.js";
import { defaults, withMode, walkLimits, type Mode, type Preferences } from "./model.js";
import { distance, isRail, operator, type Translate } from "./display.js";
import "./Options.css";

export const modeTitle = (mode: Mode, t: Translate) => {
  if (mode === "airport") return t("Airport train & Skytrain", "KA Bandara & Kalayang");
  if (mode === "jak") return "Mikrotrans (JakLingko)";
  if (mode === "bus") return "TransJakarta non-BRT";
  if (mode === "lrt") return "LRT Jakarta & Jabodebek";
  if (mode === "mrt") return t("MRT Jakarta · North–South", "MRT Jakarta · Utara–Selatan");
  return operator[mode];
};

function ModeChoice(props: {
  mode: Mode;
  t: Translate;
  draft: Preferences;
  update: (next: Preferences) => void;
}) {
  const mode = props.mode;
  const lines = railChoices.filter((line) => line.mode === mode);
  const [open, setOpen] = createSignal(false);
  const selected = createMemo(() => selectedLines(props.draft, mode));
  const active = () =>
    lines.length ? selected().length === lines.length : props.draft.modes.includes(mode);
  const partial = () => !active() && selected().length > 0;
  const label = () => modeTitle(mode, props.t);
  const multiple = lines.length > 1;
  return (
    <>
      <div class="mode-row">
        <Show when={multiple}>
          <button
            type="button"
            class="rail-expand"
            aria-expanded={open()}
            aria-controls={"lines-" + mode}
            onClick={() => setOpen(!open())}
          >
            <TrainFront size={19} />
            <span>{label()}</span>
            <small>
              {selected().length}/{lines.length}
            </small>
            <ChevronDown size={15} />
          </button>
        </Show>
        <button
          type="button"
          class="mode-toggle"
          aria-label={multiple ? props.t("All ", "Semua ") + label() : label()}
          aria-pressed={partial() ? "mixed" : active()}
          onClick={() =>
            props.update(
              lines.length
                ? selectLines(props.draft, mode, active() ? [] : lines)
                : withMode(props.draft, mode),
            )
          }
        >
          <Show when={!multiple}>
            <Show
              when={lines[0]}
              fallback={
                <Show when={isRail(mode)} fallback={<BusFront size={19} />}>
                  <TrainFront size={19} />
                </Show>
              }
            >
              {(line) => (
                <span class="rail-key" style={{ background: line().color }}>
                  {line().mapCode}
                </span>
              )}
            </Show>
            <span>{label()}</span>
          </Show>
          <i>
            <Show when={partial()} fallback={<Check size={14} strokeWidth={3} />}>
              <Minus size={14} strokeWidth={3} />
            </Show>
          </i>
        </button>
      </div>
      <Show when={multiple}>
        <div class="rail-choices" id={"lines-" + mode} hidden={!open()}>
          <For each={lines}>
            {(line) => {
              const on = () => selected().includes(line);
              return (
                <button
                  type="button"
                  class="mode-toggle"
                  aria-pressed={on()}
                  onClick={() =>
                    props.update(
                      selectLines(
                        props.draft,
                        mode,
                        on() ? selected().filter((item) => item !== line) : [...selected(), line],
                      ),
                    )
                  }
                >
                  <span class="rail-key" style={{ background: line.color }}>
                    {line.mapCode}
                  </span>
                  <span>{line.name}</span>
                  <i>
                    <Check size={14} strokeWidth={3} />
                  </i>
                </button>
              );
            }}
          </For>
        </div>
      </Show>
    </>
  );
}

export default function Options(props: {
  current: Preferences;
  t: Translate;
  apply: (p: Preferences) => void;
}) {
  const [draft, setDraft] = createSignal(props.current);
  const t = props.t;
  const modes: readonly Mode[] = ["brt", "bus", "jak", "mrt", "krl", "lrt", "airport"];
  const excluded = createMemo(() => otherExclusions(draft()));
  const all = () =>
    modes.every((mode) => draft().modes.includes(mode)) &&
    draft().avoid.length === excluded().length;
  return (
    <>
      <section class="options-body">
        <div class="heading-row">
          <h3>{t("Transport modes", "Moda transportasi")}</h3>
          <button
            class="link"
            onClick={() => setDraft({ ...draft(), modes: all() ? [] : modes, avoid: excluded() })}
          >
            {all() ? t("Clear all", "Hapus semua") : t("Select all", "Pilih semua")}
          </button>
        </div>
        <For each={modes}>
          {(mode) => <ModeChoice mode={mode} t={t} draft={draft()} update={setDraft} />}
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
        <div class="segments walk-limits">
          <For each={walkLimits}>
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
        <Show when={excluded().length}>
          <h3>{t("Excluded lines", "Rute yang dihindari")}</h3>
          <div class="tags">
            <For each={excluded()}>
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
    </>
  );
}
