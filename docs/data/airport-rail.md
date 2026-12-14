# Airport rail and terminal connections

## Commuter Line Basoetta

The planner uses the stop order in KAI Commuter's [timetable effective 1 July
2025](https://www.commuterline.id/files/download/documents/Jadwal%20Commuter%20Line%20Basoetta-%20Update%201%20Juli%202025.pdf#page=1).
The first departure in each direction supplies the cumulative ride times in
[`rail.ts`](../../src/planner/rail.ts).

| Station                | To the airport | To Manggarai |
| ---------------------- | -------------- | ------------ |
| Manggarai              | 05:00          | 06:43        |
| BNI City               | 05:07          | 06:37        |
| Duri                   | 05:18          | 06:28        |
| Rawa Buaya             | 05:28          | 06:16        |
| Batu Ceper             | 05:35          | 06:09        |
| Bandara Soekarno-Hatta | 05:46          | 05:57        |

KAI Commuter's [service notice](https://www.kci.id/id/informasi-publik/berita/kai-commuter-terus-tingkatkan-layanan-commuter-line-basoetta-kini-menuju-bandara-hanya-39-menit-mulai-1-juli-2025-jumlah-perjalanan-bertambah-jadi-70-perjalanan-per-hari)
gives a journey time of 39 minutes from BNI City. For the reverse journey
the published row gives 40 minutes. The planner preserves this difference.
The [10 September 2026 adjustment](https://www.kci.id/informasi-publik/berita/lakukan-evaluasi-kai-commuter-tambah-13-perjalanan-commuter-line-lintas-bogor-pada-penyesuaian-jadwal-perjalanan-sementara)
temporarily reduced service from 70 to 52 trips per day. Check the current
departures before travelling.

## Choosing a station

The planner uses separate boarding points for the airport train and KRL in
shared station complexes. The BNI City airport platform uses the mapped
station point in [station-features-and-codes.csv](jakarta-rail-sources/2026-09-30/station-features-and-codes.csv).
The airport endpoint uses [OpenStreetMap node 12035137991](https://www.openstreetmap.org/node/12035137991)
at approximately `-6.12728, 106.65252`. It represents the airport railway
station. Select a flight terminal to include the final transfer.

[InJourney's Skytrain guide](https://injourney.id/media-publication/article/skytrain-bandara-rute-cara-naik-dan-informasi-layanannya)
describes the four Kalayang stops. The planner models Terminal 1, the airport
rail interchange, Terminal 2 and Terminal 3 in both directions. Coordinates
come from the local OpenStreetMap geocoder. Terminal results refer to the
Skytrain stations. Allow extra time to reach the check-in desk or gate.
The approximate 60 m link at the rail interchange uses separate station
points. The model assumes a five-minute wait for Skytrain and a fifteen-minute
wait for Basoetta.
