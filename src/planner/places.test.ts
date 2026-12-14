import { describe, expect, it, vi } from "vitest";

import { parsePlannerCoordinate, searchPlaces, type PlannerStop } from "./places.js";

const stops: readonly PlannerStop[] = [
  { id: "mrt:bundaran-hi", name: "Bundaran HI", lat: -6.195, lon: 106.823 },
  { id: "mrt:jakarta-kota", name: "Jakarta Kota", lat: -6.137, lon: 106.814 },
  { id: "bus:grogol", name: "Grogol", lat: -6.166, lon: 106.789 },
  { id: "krl:manggarai", name: "Manggarai", lat: -6.209, lon: 106.85 },
];

const unavailableFetcher: typeof fetch = async () => new Response("offline", { status: 503 });

describe("planner place search", () => {
  it("ranks reviewed Jakarta aliases against the supplied official stops", async () => {
    const fetcher = vi.fn<typeof fetch>(unavailableFetcher);
    const result = await searchPlaces("hotel indonesia", stops, new AbortController().signal, {
      fetcher,
    });
    expect(result[0]).toMatchObject({ id: "mrt:bundaran-hi", name: "Bundaran HI" });
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(String(fetcher.mock.calls[0]?.[0])).toContain("/api/geocode");
  });

  it("accepts coordinates and offers the coordinate before nearby stops", async () => {
    const result = await searchPlaces("-6.195, 106.823", stops, new AbortController().signal, {
      fetcher: unavailableFetcher,
    });
    expect(result[0]).toMatchObject({
      id: "coordinate:-6.19500:106.82300",
      name: "-6.19500, 106.82300",
    });
    expect(result.some((place) => place.id === "mrt:bundaran-hi")).toBe(true);
  });

  it("adds a geocoder place while keeping a stronger local match first", async () => {
    const fetcher = vi.fn<typeof fetch>(async () =>
      Response.json({
        query: "Grogol",
        tookMs: 1,
        hits: [
          {
            name: "Grogol Petamburan",
            district: "Grogol Petamburan",
            city: "Jakarta Barat",
            lat: -6.165,
            lng: 106.79,
            score: 0.92,
          },
        ],
      }),
    );
    const result = await searchPlaces("Grogol", stops, new AbortController().signal, { fetcher });
    expect(result[0]?.id).toBe("bus:grogol");
    expect(result.some((place) => place.name === "Grogol Petamburan")).toBe(true);
  });

  it("returns local results when the geocoder response is malformed", async () => {
    const fetcher: typeof fetch = async () => Response.json({ hits: [null] });
    await expect(
      searchPlaces("Manggarai", stops, new AbortController().signal, { fetcher }),
    ).resolves.toEqual([expect.objectContaining({ id: "krl:manggarai" })]);
  });

  it("honours cancellation before and during a request", async () => {
    const before = new AbortController();
    before.abort();
    await expect(searchPlaces("Grogol", stops, before.signal)).rejects.toMatchObject({
      name: "AbortError",
    });

    const during = new AbortController();
    const fetcher = vi.fn<typeof fetch>(async (_input, init) => {
      init?.signal?.addEventListener("abort", () => undefined);
      during.abort();
      throw new DOMException("aborted", "AbortError");
    });
    await expect(searchPlaces("Grogol", stops, during.signal, { fetcher })).rejects.toMatchObject({
      name: "AbortError",
    });
  });

  it.each([
    ["Monas", "place:landmark:monas"],
    ["Grand Indonesia", "place:landmark:grand-indonesia"],
    ["lippo mall nusan", "place:landmark:lippo-mall-nusantara"],
    ["Lippo Mall Nusantara", "place:landmark:lippo-mall-nusantara"],
    ["Plaza Semanggi", "place:landmark:lippo-mall-nusantara"],
    ["Plangi", "place:landmark:lippo-mall-nusantara"],
    ["LMN", "place:landmark:lippo-mall-nusantara"],
    ["GBK", "place:landmark:gbk"],
    ["Taman Mini", "place:landmark:taman-mini"],
  ])("finds the offline landmark %s", async (query, id) => {
    const result = await searchPlaces(query, [], new AbortController().signal, {
      fetcher: unavailableFetcher,
    });
    expect(result[0]?.id).toBe(id);
  });

  it("keeps Kebayoran Lama and Kebayoran Baru distinct", async () => {
    const specificStops: readonly PlannerStop[] = [
      { id: "krl:kebayoran-lama", name: "Kebayoran Lama", lat: -6.23, lon: 106.78 },
      { id: "mrt:kebayoran-baru", name: "Kebayoran Baru", lat: -6.24, lon: 106.79 },
    ];
    const result = await searchPlaces(
      "kebayoran lama",
      specificStops,
      new AbortController().signal,
      {
        fetcher: unavailableFetcher,
      },
    );
    expect(result.map((place) => place.id)).toEqual(["krl:kebayoran-lama"]);
  });

  it("deduplicates same-operator platforms within 300 metres but keeps other operators", async () => {
    const sameName: readonly PlannerStop[] = [
      { id: "bus:central-a", name: "Central", lat: -6.2, lon: 106.8 },
      { id: "bus:central-b", name: "Central", lat: -6.2005, lon: 106.8 },
      { id: "mrt:central", name: "Central", lat: -6.2, lon: 106.8 },
    ];
    const result = await searchPlaces("Central", sameName, new AbortController().signal, {
      fetcher: unavailableFetcher,
    });
    expect(result.filter((place) => place.name === "Central").map((place) => place.id)).toEqual([
      "bus:central-a",
      "mrt:central",
    ]);
  });

  it("emits local choices before the geocoder and skips geocoding coordinates", async () => {
    const events: string[] = [];
    const fetcher = vi.fn<typeof fetch>(async () => {
      events.push("fetch");
      return new Response("offline", { status: 503 });
    });
    const promise = searchPlaces("Grogol", stops, new AbortController().signal, {
      fetcher,
      onLocal: (places) => events.push(`local:${places[0]?.id ?? "none"}`),
    });
    expect(events[0]).toBe("local:bus:grogol");
    await promise;
    expect(events).toEqual(["local:bus:grogol", "fetch"]);

    await searchPlaces("-6.2, 106.8", stops, new AbortController().signal, { fetcher });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("cancels a pending remote delay without delaying local choices", async () => {
    const events: string[] = [];
    const controller = new AbortController();
    const fetcher = vi.fn<typeof fetch>(async () => {
      events.push("fetch");
      return new Response("offline", { status: 503 });
    });
    const pending = searchPlaces("Grogol", stops, controller.signal, {
      fetcher,
      remoteDelayMs: 50,
      onLocal: (places) => events.push(`local:${places[0]?.id ?? "none"}`),
    });
    expect(events).toEqual(["local:bus:grogol"]);
    controller.abort();
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("lets an exact geocoder landmark beat a weak local stop prefix", async () => {
    const fetcher: typeof fetch = async () =>
      Response.json({
        query: "Plaza Senayan",
        tookMs: 1,
        hits: [
          {
            name: "Plaza Senayan",
            lat: -6.2273,
            lng: 106.7972,
            score: 6,
          },
        ],
      });
    const result = await searchPlaces(
      "Plaza Senayan",
      [{ id: "bus:plaza-senayan", name: "Plaza Senayan Shuttle", lat: -6.227, lon: 106.797 }],
      new AbortController().signal,
      { fetcher },
    );
    expect(result[0]?.id.startsWith("geocode:")).toBe(true);
    expect(result[0]?.name).toBe("Plaza Senayan");
  });

  it("understands station and operator prefixes and preserves transit details", async () => {
    const prefixStops: readonly PlannerStop[] = [
      { id: "mrt:blok-m-bca", name: "Blok M BCA", lat: -6.244, lon: 106.798 },
      { id: "krl:bogor", name: "Bogor", lat: -6.594, lon: 106.791 },
      { id: "lrt:manggarai", name: "Manggarai", lat: -6.209, lon: 106.845 },
      { id: "lrt:taman-mini", name: "Taman Mini", lat: -6.293, lon: 106.881 },
      { id: "bus:mrt-blok-m", name: "MRT Blok M", lat: -6.244, lon: 106.799 },
    ];
    const options = { fetcher: unavailableFetcher };
    const mrt = await searchPlaces(
      "mrt blok m",
      prefixStops,
      new AbortController().signal,
      options,
    );
    expect(mrt[0]).toMatchObject({ id: "mrt:blok-m-bca", detail: "MRT Jakarta" });

    const krl = await searchPlaces(
      "stasiun bogor",
      prefixStops,
      new AbortController().signal,
      options,
    );
    expect(krl[0]).toMatchObject({ id: "krl:bogor", detail: "KRL Commuter Line" });

    const jabodebek = await searchPlaces(
      "lrt jabodebek taman mini",
      prefixStops,
      new AbortController().signal,
      options,
    );
    expect(jabodebek[0]).toMatchObject({ id: "lrt:taman-mini", detail: "LRT Jabodebek" });

    const bus = await searchPlaces(
      "mrt blok m",
      [prefixStops[4]!],
      new AbortController().signal,
      options,
    );
    expect(bus[0]?.detail).toBe("TransJakarta");
  });

  it("prioritizes Kalayang terminals over similarly named bus stops", async () => {
    const airportStops: readonly PlannerStop[] = [
      {
        id: "gtfs:transjakarta:terminal-1",
        name: "Terminal 1",
        lat: -6.126,
        lon: 106.655,
        operator: "TransJakarta",
      },
      {
        id: "skytrain:1",
        name: "Soekarno-Hatta Terminal 1",
        lat: -6.126,
        lon: 106.656,
        operator: "Kalayang",
      },
    ];
    const result = await searchPlaces("Terminal 1", airportStops, new AbortController().signal, {
      fetcher: unavailableFetcher,
    });
    expect(result[0]).toMatchObject({ id: "skytrain:1", detail: "Kalayang Skytrain" });
  });

  it("keeps exact Dukuh Atas and Lebak Bulus stops ahead of geocoder hits", async () => {
    const fetcher: typeof fetch = async (input) => {
      const query = new URL(String(input), "https://transit.test").searchParams.get("q");
      return Response.json({
        query,
        tookMs: 1,
        hits: [{ name: query, lat: -6.18, lng: 106.82, score: 6 }],
      });
    };
    for (const name of ["Dukuh Atas", "Lebak Bulus"]) {
      const result = await searchPlaces(
        name,
        [{ id: `bus:${name.toLowerCase().replaceAll(" ", "-")}`, name, lat: -6.2, lon: 106.82 }],
        new AbortController().signal,
        { fetcher },
      );
      expect(result[0]?.id.startsWith("bus:")).toBe(true);
    }
  });

  it("keeps an official stop ahead of a distant same-name map result", async () => {
    const fetcher: typeof fetch = async () =>
      Response.json({
        query: "lebak",
        tookMs: 1,
        hits: [
          {
            name: "Lebak Bulus",
            district: "Cilandak",
            city: "Jakarta Selatan",
            lat: -6.30167,
            lng: 106.77969,
            score: 6,
          },
        ],
      });
    const result = await searchPlaces(
      "lebak",
      [
        {
          id: "gtfs:transjakarta:stop:G00359",
          name: "Lebak Bulus",
          lat: -6.28938,
          lon: 106.774076,
        },
      ],
      new AbortController().signal,
      { fetcher },
    );
    expect(result[0]).toMatchObject({
      id: "gtfs:transjakarta:stop:G00359",
      name: "Lebak Bulus",
      detail: "TransJakarta",
    });
    expect(result[1]).toMatchObject({
      name: "Lebak Bulus",
      detail: "Peta · Cilandak, Jakarta Selatan",
    });
  });

  it("looks up the first letter locally without sending it to the geocoder", async () => {
    const fetcher = vi.fn<typeof fetch>(unavailableFetcher);
    const result = await searchPlaces("g", stops, new AbortController().signal, { fetcher });
    expect(result.map((item) => item.name)).toContain("Grogol");
    expect(result.every((item) => item.name.startsWith("G"))).toBe(true);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("keeps only still-matching map hits while the next query is pending", async () => {
    const place = { id: "geocode:1", name: "Lebak Bulus", lat: -6.3, lon: 106.78, detail: "Peta" };
    const other = { ...place, id: "geocode:2", name: "Lebak Wangi" };
    const onLocal = vi.fn();
    const final = await searchPlaces("LEBAK b", stops, new AbortController().signal, {
      fetcher: unavailableFetcher,
      previous: [place, other],
      onLocal,
    });
    expect(onLocal).toHaveBeenCalledWith([place]);
    expect(final).toEqual([]);
  });

  it("labels Halim results with the Makasar district and Jakarta municipality", async () => {
    const fetcher: typeof fetch = async () =>
      Response.json({
        query: "halim per",
        tookMs: 0,
        hits: [
          {
            name: "Halim Perdana Kusuma",
            city: "Jakarta",
            district: "Makasar",
            lat: -6.26557,
            lng: 106.89364,
            score: 4.2,
          },
        ],
      });
    const result = await searchPlaces("halim per", [], new AbortController().signal, { fetcher });
    expect(result[0]?.detail).toBe("Peta · Makasar, Jakarta Timur");
  });

  it("does not turn Manhattan into an unrelated Hatta geocoder result", async () => {
    const fetcher: typeof fetch = async () =>
      Response.json({
        query: "Manhattan",
        tookMs: 1,
        hits: [{ name: "Stasiun Bandara Soekarno-Hatta", lat: -6.1256, lng: 106.6559, score: 6 }],
      });
    const result = await searchPlaces("Manhattan", [], new AbortController().signal, { fetcher });
    expect(result).toEqual([]);
  });
});

it("parses only valid latitude and longitude pairs", () => {
  expect(parsePlannerCoordinate("lat=-6.2, lng=106.8")).toEqual({ lat: -6.2, lon: 106.8 });
  expect(parsePlannerCoordinate("-91, 106")).toBeUndefined();
  expect(parsePlannerCoordinate("Jakarta")).toBeUndefined();
});
