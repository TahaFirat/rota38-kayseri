/**
 * Rota38 Self-Contained On-Device + Direct Live HTTPS Transit Engine for Native iOS (Capacitor) & Offline Mode.
 * - Loads all 7,628 real Kayseri stops, 414 real lines, 700 polylines, full schedules, 30,831 transfer footpaths,
 *   462 Kart38 points, 14 cultural monuments, 8 ERÜ faculties & official fares from bundled 0.61 MB gzip pack.
 * - Calls official Kayseri HTTPS live GPS endpoints directly via native iOS CapacitorHttp (zero CORS, $0 server!)
 *   and degrades gracefully to real bundled schedules in Airplane Mode / offline.
 */
import type {
  Announcement,
  ApproachingVehicle,
  CityServicePoint,
  CommuteTimingBreakdown,
  DayType,
  DepartureWindowResponse,
  ErciyesFacultyItem,
  FareBreakdown,
  FareProfile,
  GeoPoint,
  Kart38Point,
  KayseriCulturalLandmark,
  LineDetail,
  LineStopEntry,
  LineSummary,
  LiveVehicle,
  MultiStopRequest,
  MultiStopResponse,
  NearbyStopBoard,
  NearestRadarPayload,
  NearestRadarStop,
  OfficialFaresPayload,
  QuickGuideItem,
  RouteItinerary,
  RouteLeg,
  RoutePlanRequest,
  RoutePlanResponse,
  RoutePreference,
  SearchResultPayload,
  Stop,
  StopLineSummary,
  StopType,
  SyncStatus,
  TramCorridorNetwork,
  TransferConnectionDetail,
  WalkPace,
} from '@shared/types';

const KBB_BASE = 'https://trafik.kayseri.bel.tr';
const OSRM_FOOT_BASE = 'https://routing.openstreetmap.de/routed-foot';

interface RawPack {
  v: number;
  exportedAt: string;
  stops: Array<[string, number, string, number, number]>;
  lines: Array<[string, number, string, string, string, number, number]>;
  patterns: Array<[string, 1 | 2, number[], number[], number[], number[], number[], number[]]>;
  shapes: Record<string, number[]>;
  footpaths: number[];
  kart38: Kart38Point[];
  announcements: Announcement[];
  fares: OfficialFaresPayload;
  guides: QuickGuideItem[];
  faculties: ErciyesFacultyItem[];
  landmarks: KayseriCulturalLandmark[];
  tramColors: Record<string, string>;
  tramNames: Record<string, string>;
}

interface PatternEntry {
  id: string;
  lineCode: string;
  lineName: string;
  type: StopType;
  direction: 1 | 2;
  directionLabel: string;
  stops: Array<{
    seq: number;
    stopKey: string;
    code: string;
    type: StopType;
    name: string;
    lat: number;
    lng: number;
    cumDistM: number;
    estOffsetSec: number;
  }>;
  wd: number[];
  sat: number[];
  sun: number[];
}

interface LoadedTransitPack {
  exportedAt: string;
  stopsList: Stop[];
  stopsByKey: Map<string, Stop>;
  linesList: LineSummary[];
  linesByCode: Map<string, LineSummary>;
  patternsById: Map<string, PatternEntry>;
  patternsByStopKey: Map<string, Array<{ patternId: string; seq: number }>>;
  footpathsByStopKey: Map<string, Array<{ toKey: string; distanceM: number }>>;
  shapesById: Map<string, GeoPoint[]>;
  kart38: Kart38Point[];
  announcements: Announcement[];
  fares: OfficialFaresPayload;
  guides: QuickGuideItem[];
  faculties: ErciyesFacultyItem[];
  landmarks: KayseriCulturalLandmark[];
  tramColors: Record<string, string>;
  tramNames: Record<string, string>;
}

interface NativeCapHttp {
  get: (opts: {
    url: string;
    headers?: Record<string, string>;
    connectTimeout?: number;
    readTimeout?: number;
  }) => Promise<{ status: number; data: unknown }>;
}

function getCapHttp(): NativeCapHttp | null {
  const w = window as unknown as {
    Capacitor?: {
      isNativePlatform?: () => boolean;
      Plugins?: { CapacitorHttp?: NativeCapHttp };
    };
  };
  if (w.Capacitor?.isNativePlatform?.() && w.Capacitor.Plugins?.CapacitorHttp) {
    return w.Capacitor.Plugins.CapacitorHttp;
  }
  return null;
}

export function isNativeOrStandaloneMode(): boolean {
  if (typeof window === 'undefined') return false;
  const w = window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } };
  if (w.Capacitor?.isNativePlatform?.()) return true;
  return new URLSearchParams(window.location.search).get('ios_standalone') === '1';
}

const liveCache = new Map<string, { value: unknown; savedAt: number; expiresAt: number }>();
const staleCache = new Map<string, { value: unknown; savedAt: number }>();

async function liveGetJson<T>(url: string, timeoutMs = 6500): Promise<T> {
  const capHttp = getCapHttp();
  if (capHttp) {
    const res = await capHttp.get({
      url,
      headers: { Accept: 'application/json, text/plain, */*', 'User-Agent': 'Rota38-iOS/1.0' },
      connectTimeout: timeoutMs,
      readTimeout: timeoutMs,
    });
    if (res.status < 200 || res.status >= 400) throw new Error(`HTTP ${res.status}`);
    return (typeof res.data === 'string' ? JSON.parse(res.data) : res.data) as T;
  }
  // In non-native browser preview (?ios_standalone=1), skip cross-origin KBB calls without CORS headers
  // so offline schedule fallback runs cleanly with 0 console errors.
  if (url.startsWith(KBB_BASE)) {
    throw new Error('offline-web-standalone');
  }
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: ctrl.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return (await res.json()) as T;
  } finally {
    clearTimeout(t);
  }
}

function haversineMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371000;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
}

function normalizeTr(s: string): string {
  return s
    .toLocaleLowerCase('tr-TR')
    .replace(/ı/g, 'i')
    .replace(/ğ/g, 'g')
    .replace(/ü/g, 'u')
    .replace(/ş/g, 's')
    .replace(/ö/g, 'o')
    .replace(/ç/g, 'c')
    .replace(/\s+/g, ' ')
    .trim();
}

function makeStopKey(type: StopType, code: string): string {
  return `${type}:${code}`;
}

function getKayseriNow(): { dayType: DayType; secondsOfDay: number; clockHHMMSS: string } {
  const now = new Date();
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/Istanbul',
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).formatToParts(now);
  const get = (k: string) => parts.find((p) => p.type === k)?.value ?? '00';
  const wk = get('weekday').toLowerCase();
  const h = Number(get('hour')) % 24;
  const m = Number(get('minute'));
  const s = Number(get('second'));
  const dayType: DayType = wk.startsWith('sat') ? 'saturday' : wk.startsWith('sun') ? 'sunday' : 'weekday';
  return {
    dayType,
    secondsOfDay: h * 3600 + m * 60 + s,
    clockHHMMSS: `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`,
  };
}

function parseHHMM(str?: string): number | null {
  if (!str) return null;
  const m = str.trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return null;
  return (Number(m[1]) % 24) * 60 + Number(m[2]);
}

function fmtSecHHMM(sec: number): string {
  const totalMin = Math.floor(((sec % 86400) + 86400) % 86400 / 60);
  return `${String(Math.floor(totalMin / 60)).padStart(2, '0')}:${String(totalMin % 60).padStart(2, '0')}`;
}

function walkSpeedMps(pace: WalkPace = 'normal'): number {
  return pace === 'slow' ? 1.05 : pace === 'fast' ? 1.55 : 1.28;
}

function estWalkSec(distM: number, pace: WalkPace = 'normal'): number {
  return Math.max(30, Math.round(distM / walkSpeedMps(pace)));
}

function cleanPublicCode(code?: string): string | undefined {
  if (!code) return undefined;
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(code)) return undefined;
  return code;
}

let packPromise: Promise<LoadedTransitPack> | null = null;

