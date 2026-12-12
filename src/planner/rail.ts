/**
 * Topology-only passenger rail data for Greater Jakarta.
 *
 * Coordinates and ordered patterns are from the dated OpenStreetMap route
 * snapshot in docs/data/jakarta-rail-sources/osm-route-patterns.json (retrieved
 * 2026-09-26). MRT station names were checked against the operator snapshot
 * in docs/data/jakarta-rail-sources/2026-09-30. The patterns are useful for
 * finding candidate journeys and are not a live timetable.
 *
 * The September 19, 2026 LRT Jakarta timetable explicitly marks Pramuka,
 * Matraman, and Proklamasi as pass-through cells, so they are deliberately
 * absent from the passenger patterns below even though OSM maps the structures.
 * KRL and LRT Jabodebek topology remains an unreviewed OSM representation of
 * service patterns. The Basoetta airport line is the exception: its six-stop
 * pattern and elapsed times are transcribed from KAI Commuter's official
 * Basoetta timetable update effective 2025-07-01. That is a topology and
 * duration reference, not a current departure timetable; verify service,
 * closures, and access before travel.
 */

export type RailMode = "mrt" | "lrt" | "krl" | "airport";

export interface RailStop {
  readonly id: string;
  readonly name: string;
  readonly lat: number;
  readonly lon: number;
}

export interface RailLine {
  readonly code: string;
  readonly name: string;
  readonly mode: RailMode;
  readonly color: string;
  readonly patterns: readonly (readonly RailStop[])[];
  /**
   * Optional cumulative in-vehicle seconds for each directional pattern.
   * When present, each array is aligned with the corresponding `patterns`
   * array and starts at zero. These are source timings, not live schedules.
   */
  readonly seconds?: readonly (readonly number[])[];
}

