import { describe, expect, it } from 'vitest';
import type { RouteLeg } from '../../../shared/types.js';
import { extractAffectedLines, parseAnnouncementsHtml } from '../clients/kbbClient.js';
import { TransitDatabase } from '../db/database.js';
import { calculateRouteFare } from '../routing/fareCalculator.js';
import { runCoreRaptor } from '../routing/raptorEngine.js';
import { optimizeMultiStopOrderWithTitan, runMusAnalysis } from '../routing/titanBridge.js';
import { computeStopOffsets, haversineMeters, sliceLineGeometry } from '../utils/geo.js';

function makeLeg(overrides: Partial<RouteLeg>): RouteLeg {
  return {
    mode: 'TRAMVAY',
    durationSec: 600,
    distanceM: 3200,
    startTime: '08:30',
    endTime: '08:40',
    from: { name: 'Meydan', lat: 38.7224, lng: 35.4873 },
    to: { name: 'Üniversite', lat: 38.7076, lng: 35.5338 },
    lineCode: 'T2',
    geometry: [],
    geometrySource: 'official_line',
    ...overrides,
  };
}

describe('Official Kayseri Fare Calculator', () => {
  it('computes standard single rides accurately', () => {
    const leg = makeLeg({ startTime: '10:15', endTime: '10:35' });
    expect(calculateRouteFare([leg], 'tam').totalTry).toBe(48);
    expect(calculateRouteFare([leg], 'ogrenci').totalTry).toBe(27);
    expect(calculateRouteFare([leg], 'ogretmen').totalTry).toBe(43);
    expect(calculateRouteFare([leg], 'temassiz').totalTry).toBe(48);
  });

  it('applies 05:00-06:45 early transport discount', () => {
    const earlyLeg = makeLeg({ startTime: '06:10', endTime: '06:30' });
    const tam = calculateRouteFare([earlyLeg], 'tam');
    expect(tam.isEarlyTariff).toBe(true);
    expect(tam.totalTry).toBe(45.5);
    expect(calculateRouteFare([earlyLeg], 'ogrenci').totalTry).toBe(26);
  });

  it('applies 60-minute transfer discount on different line only', () => {
    const leg1 = makeLeg({ startTime: '09:00', endTime: '09:20', lineCode: 'T2' });
    const leg2 = makeLeg({ mode: 'BUS', startTime: '09:35', endTime: '09:50', lineCode: '680' });
    const tam = calculateRouteFare([leg1, leg2], 'tam');
    expect(tam.transfers).toBe(1);
    expect(tam.totalTry).toBe(61.15);

    const ogr = calculateRouteFare([leg1, leg2], 'ogrenci');
    expect(ogr.totalTry).toBe(34.25);

    // Same line boarding is NOT a transfer
    const sameLine = calculateRouteFare([leg1, makeLeg({ startTime: '09:35', lineCode: 'T2' })], 'tam');
    expect(sameLine.transfers).toBe(0);
    expect(sameLine.totalTry).toBe(96);

    // > 60 min after first boarding is NOT a transfer
    const lateTransfer = calculateRouteFare(
      [leg1, makeLeg({ mode: 'BUS', startTime: '10:15', lineCode: '680' })],
      'tam',
    );
    expect(lateTransfer.transfers).toBe(0);
    expect(lateTransfer.totalTry).toBe(96);
  });

  it('returns 0 TRY for walk-only routes', () => {
    const walk = makeLeg({ mode: 'WALK', lineCode: undefined });
    expect(calculateRouteFare([walk], 'tam').totalTry).toBe(0);
  });
});

describe('Geo Utilities & Announcement Parsers', () => {
  it('computes monotonic stop offsets and slices line geometry', () => {
    const coords = [
      { lat: 38.7224, lng: 35.4873 },
      { lat: 38.718, lng: 35.502 },
      { lat: 38.712, lng: 35.518 },
      { lat: 38.7076, lng: 35.5338 },
    ];
    const stops = [coords[0], coords[2], coords[3]];
    const offsets = computeStopOffsets(stops, coords, true);
    expect(offsets.length).toBe(3);
    expect(offsets[0].estOffsetSec).toBe(0);
    expect(offsets[1].estOffsetSec).toBeGreaterThan(0);
    expect(offsets[2].estOffsetSec).toBeGreaterThan(offsets[1].estOffsetSec);

    const sliced = sliceLineGeometry(coords, coords[0].lat, coords[0].lng, coords[2].lat, coords[2].lng);
    expect(sliced.length).toBe(3);
    expect(haversineMeters(coords[0].lat, coords[0].lng, coords[3].lat, coords[3].lng)).toBeGreaterThan(4000);
  });

  it('extracts affected line codes and parses announcement HTML', () => {
    expect(extractAffectedLines("T2 hattı ve 680 no'lu otobüs güzergah güncellemesi")).toEqual(
      expect.arrayContaining(['T2', '680']),
    );
    const html = `
      <div class="card">
        <a href="/duyuru/hat-guncelleme-1">
          <h3>26 Aralık 2026 - 15 no'lu Hat ve T1 Sefer Saati Güncellemesi</h3>
        </a>
        <p>26 Aralık 2026 itibarıyla yeni sefer saatleri geçerlidir.</p>
      </div>
    `;
    const parsed = parseAnnouncementsHtml(html, 'duyuru');
    expect(parsed.length).toBe(1);
    expect(parsed[0].affectedLines).toEqual(expect.arrayContaining(['15', 'T1']));
    expect(parsed[0].date).toContain('2026');
  });
});

