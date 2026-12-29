import * as cheerio from 'cheerio';
import type {
  Announcement,
  ApproachingVehicle,
  CityServicePoint,
  GeoPoint,
  Kart38Point,
  LiveVehicle,
  SchedulePlan,
  Stop,
  StopLineSummary,
  StopType,
} from '../../../shared/types.js';
import { haversineMeters } from '../utils/geo.js';

const KBB_BASE = 'https://trafik.kayseri.bel.tr';
const ULASIM_BASE = 'https://www.kayseriulasim.com';
// Dedicated FOSSGIS OpenStreetMap PEDESTRIAN foot router (unlike demo OSRM which only routes cars!)
const OSRM_FOOT_BASE = 'https://routing.openstreetmap.de/routed-foot';

interface CacheEntry<T> {
  value: T;
  savedAt: number;
  expiresAt: number;
}

class TtlCache {
  private map = new Map<string, CacheEntry<unknown>>();
  private stale = new Map<string, { value: unknown; savedAt: number }>();

  get<T>(key: string): T | null {
    const hit = this.map.get(key);
    if (!hit) return null;
    if (Date.now() > hit.expiresAt) {
      this.map.delete(key);
      return null;
    }
    return hit.value as T;
  }

  /** Returns last-known-good value if saved within maxAgeMs (prevents transient KBB empty blips!) */
  getStale<T>(key: string, maxAgeMs: number): { value: T; ageMs: number } | null {
    const hit = this.stale.get(key);
    if (!hit) return null;
    const ageMs = Date.now() - hit.savedAt;
    if (ageMs > maxAgeMs) {
      this.stale.delete(key);
      return null;
    }
    return { value: hit.value as T, ageMs };
  }

  set<T>(key: string, value: T, ttlMs: number, saveAsStale = false): void {
    const now = Date.now();
    this.map.set(key, { value, savedAt: now, expiresAt: now + ttlMs });
    if (saveAsStale) {
      this.stale.set(key, { value, savedAt: now });
    }
    if (this.map.size > 2000) {
      for (const [k, v] of this.map) {
        if (now > v.expiresAt) this.map.delete(k);
      }
    }
    if (this.stale.size > 1500) {
      for (const [k, v] of this.stale) {
        if (now - v.savedAt > 120_000) this.stale.delete(k);
      }
    }
  }
}

const cache = new TtlCache();

async function fetchJson<T>(url: string, timeoutMs: number = 12000): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        Accept: 'application/json, text/plain, */*',
        'User-Agent': 'Rota38-Kayseri-Transit/1.0',
      },
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} for ${url}`);
    }
    return (await res.json()) as T;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchText(url: string, timeoutMs: number = 12000): Promise<string> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        Accept: 'text/html, application/xhtml+xml, */*',
        'User-Agent': 'Rota38-Kayseri-Transit/1.0',
      },
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} for ${url}`);
    }
    return await res.text();
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchStopsInBounds(bounds: {
  topLeftLat: number;
  topLeftLng: number;
  bottomRightLat: number;
  bottomRightLng: number;
}): Promise<Stop[]> {
  const url =
    `${KBB_BASE}/api/stops?topLeftLatitude=${bounds.topLeftLat}&topLeftLongitude=${bounds.topLeftLng}` +
    `&topRightLatitude=${bounds.topLeftLat}&topRightLongitude=${bounds.bottomRightLng}` +
    `&bottomLeftLatitude=${bounds.bottomRightLat}&bottomLeftLongitude=${bounds.topLeftLng}` +
    `&bottomRightLatitude=${bounds.bottomRightLat}&bottomRightLongitude=${bounds.bottomRightLng}`;
  const raw = await fetchJson<{
    stops?: Array<{
      code?: string | number;
      name?: string;
      latitude?: number;
      longitude?: number;
      type?: string;
    }>;
  }>(url, 15000);

  const out: Stop[] = [];
  for (const s of raw.stops ?? []) {
    if (s.code == null || !s.name || typeof s.latitude !== 'number' || typeof s.longitude !== 'number') {
      continue;
    }
    const type: StopType = String(s.type ?? '').toUpperCase().includes('TRAM') ? 'TRAMVAY' : 'BUS';
    out.push({
      code: String(s.code).trim(),
      name: String(s.name).trim(),
      lat: s.latitude,
      lng: s.longitude,
      type,
    });
  }
  return out;
}

