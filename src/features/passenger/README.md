# Passenger route helper

> Historical reference for the bus-only passenger interface. The current home
> page uses the [multimodal planner](../../../docs/planner.md).

The `/` route renders `PlaceRouteHelper`: a map-first trip planner. Phones get a
floating origin/destination card over the map and a draggable bottom sheet;
screens 760 px and wider get a single side panel. Tapping a field opens place
search (my location, pick on map, recent places, results); choosing both ends
fetches route guides, previews the first on the map, and opens a step-by-step
timeline on tap. Trip endpoints live in the URL (`?dari=…&ke=…`), and the back
button closes search, map picking, and route detail.

Right-click (or long-press on touch) anywhere on the map to start or end a trip
there. Map points are named after their nearest stop.

## Bundle note

Measured with `npm run build` on 2026-09-27. Values are Vite's minified client
output; gzip values are in parentheses.

| Load phase | Asset                         |                    Size |
| ---------- | ----------------------------- | ----------------------: |
| Initial    | `index` application runtime   |    147.72 kB (48.22 kB) |
| Initial    | `/` route, passenger controls |    157.05 kB (49.67 kB) |
| Initial    | Shell stylesheet (StyleX)     |      20.17 kB (4.40 kB) |
| Lazy       | Passenger map boundary        |       1.35 kB (0.77 kB) |
| Lazy       | MapLibre canvas               | 1,036.66 kB (273.73 kB) |
| Lazy       | MapLibre CSS                  |      69.81 kB (9.99 kB) |

Non-map assets total 102.29 kB gzip against the 100 KiB (102,400 byte)
qualification budget, so there is little headroom. Keep every `stylex.props`
condition statically analyzable (plain booleans, no style values returned from
functions); otherwise StyleX ships its runtime and style objects.

`RouteMapCanvas` and its MapLibre CSS never block endpoint selection or
itinerary rendering. The selected guide's geometry travels with the bounded
route-guide response.

The legacy stop-based `PassengerExplorer` (with `PassengerMap`/`MapCanvas`) is
not routed; it remains for the scheduled-routing integration tests.
