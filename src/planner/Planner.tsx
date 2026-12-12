import {
  For,
  Match,
  Show,
  Suspense,
  Switch,
  batch,
  createEffect,
  createMemo,
  createSignal,
  lazy,
  onCleanup,
  onMount,
} from "solid-js";
import ArrowDownUp from "lucide-solid/icons/arrow-down-up";
import ArrowRight from "lucide-solid/icons/arrow-right";
import Bookmark from "lucide-solid/icons/bookmark";
import ChevronDown from "lucide-solid/icons/chevron-down";
import CircleHelp from "lucide-solid/icons/circle-help";
import Clock3 from "lucide-solid/icons/clock-3";
import Crosshair from "lucide-solid/icons/crosshair";
import Globe2 from "lucide-solid/icons/globe-2";
import Info from "lucide-solid/icons/info";
import MapPin from "lucide-solid/icons/map-pin";
import MapPinned from "lucide-solid/icons/map-pinned";
import Plus from "lucide-solid/icons/plus";
import RotateCcw from "lucide-solid/icons/rotate-ccw";
import Search from "lucide-solid/icons/search";
import SlidersHorizontal from "lucide-solid/icons/sliders-horizontal";
import Trash2 from "lucide-solid/icons/trash-2";
import X from "lucide-solid/icons/x";

import {
  defaults,
  withMode,
  type Itinerary,
  type Point,
  type Preferences,
  type RequestMessage,
  type ResponseMessage,
  type Station,
} from "./model.js";
import { airportStation, terminals } from "./airport.js";
import { examples } from "./examples.js";
import type { PlannerPlace } from "./places.js";
import {
  asQuery,
  fromQuery,
  persist,
  readSettings,
  readTrips,
  sameRoute,
  sameTrip,
  sample,
  type Draft,
  type Trip,
} from "./trips.js";
import { Picker } from "./Picker.js";
import { Modal } from "./Modal.js";
import { Duration, RouteCard, RouteDetail, ServiceBadge } from "./RouteCards.js";
import { savedLineTitle, type Translate } from "./display.js";
import {
  currentHistoryView,
  enterHistoryView,
  leaveHistoryView,
  replaceHistorySearch,
} from "../features/passenger/ui-history.js";

const Options = lazy(() => import("./Options.js"));
const TripMap = lazy(() => import("./TripMap.js"));
const initialChoices = 3;
type Field = "origin" | "destination";
type Panel = "recent" | "saved" | "info" | "filters";
const quick: PlannerPlace[] = [
  sample.origin,
  sample.destination,
  {
    id: "monas",
    name: "Monumen Nasional",
    lat: -6.1754024,
    lon: 106.8271692,
    detail: "Jakarta Pusat",
  },
  { id: "gbk", name: "Gelora Bung Karno", lat: -6.218612, lon: 106.8025541, detail: "Senayan" },
  {
    id: "grand-indonesia",
    name: "Grand Indonesia",
    lat: -6.1957601,
    lon: 106.8214547,
    detail: "Jakarta Pusat",
  },
  {
    id: "krl:manggarai",
    name: "Manggarai",
    lat: -6.209264,
    lon: 106.8489045,
    detail: "KRL Commuter Line",
  },
];

const Title = () => (
  <div class="wordmark">
    <img alt="" width="37" height="37" src="/transit.svg" />
    <strong>Transit</strong>
    <span>Jakarta</span>
  </div>
);

