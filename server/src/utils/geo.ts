import type { DayType, GeoPoint, WalkPace } from '../../../shared/types.js';

const EARTH_RADIUS_M = 6371000;

export function haversineMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function walkSpeedMps(pace: WalkPace = 'normal'): number {
  if (pace === 'slow') return 0.97; // ~3.5 km/h
  if (pace === 'fast') return 1.67; // ~6.0 km/h
  return 1.33; // ~4.8 km/h
}

export function estimateWalkSeconds(distanceMeters: number, pace: WalkPace = 'normal'): number {
  return Math.max(30, Math.round(distanceMeters / walkSpeedMps(pace)));
}

export function getKayseriNow(referenceDate: Date = new Date()): {
  dayType: DayType;
  minutesOfDay: number;
  hhmm: string;
  iso: string;
} {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/Istanbul',
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(referenceDate);

  const weekdayStr = parts.find((p) => p.type === 'weekday')?.value ?? 'Mon';
  const hour = Number(parts.find((p) => p.type === 'hour')?.value ?? '0') % 24;
  const minute = Number(parts.find((p) => p.type === 'minute')?.value ?? '0');

  let dayType: DayType = 'weekday';
  if (weekdayStr === 'Sat') dayType = 'saturday';
  else if (weekdayStr === 'Sun') dayType = 'sunday';

  const minutesOfDay = hour * 60 + minute;
  const hhmm = `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
  return { dayType, minutesOfDay, hhmm, iso: referenceDate.toISOString() };
}

export function parseHHMM(hhmm: string): number | null {
  const m = hhmm.trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (Number.isNaN(h) || Number.isNaN(min) || h < 0 || h > 27 || min < 0 || min > 59) return null;
  return h * 60 + min;
}

export function formatHHMM(totalMinutes: number): string {
  const normalized = ((Math.round(totalMinutes) % 1440) + 1440) % 1440;
  const h = Math.floor(normalized / 60);
  const m = normalized % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function formatSecondsToHHMM(totalSeconds: number): string {
  return formatHHMM(Math.floor(totalSeconds / 60));
}

export function computeStopOffsets(
  stops: Array<{ lat: number; lng: number }>,
  coordinates: GeoPoint[],
  isTram: boolean,
): Array<{ cumDistM: number; estOffsetSec: number }> {
  if (stops.length === 0) return [];

  // Precompute cumulative polyline distance along road/rail coordinates
  const polyCum: number[] = [0];
  for (let i = 1; i < coordinates.length; i++) {
    polyCum.push(
      polyCum[i - 1] +
        haversineMeters(
          coordinates[i - 1].lat,
          coordinates[i - 1].lng,
          coordinates[i].lat,
          coordinates[i].lng,
        ),
    );
  }

  const results: Array<{ cumDistM: number; estOffsetSec: number }> = [];
  let cursor = 0;
  let lastCum = 0;

  for (let sIdx = 0; sIdx < stops.length; sIdx++) {
    const st = stops[sIdx];
    let cumDistM = 0;

    if (sIdx === 0) {
      cumDistM = 0;
    } else if (coordinates.length > 2) {
      let bestIdx = cursor;
      let bestDist = Infinity;
      const searchEnd = Math.min(coordinates.length - 1, cursor + Math.max(40, Math.ceil(coordinates.length / Math.max(1, stops.length)) * 4));
      for (let i = cursor; i <= searchEnd; i++) {
        const d = haversineMeters(st.lat, st.lng, coordinates[i].lat, coordinates[i].lng);
        if (d < bestDist) {
          bestDist = d;
          bestIdx = i;
        }
      }
      if (bestDist < 350 && polyCum[bestIdx] >= lastCum) {
        cursor = bestIdx;
        cumDistM = polyCum[bestIdx];
      } else {
        const prev = stops[sIdx - 1];
        cumDistM = lastCum + haversineMeters(prev.lat, prev.lng, st.lat, st.lng) * 1.18;
      }
    } else {
      const prev = stops[sIdx - 1];
      cumDistM = lastCum + haversineMeters(prev.lat, prev.lng, st.lat, st.lng) * 1.18;
    }

    lastCum = Math.max(lastCum, cumDistM);
    // Calibrated against official Kayseri rail (T1 ~70 min, T2 ~33 min) & live KBB bus telemetry (23-28 km/h effective speed)
    const estOffsetSec =
      sIdx === 0
        ? 0
        : isTram
          ? Math.round(lastCum / 7.8 + sIdx * 17)
          : Math.round(lastCum / 7.2 + sIdx * 6.5);

    results.push({ cumDistM: Math.round(lastCum), estOffsetSec });
  }

  return results;
}

export function sliceLineGeometry(
  coordinates: GeoPoint[],
  fromLat: number,
  fromLng: number,
  toLat: number,
  toLng: number,
): GeoPoint[] {
  if (coordinates.length < 2) {
    return [
      { lat: fromLat, lng: fromLng },
      { lat: toLat, lng: toLng },
    ];
  }

  let startIdx = 0;
  let bestStart = Infinity;
  for (let i = 0; i < coordinates.length; i++) {
    const d = haversineMeters(fromLat, fromLng, coordinates[i].lat, coordinates[i].lng);
    if (d < bestStart) {
      bestStart = d;
      startIdx = i;
    }
  }

  let endIdx = startIdx;
  let bestEnd = Infinity;
  for (let i = startIdx; i < coordinates.length; i++) {
    const d = haversineMeters(toLat, toLng, coordinates[i].lat, coordinates[i].lng);
    if (d < bestEnd) {
      bestEnd = d;
      endIdx = i;
    }
  }

  if (endIdx <= startIdx) {
    return [
      { lat: fromLat, lng: fromLng },
      { lat: toLat, lng: toLng },
    ];
  }

  const sliced = coordinates.slice(startIdx, endIdx + 1);
  // Downsample slightly if extremely dense while keeping start/end crisp
  if (sliced.length > 260) {
    const step = Math.ceil(sliced.length / 240);
    const reduced: GeoPoint[] = [];
    for (let i = 0; i < sliced.length; i += step) reduced.push(sliced[i]);
    if (reduced[reduced.length - 1] !== sliced[sliced.length - 1]) {
      reduced.push(sliced[sliced.length - 1]);
    }
    return reduced;
  }
  return sliced;
}

export function makeStopKey(type: string, code: string): string {
  return `${type.toUpperCase()}:${code.trim()}`;
}
