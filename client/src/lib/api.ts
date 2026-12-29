import type {
  Announcement,
  ApproachingVehicle,
  CityServicePoint,
  DepartureWindowResponse,
  ErciyesFacultyItem,
  Kart38Point,
  KayseriCulturalLandmark,
  LineDetail,
  LineSummary,
  MultiStopRequest,
  MultiStopResponse,
  NearbyStopBoard,
  NearestRadarPayload,
  OfficialFaresPayload,
  QuickGuideItem,
  RoutePlanRequest,
  RoutePlanResponse,
  SearchResultPayload,
  StopLineSummary,
  StopType,
  SyncStatus,
  TramCorridorNetwork,
} from '@shared/types';
import { iosNativeApi, isNativeOrStandaloneMode } from './iosNativeEngine';

const OFFLINE_PREFIX = 'rota38_cache_v2:';
const API_BASE = ((import.meta as unknown as { env?: Record<string, string> }).env?.VITE_API_BASE_URL ?? '').replace(/\/$/, '');

function readCache<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(OFFLINE_PREFIX + key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { value: T };
    return parsed.value;
  } catch {
    return null;
  }
}

function writeCache<T>(key: string, value: T): void {
  try {
    localStorage.setItem(OFFLINE_PREFIX + key, JSON.stringify({ value, savedAt: Date.now() }));
  } catch {
    // Ignore storage quota errors cleanly
  }
}

async function apiGet<T>(path: string, fallback: () => Promise<T>, cacheKey?: string): Promise<T> {
  if (isNativeOrStandaloneMode() && !API_BASE) {
    return fallback();
  }
  try {
    const res = await fetch(`${API_BASE}${path}`);
    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      throw new Error(txt || `HTTP ${res.status}`);
    }
    const data = (await res.json()) as T;
    if (cacheKey) writeCache(cacheKey, data);
    return data;
  } catch (err) {
    if (cacheKey) {
      const cached = readCache<T>(cacheKey);
      if (cached) return cached;
    }
    try {
      return await fallback();
    } catch {
      throw err;
    }
  }
}

