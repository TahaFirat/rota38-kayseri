import type { LineStopEntry, SyncStatus } from '../../../shared/types.js';
import {
  fetchKart38Points,
  fetchLineMap,
  fetchOfficialAnnouncements,
  fetchStopLines,
  fetchStopsInBounds,
  searchKbbTransit,
} from '../clients/kbbClient.js';
import { TRAM_LINE_NAMES } from '../data/officialData.js';
import { TransitDatabase } from '../db/database.js';
import { computeStopOffsets } from '../utils/geo.js';

const TRAM_CODES = ['T1', 'T2', 'T3', 'T4'] as const;

// Seed core urban & university/hospital express Kayseri corridors
const PRIORITY_BUS_CODES = [
  '15', '16', '17', '18', '30', '100', '101', '102', '109', '132', '136', '138',
  '200', '210', '220', '230', '285', '286', '300', '400', '466', '467',
  '500', '510', '517', '520', '540', '552', '554', '555', '556', '560', '565',
  '600', '627', '642', '643', '645', '680', '732',
];

const DISCOVERY_SEARCH_TERMS = [
  'ERCİYES', 'ÜNİVERSİTE', 'TALAS', 'ŞEHİR HASTANESİ', 'OTOGAR', 'İLDEM',
  'BELSİN', 'ERKİLET', 'ANAYURT', 'MİMARSİNAN', 'ORGANİZE', 'MEYDAN',
  'ZİYAGÖKALP', 'BAĞDAT', 'GÜLTEPE', 'HACILAR', 'İNCESU', 'MEVLANA',
  'BEYAZŞEHİR', 'SİVAS', 'ANAFARTALAR', 'TOKİ', 'ESENYURT', 'YILDIRIM',
  'ARGİNCIK', 'SELÇUKLU', 'DANİŞMENT', 'OSMAN KAVUNCU', 'YENİDOĞAN', 'HÜRRİYET',
  'SANAYİ', 'BÜNYAN', 'YURTLAR', 'KAYABAĞLAR', 'ERENKÖY',
];

async function runWithConcurrency<T>(
  items: T[],
  concurrency: number,
  worker: (item: T, idx: number) => Promise<void>,
): Promise<void> {
  let cursor = 0;
  const runners = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (cursor < items.length) {
      const idx = cursor++;
      try {
        await worker(items[idx], idx);
      } catch {
        // Individual upstream failure should never abort full sync
      }
    }
  });
  await Promise.all(runners);
}

export class SyncService {
  private phase: SyncStatus['phase'] = 'idle';
  private progressPct = 0;
  private message = 'Başlatılmadı';
  private running = false;
  private inFlightLines = new Map<string, Promise<boolean>>();

  constructor(
    private db: TransitDatabase,
    private isTitanAvailable: () => boolean,
  ) {}

  public getStatus(): SyncStatus {
    const counts = this.db.getCounts();
    return {
      phase: this.phase,
      tramsReady: counts.tramLinesCount >= 4,
      stopsCount: counts.stopsCount,
      tramLinesCount: counts.tramLinesCount,
      busLinesCount: counts.busLinesCount,
      kart38Count: counts.kart38Count,
      announcementsCount: counts.announcementsCount,
      footpathsCount: counts.footpathsCount,
      progressPct: this.progressPct,
      lastSyncedAt: this.db.getMeta('lastSyncedAt'),
      titanAvailable: this.isTitanAvailable(),
      message: this.message,
    };
  }

  public async ensureLineSynced(lineCode: string, knownName?: string): Promise<boolean> {
    const code = lineCode.trim().toUpperCase();
    const existing = this.db.getLineStoredDetail(code, 1);
    if (existing && existing.stops.length > 0) return true;

    const pending = this.inFlightLines.get(code);
    if (pending) return pending;

    const promise = this.syncSingleLine(code, knownName).finally(() => {
      this.inFlightLines.delete(code);
    });
    this.inFlightLines.set(code, promise);
    return promise;
  }