const stationCatalog: Readonly<Record<string, RailStop>> = {
  "krl:bogor": { id: "krl:bogor", name: "Bogor", lat: -6.5942921, lon: 106.7907907 },
  "krl:cilebut": { id: "krl:cilebut", name: "Cilebut", lat: -6.5298871, lon: 106.8007697 },
  "krl:bojonggede": { id: "krl:bojonggede", name: "Bojonggede", lat: -6.4919607, lon: 106.795098 },
  "krl:citayam": { id: "krl:citayam", name: "Citayam", lat: -6.4480084, lon: 106.8026147 },
  "krl:depok": { id: "krl:depok", name: "Depok", lat: -6.4028409, lon: 106.8176172 },
  "krl:depok-baru": { id: "krl:depok-baru", name: "Depok Baru", lat: -6.3903704, lon: 106.8220638 },
  "krl:pondok-cina": {
    id: "krl:pondok-cina",
    name: "Pondok Cina",
    lat: -6.3705054,
    lon: 106.831632,
  },
  "krl:universitas-indonesia": {
    id: "krl:universitas-indonesia",
    name: "Universitas Indonesia",
    lat: -6.3588043,
    lon: 106.831633,
  },
  "krl:universitas-pancasila": {
    id: "krl:universitas-pancasila",
    name: "Universitas Pancasila",
    lat: -6.3390846,
    lon: 106.8343445,
  },
  "krl:lenteng-agung": {
    id: "krl:lenteng-agung",
    name: "Lenteng Agung",
    lat: -6.3292054,
    lon: 106.8341645,
  },
  "krl:tanjung-barat": {
    id: "krl:tanjung-barat",
    name: "Tanjung Barat",
    lat: -6.3077088,
    lon: 106.8390196,
  },
  "krl:pasar-minggu": {
    id: "krl:pasar-minggu",
    name: "Pasar Minggu",
    lat: -6.2814981,
    lon: 106.845189,
  },
  "krl:pasar-minggu-baru": {
    id: "krl:pasar-minggu-baru",
    name: "Pasar Minggu Baru",
    lat: -6.262404,
    lon: 106.8519772,
  },
  "krl:duren-kalibata": {
    id: "krl:duren-kalibata",
    name: "Duren Kalibata",
    lat: -6.2534094,
    lon: 106.8559751,
  },
  "krl:cawang": { id: "krl:cawang", name: "Cawang", lat: -6.2409702, lon: 106.8586715 },
  "krl:tebet": { id: "krl:tebet", name: "Tebet", lat: -6.2259283, lon: 106.8584314 },
  "krl:manggarai": { id: "krl:manggarai", name: "Manggarai", lat: -6.209264, lon: 106.8489045 },
  "krl:cikini": { id: "krl:cikini", name: "Cikini", lat: -6.1974189, lon: 106.8404322 },
  "krl:gondangdia": { id: "krl:gondangdia", name: "Gondangdia", lat: -6.1845591, lon: 106.8324223 },
  "krl:juanda": { id: "krl:juanda", name: "Juanda", lat: -6.1651514, lon: 106.8301552 },
  "krl:sawah-besar": {
    id: "krl:sawah-besar",
    name: "Sawah Besar",
    lat: -6.1594361,
    lon: 106.8275032,
  },
  "krl:mangga-besar": {
    id: "krl:mangga-besar",
    name: "Mangga Besar",
    lat: -6.1488189,
    lon: 106.8268464,
  },
  "krl:jayakarta": { id: "krl:jayakarta", name: "Jayakarta", lat: -6.1407275, lon: 106.8228148 },
  "krl:jakarta-kota": {
    id: "krl:jakarta-kota",
    name: "Jakarta Kota",
    lat: -6.1373978,
    lon: 106.8161055,
  },
  "krl:nambo": { id: "krl:nambo", name: "Nambo", lat: -6.4668163, lon: 106.9055193 },
  "krl:cibinong": { id: "krl:cibinong", name: "Cibinong", lat: -6.4641866, lon: 106.8520415 },
  "krl:duri": { id: "krl:duri", name: "Duri", lat: -6.1565236, lon: 106.8012402 },
  "krl:grogol": { id: "krl:grogol", name: "Grogol", lat: -6.1619976, lon: 106.7872681 },
  "krl:pesing": { id: "krl:pesing", name: "Pesing", lat: -6.1611889, lon: 106.7715864 },
  "krl:taman-kota": { id: "krl:taman-kota", name: "Taman Kota", lat: -6.1581842, lon: 106.7545627 },
  "krl:bojong-indah": {
    id: "krl:bojong-indah",
    name: "Bojong Indah",
    lat: -6.1605372,
    lon: 106.7350302,
  },
  "krl:rawa-buaya": { id: "krl:rawa-buaya", name: "Rawa Buaya", lat: -6.1627563, lon: 106.7227805 },
  "krl:kalideres": { id: "krl:kalideres", name: "Kalideres", lat: -6.1661506, lon: 106.7025108 },
  "krl:poris": { id: "krl:poris", name: "Poris", lat: -6.1697901, lon: 106.6802736 },
  "krl:batu-ceper": { id: "krl:batu-ceper", name: "Batu Ceper", lat: -6.1724069, lon: 106.6639437 },
  "krl:tanah-tinggi": {
    id: "krl:tanah-tinggi",
    name: "Tanah Tinggi",
    lat: -6.1752995,
    lon: 106.645729,
  },
  "krl:tangerang": { id: "krl:tangerang", name: "Tangerang", lat: -6.1768139, lon: 106.6307174 },
  "krl:kampung-bandan": {
    id: "krl:kampung-bandan",
    name: "Kampung Bandan",
    lat: -6.1328911,
    lon: 106.8287448,
  },
  "krl:ancol": { id: "krl:ancol", name: "Ancol", lat: -6.127855, lon: 106.846456 },
  "krl:tanjung-priuk": {
    id: "krl:tanjung-priuk",
    name: "Tanjung Priuk",
    lat: -6.1106006,
    lon: 106.8814496,
  },
  "krl:cikarang": { id: "krl:cikarang", name: "Cikarang", lat: -6.2555519, lon: 107.1457636 },
  "krl:metland-telagamurni": {
    id: "krl:metland-telagamurni",
    name: "Metland Telagamurni",
    lat: -6.2576096,
    lon: 107.1102351,
  },
  "krl:cibitung": { id: "krl:cibitung", name: "Cibitung", lat: -6.2618631, lon: 107.083237 },
  "krl:tambun": { id: "krl:tambun", name: "Tambun", lat: -6.2581289, lon: 107.0543826 },
  "krl:bekasi-timur": {
    id: "krl:bekasi-timur",
    name: "Bekasi Timur",
    lat: -6.2463154,
    lon: 107.0169761,
  },
  "krl:bekasi": { id: "krl:bekasi", name: "Bekasi", lat: -6.2352392, lon: 106.9971281 },
  "krl:kranji": { id: "krl:kranji", name: "Kranji", lat: -6.2238316, lon: 106.9788886 },
  "krl:cakung": { id: "krl:cakung", name: "Cakung", lat: -6.2190888, lon: 106.9520607 },
  "krl:klender-baru": {
    id: "krl:klender-baru",
    name: "Klender Baru",
    lat: -6.217489,
    lon: 106.9392621,
  },
  "krl:buaran": { id: "krl:buaran", name: "Buaran", lat: -6.2153263, lon: 106.9214031 },
  "krl:klender": { id: "krl:klender", name: "Klender", lat: -6.2132396, lon: 106.8986471 },
  "krl:jatinegara": { id: "krl:jatinegara", name: "Jatinegara", lat: -6.215015, lon: 106.8692758 },
  "krl:matraman": { id: "krl:matraman", name: "Matraman", lat: -6.212894, lon: 106.8589052 },
  "krl:sudirman": { id: "krl:sudirman", name: "Sudirman", lat: -6.2026049, lon: 106.8243422 },
  "krl:bni-city": { id: "krl:bni-city", name: "BNI City", lat: -6.2013528, lon: 106.8186815 },
  "krl:tanah-abang": {
    id: "krl:tanah-abang",
    name: "Tanah Abang",
    lat: -6.1825903,
    lon: 106.8106528,
  },
  "krl:angke": { id: "krl:angke", name: "Angke", lat: -6.1435409, lon: 106.8006901 },
  "krl:rajawali": { id: "krl:rajawali", name: "Rajawali", lat: -6.1463115, lon: 106.8371821 },
  "krl:kemayoran": { id: "krl:kemayoran", name: "Kemayoran", lat: -6.1625539, lon: 106.8417414 },
  "krl:gang-sentiong": {
    id: "krl:gang-sentiong",
    name: "Gang Sentiong",
    lat: -6.1864157,
    lon: 106.8510519,
  },
  "krl:kramat": { id: "krl:kramat", name: "Kramat", lat: -6.194051, lon: 106.8567943 },
  "krl:pondok-jati": {
    id: "krl:pondok-jati",
    name: "Pondok Jati",
    lat: -6.2105049,
    lon: 106.862761,
  },
  "krl:pasar-senen": {
    id: "krl:pasar-senen",
    name: "Pasar Senen",
    lat: -6.1727569,
    lon: 106.8440952,
  },
  "krl:rangkasbitung": {
    id: "krl:rangkasbitung",
    name: "Rangkasbitung",
    lat: -6.3530751,
    lon: 106.2531322,
  },
  "krl:citeras": { id: "krl:citeras", name: "Citeras", lat: -6.3348861, lon: 106.3339336 },
  "krl:maja": { id: "krl:maja", name: "Maja", lat: -6.3326947, lon: 106.3969176 },
  "krl:tigaraksa": { id: "krl:tigaraksa", name: "Tigaraksa", lat: -6.3284495, lon: 106.4350892 },
  "krl:tenjo": { id: "krl:tenjo", name: "Tenjo", lat: -6.3275269, lon: 106.4620439 },
  "krl:daru": { id: "krl:daru", name: "Daru", lat: -6.338796, lon: 106.4929563 },
  "krl:cilejit": { id: "krl:cilejit", name: "Cilejit", lat: -6.3548449, lon: 106.5105045 },
  "krl:parungpanjang": {
    id: "krl:parungpanjang",
    name: "Parungpanjang",
    lat: -6.3443931,
    lon: 106.5702988,
  },
  "krl:jatake": { id: "krl:jatake", name: "Jatake", lat: -6.3347636, lon: 106.6077383 },
  "krl:cicayur": { id: "krl:cicayur", name: "Cicayur", lat: -6.329233, lon: 106.6201894 },
  "krl:cisauk": { id: "krl:cisauk", name: "Cisauk", lat: -6.3240322, lon: 106.6424646 },
  "krl:serpong": { id: "krl:serpong", name: "Serpong", lat: -6.32018, lon: 106.6666299 },
  "krl:rawa-buntu": { id: "krl:rawa-buntu", name: "Rawa Buntu", lat: -6.3145503, lon: 106.6767836 },
  "krl:sudimara": { id: "krl:sudimara", name: "Sudimara", lat: -6.2962511, lon: 106.7137361 },
  "krl:jurangmangu": {
    id: "krl:jurangmangu",
    name: "Jurangmangu",
    lat: -6.2885283,
    lon: 106.7292619,
  },
  "krl:pondok-ranji": {
    id: "krl:pondok-ranji",
    name: "Pondok Ranji",
    lat: -6.2763321,
    lon: 106.7452082,
  },
  "krl:kebayoran": { id: "krl:kebayoran", name: "Kebayoran", lat: -6.2359947, lon: 106.7829591 },
  "krl:palmerah": { id: "krl:palmerah", name: "Palmerah", lat: -6.2062224, lon: 106.7980546 },
  "airport:manggarai": {
    id: "airport:manggarai",
    name: "Manggarai",
    lat: -6.209264,
    lon: 106.8489045,
  },
  "airport:bni-city": {
    id: "airport:bni-city",
    name: "BNI City",
    lat: -6.2015938,
    lon: 106.8197174,
  },
  "airport:duri": { id: "airport:duri", name: "Duri", lat: -6.1565236, lon: 106.8012402 },
  "airport:rawa-buaya": {
    id: "airport:rawa-buaya",
    name: "Rawa Buaya",
    lat: -6.1627563,
    lon: 106.7227805,
  },
  "airport:batu-ceper": {
    id: "airport:batu-ceper",
    name: "Batu Ceper",
    lat: -6.1724069,
    lon: 106.6639437,
  },
  "airport:bandara-soekarno-hatta": {
    id: "airport:bandara-soekarno-hatta",
    name: "Bandara Soekarno-Hatta",
    lat: -6.12728,
    lon: 106.65252,
  },
  "mrt:lebak-bulus-bank-syariah-indonesia": {
    id: "mrt:lebak-bulus-bank-syariah-indonesia",
    name: "Lebak Bulus Bank Syariah Indonesia",
    lat: -6.2892957,
    lon: 106.7749323,
  },
  "mrt:fatmawati-indomaret": {
    id: "mrt:fatmawati-indomaret",
    name: "Fatmawati Indomaret",
    lat: -6.2924711,
    lon: 106.7924632,
  },
  "mrt:cipete-raya-tuku": {
    id: "mrt:cipete-raya-tuku",
    name: "Cipete Raya TUKU",
    lat: -6.2783724,
    lon: 106.7973416,
  },
  "mrt:haji-nawi": { id: "mrt:haji-nawi", name: "Haji Nawi", lat: -6.2666958, lon: 106.7973445 },
  "mrt:blok-a-visa": {
    id: "mrt:blok-a-visa",
    name: "Blok A VISA",
    lat: -6.2557872,
    lon: 106.7971718,
  },
  "mrt:blok-m-bca": { id: "mrt:blok-m-bca", name: "Blok M BCA", lat: -6.2444226, lon: 106.7982388 },
  "mrt:asean-headquarters": {
    id: "mrt:asean-headquarters",
    name: "ASEAN Headquarters",
    lat: -6.2387709,
    lon: 106.7984696,
  },
  "mrt:senayan-mastercard": {
    id: "mrt:senayan-mastercard",
    name: "Senayan Mastercard",
    lat: -6.2267836,
    lon: 106.8025236,
  },
  "mrt:istora-mandiri": {
    id: "mrt:istora-mandiri",
    name: "Istora Mandiri",
    lat: -6.2224417,
    lon: 106.8086648,
  },
  "mrt:bendungan-hilir": {
    id: "mrt:bendungan-hilir",
    name: "Bendungan Hilir",
    lat: -6.2150625,
    lon: 106.817995,
  },
  "mrt:setiabudi-astra": {
    id: "mrt:setiabudi-astra",
    name: "Setiabudi Astra",
    lat: -6.209095,
    lon: 106.8217621,
  },
  "mrt:dukuh-atas-bni": {
    id: "mrt:dukuh-atas-bni",
    name: "Dukuh Atas BNI",
    lat: -6.2008018,
    lon: 106.8228278,
  },
  "mrt:bundaran-hi-bank-jakarta": {
    id: "mrt:bundaran-hi-bank-jakarta",
    name: "Bundaran HI Bank Jakarta",
    lat: -6.1918487,
    lon: 106.8230619,
  },
  "lrt:kelapa-gading": {
    id: "lrt:kelapa-gading",
    name: "Kelapa Gading",
    lat: -6.15743,
    lon: 106.9142841,
  },
  "lrt:boulevard-utara-summarecon-mall": {
    id: "lrt:boulevard-utara-summarecon-mall",
    name: "Boulevard Utara Summarecon Mall",
    lat: -6.1596233,
    lon: 106.9058583,
  },
  "lrt:boulevard-selatan": {
    id: "lrt:boulevard-selatan",
    name: "Boulevard Selatan",
    lat: -6.1694141,
    lon: 106.8997119,
  },
  "lrt:pulomas": { id: "lrt:pulomas", name: "Pulomas", lat: -6.1773887, lon: 106.8933292 },
  "lrt:equestrian": { id: "lrt:equestrian", name: "Equestrian", lat: -6.1837401, lon: 106.8913085 },
  "lrt:velodrome": { id: "lrt:velodrome", name: "Velodrome", lat: -6.1923177, lon: 106.891173 },
  "lrt:rawamangun": { id: "lrt:rawamangun", name: "Rawamangun", lat: -6.1930793, lon: 106.882179 },
  "lrt:manggarai": { id: "lrt:manggarai", name: "Manggarai", lat: -6.208564, lon: 106.8454986 },
  "lrt:dukuh-atas-bank-syariah-indonesia": {
    id: "lrt:dukuh-atas-bank-syariah-indonesia",
    name: "Dukuh Atas Bank Syariah Indonesia",
    lat: -6.2048511,
    lon: 106.8255247,
  },
  "lrt:setiabudi": { id: "lrt:setiabudi", name: "Setiabudi", lat: -6.2093428, lon: 106.830218 },
  "lrt:rasuna-said": {
    id: "lrt:rasuna-said",
    name: "Rasuna Said",
    lat: -6.2216446,
    lon: 106.83222,
  },
  "lrt:kuningan": { id: "lrt:kuningan", name: "Kuningan", lat: -6.2287874, lon: 106.8331817 },
  "lrt:pancoran": { id: "lrt:pancoran", name: "Pancoran", lat: -6.242158, lon: 106.8385133 },
  "lrt:cikoko": { id: "lrt:cikoko", name: "Cikoko", lat: -6.2434874, lon: 106.857072 },
  "lrt:ciliwung": { id: "lrt:ciliwung", name: "Ciliwung", lat: -6.2434643, lon: 106.8639697 },
  "lrt:cawang": { id: "lrt:cawang", name: "Cawang", lat: -6.245926, lon: 106.8712235 },
  "lrt:taman-mini": { id: "lrt:taman-mini", name: "Taman Mini", lat: -6.2929106, lon: 106.8805429 },
  "lrt:kampung-rambutan": {
    id: "lrt:kampung-rambutan",
    name: "Kampung Rambutan",
    lat: -6.3095525,
    lon: 106.8843581,
  },
  "lrt:ciracas": { id: "lrt:ciracas", name: "Ciracas", lat: -6.3237685, lon: 106.8866163 },
  "lrt:harjamukti": { id: "lrt:harjamukti", name: "Harjamukti", lat: -6.3738957, lon: 106.8956519 },
  "lrt:halim": { id: "lrt:halim", name: "Halim", lat: -6.2458773, lon: 106.8872969 },
  "lrt:jatibening-baru": {
    id: "lrt:jatibening-baru",
    name: "Jatibening Baru",
    lat: -6.2577426,
    lon: 106.9279154,
  },
  "lrt:cikunir-1": { id: "lrt:cikunir-1", name: "Cikunir 1", lat: -6.2566172, lon: 106.9518542 },
  "lrt:cikunir-2": { id: "lrt:cikunir-2", name: "Cikunir 2", lat: -6.2546804, lon: 106.9631801 },
  "lrt:bekasi-barat": {
    id: "lrt:bekasi-barat",
    name: "Bekasi Barat",
    lat: -6.2529685,
    lon: 106.9904133,
  },
  "lrt:jatimulya": { id: "lrt:jatimulya", name: "Jatimulya", lat: -6.2641263, lon: 107.0216652 },
  "krl:pondok-rajeg": {
    id: "krl:pondok-rajeg",
    name: "Pondok Rajeg",
    lat: -6.4607829,
    lon: 106.824296,
  },
  "krl:cikoya": { id: "krl:cikoya", name: "Cikoya", lat: -6.3356502, lon: 106.4125404 },
};

