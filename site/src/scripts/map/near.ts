// Distancias y lugares conocidos para ubicar una historia.
// La lista es corta y está hecha a mano; las coordenadas son aproximadas, igual que las distancias que se muestran.
type Spot = [name: string, lat: number, lng: number];

const LANDMARKS: Spot[] = [
  ["el Obelisco", -34.6037, -58.3816], ["la Plaza de Mayo", -34.6083, -58.3712], ["el Congreso de la Nación", -34.6098, -58.3926],
  ["el Teatro Colón", -34.6011, -58.3831], ["el Cementerio de la Recoleta", -34.5875, -58.3933], ["la estación Retiro", -34.5916, -58.3745],
  ["la estación Constitución", -34.6276, -58.3813], ["La Bombonera", -34.6356, -58.3647], ["el estadio Monumental", -34.5453, -58.4498],
  ["el Planetario", -34.5697, -58.4116], ["Aeroparque", -34.5592, -58.4156], ["el aeropuerto de Ezeiza", -34.8222, -58.5358],
];

const CITIES: Spot[] = [
  ["Buenos Aires", -34.6037, -58.3816], ["La Plata", -34.9215, -57.9545], ["Mar del Plata", -38.0055, -57.5426], ["Bahía Blanca", -38.7183, -62.2663],
  ["Córdoba", -31.4167, -64.1833], ["Rosario", -32.9468, -60.6393], ["Santa Fe", -31.6333, -60.7], ["Paraná", -31.7319, -60.5238],
  ["Mendoza", -32.8895, -68.8458], ["San Juan", -31.5375, -68.5364], ["San Luis", -33.295, -66.3356], ["La Rioja", -29.4131, -66.8558],
  ["Catamarca", -28.4696, -65.7852], ["Tucumán", -26.8083, -65.2176], ["Santiago del Estero", -27.7951, -64.2615], ["Salta", -24.7829, -65.4232],
  ["San Salvador de Jujuy", -24.1858, -65.2995], ["Resistencia", -27.4514, -58.9867], ["Corrientes", -27.4692, -58.8306], ["Posadas", -27.3621, -55.9009],
  ["Formosa", -26.1775, -58.1781], ["Santa Rosa", -36.6167, -64.2833], ["Neuquén", -38.9516, -68.0591], ["Bariloche", -41.1335, -71.3103],
  ["Viedma", -40.8135, -62.9967], ["Rawson", -43.3002, -65.1023], ["Comodoro Rivadavia", -45.8641, -67.4966], ["Río Gallegos", -51.623, -69.2168],
  ["Ushuaia", -54.8019, -68.303],
  ["Montevideo", -34.9011, -56.1645], ["Santiago de Chile", -33.4489, -70.6693], ["Asunción", -25.2637, -57.5759], ["La Paz", -16.4897, -68.1193],
  ["Lima", -12.0464, -77.0428], ["Quito", -0.1807, -78.4678], ["Bogotá", 4.711, -74.0721], ["Medellín", 6.2442, -75.5812], ["Caracas", 10.4806, -66.9036],
  ["São Paulo", -23.5505, -46.6333], ["Río de Janeiro", -22.9068, -43.1729], ["La Habana", 23.1136, -82.3666], ["Ciudad de México", 19.4326, -99.1332],
  ["Miami", 25.7617, -80.1918], ["Washington D. C.", 38.9072, -77.0369], ["Nueva York", 40.7128, -74.006], ["Chicago", 41.8781, -87.6298],
  ["Toronto", 43.6532, -79.3832], ["San Francisco", 37.7749, -122.4194], ["Los Ángeles", 34.0522, -118.2437],
  ["Londres", 51.5074, -0.1278], ["París", 48.8566, 2.3522], ["Madrid", 40.4168, -3.7038], ["Barcelona", 41.3874, 2.1686], ["Roma", 41.9028, 12.4964],
  ["Berlín", 52.52, 13.405], ["Estambul", 41.0082, 28.9784], ["Moscú", 55.7558, 37.6173], ["El Cairo", 30.0444, 31.2357], ["Johannesburgo", -26.2041, 28.0473],
  ["Nueva Delhi", 28.6139, 77.209], ["Pekín", 39.9042, 116.4074], ["Tokio", 35.6762, 139.6503], ["Sídney", -33.8688, 151.2093],
];

/** Distancia en kilómetros sobre la superficie (fórmula del haversine). */
export function distance(a: { lat: number; lng: number }, b: { lat: number; lng: number }) {
  const rad = Math.PI / 180, dLat = (b.lat - a.lat) * rad, dLng = (b.lng - a.lng) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
}

/** "a 350 m", "a 4,2 km", "a 1.250 km"; `rough` cuando alguno de los dos puntos es solo la ciudad o la zona. */
export function far(km: number, rough = false) {
  if (km < 0.05) return rough ? "en la misma zona" : "en el mismo punto";
  const text = km < 1 ? `${Math.max(1, Math.round(km * 20)) * 50} m` : km < 10 ? `${km.toLocaleString("es-AR", { maximumFractionDigits: 1 })} km` : `${Math.round(km).toLocaleString("es-AR")} km`;
  return rough ? `a unos ${text}` : `a ${text}`;
}

/** Hasta tres lugares conocidos a menos de 25 km; si no hay, la ciudad conocida más cercana. */
export function knownPlaces(at: { lat: number; lng: number }) {
  const rank = (list: Spot[]) => list.map(([name, lat, lng]) => ({ name, km: distance(at, { lat, lng }) })).sort((x, y) => x.km - y.km);
  const close = rank(LANDMARKS).filter((p) => p.km <= 25).slice(0, 3);
  return close.length ? close : rank(CITIES).slice(0, 1);
}