async function loadPack(): Promise<LoadedTransitPack> {
  if (packPromise) return packPromise;
  packPromise = (async () => {
    const res = await fetch('/data/kayseri-pack.json.gz');
    if (!res.ok) throw new Error('Kayseri ulaşım paketi yüklenemedi');
    let raw: RawPack;
    const buf = await res.arrayBuffer();
    const bytes = new Uint8Array(buf);
    const isGzip = bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b;
    if (isGzip && typeof DecompressionStream !== 'undefined') {
      const ds = new DecompressionStream('gzip');
      const stream = new Blob([bytes]).stream().pipeThrough(ds);
      const text = await new Response(stream).text();
      raw = JSON.parse(text) as RawPack;
    } else {
      raw = JSON.parse(new TextDecoder().decode(bytes)) as RawPack;
    }

    const stopsList: Stop[] = raw.stops.map(([code, tIdx, name, lat, lng]) => ({
      code,
      type: tIdx === 1 ? 'TRAMVAY' : 'BUS',
      name,
      lat,
      lng,
    }));
    const stopsByKey = new Map<string, Stop>();
    for (const s of stopsList) stopsByKey.set(makeStopKey(s.type, s.code), s);

    const linesList: LineSummary[] = raw.lines.map(
      ([code, tIdx, name, dir1, dir2, sc1, sc2]) => ({
        code,
        type: tIdx === 1 ? 'TRAMVAY' : 'BUS',
        name,
        dir1Label: dir1,
        dir2Label: dir2,
        stopCountDir1: sc1,
        stopCountDir2: sc2,
        announcementCount: raw.announcements.filter((a) => a.affectedLines.includes(code)).length,
      }),
    );
    const linesByCode = new Map<string, LineSummary>();
    for (const l of linesList) linesByCode.set(l.code, l);

    const patternsById = new Map<string, PatternEntry>();
    const patternsByStopKey = new Map<string, Array<{ patternId: string; seq: number }>>();
    for (const [lineCode, dir, stopIdxs, cumDists, offsets, wd, sat, sun] of raw.patterns) {
      const line = linesByCode.get(lineCode);
      if (!line) continue;
      const id = `${lineCode}:${dir}`;
      const pStops: PatternEntry['stops'] = [];
      for (let seq = 0; seq < stopIdxs.length; seq++) {
        const st = stopsList[stopIdxs[seq]];
        if (!st) continue;
        const stopKey = makeStopKey(st.type, st.code);
        pStops.push({
          seq,
          stopKey,
          code: st.code,
          type: st.type,
          name: st.name,
          lat: st.lat,
          lng: st.lng,
          cumDistM: cumDists[seq] ?? 0,
          estOffsetSec: offsets[seq] ?? seq * 90,
        });
        let arr = patternsByStopKey.get(stopKey);
        if (!arr) {
          arr = [];
          patternsByStopKey.set(stopKey, arr);
        }
        arr.push({ patternId: id, seq });
      }
      patternsById.set(id, {
        id,
        lineCode,
        lineName: line.name,
        type: line.type,
        direction: dir,
        directionLabel: dir === 1 ? line.dir1Label : line.dir2Label,
        stops: pStops,
        wd,
        sat,
        sun,
      });
    }

    const footpathsByStopKey = new Map<string, Array<{ toKey: string; distanceM: number }>>();
    for (let i = 0; i < raw.footpaths.length; i += 3) {
      const fromSt = stopsList[raw.footpaths[i]];
      const toSt = stopsList[raw.footpaths[i + 1]];
      const distM = raw.footpaths[i + 2];
      if (!fromSt || !toSt) continue;
      const fk = makeStopKey(fromSt.type, fromSt.code);
      const tk = makeStopKey(toSt.type, toSt.code);
      let arr = footpathsByStopKey.get(fk);
      if (!arr) {
        arr = [];
        footpathsByStopKey.set(fk, arr);
      }
      arr.push({ toKey: tk, distanceM: distM });
    }

    const shapesById = new Map<string, GeoPoint[]>();
    for (const [k, flat] of Object.entries(raw.shapes)) {
      const pts: GeoPoint[] = [];
      for (let i = 0; i < flat.length; i += 2) {
        pts.push({ lat: flat[i], lng: flat[i + 1] });
      }
      shapesById.set(k, pts);
    }

    return {
      exportedAt: raw.exportedAt,
      stopsList,
      stopsByKey,
      linesList,
      linesByCode,
      patternsById,
      patternsByStopKey,
      footpathsByStopKey,
      shapesById,
      kart38: raw.kart38,
      announcements: raw.announcements,
      fares: raw.fares,
      guides: raw.guides,
      faculties: raw.faculties,
      landmarks: raw.landmarks,
      tramColors: raw.tramColors,
      tramNames: raw.tramNames,
    };
  })();
  return packPromise;
}

function getDeps(p: PatternEntry, dayType: DayType): number[] {
  if (dayType === 'saturday') return p.sat.length > 0 ? p.sat : p.wd;
  if (dayType === 'sunday') return p.sun.length > 0 ? p.sun : p.wd;
  return p.wd;
}

function computeScheduledArrivals(
  pack: LoadedTransitPack,
  stopKey: string,
  nowSec: number,
  dayType: DayType,
): ApproachingVehicle[] {
  const refs = pack.patternsByStopKey.get(stopKey) ?? [];
  const out: ApproachingVehicle[] = [];
  for (const r of refs) {
    const p = pack.patternsById.get(r.patternId);
    if (!p) continue;
    const st = p.stops[r.seq];
    if (!st) continue;
    const deps = getDeps(p, dayType);
    for (const depMin of deps) {
      const atSec = depMin * 60 + st.estOffsetSec;
      const diffMin = Math.round((atSec - nowSec) / 60);
      if (diffMin >= 0 && diffMin <= 90) {
        out.push({
          lineCode: p.lineCode,
          lineName: p.lineName,
          lineDirection: p.direction,
          stopType: p.type,
          firstStop: p.stops[0]?.name ?? '',
          lastStop: p.stops[p.stops.length - 1]?.name ?? p.directionLabel,
          minutes: diffMin,
          distanceKm: 0,
          plate: '',
          vehicleNumber: '',
          isLive: false,
          dataType: 'SCHEDULED',
        });
        break;
      }
    }
  }
  out.sort((a, b) => a.minutes - b.minutes);
  return out.slice(0, 8);
}

