import { For, Show } from "solid-js";
import ArrowLeft from "lucide-solid/icons/arrow-left";
import Bookmark from "lucide-solid/icons/bookmark";
import BusFront from "lucide-solid/icons/bus-front";
import ChevronDown from "lucide-solid/icons/chevron-down";
import ChevronRight from "lucide-solid/icons/chevron-right";
import CircleMinus from "lucide-solid/icons/circle-minus";
import Footprints from "lucide-solid/icons/footprints";
import Share2 from "lucide-solid/icons/share-2";
import TrainFront from "lucide-solid/icons/train-front";
import { lineId, type Itinerary, type Point, type Ride } from "./model.js";
import {
  badge,
  changesText,
  distance,
  isRail,
  operator,
  routeColor,
  serviceTitle,
  walkingTime,
  type Translate,
} from "./display.js";
import type { PlannerPlace } from "./places.js";

export function ServiceBadge(props: { ride: Ride; short?: boolean }) {
  return (
    <span class="service" title={props.ride.name} style={{ background: routeColor(props.ride) }}>
      <Show when={isRail(props.ride.mode)} fallback={<BusFront size={15} strokeWidth={2.25} />}>
        <TrainFront size={15} strokeWidth={2.25} />
      </Show>
      {props.short ? badge(props.ride) : serviceTitle(props.ride)}
    </span>
  );
}
export function Duration(props: { minutes: number; t: Translate }) {
  return (
    <span class="duration">
      <Show when={props.minutes >= 60}>
        {Math.floor(props.minutes / 60)}
        <small>{props.t("hr", "jam")}</small>{" "}
      </Show>
      <Show when={props.minutes % 60 || !props.minutes}>
        {props.minutes % 60}
        <small>{props.t("min", "mnt")}</small>
      </Show>
    </span>
  );
}
interface Common {
  t: Translate;
  trip: Itinerary;
  saved: boolean;
  save: () => void;
}
const Save = (props: Common) => (
  <button
    class="icon-btn book"
    aria-pressed={props.saved}
    title={
      props.saved
        ? props.t("Remove from saved", "Hapus dari tersimpan")
        : props.t("Save route", "Simpan rute")
    }
    onClick={props.save}
  >
    <Bookmark size={19} fill={props.saved ? "currentColor" : "none"} />
  </button>
);
const Walk = (props: { meters: number; t: Translate }) => (
  <span class="walk-symbol" title={distance(props.meters)}>
    <Footprints size={16} />
    {walkingTime(props.meters)} {props.t("min", "mnt")}
  </span>
);

export function RouteCard(
  props: Common & { selected: boolean; note?: string; show: () => void; detail: () => void },
) {
  const t = props.t;
  return (
    <article class="journey" classList={{ selected: props.selected }}>
      <button class="route-preview" aria-pressed={props.selected} onClick={props.show}>
        <span class="card-heading">
          <Duration minutes={props.trip.minutes} t={t} />
          <Show when={props.note}>
            <span class="highlight">{props.note}</span>
          </Show>
        </span>
        <span class="way">
          <For each={props.trip.rides}>
            {(ride, i) => (
              <>
                <Show when={i() > 0}>
                  <ChevronRight size={14} />
                </Show>
                <Show when={ride.walkBefore >= 40 && i() === 0 && props.trip.rides.length <= 2}>
                  <Walk meters={ride.walkBefore} t={t} />
                  <ChevronRight size={14} />
                </Show>
                <ServiceBadge ride={ride} />
              </>
            )}
          </For>
          <Show when={props.trip.walkAfter >= 40 && props.trip.rides.length <= 2}>
            <Show when={props.trip.rides.length}>
              <ChevronRight size={14} />
            </Show>
            <Walk meters={props.trip.walkAfter} t={t} />
          </Show>
          <Show when={!props.trip.rides.length && props.trip.walkAfter < 40}>
            <Walk meters={props.trip.walkAfter} t={t} />
          </Show>
        </span>
        <span class="card-meta">
          <span class="card-changes">
            <span>{changesText(props.trip.rides.length, t)}</span>{" "}
            <Show when={props.trip.rides.length > 1}>
              <span class="interchanges">
                via{" "}
                {props.trip.rides
                  .slice(0, -1)
                  .map((ride) => ride.stops.at(-1)?.name)
                  .join(" · ")}
              </span>
            </Show>
          </span>
          <span class="card-stat">
            <b>·</b> {distance(props.trip.walking)} {t("walk", "jalan kaki")}
          </span>
          <Show when={props.trip.rides.some((r) => r.limited || r.premium)}>
            <span class="card-stat">
              <b>·</b> {t("Check service", "Cek layanan")}
            </span>
          </Show>
        </span>
      </button>
      <Save {...props} />
      <button class="link detail-link" onClick={props.detail}>
        {t("Details", "Detail")}
        <ChevronRight size={15} />
      </button>
    </article>
  );
}