async function apiPost<TReq, TRes>(path: string, body: TReq, fallback: () => Promise<TRes>): Promise<TRes> {
  if (isNativeOrStandaloneMode() && !API_BASE) {
    return fallback();
  }
  try {
    const res = await fetch(`${API_BASE}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      throw new Error(data.error || `HTTP ${res.status}`);
    }
    return (await res.json()) as TRes;
  } catch (err) {
    try {
      return await fallback();
    } catch {
      throw err;
    }
  }
}

export const api = {
  getSyncStatus: () => apiGet<SyncStatus>('/api/sync/status', () => iosNativeApi.getSyncStatus()),
  triggerRefresh: () =>
    apiPost<Record<string, never>, { started: boolean; status: SyncStatus }>(
      '/api/sync/refresh',
      {},
      () => iosNativeApi.triggerRefresh(),
    ),

  getNearbyStops: (lat: number, lng: number, radius = 850) =>
    apiGet<{ boards: NearbyStopBoard[]; totalFound: number; queriedAt: string }>(
      `/api/stops/nearby?lat=${lat}&lng=${lng}&radius=${radius}`,
      () => iosNativeApi.getNearbyStops(lat, lng, radius),
    ),

  getNearestRadar: (lat: number, lng: number) =>
    apiGet<NearestRadarPayload>(
      `/api/nearby/radar?lat=${lat}&lng=${lng}`,
      () => iosNativeApi.getNearestRadar(lat, lng),
    ),

  getStopArrivals: (stopType: StopType, code: string) =>
    apiGet<{ stopCode: string; stopType: StopType; arrivals: ApproachingVehicle[]; lines: StopLineSummary[]; fetchedAt: string }>(
      `/api/stops/${stopType}/${encodeURIComponent(code)}/arrivals`,
      () => iosNativeApi.getStopArrivals(stopType, code),
    ),

  getLines: (type?: StopType, q?: string, live = false) => {
    const params = new URLSearchParams();
    if (type) params.set('type', type);
    if (q) params.set('q', q);
    if (live) params.set('live', 'true');
    const qs = params.toString();
    return apiGet<{ lines: LineSummary[]; total: number; fetchedAt?: string }>(
      `/api/lines${qs ? `?${qs}` : ''}`,
      () => iosNativeApi.getLines(type, q, live),
      !q && !live ? `lines:${type ?? 'all'}` : undefined,
    );
  },

  getTramNetwork: () =>
    apiGet<TramCorridorNetwork>('/api/lines/tram-network', () => iosNativeApi.getTramNetwork(), 'tram-network'),

  getLineDetail: (code: string, direction: 1 | 2 = 1) =>
    apiGet<LineDetail>(
      `/api/lines/${encodeURIComponent(code)}/detail?direction=${direction}`,
      () => iosNativeApi.getLineDetail(code, direction),
      `line:${code}:${direction}`,
    ),

  search: (q: string) =>
    apiGet<SearchResultPayload>(`/api/search?q=${encodeURIComponent(q)}`, () => iosNativeApi.search(q)),

  planRoute: (req: RoutePlanRequest) =>
    apiPost<RoutePlanRequest, RoutePlanResponse>('/api/plan', req, () => iosNativeApi.planRoute(req)),

  getDepartureWindow: (req: RoutePlanRequest) =>
    apiPost<RoutePlanRequest, DepartureWindowResponse>(
      '/api/route/departures-window',
      req,
      () => iosNativeApi.getDepartureWindow(req),
    ),

  planMultiStop: (req: MultiStopRequest) =>
    apiPost<MultiStopRequest, MultiStopResponse>(
      '/api/plan/multi-stop',
      req,
      () => iosNativeApi.planMultiStop(req),
    ),

  getParking: () =>
    apiGet<{ points: CityServicePoint[]; total: number; fetchedAt: string }>(
      '/api/services/parking',
      () => iosNativeApi.getCityService('parking'),
      'parking',
    ),

  getPharmacies: () =>
    apiGet<{ points: CityServicePoint[]; total: number; fetchedAt: string }>(
      '/api/services/pharmacy',
      () => iosNativeApi.getCityService('pharmacy'),
      'pharmacy',
    ),

  getTickets: () =>
    apiGet<{ points: CityServicePoint[]; total: number; fetchedAt: string }>(
      '/api/services/ticket',
      () => iosNativeApi.getCityService('ticket'),
      'ticket',
    ),

  getKart38: (lat?: number, lng?: number, kioskOnly = false) => {
    const params = new URLSearchParams();
    if (lat !== undefined && lng !== undefined) {
      params.set('lat', String(lat));
      params.set('lng', String(lng));
    }
    if (kioskOnly) params.set('kioskOnly', 'true');
    const qs = params.toString();
    return apiGet<{ points: Kart38Point[]; total: number }>(
      `/api/services/kart38${qs ? `?${qs}` : ''}`,
      () => iosNativeApi.getKart38(lat, lng, kioskOnly),
      !lat ? 'kart38' : undefined,
    );
  },

  getAnnouncements: () =>
    apiGet<{ announcements: Announcement[]; total: number }>(
      '/api/services/announcements',
      () => iosNativeApi.getAnnouncements(),
      'announcements',
    ),

  getFares: () => apiGet<OfficialFaresPayload>('/api/services/fares', () => iosNativeApi.getFares(), 'fares'),

  getGuides: () => apiGet<{ guides: QuickGuideItem[] }>('/api/services/guides', () => iosNativeApi.getGuides(), 'guides'),

  getCulture: () =>
    apiGet<{ landmarks: KayseriCulturalLandmark[]; faculties: ErciyesFacultyItem[] }>(
      '/api/services/culture',
      () => iosNativeApi.getCulture(),
      'culture',
    ),
};