describe('RAPTOR Core Routing Engine (In-Memory Kayseri Graph)', () => {
  function createMockDb(): TransitDatabase {
    const db = new TransitDatabase(':memory:');
    // T2: Meydan -> Hunat -> Universite -> Cemil Baba
    db.upsertLineDirection({
      code: 'T2',
      type: 'TRAMVAY',
      name: 'Cumhuriyet Meydanı – Talas Cemil Baba',
      direction: 1,
      directionLabel: 'Cumhuriyet Meydanı → Talas Cemil Baba',
      stops: [
        { seq: 0, code: 'TR1', type: 'TRAMVAY', name: 'Cumhuriyet Meydanı', lat: 38.7224, lng: 35.4873, cumDistM: 0, estOffsetSec: 0 },
        { seq: 1, code: 'TR2', type: 'TRAMVAY', name: 'Hunat', lat: 38.7205, lng: 35.4955, cumDistM: 800, estOffsetSec: 120 },
        { seq: 2, code: 'TR3', type: 'TRAMVAY', name: 'Üniversite', lat: 38.7076, lng: 35.5338, cumDistM: 4600, estOffsetSec: 640 },
        { seq: 3, code: 'TR4', type: 'TRAMVAY', name: 'Talas Cemil Baba', lat: 38.6915, lng: 35.5621, cumDistM: 8100, estOffsetSec: 1120 },
      ],
      coordinates: [
        { lat: 38.7224, lng: 35.4873 },
        { lat: 38.7205, lng: 35.4955 },
        { lat: 38.7076, lng: 35.5338 },
        { lat: 38.6915, lng: 35.5621 },
      ],
      schedulePlan: {
        weekday: ['06:00', '08:00', '08:10', '08:20', '23:30'],
        saturday: ['06:00', '08:15'],
        sunday: ['06:30', '08:20'],
      },
    });

    // Bus 680: Meydan (bus stop 120m from tram) -> Otogar -> Sehir Hastanesi
    db.upsertLineDirection({
      code: '680',
      type: 'BUS',
      name: '680 Talas – Şehir Hastanesi',
      direction: 1,
      directionLabel: 'Cumhuriyet Meydanı → Şehir Hastanesi',
      stops: [
        { seq: 0, code: 'B100', type: 'BUS', name: 'Meydan Otobüs', lat: 38.7232, lng: 35.4868, cumDistM: 0, estOffsetSec: 0 },
        { seq: 1, code: 'B200', type: 'BUS', name: 'Otogar', lat: 38.7495, lng: 35.3997, cumDistM: 8400, estOffsetSec: 1200 },
        { seq: 2, code: 'B300', type: 'BUS', name: 'Şehir Hastanesi', lat: 38.7582, lng: 35.4158, cumDistM: 10200, estOffsetSec: 1520 },
      ],
      coordinates: [
        { lat: 38.7232, lng: 35.4868 },
        { lat: 38.7495, lng: 35.3997 },
        { lat: 38.7582, lng: 35.4158 },
      ],
      schedulePlan: {
        weekday: ['06:15', '08:05', '08:25', '08:45', '22:30'],
        saturday: ['07:00', '08:30'],
        sunday: ['07:30', '08:30'],
      },
    });

    // Reverse T2: Talas -> Meydan so transfer Talas -> Sehir Hastanesi works via Meydan
    db.upsertLineDirection({
      code: 'T2',
      type: 'TRAMVAY',
      name: 'Cumhuriyet Meydanı – Talas Cemil Baba',
      direction: 2,
      directionLabel: 'Talas Cemil Baba → Cumhuriyet Meydanı',
      stops: [
        { seq: 0, code: 'TR4', type: 'TRAMVAY', name: 'Talas Cemil Baba', lat: 38.6915, lng: 35.5621, cumDistM: 0, estOffsetSec: 0 },
        { seq: 1, code: 'TR3', type: 'TRAMVAY', name: 'Üniversite', lat: 38.7076, lng: 35.5338, cumDistM: 3500, estOffsetSec: 480 },
        { seq: 2, code: 'TR1', type: 'TRAMVAY', name: 'Cumhuriyet Meydanı', lat: 38.7224, lng: 35.4873, cumDistM: 8100, estOffsetSec: 1100 },
      ],
      coordinates: [
        { lat: 38.6915, lng: 35.5621 },
        { lat: 38.7076, lng: 35.5338 },
        { lat: 38.7224, lng: 35.4873 },
      ],
      schedulePlan: {
        weekday: ['06:00', '07:55', '08:05', '08:15'],
        saturday: ['07:00'],
        sunday: ['07:00'],
      },
    });

    db.rebuildFootpaths(420);
    return db;
  }

  it('finds direct tram route and 1-transfer tram+bus route', () => {
    const db = createMockDb();
    const graph = db.getGraphSnapshot();

    // Direct: Meydan -> Universite via T2
    const direct = runCoreRaptor(graph, {
      fromLat: 38.7225,
      fromLng: 35.4874,
      toLat: 38.7075,
      toLng: 35.5337,
      startSec: 8 * 3600 + 2 * 60,
      dayType: 'weekday',
      preference: 'fastest',
      walkPace: 'normal',
    });
    expect(direct.length).toBeGreaterThan(0);
    expect(direct[0].signature).toBe('T2:1');
    expect(direct[0].transferCount).toBe(0);

    // Transfer: Talas Cemil Baba -> Sehir Hastanesi (T2:2 -> footpath -> 680:1)
    const transfer = runCoreRaptor(graph, {
      fromLat: 38.6916,
      fromLng: 35.5622,
      toLat: 38.7581,
      toLng: 35.4159,
      startSec: 7 * 3600 + 50 * 60,
      dayType: 'weekday',
      preference: 'fastest',
      walkPace: 'normal',
    });
    expect(transfer.length).toBeGreaterThan(0);
    expect(transfer[0].signature).toBe('T2:2>680:1');
    expect(transfer[0].transferCount).toBe(1);
  });

  it('respects maxTransfers = 0 constraint cleanly', () => {
    const db = createMockDb();
    const graph = db.getGraphSnapshot();
    const blocked = runCoreRaptor(graph, {
      fromLat: 38.6916,
      fromLng: 35.5622,
      toLat: 38.7581,
      toLng: 35.4159,
      startSec: 7 * 3600 + 50 * 60,
      dayType: 'weekday',
      preference: 'fastest',
      walkPace: 'normal',
      maxTransfers: 0,
    });
    expect(blocked.length).toBe(0);
  });
});

