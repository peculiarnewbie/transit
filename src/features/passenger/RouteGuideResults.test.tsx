import { renderToString } from "solid-js/web";
import { describe, expect, it } from "vitest";

import RouteGuideResults from "./RouteGuideResults.js";
import {
  alternative,
  guideResult,
  interchangeableDirect,
  platformTransfer,
  walkingTransfer,
} from "./route-guide-fixtures.js";

const visibleText = (html: string) =>
  html
    .replaceAll(/<!--[^>]*-->/g, "")
    .replaceAll(/<[^>]+>/g, " ")
    .replaceAll(/\s+/g, " ");

describe("passenger route-guide presentation", () => {
  it("lists options with their lines, transfer point, and boarding place", () => {
    const text = visibleText(
      renderToString(() => (
        <RouteGuideResults result={guideResult([interchangeableDirect, platformTransfer])} />
      )),
    );

    expect(text).toContain("2 pilihan rute bus");
    expect(text).toContain("Langsung tanpa pindah");
    expect(text).toContain("1× pindah di Rawa Barat");
    expect(text).toContain("Naik di Cawang");
    expect(text).toContain("Disarankan");
    expect(text).toContain("Cakupan bus saja");
  });

  it("renders interchangeable lines as one shared passenger action", () => {
    const html = renderToString(() => (
      <RouteGuideResults
        result={guideResult([interchangeableDirect])}
        openedAlternativeId="guide:9-9a"
      />
    ));
    const text = visibleText(html);

    expect(text).toContain("9 atau 9A");
    expect(text).toContain("Naik di Cawang");
    expect(text).toContain("Turun di Grogol Reformasi");
    expect(text).toContain("9 arah Pluit · 9A arah Grogol via Semanggi");
    expect(text).toContain("Jalur 9 · Pluit");
    expect(text).toContain("Jalur 9A · Grogol via Semanggi");
    expect(text).toContain("Pancoran");
    expect(text).toContain("Tebet");
    expect(html.match(/<details/g)).toHaveLength(2);
  });

  it("joins a same-place transfer into one step with both platforms", () => {
    const text = visibleText(
      renderToString(() => (
        <RouteGuideResults
          result={guideResult([platformTransfer])}
          openedAlternativeId="guide:6v-1"
        />
      )),
    );

    expect(text).toContain("Naik di Ragunan");
    expect(text).toContain("Peron D-E");
    expect(text).toContain("Pindah di Rawa Barat");
    expect(text).toContain("Turun di peron G-H-J, naik di peron D-E-F");
    expect(text).toContain("arah Kota");
    expect(text).toContain("Turun di Harmoni");
    expect(text).not.toContain("Turun di Rawa Barat");
  });

  it("states coverage, freshness, and absent timing honestly", () => {
    const html = renderToString(() => (
      <RouteGuideResults
        result={guideResult([walkingTransfer])}
        openedAlternativeId="guide:1-bw4"
      />
    ));

    expect(html).toContain("Cakupan bus saja");
    expect(html).toContain("Data bus 2026-07-18; tanpa jadwal");
    expect(html).toContain("Titik naik spesifik belum diketahui");
    expect(html).not.toMatch(/departure|arrival|waitMinutes|walkMinutes|fare|menit/i);
  });

  it("labels an unverified straight-line walk separately from bus travel", () => {
    const text = visibleText(
      renderToString(() => (
        <RouteGuideResults
          result={guideResult([walkingTransfer])}
          openedAlternativeId="guide:1-bw4"
        />
      )),
    );

    expect(text).toContain("Turun di MH Thamrin");
    expect(text).toContain("Jalan ± 300 m ke Sarinah");
    expect(text).toContain("akses pejalan kaki belum diverifikasi");
    expect(text).toContain("Naik di Sarinah");
  });

  it("discloses the gap between a chosen place and its nearby boarding stop", () => {
    const nearby = alternative({
      id: "guide:nearby",
      origin: "Grogol Reformasi",
      originCandidateDistanceMeters: 173,
      rideSteps: interchangeableDirect.rideSteps.map((step) => ({
        ...step,
        boardingPlaceName: "Grogol Reformasi",
      })),
    });
    const text = visibleText(
      renderToString(() => (
        <RouteGuideResults
          result={guideResult([nearby], { origin: "Grogol" })}
          openedAlternativeId="guide:nearby"
        />
      )),
    );

    expect(text).toContain("Grogol");
    expect(text).toContain("Jalan ± 170 m ke Grogol Reformasi");
    expect(text).toContain("Jarak garis lurus");
  });
});