const stationSlug = (name: string): string =>
  name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

const stop = (mode: RailMode, name: string): RailStop => {
  const id = `${mode}:${stationSlug(name)}`;
  const value = stationCatalog[id];
  if (value === undefined) {
    throw new Error(`Unknown ${mode} station ${name}`);
  }
  return value;
};

const pattern = (mode: RailMode, names: readonly string[]): readonly RailStop[] =>
  names.map((name) => stop(mode, name));

const reverse = (names: readonly string[]): readonly string[] => [...names].reverse();

const makeLine = (
  code: string,
  name: string,
  mode: RailMode,
  color: string,
  patternNames: readonly (readonly string[])[],
  seconds?: readonly (readonly number[])[],
): RailLine => ({
  code,
  name,
  mode,
  color,
  patterns: patternNames.map((names) => pattern(mode, names)),
  ...(seconds === undefined ? {} : { seconds }),
});

const makeBidirectionalLine = (
  code: string,
  name: string,
  mode: RailMode,
  color: string,
  outbound: readonly string[],
): RailLine => makeLine(code, name, mode, color, [outbound, reverse(outbound)]);

const krlBogor = [
  "Bogor",
  "Cilebut",
  "Bojonggede",
  "Citayam",
  "Depok",
  "Depok Baru",
  "Pondok Cina",
  "Universitas Indonesia",
  "Universitas Pancasila",
  "Lenteng Agung",
  "Tanjung Barat",
  "Pasar Minggu",
  "Pasar Minggu Baru",
  "Duren Kalibata",
  "Cawang",
  "Tebet",
  "Manggarai",
  "Cikini",
  "Gondangdia",
  "Juanda",
  "Sawah Besar",
  "Mangga Besar",
  "Jayakarta",
  "Jakarta Kota",
];

