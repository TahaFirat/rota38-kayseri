import express, { type Router } from 'express';
import type {
  LineDetail,
  MultiStopRequest,
  NearbyStopBoard,
  NearestRadarPayload,
  NearestRadarStop,
  RoutePlanRequest,
  SearchResultPayload,
  StopType,
  TramCorridorNetwork,
} from '../../../shared/types.js';
import {
  fetchApproachingVehicles,
  fetchCityServices,
  fetchLineMap,
  fetchOfficialAnnouncements,
  fetchStopLines,
  searchKbbAddress,
  searchKbbTransit,
} from '../clients/kbbClient.js';
import {
  ERCIYES_FACULTIES,
  KAYSERI_CULTURAL_LANDMARKS,
  KAYSERI_QUICK_GUIDES,
  OFFICIAL_FARES,
  TRAM_LINE_COLORS,
} from '../data/officialData.js';
import { TransitDatabase } from '../db/database.js';
import { planMultiStopDay } from '../routing/multiStopPlanner.js';
import { computeDepartureWindow, planKayseriRoute } from '../routing/raptorEngine.js';
import { SyncService } from '../sync/syncService.js';
import {
  estimateWalkSeconds,
  getKayseriNow,
  haversineMeters,
  parseHHMM,
} from '../utils/geo.js';