export async function fetchStopLines(stopCode: string, stopType: StopType): Promise<StopLineSummary[]> {
  const cacheKey = `stop-lines:${stopType}:${stopCode}`;
  const hit = cache.get<StopLineSummary[]>(cacheKey);
  if (hit) return hit;

  const url = `${KBB_BASE}/api/stop-lines?stopId=${encodeURIComponent(stopCode)}&stopType=${encodeURIComponent(stopType)}`;
  const raw = await fetchJson<
    | Array<{ lineCode?: string; code?: string; lineName?: string; name?: string; type?: string; direction?: number; lineDirection?: number }>
    | { lines?: Array<{ lineCode?: string; code?: string; lineName?: string; name?: string; type?: string; direction?: number; lineDirection?: number }> }
  >(url, 10000);

  const arr = Array.isArray(raw) ? raw : raw.lines ?? [];
  const seen = new Set<string>();
  const out: StopLineSummary[] = [];

  for (const item of arr) {
    const code = String(item.lineCode ?? item.code ?? '').trim();
    if (!code) continue;
    const type: StopType =
      String(item.type ?? '').toUpperCase().includes('TRAM') || /^T[1-4]$/i.test(code)
        ? 'TRAMVAY'
        : 'BUS';
    const key = `${code}:${item.direction ?? item.lineDirection ?? ''}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      code,
      name: String(item.lineName ?? item.name ?? code).trim(),
      type,
      direction: item.direction ?? item.lineDirection,
    });
  }

  cache.set(cacheKey, out, 10 * 60 * 1000);
  return out;
}

export async function fetchApproachingVehicles(
  stopCode: string,
  stopType: StopType,
): Promise<ApproachingVehicle[]> {
  const cacheKey = `approaching:${stopType}:${stopCode}`;
  const hit = cache.get<ApproachingVehicle[]>(cacheKey);
  if (hit) return hit;

  const url = `${KBB_BASE}/api/approaching-vehicles?stopId=${encodeURIComponent(stopCode)}&stopType=${encodeURIComponent(stopType)}`;
  let raw:
    | Array<Record<string, unknown>>
    | { vehicles?: Array<Record<string, unknown>>; arrivals?: Array<Record<string, unknown>> };
  try {
    raw = await fetchJson<
      | Array<Record<string, unknown>>
      | { vehicles?: Array<Record<string, unknown>>; arrivals?: Array<Record<string, unknown>> }
    >(url, 8000);
  } catch (err) {
    // Graceful sticky fallback during transient upstream timeouts (prevents tram/bus flicker!)
    const stale = cache.getStale<ApproachingVehicle[]>(cacheKey, 45_000);
    if (stale && stale.value.length > 0) {
      const elapsedMin = Math.floor(stale.ageMs / 60_000);
      return stale.value.map((a) => ({ ...a, minutes: Math.max(0, a.minutes - elapsedMin) }));
    }
    throw err;
  }

  const list = Array.isArray(raw) ? raw : raw.vehicles ?? raw.arrivals ?? [];
  const out: ApproachingVehicle[] = [];

  for (const item of list) {
    const lineCode = String(item.lineCode ?? '').trim();
    if (!lineCode) continue;
    const minutes = Number(item.minutes ?? item.remainingMinutes ?? 0);
    if (!Number.isFinite(minutes) || minutes < 0) continue;
    const dataTypeRaw = String(item.dataType ?? 'LIVE').toUpperCase();
    const isLive = dataTypeRaw === 'LIVE';
    out.push({
      lineCode,
      lineName: String(item.lineName ?? lineCode).trim(),
      lineDirection: Number(item.lineDirection ?? item.direction ?? 1),
      stopType: /^T[1-4]$/i.test(lineCode) ? 'TRAMVAY' : stopType,
      firstStop: String(item.firstStop ?? '').trim(),
      lastStop: String(item.lastStop ?? '').trim(),
      minutes: Math.round(minutes),
      distanceKm: Number(item.distanceKm ?? 0),
      plate: String(item.plate ?? '').trim(),
      vehicleNumber: String(item.vehicleNumber ?? '').trim(),
      isLive,
      dataType: isLive ? 'LIVE' : 'SCHEDULED',
    });
  }

  out.sort((a, b) => a.minutes - b.minutes);

  // If KBB returned a transient empty [] right after having live vehicles, hold last-known-good for 30s
  // (and NEVER cache an empty [] for 12s!)
  if (out.length === 0) {
    const stale = cache.getStale<ApproachingVehicle[]>(cacheKey, 30_000);
    if (stale && stale.value.length > 0) {
      const elapsedMin = Math.floor(stale.ageMs / 60_000);
      const retained = stale.value
        .map((a) => ({ ...a, minutes: Math.max(0, a.minutes - elapsedMin) }))
        .filter((a) => a.minutes >= 0);
      if (retained.length > 0) {
        cache.set(cacheKey, retained, 3_000, false);
        return retained;
      }
    }
    cache.set(cacheKey, out, 2_500, false);
    return out;
  }

  cache.set(cacheKey, out, 6_000, true);
  return out;
}

export interface RawLineMapPayload {
  lineCode: string;
  direction: 1 | 2;
  lastStopName: string;
  stops: Array<{ code: string; name: string; lat: number; lng: number; type: StopType }>;
  coordinates: GeoPoint[];
  vehicles: LiveVehicle[];
  schedulePlan: SchedulePlan;
}

export async function fetchLineMap(lineCode: string, direction: 1 | 2): Promise<RawLineMapPayload> {
  const cacheKey = `line-map:${lineCode}:${direction}`;
  const hit = cache.get<RawLineMapPayload>(cacheKey);
  if (hit) return hit;

  const url = `${KBB_BASE}/api/line-map?lineId=${encodeURIComponent(lineCode)}&direction=${direction}`;
  let raw: {
    lineCode?: string;
    direction?: number;
    lastStopName?: string;
    stops?: Array<{ code?: string | number; name?: string; latitude?: number; longitude?: number; type?: string }>;
    coordinates?: Array<{ latitude?: number; longitude?: number }>;
    vehicles?: Array<Record<string, unknown>>;
    schedulePlan?: { weekday?: string[]; saturday?: string[]; sunday?: string[] };
  };
  try {
    raw = await fetchJson(url, 10000);
  } catch (err) {
    const stale = cache.getStale<RawLineMapPayload>(cacheKey, 45_000);
    if (stale) return stale.value;
    throw err;
  }

  const isTram = /^T[1-4]$/i.test(lineCode);
  const stops: Array<{ code: string; name: string; lat: number; lng: number; type: StopType }> = [];
  for (const s of raw.stops ?? []) {
    if (s.code == null || !s.name || typeof s.latitude !== 'number' || typeof s.longitude !== 'number') {
      continue;
    }
    const type: StopType =
      isTram || String(s.type ?? '').toUpperCase().includes('TRAM') ? 'TRAMVAY' : 'BUS';
    stops.push({
      code: String(s.code).trim(),
      name: String(s.name).trim(),
      lat: s.latitude,
      lng: s.longitude,
      type,
    });
  }

  const coordinates: GeoPoint[] = [];
  for (const c of raw.coordinates ?? []) {
    if (typeof c.latitude === 'number' && typeof c.longitude === 'number') {
      coordinates.push({ lat: c.latitude, lng: c.longitude });
    }
  }

  const vehicles: LiveVehicle[] = [];
  for (const v of raw.vehicles ?? []) {
    const lat = Number(v.latitude);
    const lng = Number(v.longitude);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
    vehicles.push({
      vehicleNumber: String(v.vehicleNumber ?? '').trim(),
      plate: String(v.plate ?? '').trim(),
      lat,
      lng,
      course: Number(v.course ?? 0),
      speed: Number(v.speed ?? 0),
      currentStopIndex: Number(v.currentStopIndex ?? 0),
      currentStopName: String(v.currentStopName ?? '').trim(),
      nextStopIndex: Number(v.nextStopIndex ?? 0),
      nextStopName: String(v.nextStopName ?? '').trim(),
      distanceToNextStopKm: Number(v.distanceToNextStopKm ?? 0),
      distanceToLastStopKm: Number(v.distanceToLastStopKm ?? 0),
      minutesToNextStop: Number(v.minutesToNextStop ?? 0),
      minutesToLastStop: Number(v.minutesToLastStop ?? 0),
      stopsToLastStop: Number(v.stopsToLastStop ?? 0),
      hasLeftCurrentStop: Boolean(v.hasLeftCurrentStop),
      isEstimatedPosition: Boolean(v.isEstimatedPosition),
    });
  }

  const cleanTimes = (arr?: string[]) =>
    (arr ?? [])
      .map((s) => String(s).trim())
      .filter((s) => /^\d{1,2}:\d{2}$/.test(s));

  const payload: RawLineMapPayload = {
    lineCode: String(raw.lineCode ?? lineCode).trim(),
    direction,
    lastStopName: String(raw.lastStopName ?? stops[stops.length - 1]?.name ?? '').trim(),
    stops,
    coordinates,
    vehicles,
    schedulePlan: {
      weekday: cleanTimes(raw.schedulePlan?.weekday),
      saturday: cleanTimes(raw.schedulePlan?.saturday),
      sunday: cleanTimes(raw.schedulePlan?.sunday),
    },
  };

  // Preserve last-known-good live vehicles across a single transient empty blip
  if (payload.vehicles.length === 0) {
    const stale = cache.getStale<RawLineMapPayload>(cacheKey, 30_000);
    if (stale && stale.value.vehicles.length > 0) {
      payload.vehicles = stale.value.vehicles;
      cache.set(cacheKey, payload, 3_500, false);
      return payload;
    }
  }

  cache.set(cacheKey, payload, 6_000, payload.vehicles.length > 0);
  return payload;
}

export async function searchKbbTransit(query: string): Promise<{
  lines: Array<{ code: string; name: string; type: StopType; direction?: number }>;
  stops: Stop[];
}> {
  const q = query.trim();
  if (q.length < 2) return { lines: [], stops: [] };
  const cacheKey = `kbb-search:${q.toLowerCase()}`;
  const hit = cache.get<{ lines: Array<{ code: string; name: string; type: StopType; direction?: number }>; stops: Stop[] }>(cacheKey);
  if (hit) return hit;

  const url = `${KBB_BASE}/api/search?q=${encodeURIComponent(q)}`;
  const raw = await fetchJson<{
    lines?: Array<{ code?: string; id?: string; name?: string; type?: string; direction?: number }>;
    stops?: Array<{ code?: string | number; name?: string; latitude?: number; longitude?: number; type?: string }>;
  }>(url, 8000);

  const lines = (raw.lines ?? [])
    .map((l) => {
      const code = String(l.code ?? l.id ?? '').trim();
      const type: StopType =
        String(l.type ?? '').toUpperCase().includes('TRAM') || /^T[1-4]$/i.test(code)
          ? 'TRAMVAY'
          : 'BUS';
      // Extract T1..T4 from name if code is numeric for trams
      const tramMatch = String(l.name ?? '').match(/\[(T[1-4])\]/i);
      return {
        code: tramMatch ? tramMatch[1].toUpperCase() : code,
        name: String(l.name ?? code).trim(),
        type,
        direction: l.direction,
      };
    })
    .filter((l) => Boolean(l.code));

  const stops: Stop[] = (raw.stops ?? [])
    .filter((s) => s.code != null && s.name && typeof s.latitude === 'number' && typeof s.longitude === 'number')
    .map((s) => ({
      code: String(s.code).trim(),
      name: String(s.name).trim(),
      lat: s.latitude!,
      lng: s.longitude!,
      type: String(s.type ?? '').toUpperCase().includes('TRAM') ? 'TRAMVAY' : 'BUS',
    }));

  const result = { lines, stops };
  cache.set(cacheKey, result, 5 * 60 * 1000);
  return result;
}

export async function searchKbbAddress(query: string): Promise<
  Array<{ id: string; title: string; displayName: string; lat: number; lng: number; type: string }>
> {
  const q = query.trim();
  if (q.length < 2) return [];
  const cacheKey = `kbb-addr:${q.toLowerCase()}`;
  const hit = cache.get<
    Array<{ id: string; title: string; displayName: string; lat: number; lng: number; type: string }>
  >(cacheKey);
  if (hit) return hit;

  const url = `${KBB_BASE}/api/address-search?q=${encodeURIComponent(q)}`;
  const raw = await fetchJson<{
    results?: Array<{
      id?: string | number;
      title?: string;
      displayName?: string;
      latitude?: number;
      longitude?: number;
      type?: string;
    }>;
  }>(url, 8000);

  const out = (raw.results ?? [])
    .filter((r) => typeof r.latitude === 'number' && typeof r.longitude === 'number')
    .map((r) => ({
      id: String(r.id ?? `${r.latitude},${r.longitude}`),
      title: String(r.title ?? r.displayName ?? '').trim(),
      displayName: String(r.displayName ?? r.title ?? '').trim(),
      lat: r.latitude!,
      lng: r.longitude!,
      type: String(r.type ?? 'place'),
    }));

  cache.set(cacheKey, out, 10 * 60 * 1000);
  return out;
}

export async function fetchCityServices(
  category: 'parking' | 'pharmacy' | 'ticket',
): Promise<CityServicePoint[]> {
  const ttlMs = category === 'parking' ? 60_000 : 15 * 60 * 1000;
  const cacheKey = `city-service:${category}`;
  const hit = cache.get<CityServicePoint[]>(cacheKey);
  if (hit) return hit;

  const url = `${KBB_BASE}/api/city-services/${category}`;
  const raw = await fetchJson<{
    points?: Array<Record<string, unknown>>;
  }>(url, 10000);

  const out: CityServicePoint[] = [];
  for (const p of raw.points ?? []) {
    const lat = Number(p.latitude);
    const lng = Number(p.longitude);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
    out.push({
      id: String(p.id ?? `${category}-${out.length}`),
      category,
      name: String(p.name ?? '').trim(),
      address: String(p.address ?? '').trim(),
      lat,
      lng,
      primaryInfo: String(p.primaryInfo ?? '').trim(),
      secondaryInfo: String(p.secondaryInfo ?? '').trim(),
      phone: String(p.phone ?? '').trim(),
      available: typeof p.available === 'number' ? p.available : null,
      capacity: typeof p.capacity === 'number' ? p.capacity : null,
      isActive: p.isActive !== false,
    });
  }

  cache.set(cacheKey, out, ttlMs);
  return out;
}

export async function fetchKart38Points(): Promise<Kart38Point[]> {
  const cacheKey = 'kart38:points';
  const hit = cache.get<Kart38Point[]>(cacheKey);
  if (hit) return hit;

  const url = `${ULASIM_BASE}/KartDolumJSON`;
  const raw = await fetchJson<
    Array<{
      Lat?: string | number;
      Lng?: string | number;
      Firma?: string;
      Adres?: string | null;
      kiosk?: boolean;
    }>
  >(url, 15000);

  const out: Kart38Point[] = [];
  for (let i = 0; i < raw.length; i++) {
    const item = raw[i];
    const lat = Number(String(item.Lat ?? '').replace(',', '.'));
    const lng = Number(String(item.Lng ?? '').replace(',', '.'));
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat === 0 || lng === 0) continue;
    out.push({
      id: `kart38-${i}`,
      name: String(item.Firma ?? 'Kart38 Noktası').trim(),
      address: String(item.Adres ?? '').trim(),
      lat,
      lng,
      isKiosk: Boolean(item.kiosk),
    });
  }

  cache.set(cacheKey, out, 6 * 60 * 60 * 1000);
  return out;
}

export function extractAffectedLines(text: string): string[] {
  const found = new Set<string>();
  // Match T1..T4 explicitly
  for (const m of text.matchAll(/\b(T[1-4])\b/gi)) {
    found.add(m[1].toUpperCase());
  }
  // Match bus line references like "15 no'lu", "540 numaralı", "Hat 680", "16-TALAS"
  for (const m of text.matchAll(/\b(\d{1,3})\s*(?:no'?lu|numaralı|nolu|hattı|hat\b|-)/gi)) {
    const n = Number(m[1]);
    if (n >= 1 && n <= 999) found.add(String(n));
  }
  for (const m of text.matchAll(/\bhat\s*(\d{1,3})\b/gi)) {
    const n = Number(m[1]);
    if (n >= 1 && n <= 999) found.add(String(n));
  }
  return Array.from(found);
}

export function parseAnnouncementsHtml(html: string, category: 'duyuru' | 'haber'): Announcement[] {
  const $ = cheerio.load(html);
  const items: Announcement[] = [];
  const seenUrls = new Set<string>();

  $('a[href*="/duyuru/"], a[href*="/haber/"]').each((idx, el) => {
    const $el = $(el);
    const href = $el.attr('href') ?? '';
    if (!href) return;
    const fullUrl = href.startsWith('http') ? href : `${ULASIM_BASE}${href.startsWith('/') ? '' : '/'}${href}`;
    if (seenUrls.has(fullUrl)) return;

    const card = $el.closest('article, .card, .news-item, .blog-item, .col-md-4, .col-lg-4, li, div');
    const rawTitle =
      $el.find('h1, h2, h3, h4, h5, .title').first().text().trim() ||
      card.find('h1, h2, h3, h4, h5, .title').first().text().trim() ||
      $el.text().trim();

    const title = rawTitle.replace(/\s+/g, ' ').trim();
    if (!title || title.length < 8 || /^devamını oku$/i.test(title)) return;

    seenUrls.add(fullUrl);
    const cardText = card.text().replace(/\s+/g, ' ').trim();
    const dateMatch = cardText.match(
      /\b(\d{1,2}\s+(?:Ocak|Şubat|Mart|Nisan|Mayıs|Haziran|Temmuz|Ağustos|Eylül|Ekim|Kasım|Aralık)\s+\d{4}|\d{2}\.\d{2}\.\d{4})\b/i,
    );
    const date = dateMatch ? dateMatch[1] : '';
    const summary = cardText.replace(title, '').replace(date, '').trim().slice(0, 220);

    items.push({
      id: `${category}-${idx}-${fullUrl.slice(-24).replace(/[^a-zA-Z0-9]/g, '')}`,
      title,
      date,
      url: fullUrl,
      category,
      affectedLines: extractAffectedLines(`${title} ${summary}`),
      summary,
    });
  });

  return items.slice(0, 20);
}

export async function fetchOfficialAnnouncements(): Promise<Announcement[]> {
  const cacheKey = 'ulasim:announcements';
  const hit = cache.get<Announcement[]>(cacheKey);
  if (hit) return hit;

  const [duyuruHtml, haberHtml] = await Promise.allSettled([
    fetchText(`${ULASIM_BASE}/tumduyurular`, 12000),
    fetchText(`${ULASIM_BASE}/tumhaberler`, 12000),
  ]);

  const out: Announcement[] = [];
  if (duyuruHtml.status === 'fulfilled') {
    out.push(...parseAnnouncementsHtml(duyuruHtml.value, 'duyuru'));
  }
  if (haberHtml.status === 'fulfilled') {
    out.push(...parseAnnouncementsHtml(haberHtml.value, 'haber').slice(0, 8));
  }

  cache.set(cacheKey, out, 30 * 60 * 1000);
  return out;
}

export async function fetchWalkingRoute(
  from: GeoPoint,
  to: GeoPoint,
): Promise<{
  distanceM: number;
  geometry: GeoPoint[];
  source: 'osrm' | 'straight_estimate';
  steps: Array<{ instruction: string; distanceM: number }>;
}> {
  const directM = haversineMeters(from.lat, from.lng, to.lat, to.lng);
  if (directM < 25) {
    return {
      distanceM: Math.round(directM),
      geometry: [from, to],
      source: 'osrm',
      steps: [],
    };
  }

  const cacheKey = `osrm:${from.lat.toFixed(4)},${from.lng.toFixed(4)}->${to.lat.toFixed(4)},${to.lng.toFixed(4)}`;
  const hit = cache.get<{
    distanceM: number;
    geometry: GeoPoint[];
    source: 'osrm' | 'straight_estimate';
    steps: Array<{ instruction: string; distanceM: number }>;
  }>(cacheKey);
  if (hit) return hit;

  try {
    const url = `${OSRM_FOOT_BASE}/route/v1/foot/${from.lng},${from.lat};${to.lng},${to.lat}?overview=full&geometries=geojson&steps=true`;
    const raw = await fetchJson<{
      code?: string;
      routes?: Array<{
        distance?: number;
        geometry?: { coordinates?: Array<[number, number]> };
        legs?: Array<{
          steps?: Array<{
            distance?: number;
            name?: string;
            maneuver?: { type?: string; modifier?: string };
          }>;
        }>;
      }>;
    }>(url, 2100);

    const route = raw.routes?.[0];
    if (route && route.geometry?.coordinates && route.geometry.coordinates.length >= 2) {
      const dist = Math.round(route.distance ?? directM * 1.18);
      // Sanity guard: if pedestrian graph is disconnected by a micro-barrier/fence, never show a 3km detour for a 60m crossing
      if (dist <= Math.max(260, directM * 2.2)) {
        const geometry: GeoPoint[] = route.geometry.coordinates.map(([lng, lat]) => ({ lat, lng }));
        const steps: Array<{ instruction: string; distanceM: number }> = [];
        for (const st of route.legs?.[0]?.steps ?? []) {
          const d = Math.round(st.distance ?? 0);
          if (d < 5) continue;
          const mod = st.maneuver?.modifier ?? '';
          const turnTr =
            mod.includes('left')
              ? 'Sola dön'
              : mod.includes('right')
                ? 'Sağa dön'
                : st.maneuver?.type === 'arrive'
                  ? 'Hedefe ulaş'
                  : 'Düz devam et';
          const road = st.name?.trim() ? ` — ${st.name.trim()}` : '';
          steps.push({ instruction: `${turnTr}${road}`, distanceM: d });
        }
        const res = {
          distanceM: dist,
          geometry,
          source: 'osrm' as const,
          steps: steps.slice(0, 8),
        };
        cache.set(cacheKey, res, 30 * 60 * 1000);
        return res;
      }
    }
  } catch {
    // Graceful fallback if pedestrian router is temporarily unreachable
  }

  const fallback = {
    distanceM: Math.round(directM * 1.18),
    geometry: [from, to],
    source: 'straight_estimate' as const,
    steps: [],
  };
  cache.set(cacheKey, fallback, 2 * 60 * 1000);
  return fallback;
}