const krlTangerang = [
  "Duri",
  "Grogol",
  "Pesing",
  "Taman Kota",
  "Bojong Indah",
  "Rawa Buaya",
  "Kalideres",
  "Poris",
  "Batu Ceper",
  "Tanah Tinggi",
  "Tangerang",
];

const krlTanjungPriuk = ["Jakarta Kota", "Kampung Bandan", "Ancol", "Tanjung Priuk"];

const mrtNorthSouth = [
  "Lebak Bulus Bank Syariah Indonesia",
  "Fatmawati Indomaret",
  "Cipete Raya TUKU",
  "Haji Nawi",
  "Blok A VISA",
  "Blok M BCA",
  "ASEAN Headquarters",
  "Senayan Mastercard",
  "Istora Mandiri",
  "Bendungan Hilir",
  "Setiabudi Astra",
  "Dukuh Atas BNI",
  "Bundaran HI Bank Jakarta",
];

const lrtJakarta = [
  "Kelapa Gading",
  "Boulevard Utara Summarecon Mall",
  "Boulevard Selatan",
  "Pulomas",
  "Equestrian",
  "Velodrome",
  "Rawamangun",
  "Manggarai",
];

const lrtJabodebekCibubur = [
  "Dukuh Atas Bank Syariah Indonesia",
  "Setiabudi",
  "Rasuna Said",
  "Kuningan",
  "Pancoran",
  "Cikoko",
  "Ciliwung",
  "Cawang",
  "Taman Mini",
  "Kampung Rambutan",
  "Ciracas",
  "Harjamukti",
];

