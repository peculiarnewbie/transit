import { renderToString } from "solid-js/web";
import { describe, expect, it } from "vitest";
import { RouteCard, RouteDetail } from "./RouteCards.js";
import { sample } from "./trips.js";
import type { Itinerary, Ride, Station } from "./model.js";
import { groupBusRoutes, routeForSelection } from "./route-choices.js";

const stop = (id: string, lon: number): Station => ({ id, name: id, lat: -6.2, lon });
const a = stop("A", 106.8);
const b = stop("B", 106.81);
const c = stop("C", 106.82);
const d = stop("D", 106.83);
const ride = (stops: Station[], mode: Ride["mode"] = "brt", walkBefore = 0): Ride => ({
  code: "bus",
  name: "Bus",
  color: "#000000",
  mode,
  direction: "D",
  stops,
  walkBefore,
  seconds: 600,
});
const trip = (id: string, ...rides: Ride[]): Itinerary => ({
  id,
  rides,
  minutes: 25,
  walkAfter: 0,
  walking: rides.reduce((sum, r) => sum + r.walkBefore, 0),
});

describe("bus route choices", () => {
  const first = trip("first", ride([a, b]), ride([b, c, d]));
  const second = trip("second", ride([a, b, c]), {
    ...ride([stop("C2", 106.8201), d], "bus", 11),
    code: "S61",
    limited: true,
  });

  it("lists the other lines and transfer stops on the card and preserves the alternative's transfer and warning in Details", () => {
    const [choice] = groupBusRoutes([first, second]);
    if (!choice) throw new Error("Missing route group");
    const noop = () => {};
    const props = { trip: choice, t: (en: string) => en, save: noop, saved: false };
    const text = (html: string) =>
      html
        .replaceAll(/<!--[^>]*-->/g, "")
        .replaceAll(/<[^>]+>/g, " ")
        .replaceAll(/\s+/g, " ");
    const card = text(
      renderToString(() => <RouteCard {...props} selected show={noop} detail={noop} />),
    );
    expect(card).toContain("bus bus or S61 1 transfer");
    expect(card).toContain("via B or 1 other stop");
    expect(card).not.toContain("Check service");
    const detail = text(
      renderToString(() => (
        <RouteDetail
          {...props}
          origin={sample.origin}
          destination={sample.destination}
          close={noop}
          select={noop}
          avoid={noop}
          share={noop}
        />
      )),
    );
    expect(detail).toContain("Other buses on this route");
    expect(detail).toContain("bus → S61 via C · Check service");
  });

  it("merges new options without duplicating old ones or changing the visible default", () => {
    const expanded = groupBusRoutes([first, ...groupBusRoutes([second, first]), first]);
    expect(expanded).toHaveLength(1);
    const [group] = expanded;
    if (!group) throw new Error("Missing route group");
    expect(group.id).toBe(first.id);
    expect(group.options).toEqual([first, second]);
    expect(routeForSelection(group, second.id)).toMatchObject(second);
    expect(routeForSelection(group, "missing")).toBe(group);
  });

  it("keeps different stops, stop order, loops, transfer counts, walking and other modes distinct", () => {
    for (const other of [
      trip("detour", ride([a, stop("X", 106.85), c]), ride([c, d])),
      trip("order", ride([a, c]), ride([c, b, d])),
      trip("loop", ride([a, b, c, b]), ride([b, c, d])),
      trip("direct", ride([a, b, c, d])),
      trip("crossing", ride([a, b]), ride([stop("B2", 106.811), c, d], "bus", 111)),
      trip("walk", ride([a, b, c], "bus", 150), ride([c, d])),
      trip("rail", ride([a, b, c]), ride([c, d], "mrt")),
      trip("mikrotrans", ride([a, b, c]), ride([c, d], "jak")),
    ])
      expect(groupBusRoutes([first, other])).toEqual([first, other]);
  });
});
