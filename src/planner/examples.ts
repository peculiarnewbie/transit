// These are search terms. Resolve them against the same stop index as typed
// queries, so examples never bypass the user's mode or walking preferences.
export const examples = [
  ["Lebak Bulus", "Tomang Raya"],
  ["JIS", "Blok M"],
  ["Dukuh Atas", "Soekarno-Hatta"],
  ["Dukuh Atas", "Terminal 3"],
  ["Blok M", "Bundaran HI"],
  ["Stasiun Bogor", "Jakarta Kota"],
] as const;