const lrtJabodebekBekasi = [
  "Dukuh Atas Bank Syariah Indonesia",
  "Setiabudi",
  "Rasuna Said",
  "Kuningan",
  "Pancoran",
  "Cikoko",
  "Ciliwung",
  "Cawang",
  "Halim",
  "Jatibening Baru",
  "Cikunir 1",
  "Cikunir 2",
  "Bekasi Barat",
  "Jatimulya",
];

// KAI Commuter's published Basoetta order. It is intentionally a separate
// namespace from KRL: BNI City and the airport station are distinct boarding
// products even when a traveller transfers near the same station complex.
const airportBasoetta = [
  "Manggarai",
  "BNI City",
  "Duri",
  "Rawa Buaya",
  "Batu Ceper",
  "Bandara Soekarno-Hatta",
];

const krlNambo = [
  "Nambo",
  "Cibinong",
  "Pondok Rajeg",
  "Citayam",
  "Depok",
  "Depok Baru",
  "Pondok Cina",
  "Universitas Indonesia",
  "Universitas Pancasila",
  "Lenteng Agung",
  "Tanjung Barat",
  "Pasar Minggu",
  "Pasar Minggu Baru",
  "Duren Kalibata",
  "Cawang",
  "Tebet",
  "Manggarai",
  "Cikini",
  "Gondangdia",
  "Juanda",
  "Sawah Besar",
  "Mangga Besar",
  "Jayakarta",
  "Jakarta Kota",
];

