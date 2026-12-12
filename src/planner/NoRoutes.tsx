import { For, Show } from "solid-js";
import ChevronRight from "lucide-solid/icons/chevron-right";
import MapPinned from "lucide-solid/icons/map-pinned";
import { Duration, ServiceBadge } from "./TripSummary.js";
import { distance, type Translate } from "./display.js";
import type { NearbyStop, StopSuggestion } from "./model.js";
import type { Trip } from "./trips.js";
import "./NoRoutes.css";

export default function NoRoutes(props: {
  t: Translate;
  trip: Trip;
  choices?: readonly StopSuggestion[];
  useStop: (choice: StopSuggestion) => void;
  adjust: () => void;
  expand: () => void;
  expanded: boolean;
  expanding: boolean;
}) {
  const t = props.t;
  const stop = (item: NearbyStop, start: boolean) => (
    <span class="nearby-line">
      <ServiceBadge ride={item.line} />
      <span>
        <strong>
          {start ? t("Start at ", "Mulai dari ") : t("End at ", "Akhiri di ")}
          {item.place.name}
        </strong>
        <small>
          {distance(item.distance)} {t("from", "dari")}{" "}
          {start ? props.trip.origin.name : props.trip.destination.name}
        </small>
      </span>
    </span>
  );
  return (
    <section class="status no-routes">
      <div class="heading-row">
        <h3>
          <MapPinned size={19} />
          {t("No route found", "Rute tidak ditemukan")}
        </h3>
        <button class="link" onClick={props.adjust}>
          {t("Adjust filters", "Ubah filter")}
        </button>
      </div>
      <div role="status">
        <Show
          when={props.choices?.length}
          fallback={
            <p>
              {props.choices
                ? t(
                    "Try a longer walk or allow more services and transfers.",
                    "Coba jalan lebih jauh atau tambahkan moda dan transit.",
                  )
                : t("Checking nearby stops…", "Mencari halte dan stasiun terdekat…")}
            </p>
          }
        >
          <For each={props.choices}>
            {(choice) => (
              <button class="nearby-stop" onClick={() => props.useStop(choice)}>
                <span class="nearby-points">
                  {choice.origin && stop(choice.origin, true)}
                  {choice.destination && stop(choice.destination, false)}
                </span>
                <Duration minutes={choice.minutes} t={t} />
                <ChevronRight size={17} />
              </button>
            )}
          </For>
          <p class="note">
            {t(
              "Distances are straight-line estimates. Trip times exclude travel between your pin and the suggested stop.",
              "Jarak diukur lurus. Waktu perjalanan belum termasuk jarak dari titik pilihan ke halte atau stasiun yang disarankan.",
            )}
          </p>
        </Show>
      </div>
      <Show when={!props.expanded}>
        <button class="link" disabled={props.expanding} onClick={props.expand}>
          {props.expanding
            ? t("Searching…", "Mencari…")
            : t("Search more combinations", "Cari kombinasi lain")}
        </button>
      </Show>
    </section>
  );
}