describe('TITAN Bridge (MaxPB Multi-Stop Order + MUS Conflict Explainer)', () => {
  it('optimizes 3-stop visit order with valid permutation', async () => {
    // Start=0, stops 1,2,3: optimal order is 0 -> 2 -> 0 (wait: 0->2=5, 2->0=5, etc.)
    // Make clear optimum: 0 -> stop2(idx1)=4 -> stop3(idx2)=4 -> stop1(idx0)=4
    const matrix = [
      [0, 30, 4, 25], // from start
      [30, 0, 25, 25], // from stop0
      [4, 25, 0, 4], // from stop1
      [25, 4, 25, 0], // from stop2
    ];
    const res = await optimizeMultiStopOrderWithTitan({
      n: 3,
      matrix,
      returnToStart: false,
      posPenalty: [
        [0, 0, 0],
        [0, 0, 0],
        [0, 0, 0],
      ],
    });
    expect(['titan_maxpb', 'ts_exact']).toContain(res.engine);
    expect(res.order).toEqual([1, 2, 0]);
  });

  it('extracts minimal unsatisfiable subset for conflicting constraints', async () => {
    const labels = ['Yürüyüş ≤200m', '0 Aktarma', 'Sadece Tramvay'];
    // Subset [0, 1] alone already fails, constraint 2 is irrelevant
    const res = await runMusAnalysis(labels, [
      [0, 1, 2],
      [0, 1],
    ]);
    expect(['titan_mus', 'ts_mus']).toContain(res.engine);
    expect(res.musLabels).toEqual(['Yürüyüş ≤200m', '0 Aktarma']);
  });
});