const krlRangkasbitung = [
  "Rangkasbitung",
  "Citeras",
  "Maja",
  "Cikoya",
  "Tigaraksa",
  "Tenjo",
  "Daru",
  "Cilejit",
  "Parungpanjang",
  "Jatake",
  "Cicayur",
  "Cisauk",
  "Serpong",
  "Rawa Buntu",
  "Sudimara",
  "Jurangmangu",
  "Pondok Ranji",
  "Kebayoran",
  "Palmerah",
  "Tanah Abang",
];

const krlCikarangViaManggarai = [
  "Cikarang",
  "Metland Telagamurni",
  "Cibitung",
  "Tambun",
  "Bekasi Timur",
  "Bekasi",
  "Kranji",
  "Cakung",
  "Klender Baru",
  "Buaran",
  "Klender",
  "Jatinegara",
  "Matraman",
  "Manggarai",
  "Sudirman",
  "BNI City",
  "Tanah Abang",
  "Duri",
  "Angke",
  "Kampung Bandan",
  "Rajawali",
  "Kemayoran",
  "Gang Sentiong",
  "Kramat",
  "Pondok Jati",
  "Jatinegara",
  "Klender",
  "Buaran",
  "Klender Baru",
  "Cakung",
  "Kranji",
  "Bekasi",
  "Bekasi Timur",
  "Tambun",
  "Cibitung",
  "Metland Telagamurni",
  "Cikarang",
];