  private async syncSingleLine(lineCode: string, knownName?: string): Promise<boolean> {
    const isTram = /^T[1-4]$/i.test(lineCode);
    let syncedAny = false;

    const dirs: Array<1 | 2> = [1, 2];
    const results = await Promise.allSettled(dirs.map((d) => fetchLineMap(lineCode, d)));

    for (let i = 0; i < dirs.length; i++) {
      const dir = dirs[i];
      const res = results[i];
      if (res.status !== 'fulfilled') continue;
      const raw = res.value;
      if (raw.stops.length === 0) continue;

      const offsets = computeStopOffsets(raw.stops, raw.coordinates, isTram);
      const stops: LineStopEntry[] = raw.stops.map((s, seq) => ({
        seq,
        code: s.code,
        type: s.type,
        name: s.name,
        lat: s.lat,
        lng: s.lng,
        cumDistM: offsets[seq]?.cumDistM ?? 0,
        estOffsetSec: offsets[seq]?.estOffsetSec ?? 0,
      }));

      const firstStopName = stops[0]?.name ?? '';
      const lastStopName = raw.lastStopName || stops[stops.length - 1]?.name || '';
      const dirLabel = firstStopName && lastStopName ? `${firstStopName} → ${lastStopName}` : lastStopName;
      const lineName = isTram
        ? TRAM_LINE_NAMES[lineCode] ?? `${lineCode} Raylı Sistem`
        : knownName || `${lineCode} ${firstStopName} – ${lastStopName}`;

      this.db.upsertLineDirection({
        code: lineCode,
        type: isTram ? 'TRAMVAY' : 'BUS',
        name: lineName,
        direction: dir,
        directionLabel: dirLabel,
        stops,
        coordinates: raw.coordinates,
        schedulePlan: raw.schedulePlan,
      });
      syncedAny = true;
    }

    return syncedAny;
  }