async function fetchLiveApproaching(
  pack: LoadedTransitPack,
  stopCode: string,
  stopType: StopType,
): Promise<ApproachingVehicle[]> {
  const key = `app:${stopType}:${stopCode}`;
  const hit = liveCache.get(key);
  if (hit && Date.now() < hit.expiresAt) return hit.value as ApproachingVehicle[];

  try {
    const url = `${KBB_BASE}/api/approaching-vehicles?stopId=${encodeURIComponent(stopCode)}&stopType=${encodeURIComponent(stopType)}`;
    const raw = await liveGetJson<
      Array<Record<string, unknown>> | { vehicles?: Array<Record<string, unknown>>; arrivals?: Array<Record<string, unknown>> }
    >(url, 5500);
    const list = Array.isArray(raw) ? raw : raw.vehicles ?? raw.arrivals ?? [];
    const out: ApproachingVehicle[] = [];
    for (const item of list) {
      const lineCode = String(item.lineCode ?? '').trim();
      const minutes = Number(item.minutes ?? item.remainingMinutes ?? -1);
      if (!lineCode || !Number.isFinite(minutes) || minutes < 0) continue;
      const isLive = String(item.dataType ?? 'LIVE').toUpperCase() === 'LIVE';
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
    if (out.length > 0) {
      liveCache.set(key, { value: out, savedAt: Date.now(), expiresAt: Date.now() + 6000 });
      staleCache.set(key, { value: out, savedAt: Date.now() });
      return out;
    }
    const stale = staleCache.get(key);
    if (stale && Date.now() - stale.savedAt < 32_000) {
      const elapsedMin = Math.floor((Date.now() - stale.savedAt) / 60_000);
      return (stale.value as ApproachingVehicle[]).map((a) => ({
        ...a,
        minutes: Math.max(0, a.minutes - elapsedMin),
      }));
    }
  } catch {
    const stale = staleCache.get(key);
    if (stale && Date.now() - stale.savedAt < 45_000) {
      return stale.value as ApproachingVehicle[];
    }
  }

  const { dayType, secondsOfDay } = getKayseriNow();
  return computeScheduledArrivals(pack, makeStopKey(stopType, stopCode), secondsOfDay, dayType);
}

async function fetchLiveLineVehicles(lineCode: string, direction: 1 | 2): Promise<LiveVehicle[]> {
  const key = `lm:${lineCode}:${direction}`;
  const hit = liveCache.get(key);
  if (hit && Date.now() < hit.expiresAt) return hit.value as LiveVehicle[];
  try {
    const url = `${KBB_BASE}/api/line-map?lineId=${encodeURIComponent(lineCode)}&direction=${direction}`;
    const raw = await liveGetJson<{ vehicles?: Array<Record<string, unknown>> }>(url, 5500);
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
    if (vehicles.length > 0) {
      liveCache.set(key, { value: vehicles, savedAt: Date.now(), expiresAt: Date.now() + 6500 });
      staleCache.set(key, { value: vehicles, savedAt: Date.now() });
      return vehicles;
    }
    const stale = staleCache.get(key);
    if (stale && Date.now() - stale.savedAt < 30_000) return stale.value as LiveVehicle[];
  } catch {
    const stale = staleCache.get(key);
    if (stale && Date.now() - stale.savedAt < 45_000) return stale.value as LiveVehicle[];
  }
  return [];
}

async function fetchWalkPath(
  from: GeoPoint,
  to: GeoPoint,
): Promise<{ distanceM: number; geometry: GeoPoint[]; source: 'osrm' | 'straight_estimate' }> {
  const straight = Math.round(haversineMeters(from.lat, from.lng, to.lat, to.lng));
  if (straight < 25) return { distanceM: straight, geometry: [from, to], source: 'straight_estimate' };
  const key = `walk:${from.lat.toFixed(4)},${from.lng.toFixed(4)}>${to.lat.toFixed(4)},${to.lng.toFixed(4)}`;
  const hit = liveCache.get(key);
  if (hit) return hit.value as { distanceM: number; geometry: GeoPoint[]; source: 'osrm' | 'straight_estimate' };

  try {
    const url = `${OSRM_FOOT_BASE}/route/v1/foot/${from.lng},${from.lat};${to.lng},${to.lat}?overview=full&geometries=geojson`;
    const raw = await liveGetJson<{
      routes?: Array<{ distance?: number; geometry?: { coordinates?: [number, number][] } }>;
    }>(url, 3200);
    const rt = raw.routes?.[0];
    if (rt && rt.geometry?.coordinates && rt.geometry.coordinates.length >= 2) {
      const val = {
        distanceM: Math.round(rt.distance ?? straight * 1.18),
        geometry: rt.geometry.coordinates.map(([lng, lat]) => ({ lat, lng })),
        source: 'osrm' as const,
      };
      liveCache.set(key, { value: val, savedAt: Date.now(), expiresAt: Date.now() + 3600_000 });
      return val;
    }
  } catch {
    // Offline fallback uses realistic Kayseri street multiplier (1.18x)
  }
  return {
    distanceM: Math.round(straight * 1.18),
    geometry: [from, to],
    source: 'straight_estimate',
  };
}

function calcFare(pack: LoadedTransitPack, legs: RouteLeg[], profile: FareProfile = 'tam'): FareBreakdown {
  const transit = legs.filter((l) => l.mode === 'BUS' || l.mode === 'TRAMVAY');
  const r = pack.fares.singleRides;
  if (transit.length === 0) {
    return {
      profile,
      isEarlyTariff: false,
      boardings: 0,
      transfers: 0,
      totalTry: 0,
      breakdownText: 'Sadece yürüyüş (Ücretsiz)',
      effectiveDate: pack.fares.effectiveDate,
      sourceNote: pack.fares.singleRideSourceNote,
    };
  }
  let total = 0;
  let boardings = 0;
  let transfers = 0;
  let firstMin: number | null = null;
  let prevLine: string | null = null;
  let usedEarly = false;

  for (const leg of transit) {
    const sMin = parseHHMM(leg.startTime) ?? 480;
    const early = sMin >= 300 && sMin <= 405;
    const base =
      profile === 'ogrenci'
        ? early ? r.earlyOgrenci : r.ogrenci
        : profile === 'ogretmen'
          ? early ? r.earlyOgretmen : r.ogretmen
          : profile === 'temassiz'
            ? early ? r.earlyTam : r.temassiz
            : early ? r.earlyTam : r.tam;
    const elapsed = firstMin !== null ? (sMin - firstMin + 1440) % 1440 : 9999;
    const isTx =
      firstMin !== null &&
      profile !== 'temassiz' &&
      elapsed <= r.transferWindowMinutes &&
      Boolean(leg.lineCode) &&
      leg.lineCode !== prevLine &&
      transfers === 0;
    if (isTx) {
      total += profile === 'ogrenci' ? r.transferOgrenci : r.transferTam;
      transfers++;
    } else {
      if (early) usedEarly = true;
      total += base;
      boardings++;
      if (firstMin === null) firstMin = sMin;
    }
    prevLine = leg.lineCode ?? null;
  }

  const label =
    profile === 'ogrenci' ? 'Öğrenci' : profile === 'ogretmen' ? 'Öğretmen' : profile === 'temassiz' ? 'Temassız' : 'Tam Kart38';
  const parts = [label];
  if (usedEarly) parts.push('Erken Ulaşım');
  parts.push(transfers > 0 ? `${boardings} biniş + ${transfers} aktarma` : `${boardings} biniş`);
  return {
    profile,
    isEarlyTariff: usedEarly,
    boardings,
    transfers,
    totalTry: Math.round(total * 100) / 100,
    breakdownText: parts.join(' • '),
    effectiveDate: pack.fares.effectiveDate,
    sourceNote: pack.fares.singleRideSourceNote,
  };
}

function sliceShape(shape: GeoPoint[], from: GeoPoint, to: GeoPoint): GeoPoint[] {
  if (shape.length < 2) return [from, to];
  let i1 = 0;
  let d1 = Infinity;
  let i2 = shape.length - 1;
  let d2 = Infinity;
  for (let i = 0; i < shape.length; i++) {
    const a = haversineMeters(shape[i].lat, shape[i].lng, from.lat, from.lng);
    if (a < d1) {
      d1 = a;
      i1 = i;
    }
    const b = haversineMeters(shape[i].lat, shape[i].lng, to.lat, to.lng);
    if (b < d2) {
      d2 = b;
      i2 = i;
    }
  }
  if (i1 <= i2) return [from, ...shape.slice(i1, i2 + 1), to];
  return [from, ...shape.slice(i2, i1 + 1).reverse(), to];
}

function findNextDep(
  p: PatternEntry,
  stopSeq: number,
  readySec: number,
  dayType: DayType,
  liveMap?: Map<string, ApproachingVehicle[]>,
  nowSec?: number,
): { boardDepSec: number; nextDepAfterSec: number | null; isLive: boolean; vehiclePlate?: string } | null {
  const st = p.stops[stopSeq];
  if (!st) return null;
  let liveBest: { depSec: number; plate?: string } | null = null;
  if (liveMap && nowSec !== undefined && Math.abs(readySec - nowSec) <= 2400) {
    for (const a of liveMap.get(st.stopKey) ?? []) {
      if (a.lineCode === p.lineCode && a.lineDirection === p.direction && a.isLive) {
        const etaSec = nowSec + a.minutes * 60;
        if (etaSec >= readySec - 20 && (!liveBest || etaSec < liveBest.depSec)) {
          liveBest = { depSec: Math.max(readySec, etaSec), plate: a.plate || a.vehicleNumber };
        }
      }
    }
  }
  const deps = getDeps(p, dayType);
  let schedBest: number | null = null;
  let nextAfter: number | null = null;
  for (let i = 0; i < deps.length; i++) {
    const s = deps[i] * 60 + st.estOffsetSec;
    if (s >= readySec) {
      schedBest = s;
      if (i + 1 < deps.length) nextAfter = deps[i + 1] * 60 + st.estOffsetSec;
      break;
    }
  }
  if (schedBest === null && deps.length > 0) {
    schedBest = deps[0] * 60 + st.estOffsetSec + 86400;
    if (deps.length > 1) nextAfter = deps[1] * 60 + st.estOffsetSec + 86400;
  }
  if (liveBest && (schedBest === null || liveBest.depSec <= schedBest + 240)) {
    return {
      boardDepSec: liveBest.depSec,
      nextDepAfterSec: schedBest && schedBest > liveBest.depSec + 90 ? schedBest : nextAfter,
      isLive: true,
      vehiclePlate: liveBest.plate,
    };
  }
  if (schedBest === null) return null;
  return { boardDepSec: schedBest, nextDepAfterSec: nextAfter, isLive: false };
}

interface CoreLabel {
  arrivalSec: number;
  walkM: number;
  transfers: number;
  kind: 'ORIGIN_WALK' | 'TRANSIT' | 'TRANSFER_WALK';
  prevStopKey?: string;
  prevRound?: number;
  patternId?: string;
  boardSeq?: number;
  alightSeq?: number;
  boardDepSec?: number;
  nextDepAfterSec?: number | null;
  isLive?: boolean;
  vehiclePlate?: string;
}

interface CoreCandidate {
  endStopKey: string;
  round: number;
  destWalkM: number;
  destWalkSec: number;
  arrivalSec: number;
  totalDurationSec: number;
  totalWalkM: number;
  transferCount: number;
  score: number;
  signature: string;
  labels: Map<string, CoreLabel>[];
}

const PREF_CFG: Record<
  RoutePreference,
  { maxOrig: number; maxDest: number; maxTxWalk: number; maxTx: number; txPen: number; walkPen: number; railBonus: number }
> = {
  fastest: { maxOrig: 900, maxDest: 860, maxTxWalk: 380, maxTx: 2, txPen: 340, walkPen: 0.72, railBonus: -120 },
  fewest_transfers: { maxOrig: 1000, maxDest: 950, maxTxWalk: 340, maxTx: 1, txPen: 920, walkPen: 0.55, railBonus: -90 },
  least_walking: { maxOrig: 480, maxDest: 460, maxTxWalk: 220, maxTx: 2, txPen: 280, walkPen: 2.3, railBonus: -60 },
  rail_preferred: { maxOrig: 1150, maxDest: 1000, maxTxWalk: 420, maxTx: 2, txPen: 260, walkPen: 0.65, railBonus: -580 },
  winter_safe: { maxOrig: 460, maxDest: 440, maxTxWalk: 220, maxTx: 2, txPen: 360, walkPen: 2.1, railBonus: -220 },
  accessible: { maxOrig: 500, maxDest: 480, maxTxWalk: 240, maxTx: 1, txPen: 540, walkPen: 1.9, railBonus: -420 },
};

function isInCampus(lat: number, lng: number): boolean {
  return lat >= 38.698 && lat <= 38.716 && lng >= 35.518 && lng <= 35.548;
}

function runOnDeviceRaptor(
  pack: LoadedTransitPack,
  params: {
    fromLat: number;
    fromLng: number;
    toLat: number;
    toLng: number;
    startSec: number;
    dayType: DayType;
    preference: RoutePreference;
    walkPace: WalkPace;
    maxWalkMeters?: number;
    maxTransfers?: number;
    liveOverrides?: Map<string, ApproachingVehicle[]>;
    nowSec?: number;
  },
): CoreCandidate[] {
  const cfg = PREF_CFG[params.preference] ?? PREF_CFG.fastest;
  const inCampus = isInCampus(params.toLat, params.toLng);
  const maxOrig = params.maxWalkMeters ?? cfg.maxOrig;
  const maxDest = params.maxWalkMeters ?? (inCampus ? Math.max(cfg.maxDest, 880) : cfg.maxDest);
  const effTxCap = Math.max(cfg.maxTxWalk, inCampus ? 400 : 0);
  const maxTxWalk = params.maxWalkMeters !== undefined ? Math.min(effTxCap, params.maxWalkMeters) : effTxCap;
  const maxRounds = Math.min(3, Math.max(1, (params.maxTransfers ?? cfg.maxTx) + 1));

  const origStops: Array<{ stopKey: string; distM: number; walkSec: number }> = [];
  const destMap = new Map<string, { distM: number; walkSec: number }>();

  for (const s of pack.stopsList) {
    const key = makeStopKey(s.type, s.code);
    if (!pack.patternsByStopKey.has(key)) continue;
    if (Math.abs(params.fromLat - s.lat) <= 0.015 && Math.abs(params.fromLng - s.lng) <= 0.02) {
      const dF = haversineMeters(params.fromLat, params.fromLng, s.lat, s.lng);
      if (dF <= maxOrig) {
        const road = Math.round(dF * 1.18);
        origStops.push({ stopKey: key, distM: road, walkSec: estWalkSec(road, params.walkPace) });
      }
    }
    if (Math.abs(params.toLat - s.lat) <= 0.015 && Math.abs(params.toLng - s.lng) <= 0.02) {
      const dT = haversineMeters(params.toLat, params.toLng, s.lat, s.lng);
      if (dT <= maxDest) {
        const road = Math.round(dT * 1.18);
        destMap.set(key, { distM: road, walkSec: estWalkSec(road, params.walkPace) });
      }
    }
  }
  origStops.sort((a, b) => a.distM - b.distM);
  const tramOrig = origStops.filter((s) => s.stopKey.startsWith('TRAMVAY:')).slice(0, 4);
  const busOrig = origStops.filter((s) => !s.stopKey.startsWith('TRAMVAY:')).slice(0, 22);
  const seeds = [...tramOrig, ...busOrig].sort((a, b) => a.distM - b.distM);
  if (seeds.length === 0 || destMap.size === 0) return [];

  const labels: Map<string, CoreLabel>[] = Array.from({ length: maxRounds + 1 }, () => new Map());
  const bestAt = new Map<string, number>();
  let marked = new Set<string>();

  for (const s of seeds) {
    const arr = params.startSec + s.walkSec;
    labels[0].set(s.stopKey, { arrivalSec: arr, walkM: s.distM, transfers: 0, kind: 'ORIGIN_WALK' });
    bestAt.set(s.stopKey, arr);
    marked.add(s.stopKey);
  }

  for (let round = 1; round <= maxRounds; round++) {
    const prev = labels[round - 1];
    const cur = labels[round];
    const nextMarked = new Set<string>();
    const scanPats = new Map<string, number>();

    for (const sk of marked) {
      for (const ref of pack.patternsByStopKey.get(sk) ?? []) {
        const existing = scanPats.get(ref.patternId);
        if (existing === undefined || ref.seq < existing) scanPats.set(ref.patternId, ref.seq);
      }
    }

    for (const [pid, startSeq] of scanPats) {
      const p = pack.patternsById.get(pid);
      if (!p) continue;
      let boardSeq = -1;
      let boardDepSec = 0;
      let nextDepAfterSec: number | null = null;
      let isLive = false;
      let vehiclePlate: string | undefined;
      let boardWalkM = 0;
      let boardTx = 0;

      for (let seq = startSeq; seq < p.stops.length; seq++) {
        const st = p.stops[seq];
        if (boardSeq >= 0 && seq > boardSeq) {
          const rideSec = Math.max(60, st.estOffsetSec - p.stops[boardSeq].estOffsetSec);
          const arrSec = boardDepSec + rideSec;
          const prevBest = bestAt.get(st.stopKey) ?? Infinity;
          if (arrSec < prevBest) {
            cur.set(st.stopKey, {
              arrivalSec: arrSec,
              walkM: boardWalkM,
              transfers: boardTx + (round > 1 ? 1 : 0),
              kind: 'TRANSIT',
              prevStopKey: p.stops[boardSeq].stopKey,
              prevRound: round - 1,
              patternId: pid,
              boardSeq,
              alightSeq: seq,
              boardDepSec,
              nextDepAfterSec,
              isLive,
              vehiclePlate,
            });
            bestAt.set(st.stopKey, arrSec);
            nextMarked.add(st.stopKey);
          }
        }
        const prevLbl = prev.get(st.stopKey);
        if (prevLbl) {
          const readySec = prevLbl.arrivalSec + (round === 1 ? 30 : 75);
          const dep = findNextDep(p, seq, readySec, params.dayType, params.liveOverrides, params.nowSec);
          if (dep) {
            const curBoardedArr =
              boardSeq >= 0 ? boardDepSec + (st.estOffsetSec - p.stops[boardSeq].estOffsetSec) : Infinity;
            if (dep.boardDepSec < curBoardedArr) {
              boardSeq = seq;
              boardDepSec = dep.boardDepSec;
              nextDepAfterSec = dep.nextDepAfterSec;
              isLive = dep.isLive;
              vehiclePlate = dep.vehiclePlate;
              boardWalkM = prevLbl.walkM;
              boardTx = prevLbl.transfers;
            }
          }
        }
      }
    }

    if (round < maxRounds) {
      const fpMarked: string[] = [];
      for (const sk of nextMarked) {
        const lbl = cur.get(sk);
        if (!lbl || lbl.kind !== 'TRANSIT') continue;
        for (const fp of pack.footpathsByStopKey.get(sk) ?? []) {
          if (fp.distanceM > maxTxWalk) continue;
          const road = Math.round(fp.distanceM * 1.15);
          const arrSec = lbl.arrivalSec + estWalkSec(road, params.walkPace);
          if (arrSec < (bestAt.get(fp.toKey) ?? Infinity)) {
            cur.set(fp.toKey, {
              arrivalSec: arrSec,
              walkM: lbl.walkM + road,
              transfers: lbl.transfers,
              kind: 'TRANSFER_WALK',
              prevStopKey: sk,
              prevRound: round,
            });
            bestAt.set(fp.toKey, arrSec);
            fpMarked.push(fp.toKey);
          }
        }
      }
      for (const k of fpMarked) nextMarked.add(k);
    }

    marked = nextMarked;
    if (marked.size === 0) break;
  }

  const bySig = new Map<string, CoreCandidate>();
  for (let round = 1; round <= maxRounds; round++) {
    for (const [endStopKey, dest] of destMap) {
      const lbl = labels[round].get(endStopKey);
      if (!lbl || lbl.kind !== 'TRANSIT') continue;
      const linesUsed: string[] = [];
      let usesRail = false;
      let curKey: string | undefined = endStopKey;
      let curR = round;
      let guard = 0;
      while (curKey && curR >= 0 && guard++ < 10) {
        const l = labels[curR].get(curKey);
        if (!l) break;
        if (l.kind === 'TRANSIT' && l.patternId) {
          const p = pack.patternsById.get(l.patternId);
          if (p) {
            linesUsed.unshift(p.lineCode);
            if (p.type === 'TRAMVAY') usesRail = true;
          }
        }
        if (l.kind === 'ORIGIN_WALK') break;
        curKey = l.prevStopKey;
        curR = l.prevRound ?? curR - 1;
      }
      if (linesUsed.length === 0) continue;
      const sig = linesUsed.join('>');
      const arrivalSec = lbl.arrivalSec + dest.walkSec;
      const totalDur = Math.max(60, arrivalSec - params.startSec);
      const totalWalkM = lbl.walkM + dest.distM;
      const txCount = Math.max(0, linesUsed.length - 1);
      const score = totalDur + txCount * cfg.txPen + totalWalkM * cfg.walkPen + (usesRail ? cfg.railBonus : 0);
      const prevBest = bySig.get(sig);
      if (!prevBest || score < prevBest.score) {
        bySig.set(sig, {
          endStopKey,
          round,
          destWalkM: dest.distM,
          destWalkSec: dest.walkSec,
          arrivalSec,
          totalDurationSec: totalDur,
          totalWalkM,
          transferCount: txCount,
          score,
          signature: sig,
          labels,
        });
      }
    }
  }
  return [...bySig.values()].sort((a, b) => a.score - b.score);
}

async function materializeOnDevice(
  pack: LoadedTransitPack,
  cand: CoreCandidate,
  params: {
    from: { lat: number; lng: number; name: string };
    to: { lat: number; lng: number; name: string };
    startSec: number;
    dayType: DayType;
    walkPace: WalkPace;
    fareProfile: FareProfile;
    timeMode: 'now' | 'departAt' | 'arriveBy';
    targetArriveSec?: number;
    nowSec?: number;
    liveOverrides?: Map<string, ApproachingVehicle[]>;
  },
  idx: number,
  tag: string,
): Promise<{ itinerary: RouteItinerary; exactEndSec: number }> {
  const chain: Array<{ stopKey: string; label: CoreLabel }> = [];
  let ck: string | undefined = cand.endStopKey;
  let cr = cand.round;
  let guard = 0;
  while (ck && cr >= 0 && guard++ < 10) {
    const l = cand.labels[cr].get(ck);
    if (!l) break;
    chain.unshift({ stopKey: ck, label: l });
    if (l.kind === 'ORIGIN_WALK') break;
    ck = l.prevStopKey;
    cr = l.prevRound ?? cr - 1;
  }

  const originStop = chain[0] ? pack.stopsByKey.get(chain[0].stopKey) : undefined;
  const finalStop = pack.stopsByKey.get(cand.endStopKey);
  const [origWalk, destWalk] = await Promise.all([
    originStop ? fetchWalkPath(params.from, originStop) : Promise.resolve(null),
    finalStop ? fetchWalkPath(finalStop, params.to) : Promise.resolve(null),
  ]);

  const MIN_WALK = 25;
  const hasOrigWalk = Boolean(origWalk && origWalk.distanceM >= MIN_WALK && originStop);
  const origWalkM = hasOrigWalk ? origWalk!.distanceM : 0;
  const origWalkSec = hasOrigWalk ? Math.max(60, estWalkSec(origWalkM, params.walkPace)) : 0;
  const hasDestWalk = Boolean(destWalk && destWalk.distanceM >= MIN_WALK && finalStop);
  const destWalkM = hasDestWalk ? destWalk!.distanceM : 0;
  const destWalkSec = hasDestWalk ? Math.max(60, estWalkSec(destWalkM, params.walkPace)) : 0;

  const legs: RouteLeg[] = [];
  let leaveHomeSec = params.startSec;
  let curSec = params.startSec;
  let firstDone = false;
  let firstStopName: string | undefined;
  let firstBoardSec: number | undefined;
  let firstStopWaitSec = 0;
  let inVehicleSec = 0;
  let transferWaitSec = 0;
  let hasLiveData = false;
  let prevTransit: { mode: 'BUS' | 'TRAMVAY'; lineCode: string; alightStopName: string; alightSec: number } | null = null;
  let pendingTxWalk = { walkSec: 0, walkM: 0 };

  for (const item of chain) {
    const lbl = item.label;
    const toSt = pack.stopsByKey.get(item.stopKey);
    if (!toSt) continue;

    if (lbl.kind === 'ORIGIN_WALK') continue;
    if (lbl.kind === 'TRANSFER_WALK' && lbl.prevStopKey) {
      const fromSt = pack.stopsByKey.get(lbl.prevStopKey);
      if (!fromSt) continue;
      const wRes = await fetchWalkPath(fromSt, toSt);
      if (wRes.distanceM >= MIN_WALK) {
        const wSec = Math.max(60, estWalkSec(wRes.distanceM, params.walkPace));
        const wStart = curSec;
        const wEnd = curSec + wSec;
        curSec = wEnd;
        pendingTxWalk = { walkSec: wSec, walkM: wRes.distanceM };
        legs.push({
          mode: 'WALK',
          durationSec: wSec,
          distanceM: wRes.distanceM,
          startTime: fmtSecHHMM(wStart),
          endTime: fmtSecHHMM(wEnd),
          from: { name: fromSt.name, lat: fromSt.lat, lng: fromSt.lng, stopCode: cleanPublicCode(fromSt.code), stopType: fromSt.type },
          to: { name: toSt.name, lat: toSt.lat, lng: toSt.lng, stopCode: cleanPublicCode(toSt.code), stopType: toSt.type },
          geometry: wRes.geometry,
          geometrySource: wRes.source,
        });
      } else {
        pendingTxWalk = { walkSec: 0, walkM: 0 };
      }
    } else if (lbl.kind === 'TRANSIT' && lbl.patternId && lbl.boardSeq !== undefined && lbl.alightSeq !== undefined) {
      const p = pack.patternsById.get(lbl.patternId);
      if (!p) continue;
      const bSt = p.stops[lbl.boardSeq];
      const aSt = p.stops[lbl.alightSeq];
      if (!bSt || !aSt) continue;

      const rideSec = Math.max(60, aSt.estOffsetSec - bSt.estOffsetSec);
      let boardDepSec = lbl.boardDepSec ?? params.startSec;
      let nextDepAfterSec = lbl.nextDepAfterSec ?? null;
      let isLive = Boolean(lbl.isLive);
      let vehiclePlate = lbl.vehiclePlate;
      let transferInfo: TransferConnectionDetail | undefined;

      if (!firstDone) {
        firstDone = true;
        firstStopName = bSt.name;
        if (params.timeMode !== 'arriveBy') {
          const minCatch = params.startSec + origWalkSec;
          if (boardDepSec < minCatch) {
            const ref = findNextDep(p, lbl.boardSeq, minCatch, params.dayType, params.liveOverrides, params.nowSec);
            if (ref) {
              boardDepSec = ref.boardDepSec;
              nextDepAfterSec = ref.nextDepAfterSec;
              isLive = ref.isLive;
              vehiclePlate = ref.vehiclePlate;
            }
          }
          leaveHomeSec = Math.max(params.startSec, boardDepSec - 120 - origWalkSec);
        } else {
          leaveHomeSec = Math.max(0, boardDepSec - 120 - origWalkSec);
        }
        const arriveFirst = leaveHomeSec + origWalkSec;
        firstStopWaitSec = Math.max(0, boardDepSec - arriveFirst);
        firstBoardSec = boardDepSec;
        if (hasOrigWalk && origWalk && originStop) {
          legs.push({
            mode: 'WALK',
            durationSec: origWalkSec,
            distanceM: origWalkM,
            startTime: fmtSecHHMM(leaveHomeSec),
            endTime: fmtSecHHMM(arriveFirst),
            from: { name: params.from.name, lat: params.from.lat, lng: params.from.lng },
            to: { name: originStop.name, lat: originStop.lat, lng: originStop.lng, stopCode: cleanPublicCode(originStop.code), stopType: originStop.type },
            geometry: origWalk.geometry,
            geometrySource: origWalk.source,
          });
        }
        curSec = arriveFirst;
      } else {
        const arrivedStopSec = curSec;
        const minReady = arrivedStopSec + 60;
        let liveTxMap: Map<string, ApproachingVehicle[]> | undefined;
        if (params.timeMode === 'now' && params.nowSec !== undefined && minReady <= params.nowSec + 45 * 60) {
          const arrs = await fetchLiveApproaching(pack, bSt.code, bSt.type).catch(() => []);
          if (arrs.length > 0) liveTxMap = new Map([[bSt.stopKey, arrs]]);
        }
        const ref = findNextDep(p, lbl.boardSeq, minReady, params.dayType, liveTxMap, params.nowSec);
        if (ref) {
          boardDepSec = ref.boardDepSec;
          nextDepAfterSec = ref.nextDepAfterSec;
          isLive = ref.isLive;
          vehiclePlate = ref.vehiclePlate;
        } else if (boardDepSec < minReady) {
          boardDepSec = minReady;
        }
        if (prevTransit) {
          const waitMin = Math.max(1, Math.floor(boardDepSec / 60) - Math.floor(arrivedStopSec / 60));
          const walkMin =
            pendingTxWalk.walkM >= MIN_WALK
              ? Math.max(1, Math.floor(arrivedStopSec / 60) - Math.floor(prevTransit.alightSec / 60))
              : 0;
          const backupExtraMin =
            nextDepAfterSec && nextDepAfterSec > boardDepSec
              ? Math.max(1, Math.floor(nextDepAfterSec / 60) - Math.floor(boardDepSec / 60))
              : undefined;
          transferInfo = {
            previousMode: prevTransit.mode,
            previousLineCode: prevTransit.lineCode,
            alightedStopName: prevTransit.alightStopName,
            alightedAt: fmtSecHHMM(prevTransit.alightSec),
            walkMin,
            walkM: pendingTxWalk.walkM,
            arrivedAtStopAt: fmtSecHHMM(arrivedStopSec),
            waitMin,
            boardAt: fmtSecHHMM(boardDepSec),
            isLive,
            backupAt: nextDepAfterSec ? fmtSecHHMM(nextDepAfterSec) : null,
            backupExtraMin,
            risk: waitMin <= 3 ? 'tight' : 'comfortable',
          };
        }
        pendingTxWalk = { walkSec: 0, walkM: 0 };
      }

      const waitSec = Math.max(0, boardDepSec - curSec);
      const isTx = legs.some((l) => l.mode !== 'WALK');
      if (isTx && waitSec < 43200) transferWaitSec += waitSec;
      const alightSec = boardDepSec + rideSec;
      inVehicleSec += rideSec;
      curSec = alightSec;
      prevTransit = { mode: p.type, lineCode: p.lineCode, alightStopName: aSt.name, alightSec };
      if (isLive) hasLiveData = true;

      const shape = pack.shapesById.get(p.id) ?? [];
      const distM = Math.max(
        100,
        Math.round(aSt.cumDistM - bSt.cumDistM) || Math.round(haversineMeters(bSt.lat, bSt.lng, aSt.lat, aSt.lng)),
      );
      legs.push({
        mode: p.type,
        durationSec: rideSec,
        distanceM: distM,
        startTime: fmtSecHHMM(boardDepSec),
        endTime: fmtSecHHMM(alightSec),
        from: { name: bSt.name, lat: bSt.lat, lng: bSt.lng, stopCode: cleanPublicCode(bSt.code), stopType: bSt.type },
        to: { name: aSt.name, lat: aSt.lat, lng: aSt.lng, stopCode: cleanPublicCode(aSt.code), stopType: aSt.type },
        lineCode: p.lineCode,
        lineName: p.lineName,
        direction: p.direction,
        headsign: p.stops[p.stops.length - 1]?.name ?? p.directionLabel,
        isLive,
        waitSec: waitSec < 43200 ? waitSec : 0,
        vehiclePlate,
        nextDepartureAfter: nextDepAfterSec ? fmtSecHHMM(nextDepAfterSec) : null,
        transferSlackSec: isTx ? waitSec : undefined,
        transferRisk: isTx ? (waitSec <= 180 ? 'tight' : 'comfortable') : undefined,
        backupDepartureAfter: nextDepAfterSec ? fmtSecHHMM(nextDepAfterSec) : null,
        transferInfo,
        intermediateStops: p.stops.slice(lbl.boardSeq, lbl.alightSeq + 1).map((s) => ({
          code: s.code,
          name: s.name,
          lat: s.lat,
          lng: s.lng,
          estTime: fmtSecHHMM(boardDepSec + (s.estOffsetSec - bSt.estOffsetSec)),
        })),
        geometry: sliceShape(shape, bSt, aSt),
        geometrySource: shape.length > 2 ? 'official_line' : 'straight_estimate',
      });
    }
  }

  if (hasDestWalk && destWalk && finalStop) {
    const wStart = curSec;
    const wEnd = curSec + destWalkSec;
    curSec = wEnd;
    legs.push({
      mode: 'WALK',
      durationSec: destWalkSec,
      distanceM: destWalkM,
      startTime: fmtSecHHMM(wStart),
      endTime: fmtSecHHMM(wEnd),
      from: { name: finalStop.name, lat: finalStop.lat, lng: finalStop.lng, stopCode: cleanPublicCode(finalStop.code), stopType: finalStop.type },
      to: { name: params.to.name, lat: params.to.lat, lng: params.to.lng },
      geometry: destWalk.geometry,
      geometrySource: destWalk.source,
    });
  }

  const exactEndSec = Math.max(leaveHomeSec + 60, curSec);
  const startTime = fmtSecHHMM(leaveHomeSec);
  const endTime = fmtSecHHMM(exactEndSec);
  const doorMin = Math.max(1, Math.floor(exactEndSec / 60) - Math.floor(leaveHomeSec / 60));
  const walkDistM = legs.filter((l) => l.mode === 'WALK').reduce((a, b) => a + b.distanceM, 0);
  const walkDurSec = legs.filter((l) => l.mode === 'WALK').reduce((a, b) => a + b.durationSec, 0);
  const transitLegs = legs.filter((l) => l.mode !== 'WALK');
  const leaveInMin =
    params.timeMode === 'now' && params.nowSec !== undefined
      ? Math.max(0, Math.floor(leaveHomeSec / 60) - Math.floor(params.nowSec / 60))
      : undefined;
  const earlyByMin =
    params.timeMode === 'arriveBy' && params.targetArriveSec !== undefined
      ? Math.floor(params.targetArriveSec / 60) - Math.floor(exactEndSec / 60)
      : undefined;

  const timing: CommuteTimingBreakdown = {
    leaveHomeAt: startTime,
    leaveInMinutes: leaveInMin,
    walkToStopMin: hasOrigWalk ? Math.max(1, Math.round(origWalkSec / 60)) : 0,
    walkToStopM: origWalkM,
    firstStopName,
    firstBoardAt: firstBoardSec !== undefined ? fmtSecHHMM(firstBoardSec) : undefined,
    firstStopWaitMin: Math.round(firstStopWaitSec / 60),
    inVehicleMin: Math.max(1, Math.round(inVehicleSec / 60)),
    transferWaitMin: Math.round(transferWaitSec / 60),
    walkToDestMin: hasDestWalk ? Math.max(1, Math.round(destWalkSec / 60)) : 0,
    walkToDestM: destWalkM,
    arriveAt: endTime,
    doorToDoorMin: doorMin,
    targetArriveBy:
      params.timeMode === 'arriveBy' && params.targetArriveSec !== undefined
        ? fmtSecHHMM(params.targetArriveSec)
        : undefined,
    earlyByMin,
  };

  const touchesCampus =
    isInCampus(params.to.lat, params.to.lng) &&
    transitLegs.some((l) => l.to.stopCode === '926' || l.to.stopCode === '916' || /TIP FAKÜLTESİ|ERCİYES/i.test(l.to.name));

  return {
    exactEndSec,
    itinerary: {
      id: `ios-${idx}-${cand.signature}`,
      tag,
      startTime,
      endTime,
      durationSec: doorMin * 60,
      walkDistanceM: Math.round(walkDistM),
      walkDurationSec: Math.round(walkDurSec),
      transferCount: Math.max(0, transitLegs.length - 1),
      hasLiveData,
      campusRingHint: touchesCampus
        ? 'Kampüs içi: 552 / 555 veya ücretsiz ERÜ Ring ile tüm fakültelere geçebilirsin.'
        : undefined,
      leaveInMin,
      timing,
      fare: calcFare(pack, legs, params.fareProfile),
      legs,
    },
  };
}

export const iosNativeApi = {
  async getSyncStatus(): Promise<SyncStatus> {
    const pack = await loadPack();
    const tramCount = pack.linesList.filter((l) => l.type === 'TRAMVAY').length;
    return {
      phase: 'ready',
      tramsReady: true,
      stopsCount: pack.stopsList.length,
      tramLinesCount: tramCount,
      busLinesCount: pack.linesList.length - tramCount,
      kart38Count: pack.kart38.length,
      announcementsCount: pack.announcements.length,
      footpathsCount: pack.footpathsByStopKey.size,
      progressPct: 100,
      lastSyncedAt: pack.exportedAt,
      titanAvailable: true,
      message: 'Kayseri tam ulaşım verisi hazır',
    };
  },

  async triggerRefresh() {
    liveCache.clear();
    const status = await this.getSyncStatus();
    return { started: true, status };
  },

  async getNearbyStops(lat: number, lng: number, radius = 850): Promise<{ boards: NearbyStopBoard[]; totalFound: number; queriedAt: string }> {
    const pack = await loadPack();
    const nearby = pack.stopsList
      .map((s) => ({ ...s, distanceM: Math.round(haversineMeters(lat, lng, s.lat, s.lng)) }))
      .filter((s) => s.distanceM <= radius)
      .sort((a, b) => a.distanceM - b.distanceM);

    const top = nearby.slice(0, 8);
    const boards: NearbyStopBoard[] = await Promise.all(
      top.map(async (stop) => {
        const key = makeStopKey(stop.type, stop.code);
        const refs = pack.patternsByStopKey.get(key) ?? [];
        const linesSeen = new Set<string>();
        const lines: StopLineSummary[] = [];
        for (const r of refs) {
          const p = pack.patternsById.get(r.patternId);
          if (!p || linesSeen.has(p.lineCode)) continue;
          linesSeen.add(p.lineCode);
          lines.push({ code: p.lineCode, name: p.lineName, type: p.type, direction: p.direction });
        }
        const arrivals = await fetchLiveApproaching(pack, stop.code, stop.type);
        return { stop, lines, arrivals };
      }),
    );
    return { boards, totalFound: nearby.length, queriedAt: new Date().toISOString() };
  },

  async getNearestRadar(lat: number, lng: number): Promise<NearestRadarPayload> {
    const pack = await loadPack();
    const { clockHHMMSS } = getKayseriNow();
    const withDist = pack.stopsList.map((s) => ({
      ...s,
      distanceM: Math.round(haversineMeters(lat, lng, s.lat, s.lng)),
    }));
    const nearestTramStop = withDist.filter((s) => s.type === 'TRAMVAY').sort((a, b) => a.distanceM - b.distanceM)[0] ?? null;
    const nearestBusStop = withDist.filter((s) => s.type === 'BUS').sort((a, b) => a.distanceM - b.distanceM)[0] ?? null;

    const buildRadarStop = async (stop: (Stop & { distanceM: number }) | null): Promise<NearestRadarStop | null> => {
      if (!stop) return null;
      let arrivals: ApproachingVehicle[] = [];
      if (stop.type === 'TRAMVAY') {
        const siblings = withDist
          .filter((s) => s.type === 'TRAMVAY' && normalizeTr(s.name) === normalizeTr(stop.name) && s.distanceM <= stop.distanceM + 220)
          .slice(0, 2);
        const all = await Promise.all(siblings.map((s) => fetchLiveApproaching(pack, s.code, 'TRAMVAY')));
        const seen = new Set<string>();
        for (const a of all.flat().sort((x, y) => x.minutes - y.minutes)) {
          const k = `${a.lineCode}:${a.lineDirection}:${a.lastStop}:${a.minutes}`;
          if (!seen.has(k)) {
            seen.add(k);
            arrivals.push(a);
          }
        }
      } else {
        arrivals = await fetchLiveApproaching(pack, stop.code, stop.type);
      }
      const refs = pack.patternsByStopKey.get(makeStopKey(stop.type, stop.code)) ?? [];
      const lines: StopLineSummary[] = [];
      const seenL = new Set<string>();
      for (const r of refs) {
        const p = pack.patternsById.get(r.patternId);
        if (!p || seenL.has(p.lineCode)) continue;
        seenL.add(p.lineCode);
        lines.push({ code: p.lineCode, name: p.lineName, type: p.type, direction: p.direction });
      }
      return {
        stop,
        walkMin: Math.max(1, Math.round(estWalkSec(Math.round(stop.distanceM * 1.18), 'normal') / 60)),
        lines,
        arrivals: arrivals.slice(0, 4),
      };
    };

    const [nearestTram, nearestBus] = await Promise.all([
      buildRadarStop(nearestTramStop),
      buildRadarStop(nearestBusStop),
    ]);
    return { lat, lng, nearestTram, nearestBus, fetchedAt: new Date().toISOString(), clockHHMMSS };
  },

  async getStopArrivals(stopType: StopType, code: string) {
    const pack = await loadPack();
    const arrivals = await fetchLiveApproaching(pack, code, stopType);
    const refs = pack.patternsByStopKey.get(makeStopKey(stopType, code)) ?? [];
    const lines: StopLineSummary[] = [];
    const seen = new Set<string>();
    for (const r of refs) {
      const p = pack.patternsById.get(r.patternId);
      if (!p || seen.has(p.lineCode)) continue;
      seen.add(p.lineCode);
      lines.push({ code: p.lineCode, name: p.lineName, type: p.type, direction: p.direction });
    }
    return { stopCode: code, stopType, arrivals, lines, fetchedAt: new Date().toISOString() };
  },

  async getLines(type?: StopType, q?: string, live = false): Promise<{ lines: LineSummary[]; total: number; fetchedAt?: string }> {
    const pack = await loadPack();
    const { dayType, secondsOfDay } = getKayseriNow();
    const nowMin = Math.floor(secondsOfDay / 60);
    const nq = q ? normalizeTr(q) : '';
    let list = pack.linesList.filter((l) => {
      if (type && l.type !== type) return false;
      if (nq && !normalizeTr(`${l.code} ${l.name} ${l.dir1Label} ${l.dir2Label}`).includes(nq)) return false;
      return true;
    });
    if (live) {
      list = list.map((l) => {
        const p1 = pack.patternsById.get(`${l.code}:1`) ?? pack.patternsById.get(`${l.code}:2`);
        if (!p1) return l;
        const deps = getDeps(p1, dayType);
        const upcoming = deps.filter((m) => m >= nowMin);
        const nextMin = upcoming[0] !== undefined ? upcoming[0] - nowMin : null;
        return {
          ...l,
          nextDepartureInMin: nextMin,
          nextDepartureHHMM: upcoming[0] !== undefined ? fmtSecHHMM(upcoming[0] * 60) : null,
        };
      });
    }
    return { lines: list, total: list.length, fetchedAt: new Date().toISOString() };
  },

  async getTramNetwork(): Promise<TramCorridorNetwork> {
    const pack = await loadPack();
    const tramCodes = ['T1', 'T2', 'T3', 'T4'];
    const lines = await Promise.all(
      tramCodes.map(async (code) => {
        const p = pack.patternsById.get(`${code}:1`);
        const vehicles = await fetchLiveLineVehicles(code, 1);
        return {
          code,
          name: pack.tramNames[code] ?? code,
          color: pack.tramColors[code] ?? '#D92027',
          coordinates: pack.shapesById.get(`${code}:1`) ?? [],
          stops: (p?.stops ?? []).map((s) => ({
            seq: s.seq,
            code: s.code,
            name: s.name,
            lat: s.lat,
            lng: s.lng,
            type: 'TRAMVAY' as StopType,
            cumDistM: s.cumDistM,
            estOffsetSec: s.estOffsetSec,
          })),
          vehicles,
        };
      }),
    );
    return { lines };
  },

  async getLineDetail(code: string, direction: 1 | 2 = 1): Promise<LineDetail> {
    const pack = await loadPack();
    const line: LineSummary = pack.linesByCode.get(code) ?? {
      code,
      type: /^T[1-4]$/i.test(code) ? 'TRAMVAY' : 'BUS',
      name: code,
      dir1Label: '',
      dir2Label: '',
      stopCountDir1: 0,
      stopCountDir2: 0,
      announcementCount: 0,
    };
    const p = pack.patternsById.get(`${code}:${direction}`) ?? pack.patternsById.get(`${code}:1`);
    const vehicles = await fetchLiveLineVehicles(code, direction);
    const stops: LineStopEntry[] = (p?.stops ?? []).map((s, idx) => {
      let liveEtaMin: number | null = null;
      for (const v of vehicles) {
        if (v.currentStopIndex <= idx) {
          const dStops = idx - v.currentStopIndex;
          const eta = Math.max(0, Math.round(v.minutesToNextStop + Math.max(0, dStops - 1) * 1.4));
          if (liveEtaMin === null || eta < liveEtaMin) liveEtaMin = eta;
        }
      }
      return {
        seq: s.seq,
        code: s.code,
        name: s.name,
        lat: s.lat,
        lng: s.lng,
        type: s.type,
        cumDistM: s.cumDistM,
        estOffsetSec: s.estOffsetSec,
        liveEtaMin,
      };
    });
    const toHHMM = (arr: number[]) => arr.map((m) => fmtSecHHMM(m * 60));
    const { dayType, secondsOfDay } = getKayseriNow();
    const nowMin = Math.floor(secondsOfDay / 60);
    const todayDeps = p ? getDeps(p, dayType) : [];
    const upcomingMins = todayDeps.filter((m) => m >= nowMin);
    const lastMin = todayDeps.length > 0 ? todayDeps[todayDeps.length - 1] : null;
    return {
      code: line.code,
      name: line.name,
      type: line.type,
      direction,
      directionLabel: p?.directionLabel ?? line.dir1Label,
      otherDirectionLabel: direction === 1 ? line.dir2Label : line.dir1Label,
      stops,
      coordinates: pack.shapesById.get(`${code}:${direction}`) ?? [],
      vehicles,
      schedulePlan: {
        weekday: toHHMM(p?.wd ?? []),
        saturday: toHHMM(p?.sat ?? []),
        sunday: toHHMM(p?.sun ?? []),
      },
      nextDepartures: {
        todayDayType: dayType,
        upcoming: upcomingMins.slice(0, 6).map((m) => fmtSecHHMM(m * 60)),
        firstDeparture: todayDeps.length > 0 ? fmtSecHHMM(todayDeps[0] * 60) : null,
        lastDeparture: lastMin !== null ? fmtSecHHMM(lastMin * 60) : null,
        minutesUntilLast: lastMin !== null ? Math.max(0, lastMin - nowMin) : null,
        nextDepartureInMin: upcomingMins[0] !== undefined ? upcomingMins[0] - nowMin : null,
      },
      announcements: pack.announcements.filter((a) => a.affectedLines.includes(line.code)),
      fetchedAt: new Date().toISOString(),
    };
  },

  async search(q: string): Promise<SearchResultPayload> {
    const pack = await loadPack();
    const nq = normalizeTr(q);
    if (!nq) return { query: q, lines: [], stops: [], addresses: [], guides: [] };
    const lines = pack.linesList
      .filter((l) => normalizeTr(`${l.code} ${l.name} ${l.dir1Label}`).includes(nq))
      .slice(0, 12)
      .map((l) => ({ code: l.code, name: l.name, type: l.type }));
    const stops = pack.stopsList
      .filter((s) => normalizeTr(`${s.name} ${s.code}`).includes(nq))
      .slice(0, 15);
    const addresses: SearchResultPayload['addresses'] = [];
    for (const f of pack.faculties) {
      if (normalizeTr(`${f.name} ${f.shortName}`).includes(nq)) {
        addresses.push({ id: f.id, title: f.name, displayName: 'Erciyes Üniversitesi Kampüsü', lat: f.lat, lng: f.lng, type: 'campus' });
      }
    }
    for (const lm of pack.landmarks) {
      if (normalizeTr(`${lm.name} ${lm.shortName} ${lm.era}`).includes(nq)) {
        addresses.push({ id: lm.id, title: lm.name, displayName: `${lm.era} · ${lm.nearestStop}`, lat: lm.lat, lng: lm.lng, type: 'landmark' });
      }
    }
    const guides = pack.guides
      .filter((g) => normalizeTr(`${g.title} ${g.subtitle}`).includes(nq))
      .slice(0, 8);
    return { query: q, lines, stops, addresses: addresses.slice(0, 10), guides };
  },

  async planRoute(req: RoutePlanRequest): Promise<RoutePlanResponse> {
    const pack = await loadPack();
    const nowInfo = getKayseriNow();
    const dayType: DayType = req.dayType ?? nowInfo.dayType;
    const pref: RoutePreference = req.preference ?? 'fastest';
    const pace: WalkPace = req.walkPace ?? 'normal';
    const fareProfile: FareProfile = req.fareProfile ?? 'ogrenci';
    const timeMode = req.timeMode ?? 'now';

    let startSec = nowInfo.secondsOfDay;
    let targetArriveSec: number | undefined;
    if (timeMode === 'departAt') {
      const pm = parseHHMM(req.timeHHMM);
      if (pm !== null) startSec = pm * 60;
    } else if (timeMode === 'arriveBy') {
      const pm = parseHHMM(req.timeHHMM);
      targetArriveSec = (pm ?? 9 * 60) * 60;
      startSec = Math.max(5 * 3600, targetArriveSec - 70 * 60);
    }

    let liveOverrides: Map<string, ApproachingVehicle[]> | undefined;
    if (timeMode === 'now') {
      const nearbyOrig = pack.stopsList
        .map((s) => ({ s, d: haversineMeters(req.from.lat, req.from.lng, s.lat, s.lng) }))
        .filter((x) => x.d <= 720)
        .sort((a, b) => a.d - b.d);
      const liveSeeds = [
        ...nearbyOrig.filter((x) => x.s.type === 'TRAMVAY').slice(0, 2),
        ...nearbyOrig.filter((x) => x.s.type === 'BUS').slice(0, 4),
      ];
      const fetched = await Promise.all(
        liveSeeds.map(async ({ s }) => [makeStopKey(s.type, s.code), await fetchLiveApproaching(pack, s.code, s.type)] as const),
      );
      liveOverrides = new Map(fetched);
    }

    let candidates: CoreCandidate[] = [];
    if (timeMode === 'arriveBy' && targetArriveSec !== undefined) {
      const bySig = new Map<string, CoreCandidate>();
      for (let offMin = 85; offMin >= 15; offMin -= 10) {
        const probeStart = Math.max(4 * 3600 + 30 * 60, targetArriveSec - offMin * 60);
        const batch = runOnDeviceRaptor(pack, {
          fromLat: req.from.lat,
          fromLng: req.from.lng,
          toLat: req.to.lat,
          toLng: req.to.lng,
          startSec: probeStart,
          dayType,
          preference: pref,
          walkPace: pace,
          maxWalkMeters: req.maxWalkMeters,
          maxTransfers: req.maxTransfers,
        });
        for (const c of batch) {
          if (c.arrivalSec <= targetArriveSec) {
            const prev = bySig.get(c.signature);
            if (!prev || c.arrivalSec > prev.arrivalSec) bySig.set(c.signature, c);
          }
        }
      }
      candidates = [...bySig.values()].sort((a, b) => a.totalDurationSec - b.totalDurationSec);
    } else {
      candidates = runOnDeviceRaptor(pack, {
        fromLat: req.from.lat,
        fromLng: req.from.lng,
        toLat: req.to.lat,
        toLng: req.to.lng,
        startSec,
        dayType,
        preference: pref,
        walkPace: pace,
        maxWalkMeters: req.maxWalkMeters,
        maxTransfers: req.maxTransfers,
        liveOverrides,
        nowSec: timeMode === 'now' ? nowInfo.secondsOfDay : undefined,
      });
    }

    const chosen: CoreCandidate[] = [];
    const seenSig = new Set<string>();
    const add = (c?: CoreCandidate) => {
      if (c && !seenSig.has(c.signature)) {
        seenSig.add(c.signature);
        chosen.push(c);
      }
    };
    add(candidates[0]);
    add(candidates.find((c) => c.transferCount === 0));
    add(candidates.find((c) => c.signature.includes('T1') || c.signature.includes('T2') || c.signature.includes('T3') || c.signature.includes('T4')));
    for (const c of candidates) {
      if (chosen.length >= 6) break;
      add(c);
    }

    const itineraries: RouteItinerary[] = [];
    for (let i = 0; i < chosen.length; i++) {
      const c = chosen[i];
      const tag =
        i === 0
          ? 'En Hızlı'
          : c.transferCount === 0
            ? 'Direkt · Aktarmasız'
            : /T[1-4]/.test(c.signature)
              ? 'Tramvaylı'
              : 'Alternatif';
      const mat = await materializeOnDevice(
        pack,
        c,
        {
          from: { lat: req.from.lat, lng: req.from.lng, name: req.from.name || 'Başlangıç' },
          to: { lat: req.to.lat, lng: req.to.lng, name: req.to.name || 'Hedef' },
          startSec,
          dayType,
          walkPace: pace,
          fareProfile,
          timeMode,
          targetArriveSec,
          nowSec: timeMode === 'now' ? nowInfo.secondsOfDay : undefined,
          liveOverrides,
        },
        i,
        tag,
      );
      itineraries.push(mat.itinerary);
    }

    const tramCount = pack.linesList.filter((l) => l.type === 'TRAMVAY').length;
    return {
      itineraries,
      dayType,
      queriedAt: new Date().toISOString(),
      syncReady: {
        trams: true,
        busLinesCount: pack.linesList.length - tramCount,
        stopsCount: pack.stopsList.length,
      },
      conflict:
        itineraries.length === 0
          ? {
              hasConflict: true,
              engine: 'ts_mus',
              conflictingLabels: ['Yürüme mesafesi / Aktarma sınırı'],
              explanation: 'Bu yürüme mesafesi veya aktarma sınırı içinde uygun sefer bulunamadı.',
              suggestions: [
                {
                  label: 'Yürüme mesafesini artır (1.2 km)',
                  relaxedParams: { maxWalkMeters: 1200, maxTransfers: 2 },
                },
              ],
            }
          : undefined,
    };
  },

  async getDepartureWindow(req: RoutePlanRequest): Promise<DepartureWindowResponse> {
    const pack = await loadPack();
    const nowInfo = getKayseriNow();
    const baseMin = parseHHMM(req.timeHHMM) ?? Math.floor(nowInfo.secondsOfDay / 60);
    const dayType = req.dayType ?? nowInfo.dayType;
    const slots: DepartureWindowResponse['slots'] = [];
    let bestDur = Infinity;
    let bestIdx = 0;
    for (let i = 0; i < 12; i++) {
      const depM = (baseMin + i * 15) % 1440;
      const cands = runOnDeviceRaptor(pack, {
        fromLat: req.from.lat,
        fromLng: req.from.lng,
        toLat: req.to.lat,
        toLng: req.to.lng,
        startSec: depM * 60,
        dayType,
        preference: req.preference ?? 'fastest',
        walkPace: req.walkPace ?? 'normal',
      });
      const top = cands[0];
      const durMin = top ? Math.max(1, Math.round(top.totalDurationSec / 60)) : 99;
      if (durMin < bestDur) {
        bestDur = durMin;
        bestIdx = i;
      }
      slots.push({
        departHHMM: fmtSecHHMM(depM * 60),
        arriveHHMM: top ? fmtSecHHMM(top.arrivalSec) : '--:--',
        durationMin: durMin,
        transferCount: top?.transferCount ?? 0,
        primaryLines: top ? top.signature.split('>') : [],
        isOptimal: false,
      });
    }
    if (slots[bestIdx]) slots[bestIdx].isOptimal = true;
    return {
      slots,
      bestSlotIndex: bestIdx,
      dayType,
    };
  },

  async planMultiStop(req: MultiStopRequest): Promise<MultiStopResponse> {
    const t0 = performance.now();
    const stops = [...req.stops];
    const remaining = [...stops];
    const ordered: typeof stops = [];
    let cur = { lat: req.start.lat, lng: req.start.lng };
    while (remaining.length > 0) {
      let bi = 0;
      let bd = Infinity;
      for (let i = 0; i < remaining.length; i++) {
        const d = haversineMeters(cur.lat, cur.lng, remaining[i].lat, remaining[i].lng);
        const deadlineBias = remaining[i].latestTime ? (parseHHMM(remaining[i].latestTime) ?? 1200) * 8 : 0;
        if (d + deadlineBias < bd) {
          bd = d + deadlineBias;
          bi = i;
        }
      }
      const next = remaining.splice(bi, 1)[0];
      ordered.push(next);
      cur = { lat: next.lat, lng: next.lng };
    }

    let curMin = parseHHMM(req.startTime) ?? 540;
    let prevPt = req.start;
    const orderedStops: MultiStopResponse['orderedStops'] = [];
    const segments: MultiStopResponse['segments'] = [];
    let totalFareTry = 0;
    let totalDurationSec = 0;
    let totalWalkM = 0;

    for (const st of ordered) {
      const res = await this.planRoute({
        from: prevPt,
        to: { name: st.name, lat: st.lat, lng: st.lng },
        timeMode: 'departAt',
        timeHHMM: fmtSecHHMM(curMin * 60),
        preference: req.preference ?? 'fastest',
        walkPace: req.walkPace ?? 'normal',
        fareProfile: req.fareProfile ?? 'ogrenci',
      });
      const best = res.itineraries[0] ?? null;
      const arrM = best ? (parseHHMM(best.endTime) ?? curMin + 25) : curMin + 25;
      const depM = arrM + (st.stayMinutes ?? 30);
      if (best) {
        totalFareTry += best.fare.totalTry;
        totalDurationSec += best.durationSec;
        totalWalkM += best.walkDistanceM;
      }
      const latestM = parseHHMM(st.latestTime);
      orderedStops.push({
        id: st.id,
        name: st.name,
        lat: st.lat,
        lng: st.lng,
        arrivalTime: fmtSecHHMM(arrM * 60),
        departureTime: fmtSecHHMM(depM * 60),
        stayMinutes: st.stayMinutes ?? 30,
        earliestTime: st.earliestTime,
        latestTime: st.latestTime,
        windowMet: latestM === null || arrM <= latestM,
      });
      segments.push({ fromName: prevPt.name, toName: st.name, itinerary: best });
      prevPt = { name: st.name, lat: st.lat, lng: st.lng };
      curMin = depM;
    }

    return {
      feasible: segments.every((s) => s.itinerary !== null),
      engine: 'ts_exact',
      solveTimeMs: Math.round(performance.now() - t0),
      orderedStops,
      segments,
      totalDurationSec,
      totalWalkM,
      totalFareTry: Math.round(totalFareTry * 100) / 100,
    };
  },

  async getCityService(category: 'parking' | 'pharmacy' | 'ticket') {
    const key = `svc:${category}`;
    const hit = liveCache.get(key);
    if (hit && Date.now() < hit.expiresAt) return hit.value as { points: CityServicePoint[]; total: number; fetchedAt: string };
    try {
      const raw = await liveGetJson<{ points?: Array<Record<string, unknown>> }>(`${KBB_BASE}/api/city-services/${category}`, 6000);
      const points: CityServicePoint[] = [];
      for (const p of raw.points ?? []) {
        const lat = Number(p.latitude);
        const lng = Number(p.longitude);
        if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
        points.push({
          id: String(p.id ?? `${category}-${points.length}`),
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
      const res = { points, total: points.length, fetchedAt: new Date().toISOString() };
      liveCache.set(key, { value: res, savedAt: Date.now(), expiresAt: Date.now() + 120_000 });
      return res;
    } catch {
      return { points: [], total: 0, fetchedAt: new Date().toISOString() };
    }
  },

  async getKart38(lat?: number, lng?: number, kioskOnly = false) {
    const pack = await loadPack();
    let pts = pack.kart38.filter((p) => !kioskOnly || p.isKiosk);
    if (lat !== undefined && lng !== undefined) {
      pts = pts
        .map((p) => ({ ...p, distanceM: Math.round(haversineMeters(lat, lng, p.lat, p.lng)) }))
        .sort((a, b) => (a.distanceM ?? 0) - (b.distanceM ?? 0));
    }
    return { points: pts, total: pts.length };
  },

  async getAnnouncements() {
    const pack = await loadPack();
    return { announcements: pack.announcements, total: pack.announcements.length };
  },

  async getFares() {
    return (await loadPack()).fares;
  },

  async getGuides() {
    return { guides: (await loadPack()).guides };
  },

  async getCulture() {
    const pack = await loadPack();
    return { landmarks: pack.landmarks, faculties: pack.faculties };
  },
};