const krlCikarangViaPasarSenen = [
  "Cikarang",
  "Metland Telagamurni",
  "Cibitung",
  "Tambun",
  "Bekasi Timur",
  "Bekasi",
  "Kranji",
  "Cakung",
  "Klender Baru",
  "Buaran",
  "Klender",
  "Jatinegara",
  "Pondok Jati",
  "Kramat",
  "Gang Sentiong",
  "Pasar Senen",
  "Kemayoran",
  "Rajawali",
  "Kampung Bandan",
  "Angke",
  "Duri",
  "Tanah Abang",
  "BNI City",
  "Sudirman",
  "Manggarai",
  "Matraman",
  "Jatinegara",
  "Klender",
  "Buaran",
  "Klender Baru",
  "Cakung",
  "Kranji",
  "Bekasi",
  "Bekasi Timur",
  "Tambun",
  "Cibitung",
  "Metland Telagamurni",
  "Cikarang",
];

const krlBogorLine = makeBidirectionalLine("krl-bogor", "KRL Bogor", "krl", "#d71920", krlBogor);
const krlNamboLine = makeBidirectionalLine("krl-nambo", "KRL Nambo", "krl", "#d71920", krlNambo);
const krlTangerangLine = makeBidirectionalLine(
  "krl-tangerang",
  "KRL Tangerang",
  "krl",
  "#d71920",
  krlTangerang,
);
const krlTanjungPriukLine = makeBidirectionalLine(
  "krl-tanjung-priok",
  "KRL Tanjung Priuk",
  "krl",
  "#d71920",
  krlTanjungPriuk,
);
const krlCikarangLine = makeLine("krl-cikarang", "KRL Cikarang loop", "krl", "#d71920", [
  krlCikarangViaManggarai,
  krlCikarangViaPasarSenen,
]);
const krlRangkasbitungLine = makeBidirectionalLine(
  "krl-rangkasbitung",
  "KRL Rangkasbitung",
  "krl",
  "#d71920",
  krlRangkasbitung,
);
const mrtNorthSouthLine = makeBidirectionalLine(
  "mrt-north-south",
  "MRT Jakarta North–South Line",
  "mrt",
  "#e21d2f",
  mrtNorthSouth,
);
const lrtJakartaLine = makeBidirectionalLine(
  "lrt-jakarta",
  "LRT Jakarta",
  "lrt",
  "#0066a1",
  lrtJakarta,
);
const lrtJabodebekCibuburLine = makeBidirectionalLine(
  "lrt-jabodebek-cibubur",
  "LRT Jabodebek Cibubur",
  "lrt",
  "#00a6ce",
  lrtJabodebekCibubur,
);
const lrtJabodebekBekasiLine = makeBidirectionalLine(
  "lrt-jabodebek-bekasi",
  "LRT Jabodebek Bekasi",
  "lrt",
  "#00a6ce",
  lrtJabodebekBekasi,
);
const basoettaLine = makeLine(
  "basoetta",
  "Commuter Line Basoetta",
  "airport",
  "#1d4ed8",
  [airportBasoetta, reverse(airportBasoetta)],
  [
    // First row of KAI Commuter's 2025-07-01 official timetable, cumulative
    // station times: 05:00, 05:07, 05:18, 05:28, 05:35, 05:46.
    [0, 420, 1080, 1680, 2100, 2760],
    // Return row: 05:57, 06:09, 06:16, 06:28, 06:37, 06:43.
    [0, 720, 1140, 1860, 2400, 2760],
  ],
);

