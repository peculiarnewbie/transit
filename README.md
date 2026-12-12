# transit

A Jakarta trip planner for TransJakarta, MRT, LRT, KRL and airport rail.
Search for places, stops or coordinates, or pick endpoints on the map. The
planner runs on your device and excludes independent angkots and unlisted buses.
Mikrotrans (JakLingko) is off by default. The switch beside **Filters** turns it on.

**Recent trips → Try a trip** opens example journeys including Lebak Bulus to
Tomang Raya, JIS to Blok M and Dukuh Atas to Soekarno-Hatta. Choose a terminal
to include the connection from the airport station. **Find more routes** widens
the search. **Details** shows directions, stops and an option to exclude each
line. Preferences, saved routes and recent trips stay in this browser.

Journey times include estimated waits. Walks use straight-line distances.
Check pedestrian access, service hours and live departures before travel.

## Prerequisites

- Node.js 24+
- npm 11.16+
- A Cloudflare account for deployment

## Development

```sh
SHARP_IGNORE_GLOBAL_LIBVIPS=1 npm ci --legacy-peer-deps
npm run dev
```

The install uses Sharp's packaged libvips and accommodates the different
`unplugin` peer versions required by StyleX and TanStack.

The Worker runs at `http://localhost:3000`. Use `npm run check` before committing
and `npm run deploy` to build and deploy.

## Database

Drizzle is configured for the local `DB` D1 binding named `transit-db`:

```sh
npm run db:generate
npm run db:migrate:local
```

The production Worker already has the `transit-db` binding. The passenger
planner reads its network from static assets, and the geocoder uses a
separate Durable Object. The D1 tables are for data curation. Deployments
of the passenger app do not require applying the curation migrations.
No production database identifier or credential is committed.

## Routing and verification

Run `npm run verify:trips` for the production-network journey tests and
`npm run build:planner` to regenerate the compact bus graph and geometry from
the checked-in source snapshot. See [the planner notes](docs/planner.md) for
how the search works, the tested journeys, data sources and known limitations.

Run `npm test`, `npm run check` and `npm run build` for normal verification.
`npm run qualify:route-helper` checks the earlier bus API corpus and the
production client asset budgets, and refreshes its qualification report.
The [previous routing audit](docs/routing-audit.md) describes the retained
bus guide and timetable APIs.