  public async startSync(force: boolean = false): Promise<void> {
    if (this.running) return;
    const last = this.db.getMeta('lastSyncedAt');
    const counts = this.db.getCounts();
    if (!force && last && counts.tramLinesCount >= 4 && counts.busLinesCount >= 25 && counts.stopsCount >= 500) {
      const ageHours = (Date.now() - new Date(last).getTime()) / (1000 * 60 * 60);
      if (ageHours < 18) {
        this.phase = 'ready';
        this.progressPct = 100;
        this.message = 'Kayseri ulaşım ağı yerel önbellekten hazır';
        // Silently refresh announcements in background
        fetchOfficialAnnouncements()
          .then((ann) => {
            if (ann.length > 0) this.db.replaceAnnouncements(ann);
          })
          .catch(() => {});
        return;
      }
    }

    this.running = true;
    this.phase = 'trams';
    this.progressPct = 5;
    this.message = 'Kayseray T1–T4, Kart38 ve duyurular senkronize ediliyor...';

    try {
      // PHASE 1: Trams + Kart38 + Announcements (fast ~3-6s)
      await Promise.allSettled([
        runWithConcurrency([...TRAM_CODES], 4, async (code) => {
          await this.syncSingleLine(code, TRAM_LINE_NAMES[code]);
        }),
        fetchKart38Points().then((pts) => {
          if (pts.length > 0) this.db.replaceKart38Points(pts);
        }),
        fetchOfficialAnnouncements().then((ann) => {
          if (ann.length > 0) this.db.replaceAnnouncements(ann);
        }),
      ]);

      this.db.rebuildFootpaths(420);
      this.progressPct = 22;
      this.phase = 'stops_and_buses';
      this.message = 'Tüm Kayseri durakları ve otobüs hatları taranıyor...';

      // PHASE 2: Sweep Kayseri metropolitan bounds with viewport-sized tiles (~0.025 x 0.035 deg)
      const latMin = 38.66;
      const latMax = 38.80;
      const lngMin = 35.34;
      const lngMax = 35.64;
      const latSteps = 6;
      const lngSteps = 8;
      const boxes: Array<{ topLeftLat: number; topLeftLng: number; bottomRightLat: number; bottomRightLng: number }> = [];
      const dLat = (latMax - latMin) / latSteps;
      const dLng = (lngMax - lngMin) / lngSteps;
      for (let i = 0; i < latSteps; i++) {
        for (let j = 0; j < lngSteps; j++) {
          boxes.push({
            topLeftLat: Number((latMin + (i + 1) * dLat).toFixed(5)),
            topLeftLng: Number((lngMin + j * dLng).toFixed(5)),
            bottomRightLat: Number((latMin + i * dLat).toFixed(5)),
            bottomRightLng: Number((lngMin + (j + 1) * dLng).toFixed(5)),
          });
        }
      }

      const discoveredStopsMap = new Map<string, { code: string; name: string; lat: number; lng: number; type: 'BUS' | 'TRAMVAY' }>();
      await runWithConcurrency(boxes, 6, async (box) => {
        const stops = await fetchStopsInBounds(box);
        for (const s of stops) {
          discoveredStopsMap.set(`${s.type}:${s.code}`, s);
        }
      });

      const allStops = Array.from(discoveredStopsMap.values());
      if (allStops.length > 0) {
        this.db.upsertStops(allStops);
      }
      this.progressPct = 40;
      this.message = `${allStops.length} durak alındı; otobüs hatları keşfediliyor...`;

      // Discover unique bus lines from major hubs, campus/hospital stops, KBB keyword search & strided city sample
      const busStops = allStops.filter((s) => s.type === 'BUS');
      const hubKeywords = [
        'MEYDAN', 'CUMHURİYET', 'DÜVENÖNÜ', 'HUNAT', 'OTOGAR', 'TERMİNAL',
        'HASTANE', 'FAKÜLTE', 'ERCİYES', 'ÜNİVERSİTE', 'TALAS', 'İLDEM',
        'BELSİN', 'ERKİLET', 'ORGANİZE', 'MİMARSİNAN', 'ANAYURT', 'BEYAZŞEHİR',
        'GAR', 'SİVAS', 'KUMSMALL', 'OSMAN KAVUNCU', 'KÖPRÜLÜ', 'SANAYİ', 'ZİYAGÖKALP',
      ];
      const hubStops = busStops.filter((s) => {
        const up = s.name.toUpperCase();
        return hubKeywords.some((kw) => up.includes(kw));
      });
      const sampledStopsMap = new Map<string, (typeof busStops)[number]>();
      for (const s of hubStops.slice(0, 170)) sampledStopsMap.set(s.code, s);
      const stride = Math.max(1, Math.floor(busStops.length / 110));
      for (let i = 0; i < busStops.length && sampledStopsMap.size < 280; i += stride) {
        sampledStopsMap.set(busStops[i].code, busStops[i]);
      }

      const discoveredLines = new Map<string, string>();
      for (const c of PRIORITY_BUS_CODES) discoveredLines.set(c, '');

      // Run KBB keyword search in parallel to ensure ALL university, hospital, and district express lines are caught
      await runWithConcurrency(DISCOVERY_SEARCH_TERMS, 6, async (term) => {
        const res = await searchKbbTransit(term);
        for (const l of res.lines) {
          if (l.type === 'BUS' && l.code) {
            if (!discoveredLines.has(l.code) || !discoveredLines.get(l.code)) {
              discoveredLines.set(l.code, l.name);
            }
          }
        }
      });

      const sampleList = Array.from(sampledStopsMap.values());
      let doneSamples = 0;
      await runWithConcurrency(sampleList, 8, async (st) => {
        const lines = await fetchStopLines(st.code, 'BUS');
        for (const l of lines) {
          if (l.type === 'BUS' && l.code) {
            if (!discoveredLines.has(l.code) || !discoveredLines.get(l.code)) {
              discoveredLines.set(l.code, l.name);
            }
          }
        }
        doneSamples++;
        this.progressPct = 40 + Math.round((doneSamples / Math.max(1, sampleList.length)) * 20);
      });

      const lineEntries = Array.from(discoveredLines.entries());
      this.message = `${lineEntries.length} otobüs hattının güzergâh ve saatleri indiriliyor...`;

      let doneLines = 0;
      await runWithConcurrency(lineEntries, 8, async ([code, name]) => {
        await this.syncSingleLine(code, name || undefined);
        doneLines++;
        this.progressPct = 60 + Math.round((doneLines / Math.max(1, lineEntries.length)) * 35);
      });

      this.message = 'Aktarma yürüyüş ağı oluşturuluyor...';
      // 280m max crow-flies footpath prevents crossing multi-lane highways/barriers that turn into 1.6km walks
      this.db.rebuildFootpaths(280);
      this.db.setMeta('lastSyncedAt', new Date().toISOString());
      this.progressPct = 100;
      this.phase = 'ready';
      const finalCounts = this.db.getCounts();
      this.message = `${finalCounts.stopsCount} durak, ${finalCounts.tramLinesCount} tramvay ve ${finalCounts.busLinesCount} otobüs hattı hazır`;
    } catch (err) {
      this.phase = 'error';
      this.message = err instanceof Error ? err.message : 'Senkronizasyon hatası';
    } finally {
      this.running = false;
    }
  }
}
