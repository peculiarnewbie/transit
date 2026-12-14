import type { Coordinate } from "../../runtime/route-helper-contracts.js";

export interface RouteMapRoute {
  readonly id: string;
  readonly segments: ReadonlyArray<{
    readonly coordinates: ReadonlyArray<readonly [number, number]>;
    readonly color: string;
  }>;
  readonly walks: ReadonlyArray<{ readonly coordinates: ReadonlyArray<readonly [number, number]> }>;
  readonly stops: ReadonlyArray<{
    readonly coordinate: readonly [number, number];
    readonly name: string;
    readonly role: "board" | "transfer" | "alight";
  }>;
}

export interface MapPadding {
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly left: number;
}

/** A point chosen on the map; `nearbyStopName` is set when a network stop was hit. */
export interface MapPickRequest {
  readonly coordinate: Coordinate;
  readonly nearbyStopName?: string;
}

/** Right-click or long-press, in container pixels for placing the menu. */
export interface MapContextRequest extends MapPickRequest {
  readonly x: number;
  readonly y: number;
}