export function createApiRouter(db: TransitDatabase, sync: SyncService): Router {
  const router = express.Router();

  // Lightweight 8-second live GPS pulse cache for flagship Kayseri lines (trams + major bus trunks)
  const LIVE_PULSE_CODES = ['T1', 'T2', 'T3', 'T4', '286', '285', '555', '552', '642', '680', '4', '830', '19', '15', '20', '100'];
  let pulseCache: { ts: number; counts: Map<string, number> } = { ts: 0, counts: new Map() };
  let pulseInFlight: Promise<Map<string, number>> | null = null;

  const getLiveVehicleCounts = async (): Promise<Map<string, number>> => {
    const now = Date.now();
    if (now - pulseCache.ts < 8_000 && pulseCache.counts.size > 0) {
      return pulseCache.counts;
    }
    if (pulseInFlight) return pulseInFlight;
    pulseInFlight = (async () => {
      const nextMap = new Map<string, number>();
      await Promise.allSettled(
        LIVE_PULSE_CODES.map(async (code) => {
          const [d1, d2] = await Promise.all([
            fetchLineMap(code, 1).catch(() => null),
            fetchLineMap(code, 2).catch(() => null),
          ]);
          const seen = new Set<string>();
          for (const v of [...(d1?.vehicles ?? []), ...(d2?.vehicles ?? [])]) {
            const k = v.vehicleNumber || v.plate || `${v.lat},${v.lng}`;
            seen.add(k);
          }
          nextMap.set(code, seen.size);
        }),
      );
      pulseCache = { ts: Date.now(), counts: nextMap };
      pulseInFlight = null;
      return nextMap;
    })();
    return pulseInFlight;
  };

  router.get('/health', (_req, res) => {
    res.json({ ok: true, time: getKayseriNow(), sync: sync.getStatus() });
  });

  router.get('/sync/status', (_req, res) => {
    res.json(sync.getStatus());
  });

  router.post('/sync/refresh', (_req, res) => {
    void sync.startSync(true);
    res.json({ started: true, status: sync.getStatus() });
  });

  // Ultra-fast Nearest Live Tram & Bus Radar for 1-tap GPS Focus HUD (polls every 5-6s!)
  router.get('/nearby/radar', async (req, res) => {
    try {
      const lat = Number(req.query.lat ?? 38.7224);
      const lng = Number(req.query.lng ?? 35.4873);
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
        res.status(400).json({ error: 'Geçerli konum koordinatı gerekli.' });
        return;
      }

      const candidates = db.getStopsNearby(lat, lng, 3200, 48);
      const nearestTramStop = candidates.find((s) => s.type === 'TRAMVAY') ?? null;
      const nearestBusStop = candidates.find((s) => s.type === 'BUS' && (s.distanceM ?? 9999) <= 1600) ?? null;

      // Also include any opposite-direction sibling TRAMVAY platform within 180m (same station!)
      // so tram arrivals NEVER flicker or disappear when GPS shifts 5m between directions!
      const siblingTramStops = nearestTramStop
        ? candidates.filter(
            (s) =>
              s.type === 'TRAMVAY' &&
              s.code !== nearestTramStop.code &&
              haversineMeters(nearestTramStop.lat, nearestTramStop.lng, s.lat, s.lng) <= 180,
          )
        : [];

      const loadRadarStop = async (
        stop: typeof nearestTramStop,
        extraStops: typeof siblingTramStops = [],
      ): Promise<NearestRadarStop | null> => {
        if (!stop) return null;
        const walkSec = estimateWalkSeconds(Math.round((stop.distanceM ?? 0) * 1.2), 'normal');
        const allStops = [stop, ...extraStops.slice(0, 2)];

        const [arrivalBatches, dbLines] = await Promise.all([
          Promise.all(allStops.map((st) => fetchApproachingVehicles(st.code, st.type).catch(() => []))),
          Promise.resolve(db.getLinesForStopFromDb(stop.type, stop.code)),
        ]);

        // Merge & deduplicate by lineCode + direction keeping soonest arrival
        const mergedMap = new Map<string, (typeof arrivalBatches)[number][number]>();
        for (const batch of arrivalBatches) {
          for (const a of batch) {
            const key = `${a.lineCode}:${a.lineDirection}:${a.lastStop}`;
            const prev = mergedMap.get(key);
            if (!prev || a.minutes < prev.minutes) {
              mergedMap.set(key, a);
            }
          }
        }
        const arrivals = Array.from(mergedMap.values())
          .sort((a, b) => a.minutes - b.minutes)
          .slice(0, 6);

        const lines = dbLines.length > 0 ? dbLines : await fetchStopLines(stop.code, stop.type).catch(() => []);
        return {
          stop: { ...stop, walkSec },
          walkMin: Math.max(1, Math.round(walkSec / 60)),
          arrivals,
          lines,
        };
      };

      const [nearestTram, nearestBus] = await Promise.all([
        loadRadarStop(nearestTramStop, siblingTramStops),
        loadRadarStop(nearestBusStop),
      ]);

      const now = new Date();
      const clockHHMMSS = new Intl.DateTimeFormat('tr-TR', {
        timeZone: 'Europe/Istanbul',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hour12: false,
      }).format(now);

      const payload: NearestRadarPayload = {
        lat,
        lng,
        fetchedAt: now.toISOString(),
        clockHHMMSS,
        nearestTram,
        nearestBus,
      };
      res.setHeader('Cache-Control', 'no-store');
      res.json(payload);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Canlı radar hatası' });
    }
  });

  // Nearby stops with live approaching vehicles (Transit App style)
  router.get('/stops/nearby', async (req, res) => {
    try {
      const lat = Number(req.query.lat ?? 38.7224);
      const lng = Number(req.query.lng ?? 35.4873);
      const radius = Math.min(2500, Math.max(150, Number(req.query.radius ?? 750)));
      const limit = Math.min(18, Math.max(1, Number(req.query.limit ?? 10)));
      const withArrivals = req.query.withArrivals !== 'false';

      const stops = db.getStopsNearby(lat, lng, radius, limit).map((s) => ({
        ...s,
        walkSec: estimateWalkSeconds(Math.round((s.distanceM ?? 0) * 1.2), 'normal'),
      }));

      if (!withArrivals) {
        res.json({ stops });
        return;
      }

      const boards: NearbyStopBoard[] = await Promise.all(
        stops.slice(0, 8).map(async (stop) => {
          const [arrivalsRes, dbLines] = await Promise.all([
            fetchApproachingVehicles(stop.code, stop.type).catch(() => []),
            Promise.resolve(db.getLinesForStopFromDb(stop.type, stop.code)),
          ]);
          let lines = dbLines;
          if (lines.length === 0) {
            lines = await fetchStopLines(stop.code, stop.type).catch(() => []);
          }
          return { stop, arrivals: arrivalsRes, lines };
        }),
      );

      res.json({ boards, totalFound: stops.length, queriedAt: getKayseriNow().iso });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Durak sorgu hatası' });
    }
  });

  router.get('/stops/:type/:code/arrivals', async (req, res) => {
    try {
      const stopType: StopType =
        req.params.type.toUpperCase() === 'TRAMVAY' ? 'TRAMVAY' : 'BUS';
      const code = req.params.code;
      const [arrivals, lines] = await Promise.all([
        fetchApproachingVehicles(code, stopType).catch(() => []),
        fetchStopLines(code, stopType).catch(() => db.getLinesForStopFromDb(stopType, code)),
      ]);
      res.json({ stopCode: code, stopType, arrivals, lines, fetchedAt: getKayseriNow().iso });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Canlı durak hatası' });
    }
  });

  router.get('/lines', async (req, res) => {
    const typeFilter = String(req.query.type ?? '').toUpperCase();
    const q = String(req.query.q ?? '').trim().toLowerCase();
    const wantLive = req.query.live === 'true';

    let lines = db.getAllLines();
    if (typeFilter === 'TRAMVAY' || typeFilter === 'BUS') {
      lines = lines.filter((l) => l.type === typeFilter);
    }
    if (q) {
      lines = lines.filter(
        (l) =>
          l.code.toLowerCase().includes(q) ||
          l.name.toLowerCase().includes(q) ||
          l.dir1Label.toLowerCase().includes(q) ||
          l.dir2Label.toLowerCase().includes(q),
      );
    }

    // Attach exact real-time next-departure countdown (from Kayseri clock) + live GPS vehicle counts!
    const nowInfo = getKayseriNow();
    const graph = db.getGraphSnapshot();
    const liveCounts = wantLive ? await getLiveVehicleCounts().catch(() => new Map<string, number>()) : pulseCache.counts;

    const enriched = lines.map((l) => {
      const p1 = graph.patternsById.get(`${l.code}:1`);
      const p2 = graph.patternsById.get(`${l.code}:2`);
      let bestMinDelta: number | null = null;
      let bestHHMM: string | null = null;

      for (const pat of [p1, p2]) {
        if (!pat) continue;
        const deps =
          nowInfo.dayType === 'saturday' && pat.departuresSaturdayMin.length > 0
            ? pat.departuresSaturdayMin
            : nowInfo.dayType === 'sunday' && pat.departuresSundayMin.length > 0
              ? pat.departuresSundayMin
              : pat.departuresWeekdayMin;
        for (const depMin of deps) {
          if (depMin >= nowInfo.minutesOfDay) {
            const delta = depMin - nowInfo.minutesOfDay;
            if (bestMinDelta === null || delta < bestMinDelta) {
              bestMinDelta = delta;
              const h = Math.floor((depMin % 1440) / 60);
              const m = depMin % 60;
              bestHHMM = `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
            }
            break;
          }
        }
      }

      const activeVehiclesCount = liveCounts.get(l.code);
      return {
        ...l,
        nextDepartureInMin: bestMinDelta,
        nextDepartureHHMM: bestHHMM,
        activeVehiclesCount,
      };
    });

    res.setHeader('Cache-Control', 'no-store');
    res.json({ lines: enriched, total: enriched.length, fetchedAt: nowInfo.iso });
  });

  // All 4 Kayseray corridors with real coordinates, stops & live vehicles (for 2D & 3D Three.js scene)
  router.get('/lines/tram-network', async (_req, res) => {
    try {
      const codes = ['T1', 'T2', 'T3', 'T4'];
      const results = await Promise.all(
        codes.map(async (code) => {
          await sync.ensureLineSynced(code);
          const stored = db.getLineStoredDetail(code, 1);
          const [live1, live2] = await Promise.all([
            fetchLineMap(code, 1).catch(() => null),
            fetchLineMap(code, 2).catch(() => null),
          ]);
          const seenVeh = new Set<string>();
          const vehicles = [...(live1?.vehicles ?? []), ...(live2?.vehicles ?? [])].filter((v) => {
            const k = v.vehicleNumber || v.plate || `${v.lat},${v.lng}`;
            if (seenVeh.has(k)) return false;
            seenVeh.add(k);
            return true;
          });
          return {
            code,
            name: stored?.line.name ?? code,
            color: TRAM_LINE_COLORS[code] ?? '#C81E1E',
            coordinates: stored?.coordinates ?? live1?.coordinates ?? [],
            stops: stored?.stops ?? [],
            vehicles,
          };
        }),
      );
      const payload: TramCorridorNetwork = { lines: results };
      res.json(payload);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Raylı sistem ağı hatası' });
    }
  });

  router.get('/lines/:code/detail', async (req, res) => {
    try {
      const code = req.params.code.trim().toUpperCase();
      const direction: 1 | 2 = Number(req.query.direction) === 2 ? 2 : 1;

      await sync.ensureLineSynced(code);
      const stored = db.getLineStoredDetail(code, direction);
      const liveRaw = await fetchLineMap(code, direction).catch(() => null);

      if (!stored && (!liveRaw || liveRaw.stops.length === 0)) {
        res.status(404).json({ error: `${code} hattı bulunamadı` });
        return;
      }

      const schedulePlan =
        stored && stored.schedulePlan.weekday.length > 0
          ? stored.schedulePlan
          : liveRaw?.schedulePlan ?? { weekday: [], saturday: [], sunday: [] };

      const nowInfo = getKayseriNow();
      const todayList =
        nowInfo.dayType === 'saturday'
          ? schedulePlan.saturday.length > 0
            ? schedulePlan.saturday
            : schedulePlan.weekday
          : nowInfo.dayType === 'sunday'
            ? schedulePlan.sunday.length > 0
              ? schedulePlan.sunday
              : schedulePlan.weekday
            : schedulePlan.weekday;

      const upcoming = todayList.filter((t) => {
        const m = parseHHMM(t);
        return m !== null && m >= nowInfo.minutesOfDay;
      });
      const firstDeparture = todayList[0] ?? null;
      const lastDeparture = todayList[todayList.length - 1] ?? null;
      const lastMin = lastDeparture ? parseHHMM(lastDeparture) : null;
      const minutesUntilLast =
        lastMin !== null && lastMin >= nowInfo.minutesOfDay
          ? lastMin - nowInfo.minutesOfDay
          : null;
      const nextMin = upcoming[0] ? parseHHMM(upcoming[0]) : null;
      const nextDepartureInMin =
        nextMin !== null && nextMin >= nowInfo.minutesOfDay
          ? nextMin - nowInfo.minutesOfDay
          : null;

      // Compute real-time approaching live vehicle ETA for EVERY stop along the line!
      const rawStops = stored?.stops ?? [];
      const liveVehicles = liveRaw?.vehicles ?? [];
      const stopsWithLiveEta = rawStops.map((st, idx) => {
        let soonest: number | null = null;
        for (const v of liveVehicles) {
          const vIdx = Math.max(0, v.currentStopIndex);
          if (vIdx > idx) continue;
          if (vIdx === idx) {
            soonest = 0;
            break;
          }
          const nextIdx = Math.min(rawStops.length - 1, Math.max(vIdx + 1, v.nextStopIndex));
          const deltaSec = Math.max(0, st.estOffsetSec - (rawStops[nextIdx]?.estOffsetSec ?? st.estOffsetSec));
          const eta = Math.max(0, Math.round(v.minutesToNextStop + deltaSec / 60));
          if (soonest === null || eta < soonest) soonest = eta;
        }
        return { ...st, liveEtaMin: soonest };
      });

      const detail: LineDetail = {
        code,
        type: stored?.line.type ?? (/^T[1-4]$/.test(code) ? 'TRAMVAY' : 'BUS'),
        name: stored?.line.name ?? code,
        direction,
        directionLabel:
          direction === 1
            ? stored?.line.dir1Label || liveRaw?.lastStopName || ''
            : stored?.line.dir2Label || liveRaw?.lastStopName || '',
        otherDirectionLabel:
          direction === 1 ? stored?.line.dir2Label || '' : stored?.line.dir1Label || '',
        stops: stopsWithLiveEta,
        coordinates: stored?.coordinates ?? liveRaw?.coordinates ?? [],
        vehicles: liveVehicles,
        schedulePlan,
        nextDepartures: {
          todayDayType: nowInfo.dayType,
          upcoming: upcoming.slice(0, 8),
          firstDeparture,
          lastDeparture,
          minutesUntilLast,
          nextDepartureInMin,
        },
        announcements: db.getAnnouncements(code),
        fetchedAt: nowInfo.iso,
      };

      res.setHeader('Cache-Control', 'no-store');
      res.json(detail);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Hat detay hatası' });
    }
  });

  // Unified search: Local SQLite + Live KBB Transit + KBB Address Geocoding + Quick Guides
  router.get('/search', async (req, res) => {
    try {
      const q = String(req.query.q ?? '').trim();
      if (q.length < 1) {
        const empty: SearchResultPayload = {
          query: '',
          lines: [],
          stops: [],
          addresses: [],
          guides: KAYSERI_QUICK_GUIDES,
        };
        res.json(empty);
        return;
      }

      const qLower = q.toLocaleLowerCase('tr-TR');
      const local = db.searchLocalStopsAndLines(q);
      const facultyGuides = ERCIYES_FACULTIES.map((f) => ({
        id: `eru-${f.id}`,
        title: f.name,
        subtitle: `Erciyes Üniversitesi Kampüsü • ${f.stopName}`,
        category: 'egitim' as const,
        lat: f.lat,
        lng: f.lng,
        nearestStopHint: `${f.stopName} (#${f.stopCode})`,
        keyLines: f.keyLines,
        notes: `${f.name} kapısına direkt veya #916 Tıp Fakültesi üzerinden kampüs içi aktarma.`,
      }));
      const guides = [...KAYSERI_QUICK_GUIDES, ...facultyGuides].filter(
        (g) =>
          g.title.toLocaleLowerCase('tr-TR').includes(qLower) ||
          g.subtitle.toLocaleLowerCase('tr-TR').includes(qLower) ||
          g.nearestStopHint.toLocaleLowerCase('tr-TR').includes(qLower) ||
          g.keyLines.some((k) => k.toLowerCase() === qLower),
      );

      const [kbbTransit, kbbAddresses] =
        q.length >= 2
          ? await Promise.all([
              searchKbbTransit(q).catch(() => ({ lines: [], stops: [] })),
              searchKbbAddress(q).catch(() => []),
            ])
          : [{ lines: [], stops: [] }, []];

      // Merge & deduplicate lines
      const lineMap = new Map<string, { code: string; name: string; type: StopType; direction?: number }>();
      for (const l of [...local.lines, ...kbbTransit.lines]) {
        const key = l.code.toUpperCase();
        if (!lineMap.has(key)) lineMap.set(key, l);
      }

      // Merge & deduplicate stops
      const stopMap = new Map<string, (typeof local.stops)[number]>();
      for (const s of [...local.stops, ...kbbTransit.stops]) {
        const key = `${s.type}:${s.code}`;
        if (!stopMap.has(key)) stopMap.set(key, s);
      }

      const payload: SearchResultPayload = {
        query: q,
        lines: Array.from(lineMap.values()).slice(0, 12),
        stops: Array.from(stopMap.values()).slice(0, 12),
        addresses: kbbAddresses.slice(0, 8),
        guides,
      };
      res.json(payload);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Arama hatası' });
    }
  });

  // Core A -> B RAPTOR multimodal route planner
  router.post('/plan', async (req, res) => {
    try {
      const body = req.body as RoutePlanRequest;
      if (
        !body?.from ||
        !body?.to ||
        typeof body.from.lat !== 'number' ||
        typeof body.from.lng !== 'number' ||
        typeof body.to.lat !== 'number' ||
        typeof body.to.lng !== 'number'
      ) {
        res.status(400).json({ error: 'Geçerli başlangıç ve hedef koordinatı gereklidir.' });
        return;
      }
      const result = await planKayseriRoute(db, body, sync);
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Rota hesaplama hatası' });
    }
  });

  // 3-hour (12 x 15-min) "Ne Zaman Çıkayım?" departure window analysis
  router.post('/route/departures-window', (req, res) => {
    try {
      const body = req.body as RoutePlanRequest;
      if (
        !body?.from ||
        !body?.to ||
        typeof body.from.lat !== 'number' ||
        typeof body.from.lng !== 'number' ||
        typeof body.to.lat !== 'number' ||
        typeof body.to.lng !== 'number'
      ) {
        res.status(400).json({ error: 'Geçerli başlangıç ve hedef koordinatı gereklidir.' });
        return;
      }
      const result = computeDepartureWindow(db, body);
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Kalkış penceresi hatası' });
    }
  });

  // Option B: Multi-Stop Day Planner (TITAN MaxPB + RAPTOR + exact TS fallback)
  router.post('/plan/multi-stop', async (req, res) => {
    try {
      const body = req.body as MultiStopRequest;
      if (!body?.start || !Array.isArray(body.stops) || body.stops.length === 0) {
        res.status(400).json({ error: 'Başlangıç noktası ve en az 1 hedef durak gereklidir.' });
        return;
      }
      const result = await planMultiStopDay(db, body);
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Çok duraklı plan hatası' });
    }
  });

  // Live City Mobility Services
  router.get('/services/parking', async (_req, res) => {
    try {
      const points = await fetchCityServices('parking');
      res.json({ points, total: points.length, fetchedAt: getKayseriNow().iso });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Otopark verisi alınamadı' });
    }
  });

  router.get('/services/pharmacy', async (_req, res) => {
    try {
      const points = await fetchCityServices('pharmacy');
      res.json({ points, total: points.length, fetchedAt: getKayseriNow().iso });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Nöbetçi eczane verisi alınamadı' });
    }
  });

  router.get('/services/ticket', async (_req, res) => {
    try {
      const points = await fetchCityServices('ticket');
      res.json({ points, total: points.length, fetchedAt: getKayseriNow().iso });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Gişe verisi alınamadı' });
    }
  });

  router.get('/services/kart38', (req, res) => {
    const lat = req.query.lat ? Number(req.query.lat) : null;
    const lng = req.query.lng ? Number(req.query.lng) : null;
    const kioskOnly = req.query.kioskOnly === 'true';
    let points = db.getKart38Points();
    if (kioskOnly) points = points.filter((p) => p.isKiosk);
    if (lat !== null && lng !== null && Number.isFinite(lat) && Number.isFinite(lng)) {
      points = points
        .map((p) => ({ ...p, distanceM: Math.round(haversineMeters(lat, lng, p.lat, p.lng)) }))
        .sort((a, b) => (a.distanceM ?? 0) - (b.distanceM ?? 0));
    }
    res.json({ points, total: points.length });
  });

  router.get('/services/announcements', async (_req, res) => {
    let items = db.getAnnouncements();
    if (items.length === 0) {
      items = await fetchOfficialAnnouncements().catch(() => []);
      if (items.length > 0) db.replaceAnnouncements(items);
    }
    res.json({ announcements: items, total: items.length });
  });

  router.get('/services/fares', (_req, res) => {
    res.json(OFFICIAL_FARES);
  });

  router.get('/services/guides', (_req, res) => {
    res.json({ guides: KAYSERI_QUICK_GUIDES });
  });

  router.get('/services/culture', (_req, res) => {
    res.json({
      landmarks: KAYSERI_CULTURAL_LANDMARKS,
      faculties: ERCIYES_FACULTIES,
    });
  });

  return router;
}
