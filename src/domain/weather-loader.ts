import { signedDeltaDegrees, type GeoCoordinates } from './prayer-calendar';

export interface CachedLocationWeather {
  readonly latitude: number;
  readonly longitude: number;
  readonly locationName: string;
  readonly temperatureCelsius: number;
  readonly weatherCode: number;
  readonly updatedAtEpochMs: number;
}

export interface WeatherSample {
  readonly temperatureCelsius: number;
  readonly weatherCode: number;
}

export interface LocationWeatherUpdate {
  readonly coords: GeoCoordinates;
  readonly locationName: string;
  readonly weather: WeatherSample | null;
  readonly isLocationResolved: boolean;
}

export interface LocationWeatherPorts {
  loadCached(): Promise<CachedLocationWeather | null>;
  saveCached(value: CachedLocationWeather): Promise<void>;
  lastKnownLocation(): Promise<GeoCoordinates | null>;
  requestFreshLocation(): Promise<GeoCoordinates | null>;
  reverseGeocode(coords: GeoCoordinates): Promise<string | null>;
  fetchWeather(coords: GeoCoordinates): Promise<WeatherSample | null>;
}

export const WEATHER_REFRESH_DISTANCE_THRESHOLD_KM = 2.0;

const FALLBACK_COORDS: GeoCoordinates = {
  latitude: 14.5995,
  longitude: 120.9842,
};
const FALLBACK_NAME = 'Manila, Philippines';

export function haversineDistanceKm(start: GeoCoordinates, end: GeoCoordinates): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const lat1 = toRad(start.latitude);
  const lat2 = toRad(end.latitude);
  const dLat = lat2 - lat1;
  const dLon = toRad(signedDeltaDegrees(start.longitude, end.longitude));
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(0, 1 - a)));
  return 6371.0088 * c;
}

/**
 * Progressive non-blocking loader that hydrates cached weather immediately, fires
 * Open-Meteo in parallel with GPS acquisition using the best instant coordinates,
 * and avoids blocking weather on reverse geocoding or redundant close-range refetches.
 */
export async function loadLocationAndWeatherProgressively(
  ports: LocationWeatherPorts,
  onUpdate: (update: LocationWeatherUpdate) => void,
  nowEpochMs: number = Date.now()
): Promise<void> {
  const [cached, lastKnown] = await Promise.all([
    ports.loadCached().catch(() => null),
    ports.lastKnownLocation().catch(() => null),
  ]);

  const initialCoords: GeoCoordinates =
    lastKnown ??
    (cached ? { latitude: cached.latitude, longitude: cached.longitude } : FALLBACK_COORDS);
  let currentCoords: GeoCoordinates = initialCoords;
  let currentName: string = cached?.locationName ?? FALLBACK_NAME;
  let currentWeather: WeatherSample | null = cached
    ? { temperatureCelsius: cached.temperatureCelsius, weatherCode: cached.weatherCode }
    : null;
  let locationResolved = false;

  const emit = () => {
    onUpdate({
      coords: currentCoords,
      locationName: currentName,
      weather: currentWeather,
      isLocationResolved: locationResolved,
    });
  };

  if (cached || lastKnown) {
    emit();
  }

  // Launch speculative Open-Meteo fetch immediately in parallel with fresh GPS lock
  const initialWeatherPromise = ports
    .fetchWeather(initialCoords)
    .then((fetched) => {
      if (fetched) {
        currentWeather = fetched;
        emit();
      }
      return fetched;
    })
    .catch(() => null);

  const freshCoords = await ports.requestFreshLocation().catch(() => null);
  const speculativeWeather = await initialWeatherPromise;

  if (!freshCoords) {
    locationResolved = true;
    emit();
    if (currentWeather) {
      await ports
        .saveCached({
          latitude: currentCoords.latitude,
          longitude: currentCoords.longitude,
          locationName: currentName,
          temperatureCelsius: currentWeather.temperatureCelsius,
          weatherCode: currentWeather.weatherCode,
          updatedAtEpochMs: nowEpochMs,
        })
        .catch(() => {});
    }
    return;
  }

  currentCoords = freshCoords;
  const movedKm = haversineDistanceKm(initialCoords, freshCoords);
  const shouldRefetchWeather = movedKm >= WEATHER_REFRESH_DISTANCE_THRESHOLD_KM || speculativeWeather === null;

  await Promise.all([
    ports
      .reverseGeocode(freshCoords)
      .then((geocodedName) => {
        if (geocodedName) {
          currentName = geocodedName;
        }
        locationResolved = true;
        emit();
      })
      .catch(() => {
        locationResolved = true;
        emit();
      }),
    shouldRefetchWeather
      ? ports
          .fetchWeather(freshCoords)
          .then((freshWeather) => {
            if (freshWeather) {
              currentWeather = freshWeather;
              emit();
            }
          })
          .catch(() => {})
      : Promise.resolve(),
  ]);

  if (currentWeather) {
    await ports
      .saveCached({
        latitude: currentCoords.latitude,
        longitude: currentCoords.longitude,
        locationName: currentName,
        temperatureCelsius: currentWeather.temperatureCelsius,
        weatherCode: currentWeather.weatherCode,
        updatedAtEpochMs: nowEpochMs,
      })
      .catch(() => {});
  }
}