const serviceHours = (service: NonNullable<Ride["service"]>, t: Translate) => {
  const clock = (seconds: number) =>
    String(Math.floor(seconds / 3600)).padStart(2, "0") +
    ":" +
    String(Math.floor(seconds / 60) % 60).padStart(2, "0");
  const days = service.days;
  const dayNames = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
  const label = (day: string) =>
    t(
      day.slice(0, 3),
      ["Sen", "Sel", "Rab", "Kam", "Jum", "Sab", "Min"][dayNames.indexOf(day)] ?? day,
    );
  const schedule = days.length === 7 ? t("Daily", "Setiap hari") : days.map(label).join(", ");
  return (
    schedule +
    " · " +
    (service.start === 0 && service.end >= 86399
      ? t("24 hours", "24 jam")
      : clock(service.start) + "–" + clock(service.end) + " WIB")
  );
};

export function RouteDetail(
  props: Common & {
    origin: PlannerPlace;
    destination: PlannerPlace;
    close: () => void;
    share: () => void;
    avoid: (line: string) => void;
  },
) {
  const t = props.t;
  const walk = (meters: number, from: Point | undefined, to: Point | undefined) => (
    <div class="walk-step">
      <Footprints size={18} />
      {t("Walk", "Jalan kaki")} {distance(meters)} · {walkingTime(meters)} {t("min", "mnt")}
      <Show when={from && to && meters >= 40}>
        <a
          target="_blank"
          rel="noopener noreferrer"
          href={`https://www.openstreetmap.org/directions?engine=fossgis_osrm_foot&route=${from?.lat},${from?.lon};${to?.lat},${to?.lon}`}
        >
          {t("Walking map", "Peta jalan kaki")} ↗
        </a>
      </Show>
    </div>
  );
  return (
    <div class="directions">
      <header class="heading-row">
        <button class="link" onClick={props.close}>
          <ArrowLeft size={18} />
          {t("All routes", "Semua rute")}
        </button>
        <div class="actions">
          <button class="icon-btn" title={t("Share route", "Bagikan rute")} onClick={props.share}>
            <Share2 size={18} />
          </button>
          <Save {...props} />
        </div>
      </header>
      <h2>
        <Duration minutes={props.trip.minutes} t={t} />{" "}
        <span>
          {changesText(props.trip.rides.length, t)} · {distance(props.trip.walking)}{" "}
          {t("walk", "jalan kaki")}
        </span>
      </h2>
      <div class="timeline">
        <Show
          when={
            !props.trip.rides.length ||
            props.trip.rides[0]?.walkBefore ||
            props.origin.name !== props.trip.rides[0]?.stops[0]?.name
          }
        >
          <h3 class="origin-stop">{props.origin.name}</h3>
        </Show>
        <For each={props.trip.rides}>
          {(ride, i) => (
            <>
              <Show
                when={ride.walkBefore > 0}
                fallback={
                  <Show when={i() > 0}>
                    <div class="walk-step">{t("Change lines", "Pindah jalur")}</div>
                  </Show>
                }
              >
                {walk(
                  ride.walkBefore,
                  props.trip.rides[i() - 1]?.stops.at(-1) ?? props.origin,
                  ride.stops[0],
                )}
              </Show>
              <section class="ride" style={{ "--route": routeColor(ride) }}>
                <h4>{ride.stops[0]?.name}</h4>
                <div class="ride-line">
                  <ServiceBadge ride={ride} short />{" "}
                  {isRail(ride.mode) ? ride.name : operator[ride.mode]}
                </div>
                <p>
                  {t("Toward", "Arah")} <strong>{ride.direction}</strong>
                </p>
                <Show when={ride.checkStops}>
                  <p class="warn">
                    {t(
                      "Before boarding, confirm this service stops at ",
                      "Sebelum naik, pastikan bus ini berhenti di ",
                    )}
                    {ride.stops.at(-1)?.name}.
                  </p>
                </Show>
                <Show when={ride.service} keyed>
                  {(service) => (
                    <p class="hours">
                      {t("Published service", "Jadwal layanan")} · {serviceHours(service, t)}
                    </p>
                  )}
                </Show>
                <Show when={ride.code === "basoetta"}>
                  <p class="warn">
                    {t(
                      "Separate train ticket. Check the latest departures with KAI Commuter.",
                      "Tiket kereta terpisah. Cek jadwal terbaru di KAI Commuter.",
                    )}
                  </p>
                </Show>
                <Show when={ride.code === "skytrain"}>
                  <p>
                    {t(
                      "Follow the airport signs for Kalayang / Skytrain.",
                      "Ikuti petunjuk Kalayang / Skytrain di bandara.",
                    )}
                  </p>
                </Show>
                <Show when={ride.limited}>
                  <p class="warn">
                    {t(
                      "Limited service. Check operating hours.",
                      "Layanan terbatas. Cek jam operasi.",
                    )}
                  </p>
                </Show>
                <Show when={ride.premium}>
                  <p class="warn">{t("Premium fare", "Tarif premium")}</p>
                </Show>
                <details>
                  <summary>
                    {ride.stops.length - 1}{" "}
                    {t(ride.stops.length === 2 ? "stop" : "stops", "pemberhentian")} ·{" "}
                    {Math.max(1, Math.round(ride.seconds / 60))} {t("min", "mnt")}
                    <ChevronDown size={15} />
                  </summary>
                  <ol>
                    <For each={ride.stops.slice(1)}>{(stop) => <li>{stop.name}</li>}</For>
                  </ol>
                </details>
                <h4>{ride.stops.at(-1)?.name}</h4>
              </section>
              <button class="avoid" onClick={() => props.avoid(lineId(ride))}>
                <CircleMinus size={14} />
                {t("Find routes without", "Cari rute tanpa")}{" "}
                {isRail(ride.mode) ? ride.name : ride.code}
              </button>
            </>
          )}
        </For>
        <Show when={props.trip.walkAfter > 0}>
          {walk(
            props.trip.walkAfter,
            props.trip.rides.at(-1)?.stops.at(-1) ?? props.origin,
            props.destination,
          )}
        </Show>
        <Show
          when={
            !props.trip.rides.length ||
            props.trip.walkAfter ||
            props.destination.name !== props.trip.rides.at(-1)?.stops.at(-1)?.name
          }
        >
          <h3 class="end-stop">{props.destination.name}</h3>
        </Show>
      </div>
      <p class="note">
        {t(
          "Estimates include waiting and transfers. Walking distances are straight lines. Check crossings, station access and operating hours before you go.",
          "Perkiraan mencakup waktu tunggu dan transit. Jarak jalan kaki dihitung lurus. Cek penyeberangan, akses stasiun, dan jam operasi.",
        )}
      </p>
    </div>
  );
}
