import type { Translate } from "./display.js";

export default function About(props: { t: Translate }) {
  const t = props.t;
  return (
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
  );
}