export default function Planner() {
  const [language, setLanguage] = createSignal<"en" | "id">("en");
  const t: Translate = (en, id) => (language() === "id" ? id : en);
  const [mounted, setMounted] = createSignal(false);
  const [panel, setPanel] = createSignal<Panel>();
  const [full, setFull] = createSignal(false);
  const [folded, setFolded] = createSignal(false);
  const [draft, setDraft] = createSignal<Draft>(sample);
  const prefs = () => draft().preferences;
  const [stops, setStops] = createSignal<readonly Station[]>([]);
  const [routes, setRoutes] = createSignal<readonly Itinerary[]>([]);
  const [selected, setSelected] = createSignal<string>();
  const [details, setDetails] = createSignal(false);
  const [status, setStatus] = createSignal<"loading" | "ready" | "failed" | "expanding">("loading");
  const [limit, setLimit] = createSignal(initialChoices);
  const [expanded, setExpanded] = createSignal(false);
  const [recent, setRecent] = createSignal<readonly Trip[]>([]);
  const [saved, setSaved] = createSignal<readonly Trip[]>([]);
  const [notice, setNotice] = createSignal("");
  const [focus, setFocus] = createSignal<Field>();
  const [picking, setPicking] = createSignal<Field>();
  const [point, setPoint] = createSignal<PlannerPlace>();
  const [text, setText] = createSignal("");
  const [matches, setMatches] = createSignal<readonly PlannerPlace[]>([]);
  const [busy, setBusy] = createSignal(false);
  const [active, setActive] = createSignal(0);
  const current = createMemo(() => routes().find((r) => r.id === selected()) ?? routes()[0]);
  const comparison = createMemo(() => routes().slice(0, initialChoices));
  const complete = createMemo<Trip | undefined>(() => {
    const { origin, destination, preferences } = draft();
    if (origin && destination) return { origin, destination, preferences };
  });
  const hasOptions = () =>
    prefs().walk !== defaults.walk ||
    prefs().changes !== defaults.changes ||
    prefs().avoid.length > 0 ||
    defaults.modes.some((mode) => !prefs().modes.includes(mode));
  const suggestedText = createMemo(() => (focus() ? text().trim() : ""));
  const [waitingForLocal, setWaitingForLocal] = createSignal(false);
  const shortcuts = createMemo(() =>
    [...recent().flatMap((trip) => [trip.origin, trip.destination]), ...quick]
      .filter((place, i, all) => all.findIndex((x) => x.name === place.name) === i)
      .slice(0, 7),
  );
  const choices = () => (suggestedText() ? matches() : shortcuts());
  const inputs: Partial<Record<Field, HTMLInputElement>> = {};
  let worker: Worker | undefined;
  const post = (request: RequestMessage) => worker?.postMessage(request);
  const [examplePlaces, setExamplePlaces] = createSignal<ReadonlyMap<string, PlannerPlace>>();
  let lookupId = 0;
  let serial = 0,
    locating = 0;
  let list!: HTMLElement;
  let form!: HTMLDivElement;
  let noticeTimer: ReturnType<typeof setTimeout> | undefined;
  const alert = (message: string) => {
    setNotice(message);
    clearTimeout(noticeTimer);
    noticeTimer = setTimeout(() => setNotice(""), 3800);
  };
  const store = (name: string, value: unknown) => {
    if (!persist(name, value))
      alert(
        t(
          "Storage unavailable. Changes are temporary.",
          "Penyimpanan tidak tersedia. Perubahan hanya sementara.",
        ),
      );
  };

  const plan = (more = false, sorting = false) => {
    const trip = complete();
    const id = ++serial;
    if (!more) {
      batch(() => {
        setExpanded(false);
        setFolded(false);
        if (!sorting) setRoutes([]);
        setLimit(initialChoices);
        setSelected(draft().route);
        setStatus(trip && !sorting ? "loading" : "ready");
      });
      if (list) list.scrollTop = 0;
    } else setStatus("expanding");
    if (!trip || !worker || !stops().length) return;
    post({ type: "plan", id, query: { ...trip, deeper: more } });
  };

  const connect = () => {
    worker?.terminate();
    setStops([]);
    setExamplePlaces(undefined);
    setStatus("loading");
    try {
      worker = new Worker(new URL("./planner.worker.ts", import.meta.url), { type: "module" });
      worker.onerror = () => setStatus("failed");
      worker.onmessage = (e: MessageEvent<ResponseMessage>) => {
        const message = e.data;
        if (message.type === "ready") {
          setStops(message.stops);
          plan();
          return;
        }
        if (message.type === "examples") {
          setExamplePlaces(message.places);
          return;
        }
        if (message.type === "suggestions") {
          if (message.id !== lookupId) return;
          // Keep the previous list visible, but inert, until there are current
          // choices or the geocoder confirms an empty result.
          if (message.pending && !message.matches.length) return;
          // Structured cloning gives the worker's second response new object
          // identities. Reuse unchanged rows so a pending click keeps its target.
          const previous = matches();
          const highlighted = previous[active()];
          batch(() => {
            setMatches(message.matches.map((p) => previous.find((old) => old.id === p.id) ?? p));
            setBusy(message.pending);
            setWaitingForLocal(false);
            if (highlighted && active() > 0)
              setActive(
                Math.max(
                  0,
                  message.matches.findIndex((p) => p.id === highlighted.id),
                ),
              );
          });
          return;
        }
        if (message.id !== undefined && message.id !== serial) return;
        if (message.type === "failure") {
          setStatus("failed");
          return;
        }
        const more = status() === "expanding";
        // Keep the visible choices in place. Merge the new search with unshown
        // results by identity so the next page includes newly discovered trips.
        let next = [...message.journeys];
        if (more) {
          const visible = routes().slice(0, limit());
          const ordered = new Map(visible.map((r) => [r.id, r]));
          for (const trip of [...message.journeys, ...routes()]) {
            if (!ordered.has(trip.id)) ordered.set(trip.id, trip);
          }
          next = [...ordered.values()];
          if (prefs().sort === "walk") next.sort((a, b) => a.walking - b.walking);
          if (prefs().sort === "changes") next.sort((a, b) => a.rides.length - b.rides.length);
        }
        batch(() => {
          setRoutes(next);
          setExpanded(more);
          setStatus("ready");
          if (more) setLimit((v) => v + 5);
        });
        const wanted = draft().route;
        if (wanted && !next.some((r) => r.id === wanted)) {
          if (!more) {
            plan(true);
            return;
          }
          alert(
            t(
              "That route is unavailable. Showing the closest match.",
              "Rute tersebut tidak ada. Menampilkan rute terdekat.",
            ),
          );
        }
        const index = next.findIndex((r) => r.id === selected());
        if (index >= limit()) setLimit(index + 1);
      };
    } catch {
      setStatus("failed");
    }
  };

  const closeViews = () => {
    ++locating;
    setFocus(undefined);
    setPicking(undefined);
    setPoint(undefined);
    setFull(false);
  };
  const closeDetail = () => {
    setDetails(false);
    leaveHistoryView();
  };
  let afterDetail: (() => void) | undefined;
  const update = (next: Draft, remember = true) => {
    closeViews();
    if (currentHistoryView() === "detail") {
      // back() is asynchronous. Apply new filters to the list entry once
      // navigation finishes so popstate can't overwrite a line exclusion.
      afterDetail = () => update(next, remember);
      closeDetail();
      return;
    }
    // Update the endpoints and invalidate the old journeys together. Otherwise
    // the map briefly fits the new places to the previous route and fetches
    // an entire intermediate viewport before the worker can reply.
    // Changing the sort order leaves the current options valid. Keep them
    // and the focused menu trigger mounted while the worker re-ranks them.
    const sorting =
      routes().length > 0 &&
      next.origin === draft().origin &&
      next.destination === draft().destination &&
      next.preferences.sort !== prefs().sort;
    batch(() => {
      setDetails(false);
      setDraft(next);
      setPanel(undefined);
      plan(false, sorting);
    });
    replaceHistorySearch(asQuery(next));
    const trip = complete();
    if (remember && trip) {
      const items = [trip, ...recent().filter((x) => !sameTrip(trip, x))].slice(0, 10);
      setRecent(items);
      store("recent", items);
    }
  };
  const changePreferences = (preferences: Preferences) => {
    store("settings", preferences);
    update({ ...draft(), preferences, route: undefined }, false);
  };
  const choose = (field: Field, place?: PlannerPlace) => {
    update({ ...draft(), [field]: place, route: undefined });
    if (place) {
      const other = field === "origin" ? "destination" : "origin";
      if (!draft()[other]) inputs[other]?.focus();
    }
  };
  const edit = (field: Field) => {
    ++locating;
    setFocus(field);
    setText("");
    setActive(0);
    setMatches(shortcuts());
    setPoint(undefined);
  };
  const useLocation = (field: Field) => {
    if (!navigator.geolocation) {
      alert(t("Location is unavailable.", "Lokasi tidak tersedia."));
      return;
    }
    const attempt = ++locating;
    alert(t("Finding your location…", "Mencari lokasi…"));
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        if (attempt !== locating) return;
        setNotice("");
        choose(field, {
          id: "device",
          name: t("My location", "Lokasi saya"),
          detail: "GPS",
          lat: coords.latitude,
          lon: coords.longitude,
        });
      },
      () => {
        if (attempt === locating)
          alert(
            t(
              "Couldn’t locate you. Allow location access or pick on the map.",
              "Lokasi tidak ditemukan. Izinkan akses atau pilih di peta.",
            ),
          );
      },
      { timeout: 10000, maximumAge: 60000, enableHighAccuracy: true },
    );
  };
  const pick = (p: Point) => {
    const field = picking() ?? focus();
    const station = "name" in p && typeof p.name === "string" ? p.name : undefined;
    const place = {
      id: "map:" + p.lat + "," + p.lon,
      name: station ?? t("Dropped pin", "Pin peta"),
      detail: p.lat.toFixed(5) + ", " + p.lon.toFixed(5),
      lat: p.lat,
      lon: p.lon,
    };
    if (field) choose(field, place);
    else setPoint(place);
  };
  const select = (route: Itinerary) => {
    setSelected(route.id);
    replaceHistorySearch(asQuery({ ...draft(), route: route.id }));
  };
  const open = (route: Itinerary) => {
    select(route);
    setDetails(true);
    enterHistoryView("detail");
    list.scrollTop = 0;
  };
  const isSaved = (route: Itinerary) => {
    const trip = complete();
    return !!trip && saved().some((x) => sameRoute(x, { ...trip, route: route.id }));
  };
  const save = (route: Itinerary) => {
    const trip = complete();
    if (!trip) return;
    const item = { ...trip, route: route.id };
    const items = isSaved(route) ? saved().filter((x) => !sameRoute(x, item)) : [item, ...saved()];
    setSaved(items);
    store("saved", items);
  };
  const share = async () => {
    const url = window.location.href;
    try {
      if (navigator.share) await navigator.share({ url });
      else {
        await navigator.clipboard.writeText(url);
        alert(t("Route link copied", "Tautan rute disalin"));
      }
    } catch (error) {
      if (!(error instanceof DOMException && error.name === "AbortError"))
        window.prompt(t("Copy this trip link", "Salin tautan ini"), url);
    }
  };

  onMount(() => {
    const initial = fromQuery(window.location.search, readSettings());
    setDraft(initial);
    setRecent(readTrips("recent"));
    setSaved(readTrips("saved"));
    try {
      if (localStorage.getItem("transit.lang") === '"id"') setLanguage("id");
    } catch {
      /* Storage is optional. */
    }
    document.documentElement.lang = language();
    setMounted(true);
    connect();
    const pop = () => {
      closeViews();
      setDetails(currentHistoryView() === "detail");
      const pending = afterDetail;
      afterDetail = undefined;
      if (pending) {
        pending();
        return;
      }
      const next = fromQuery(window.location.search, readSettings());
      if (asQuery({ ...next, route: undefined }) !== asQuery({ ...draft(), route: undefined })) {
        batch(() => {
          setDraft(next);
          plan();
        });
      }
    };
    const outside = (e: PointerEvent) => {
      if (focus() && e.target instanceof Node && !form.contains(e.target)) {
        setFocus(undefined);
        ++locating;
      }
    };
    const escape = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || panel() || point()) return;
      if (focus() || picking() || full()) {
        closeViews();
        (document.activeElement as HTMLElement | null)?.blur();
      } else if (details()) closeDetail();
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape);
    window.addEventListener("popstate", pop);
    onCleanup(() => {
      ++locating;
      worker?.terminate();
      clearTimeout(noticeTimer);
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", escape);
      window.removeEventListener("popstate", pop);
    });
  });

  createEffect(() => {
    const query = suggestedText();
    const id = ++lookupId;
    setBusy(!!query);
    setWaitingForLocal(!!query);
    if (!query) setMatches(shortcuts());
    // Repeat a query typed during startup once official stops are available.
    stops();
    // An empty query also cancels a pending geocoder request on blur or clear.
    post({ type: "suggest", id, text: query });
  });

  const endpoint = (field: Field) => {
    const title = () =>
      field === "origin" ? t("Starting point", "Titik awal") : t("Destination", "Tujuan");
    return (
      <div class="entry" classList={{ focused: focus() === field }}>
        <Show
          when={field === "origin"}
          fallback={<MapPin size={20} fill="#ef514b" color="#ef514b" class="pin" />}
        >
          <span class="dot" />
        </Show>
        <input
          ref={(el) => {
            inputs[field] = el;
          }}
          type="text"
          role="combobox"
          autocomplete="off"
          aria-label={title()}
          aria-expanded={focus() === field}
          aria-controls="places"
          aria-activedescendant={
            focus() === field && !waitingForLocal() && choices()[active()]
              ? "place-" + active()
              : undefined
          }
          maxlength={120}
          placeholder={
            focus() === field ? t("Search a place or stop", "Cari tempat atau halte") : title()
          }
          value={focus() === field ? text() : (draft()[field]?.name ?? "")}
          onFocus={() => edit(field)}
          onClick={() => {
            if (focus() !== field) edit(field);
          }}
          onInput={(e) => {
            setText(e.currentTarget.value);
            setActive(0);
          }}
          onKeyDown={(e) => {
            if (waitingForLocal() || e.isComposing) return;
            if (e.key === "Enter" && choices()[active()]) {
              e.preventDefault();
              choose(field, choices()[active()]);
              e.currentTarget.blur();
            }
            if (e.key === "ArrowDown" || e.key === "ArrowUp") {
              e.preventDefault();
              const count = choices().length;
              if (count) {
                setActive((active() + (e.key === "ArrowDown" ? 1 : -1) + count) % count);
                document.getElementById("place-" + active())?.scrollIntoView({ block: "nearest" });
              }
            }
          }}
        />
        <Show when={focus() !== field && draft()[field]?.name}>
          {(name) => (
            <span class="place-value" aria-hidden="true">
              {name()}
            </span>
          )}
        </Show>
        <Show when={draft()[field] || focus() === field}>
          <button
            class="clear icon-btn"
            aria-label={t("Clear ", "Hapus ") + title()}
            onClick={() => {
              if (focus() === field && text()) {
                setText("");
                inputs[field]?.focus();
              } else {
                choose(field);
                inputs[field]?.focus();
              }
            }}
          >
            <X size={16} />
          </button>
        </Show>
      </div>
    );
  };
  // A recent or shared trip can still point at a neighbourhood whose name
  // matches a station. Offer the station without silently moving a chosen pin.
  const stationAlternative = (field: Field) => {
    const place = draft()[field];
    if (!place?.id.startsWith("geocode:")) return;
    const stop = stops().find((s) => s.name === place.name);
    if (stop) return { ...stop, detail: t("Transit stop", "Halte atau stasiun") };
  };
  const tryTrips = () => {
    createEffect(() => {
      if (stops().length && !examplePlaces()) post({ type: "examples" });
    });
    return (
      <div class="examples">
        <h3>{t("Try a trip", "Contoh perjalanan")}</h3>
        <For each={examples}>
          {([from, to]) => (
            <button
              class="link"
              disabled={!examplePlaces()?.has(from) || !examplePlaces()?.has(to)}
              onClick={() => {
                const origin = examplePlaces()?.get(from),
                  destination = examplePlaces()?.get(to);
                if (origin && destination) update({ origin, destination, preferences: prefs() });
              }}
            >
              {from} <ArrowRight size={15} /> {to}
            </button>
          )}
        </For>
      </div>
    );
  };
  const labelFor = (trip: Itinerary, i: number) => {
    if (i === 0 && prefs().sort === "best") return t("Best match", "Pilihan terbaik");
    if (
      i < 4 &&
      trip.walking === Math.min(...routes().map((x) => x.walking)) &&
      routes().length > 1
    )
      return t("Least walking", "Minim jalan");
    if (i === 1 && trip.walking + 150 < (routes()[0]?.walking ?? 0))
      return t("Less walking", "Lebih sedikit jalan");
  };
  return (
    <div
      class="planner"
      classList={{
        fullscreen: full() || !!picking(),
        detailing: details(),
        searching: !!focus(),
        "routes-folded": folded() && !!current() && !details(),
      }}
    >
      <header class="masthead">
        <Title />
        <nav>
          <button title={t("Recent trips", "Terbaru")} onClick={() => setPanel("recent")}>
            <Clock3 size={18} />
            <span>{t("Recent trips", "Terbaru")}</span>
          </button>
          <button title={t("Saved routes", "Tersimpan")} onClick={() => setPanel("saved")}>
            <Bookmark size={18} />
            <span>{t("Saved", "Tersimpan")}</span>
          </button>
          <i />
          <Picker<"en" | "id">
            label="Language / Bahasa"
            value={language()}
            items={{ en: "English", id: "Bahasa Indonesia" }}
            apply={(lang) => {
              setLanguage(lang);
              document.documentElement.lang = lang;
              store("lang", lang);
            }}
          >
            <Globe2 size={17} />
            {language().toUpperCase()}
          </Picker>
          <button
            class="icon-btn"
            title={t("About this planner", "Tentang perencana")}
            onClick={() => setPanel("info")}
          >
            <CircleHelp size={20} />
          </button>
        </nav>
      </header>

      <div
        class="trip-form"
        ref={(el) => {
          form = el;
        }}
      >
        <div class="heading-row form-title">
          <h1>{t("Plan a trip", "Rencanakan perjalanan")}</h1>
          <button
            class="icon-btn"
            title={t("Clear trip", "Hapus perjalanan")}
            onClick={() => update({ preferences: prefs() }, false)}
          >
            <RotateCcw size={18} />
          </button>
        </div>
        <div class="fields">
          <div class="entries">
            {endpoint("origin")}
            {endpoint("destination")}
          </div>
          <button
            class="swap"
            title={t("Swap origin and destination", "Tukar asal dan tujuan")}
            onClick={() =>
              update({
                origin: draft().destination,
                destination: draft().origin,
                preferences: prefs(),
              })
            }
          >
            <ArrowDownUp size={19} />
          </button>
        </div>
        <div class="quick-controls">
          <button
            class="filters"
            onPointerEnter={() => void Options.preload()}
            onFocus={() => void Options.preload()}
            classList={{ active: hasOptions() }}
            onClick={() => {
              closeViews();
              setPanel("filters");
            }}
          >
            <SlidersHorizontal size={16} />
            {t("Filters", "Filter")}
            <Show when={hasOptions()}>
              <i />
            </Show>
          </button>
          <button
            class="micro"
            role="switch"
            aria-checked={prefs().modes.includes("jak")}
            title={t("Include JakLingko Mikrotrans minibuses", "Sertakan Mikrotrans JakLingko")}
            onClick={() => changePreferences(withMode(prefs(), "jak"))}
          >
            {t("Include Mikrotrans", "Ikutkan Mikrotrans")}
            <span />
          </button>
        </div>
        <Show when={focus()} keyed>
          {(field) => (
            <div class="suggestions">
              <div class="heading-row">
                <h3>
                  {field === "origin"
                    ? t("Choose origin", "Pilih asal")
                    : t("Choose destination", "Pilih tujuan")}
                </h3>
                <button class="link" onClick={closeViews}>
                  {t("Cancel", "Batal")}
                </button>
              </div>
              <div class="place-tools">
                <button onClick={() => useLocation(field)}>
                  <Crosshair size={17} />
                  {t("My location", "Lokasi saya")}
                </button>
                <button
                  onClick={() => {
                    setFocus(undefined);
                    setPicking(field);
                  }}
                >
                  <MapPinned size={17} />
                  {t("Pick on map", "Pilih di peta")}
                </button>
              </div>
              <div role="listbox" id="places" aria-busy={busy()}>
                <Show when={!choices().length}>
                  <p class="note" role="status">
                    {busy()
                      ? t("Searching…", "Mencari…")
                      : t(
                          "No matches. Try a nearby stop, a map pin, or coordinates.",
                          "Tidak ada hasil. Coba halte, titik peta, atau koordinat.",
                        )}
                  </p>
                </Show>
                <For each={choices()}>
                  {(place, i) => (
                    <button
                      role="option"
                      id={"place-" + i()}
                      aria-selected={active() === i()}
                      disabled={waitingForLocal()}
                      onClick={() => {
                        if (!waitingForLocal()) choose(field, place);
                      }}
                    >
                      <MapPin size={18} />
                      <span>
                        <strong>{place.name}</strong>
                        <small>{place.detail.replace(/^Peta · /, t("Map · ", "Peta · "))}</small>
                      </span>
                    </button>
                  )}
                </For>
              </div>
            </div>
          )}
        </Show>
      </div>

      <main
        class="results"
        ref={(el) => {
          list = el;
        }}
        aria-label={t("Journey options", "Pilihan perjalanan")}
      >
        <Switch>
          <Match when={status() === "failed"}>
            <section class="status">
              <Info />
              <h3>{t("The network couldn’t load", "Jaringan gagal dimuat")}</h3>
              <button class="link" onClick={connect}>
                {t("Retry", "Coba lagi")}
              </button>
            </section>
          </Match>
          <Match when={!complete()}>
            <section class="status">
              <Search />
              <h3>{t("Where are you going?", "Mau ke mana?")}</h3>
              <p>
                {t(
                  "Choose a starting point and destination to see routes.",
                  "Pilih asal dan tujuan untuk melihat rute.",
                )}
              </p>
              {tryTrips()}
            </section>
          </Match>
          <Match when={status() === "loading"}>
            <div class="status" role="status">
              <div class="spinner" />
              {t("Finding routes…", "Mencari rute…")}
            </div>
          </Match>
          <Match when={details() && complete()} keyed>
            {(trip) => (
              <Show when={current()} keyed>
                {(route) => (
                  <RouteDetail
                    trip={route}
                    origin={trip.origin}
                    destination={trip.destination}
                    close={closeDetail}
                    share={share}
                    saved={isSaved(route)}
                    save={() => save(route)}
                    t={t}
                    avoid={(line) =>
                      changePreferences({ ...prefs(), avoid: [...prefs().avoid, line] })
                    }
                  />
                )}
              </Show>
            )}
          </Match>
          <Match when={routes().length === 0}>
            <section class="status" role="status">
              <MapPinned />
              <h3>{t("No route found", "Rute tidak ditemukan")}</h3>
              <p>
                {t(
                  "Try a longer walk or allow more services and transfers.",
                  "Coba jalan lebih jauh atau tambahkan moda dan transit.",
                )}
              </p>
              <For each={["origin", "destination"] as const}>
                {(field) => (
                  <Show when={stationAlternative(field)} keyed>
                    {(stop) => (
                      <button class="primary" onClick={() => choose(field, stop)}>
                        {t("Use the stop", "Gunakan halte")} · {stop.name}
                      </button>
                    )}
                  </Show>
                )}
              </For>
              <button class="primary" onClick={() => setPanel("filters")}>
                {t("Adjust filters", "Ubah filter")}
              </button>
              <Show when={!expanded()}>
                <button class="link" disabled={status() === "expanding"} onClick={() => plan(true)}>
                  {status() === "expanding"
                    ? t("Searching…", "Mencari…")
                    : t("Search more combinations", "Cari kombinasi lain")}
                </button>
              </Show>
            </section>
          </Match>
          <Match when={true}>
            <div class="heading-row routes-heading">
              <h2>
                <span>{t("Routes", "Rute")}</span>
                <button
                  type="button"
                  class="routes-toggle"
                  aria-controls="route-options"
                  aria-expanded={!folded()}
                  aria-label={
                    folded()
                      ? t("Show routes", "Tampilkan rute")
                      : t("Collapse routes", "Ciutkan rute")
                  }
                  onClick={() => setFolded(!folded())}
                >
                  <ChevronDown size={18} />
                  {folded() ? t("Show routes", "Tampilkan rute") : t("Routes", "Rute")}
                </button>
                <button
                  class="about-times"
                  title={t("Estimated journey times", "Estimasi waktu perjalanan")}
                  onClick={() => setPanel("info")}
                >
                  <Info size={15} />
                </button>
              </h2>
              <Show when={folded() && current()}>
                {(trip) => (
                  <button type="button" class="route-summary" onClick={() => setFolded(false)}>
                    <Duration minutes={trip().minutes} t={t} />
                    <For each={trip().rides}>{(ride) => <ServiceBadge ride={ride} />}</For>
                  </button>
                )}
              </Show>
              <Picker<Preferences["sort"]>
                label={t("Sort routes", "Urutkan rute")}
                items={{
                  best: t("Recommended", "Rekomendasi"),
                  walk: t("Least walking", "Paling sedikit jalan"),
                  changes: t("Fewest transfers", "Paling sedikit transit"),
                }}
                value={prefs().sort}
                apply={(sort) => changePreferences({ ...prefs(), sort })}
              />
            </div>
            <div id="route-options">
              <Show when={draft().destination?.id === airportStation.id}>
                <div class="terminal-choice">
                  <p>
                    {t(
                      "This trip ends at the airport station. Continue to a terminal?",
                      "Tujuan ini adalah stasiun bandara. Lanjut ke terminal?",
                    )}
                  </p>
                  <For each={terminals}>
                    {(stop, i) => (
                      <button class="link" onClick={() => choose("destination", stop)}>
                        Terminal {i() + 1}
                      </button>
                    )}
                  </For>
                </div>
              </Show>
              <For each={routes().slice(0, limit())}>
                {(route, i) => (
                  <RouteCard
                    trip={route}
                    t={t}
                    note={labelFor(route, i())}
                    selected={route.id === current()?.id}
                    saved={isSaved(route)}
                    save={() => save(route)}
                    show={() => select(route)}
                    detail={() => open(route)}
                  />
                )}
              </For>
              <Show
                when={!expanded() || limit() < routes().length}
                fallback={
                  <p class="end-list">
                    {t(
                      "No more distinct routes with these filters.",
                      "Tidak ada rute lain dengan filter ini.",
                    )}
                  </p>
                }
              >
                <button
                  class="more"
                  disabled={status() === "expanding"}
                  onClick={() => {
                    if (!expanded()) plan(true);
                    else setLimit((v) => v + 5);
                  }}
                >
                  <Plus size={17} />
                  {status() === "expanding"
                    ? t("Searching…", "Mencari…")
                    : t("Find more routes", "Cari rute lainnya")}
                </button>
              </Show>
              <button class="data-note" onClick={() => setPanel("info")}>
                <Info size={15} />
                {t(
                  "Estimated times and straight-line walks",
                  "Estimasi waktu dan jarak jalan lurus",
                )}
              </button>
            </div>
          </Match>
        </Switch>
      </main>

      <section class="map-wrap">
        <Show when={mounted()}>
          <Suspense>
            <TripMap
              origin={draft().origin}
              destination={draft().destination}
              journey={current()}
              comparison={comparison()}
              planning={status() === "loading" && !!complete()}
              stops={stops()}
              t={t}
              picking={!!picking()}
              full={full()}
              onFull={() => setFull(!full())}
              onPoint={pick}
              onLocate={() => useLocation("origin")}
            />
          </Suspense>
        </Show>
        <Show when={picking()}>
          <div class="pick-banner">
            {t("Tap the map to place a pin", "Ketuk peta untuk memilih titik")}
            <button class="link" onClick={closeViews}>
              {t("Cancel", "Batal")}
            </button>
          </div>
        </Show>
      </section>
      <Show when={point()} keyed>
        {(place) => (
          <Modal title={place.name} t={t} close={() => setPoint(undefined)}>
            <p class="note">{place.detail}</p>
            <div class="place-tools">
              <button onClick={() => choose("origin", place)}>
                {t("Start here", "Mulai di sini")}
              </button>
              <button onClick={() => choose("destination", place)}>
                {t("Go here", "Tujuan di sini")}
              </button>
            </div>
          </Modal>
        )}
      </Show>
      <Show when={panel() === "filters"}>
        <Modal title={t("Route filters", "Filter rute")} close={() => setPanel(undefined)} t={t}>
          <Suspense
            fallback={
              <div
                class="spinner"
                role="status"
                aria-label={t("Loading filters", "Memuat filter")}
              />
            }
          >
            <Options t={t} current={prefs()} apply={changePreferences} />
          </Suspense>
        </Modal>
      </Show>
      <Show when={panel() === "saved" || panel() === "recent"}>
        <Modal
          title={
            panel() === "saved"
              ? t("Saved routes", "Rute tersimpan")
              : t("Recent trips", "Perjalanan terbaru")
          }
          close={() => setPanel(undefined)}
          t={t}
        >
          <div class="library">
            <For
              each={panel() === "saved" ? saved() : recent()}
              fallback={
                <p class="note">
                  {panel() === "saved"
                    ? t(
                        "Tap a bookmark on a route to save it here.",
                        "Ketuk ikon penanda pada rute untuk menyimpannya.",
                      )
                    : t(
                        "Trips you plan will appear here.",
                        "Perjalanan yang Anda rencanakan akan muncul di sini.",
                      )}
                </p>
              }
            >
              {(trip) => (
                <div>
                  <button onClick={() => update(trip)}>
                    <span>
                      {trip.origin.name} → {trip.destination.name}
                    </span>
                    <small>
                      {trip.route === "walk"
                        ? t("Walk", "Jalan kaki")
                        : (trip.route?.split("|").filter(Boolean).map(savedLineTitle).join(" → ") ??
                          trip.destination.detail)}
                    </small>
                  </button>
                  <button
                    class="icon-btn"
                    title={t("Remove trip", "Hapus perjalanan")}
                    onClick={() => {
                      if (panel() === "saved") {
                        setSaved(saved().filter((x) => x !== trip));
                        store("saved", saved());
                      } else {
                        setRecent(recent().filter((x) => x !== trip));
                        store("recent", recent());
                      }
                    }}
                  >
                    <Trash2 size={17} />
                  </button>
                </div>
              )}
            </For>
            <Show when={panel() === "recent"}>{tryTrips()}</Show>
          </div>
        </Modal>
      </Show>
      <Show when={panel() === "info"}>
        <Modal
          title={t("About Transit Jakarta", "Tentang Transit Jakarta")}
          close={() => setPanel(undefined)}
          t={t}
        >
          <div class="about">
            <p>
              {t(
                "Plan with TransJakarta, MRT, LRT, KRL, Basoetta and Skytrain. Mikrotrans (JakLingko) is optional. Independent angkots and unofficial buses are excluded.",
                "Gunakan TransJakarta, MRT, LRT, KRL, Basoetta dan Kalayang. Mikrotrans (JakLingko) opsional. Angkot mandiri dan bus tidak resmi tidak disertakan.",
              )}
            </p>
            <h3>{t("Planning estimates", "Perkiraan perjalanan")}</h3>
            <p>
              {t(
                "Times are estimates. Live departures are unavailable. Times include estimated waits and transfers. Dotted walks are straight-line distances. Check crossings, station entrances and operating hours.",
                "Rute ini tidak menampilkan keberangkatan langsung. Waktu termasuk perkiraan tunggu dan transit. Garis titik menunjukkan jarak lurus. Cek penyeberangan, pintu masuk, dan jam operasi.",
              )}
            </p>
            <h3>{t("Data & privacy", "Data dan privasi")}</h3>
            <p>
              {t(
                "TransJakarta GTFS, June 2026. Rail patterns from operator references and OpenStreetMap, September 2026. Basoetta durations use the July 2025 timetable. Coverage is partial. Some lines are drawn between stops.",
                "GTFS TransJakarta, Juni 2026. Rute kereta berdasarkan data operator dan OpenStreetMap, September 2026. Durasi Basoetta mengacu pada jadwal Juli 2025. Cakupan terbatas. Beberapa garis menghubungkan titik stasiun.",
              )}
            </p>
            <p>
              {t(
                "Trips are calculated on your device. Place searches may use our geocoder. Shared links include the precise points you choose.",
                "Rute dihitung di perangkat Anda. Pencarian tempat dapat memakai geocoder kami. Tautan mencakup koordinat yang Anda pilih.",
              )}
            </p>
          </div>
        </Modal>
      </Show>
      <Show when={notice()}>
        <div role="status" class="toast">
          <Info size={17} />
          {notice()}
        </div>
      </Show>
    </div>
  );
}