/**
 * Most source routes are represented in both travel directions. The Cikarang
 * loop is the exception: its two source patterns are direction-specific, with
 * Pasar Senen present in only one direction. Repeated Cikarang terminals are
 * retained from the source topology.
 */
export const railLines = [
  krlBogorLine,
  krlNamboLine,
  krlTangerangLine,
  krlTanjungPriukLine,
  krlCikarangLine,
  krlRangkasbitungLine,
  mrtNorthSouthLine,
  lrtJakartaLine,
  lrtJabodebekCibuburLine,
  lrtJabodebekBekasiLine,
  basoettaLine,
] as const satisfies readonly RailLine[];

export const railDataNotes = [
  "Topology snapshot retrieved 2026-09-26 from OpenStreetMap contributors (ODbL).",
  "MRT station identities were cross-checked against the operator API snapshot retrieved 2026-09-30.",
  "LRT Jakarta Pramuka, Matraman, and Proklamasi are pass-through in the timetable effective 2026-09-19 and are omitted from passenger patterns.",
  "Pondok Rajeg and Cikoya are supplementary mapped KRL points inserted at their documented geographic positions; confirm current stopping service before travel.",
  "KRL and LRT Jabodebek patterns are topology evidence, not current departure guarantees.",
  "Commuter Line Basoetta's six-stop pattern is transcribed from KAI Commuter's official timetable update effective 2025-07-01: Manggarai, BNI City, Duri, Rawa Buaya, Batu Ceper, and Bandara Soekarno-Hatta.",
  "Basoetta seconds are cumulative station timestamps from that timetable's first outbound and return rows; BNI City to the airport is 39 minutes outbound and the minute-rounded return row is 40 minutes. KAI Commuter currently publishes service adjustments separately, so these seconds do not encode a live schedule.",
  "Airport-line IDs use the airport: namespace. BNI City uses the reviewed 2026 OSM station-feature point; the airport point is the local OSM/geocoder station coordinate and represents the rail terminal, not an airport terminal entrance.",
] as const;
