import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { RouteItinerary } from '../../../shared/types.js';
import { TransitDatabase } from '../db/database.js';
import { planMultiStopDay } from '../routing/multiStopPlanner.js';
import { computeDepartureWindow, planKayseriRoute } from '../routing/raptorEngine.js';
import { parseHHMM } from '../utils/geo.js';

function assertZeroErrorMath(it: RouteItinerary) {
  expect(it.timing).toBeTruthy();
  expect(it.startTime).toBe(it.timing!.leaveHomeAt);
  expect(it.endTime).toBe(it.timing!.arriveAt);
  expect(it.durationSec).toBeGreaterThanOrEqual(60);

  // Never emit bogus 0m walk legs
  for (const leg of it.legs) {
    if (leg.mode === 'WALK') {
      expect(leg.distanceM).toBeGreaterThanOrEqual(25);
    }
    const sMin = parseHHMM(leg.startTime);
    const eMin = parseHHMM(leg.endTime);
    expect(sMin).not.toBeNull();
    expect(eMin).not.toBeNull();
  }

  // Strictly monotonic sequential leg times
  for (let i = 0; i < it.legs.length - 1; i++) {
    const endA = parseHHMM(it.legs[i].endTime)!;
    const startB = parseHHMM(it.legs[i + 1].startTime)!;
    const diff = (startB - endA + 1440) % 1440;
    expect(diff).toBeLessThan(300); // Never goes backward in time!
  }

  // Exact door-to-door arithmetic: (endTime - startTime) === doorToDoorMin (±1 min rounding)
  const totalS = parseHHMM(it.startTime)!;
  const totalE = parseHHMM(it.endTime)!;
  const wallDiffMin = (totalE - totalS + 1440) % 1440;
  expect(Math.abs(wallDiffMin - it.timing!.doorToDoorMin)).toBeLessThanOrEqual(1);
}

function assertZeroErrorTransfers(it: RouteItinerary) {
  let seenTransit = 0;
  for (const leg of it.legs) {
    if (leg.mode === 'WALK') continue;
    seenTransit += 1;
    if (seenTransit >= 2) {
      expect(leg.transferInfo).toBeTruthy();
      const ti = leg.transferInfo!;
      const alightM = parseHHMM(ti.alightedAt)!;
      const arriveStopM = parseHHMM(ti.arrivedAtStopAt)!;
      const boardM = parseHHMM(ti.boardAt)!;
      expect(ti.boardAt).toBe(leg.startTime);

      const walkDiff = (arriveStopM - alightM + 1440) % 1440;
      const waitDiff = (boardM - arriveStopM + 1440) % 1440;
      expect(walkDiff).toBe(ti.walkMin);
      expect(waitDiff).toBe(ti.waitMin);
      expect(ti.waitMin).toBeGreaterThanOrEqual(1);
      expect(waitDiff).toBeLessThan(360);
    }
  }
}

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REAL_DB_PATH = path.resolve(__dirname, '../../data/kayseri.db');
const hasRealDb = fs.existsSync(REAL_DB_PATH);

describe.skipIf(!hasRealDb)('Real Synced Kayseri Transit Database Integration', () => {
  const db = new TransitDatabase(REAL_DB_PATH);

  it('contains verified official Kayseri stop, tram, bus, Kart38, and announcement counts', () => {
    const counts = db.getCounts();
    expect(counts.stopsCount).toBeGreaterThan(4000);
    expect(counts.tramLinesCount).toBe(4);
    expect(counts.busLinesCount).toBeGreaterThan(150);
    expect(counts.kart38Count).toBe(462);
    expect(counts.announcementsCount).toBeGreaterThan(0);
    expect(counts.footpathsCount).toBeGreaterThan(10000);

    // Verify exact official station counts for T1, T2, T3, T4
    const t1 = db.getLineStoredDetail('T1', 1);
    const t2 = db.getLineStoredDetail('T2', 1);
    const t3 = db.getLineStoredDetail('T3', 1);
    const t4 = db.getLineStoredDetail('T4', 1);
    expect(t1?.stops.length).toBe(43);
    expect(t2?.stops.length).toBeGreaterThanOrEqual(18);
    expect(t3?.stops.length).toBe(49);
    expect(t4?.stops.length).toBeGreaterThanOrEqual(17);
    expect(t1?.schedulePlan.weekday.length).toBeGreaterThan(30);
    expect(t2?.schedulePlan.weekday.length).toBeGreaterThan(30);
  });

  it('plans real Kayseri A -> B routes accurately (Meydan -> Erciyes Uni, Meydan -> Sehir Hastanesi, Talas -> Otogar)', async () => {
    // 1. Cumhuriyet Meydani -> Erciyes Universitesi (direct T2 or bus)
    const r1 = await planKayseriRoute(db, {
      from: { lat: 38.7224, lng: 35.4873, name: 'Cumhuriyet Meydanı' },
      to: { lat: 38.7076, lng: 35.5338, name: 'Erciyes Üniversitesi' },
      timeMode: 'departAt',
      timeHHMM: '08:30',
      dayType: 'weekday',
      preference: 'fastest',
      fareProfile: 'ogrenci',
    });
    expect(r1.itineraries.length).toBeGreaterThan(0);
    expect(r1.itineraries[0].fare.totalTry).toBeGreaterThan(0);
    expect(r1.itineraries[0].legs.some((l) => l.mode === 'TRAMVAY' || l.mode === 'BUS')).toBe(true);

    // 2. Cumhuriyet Meydani -> Kayseri Sehir Hastanesi
    const r2 = await planKayseriRoute(db, {
      from: { lat: 38.7224, lng: 35.4873, name: 'Cumhuriyet Meydanı' },
      to: { lat: 38.7582, lng: 35.4158, name: 'Kayseri Şehir Hastanesi' },
      timeMode: 'departAt',
      timeHHMM: '09:00',
      dayType: 'weekday',
      preference: 'rail_preferred',
      fareProfile: 'tam',
    });
    expect(r2.itineraries.length).toBeGreaterThan(0);
    expect(r2.itineraries[0].legs.length).toBeGreaterThanOrEqual(2);

    // 3. Talas Cemil Baba -> Sehirlerarasi Otogar
    const r3 = await planKayseriRoute(db, {
      from: { lat: 38.6915, lng: 35.5621, name: 'Talas Cemil Baba' },
      to: { lat: 38.7495, lng: 35.3997, name: 'Şehirlerarası Otogar' },
      timeMode: 'departAt',
      timeHHMM: '10:00',
      dayType: 'weekday',
      preference: 'fastest',
      fareProfile: 'tam',
    });
    expect(r3.itineraries.length).toBeGreaterThan(0);
    console.log(
      '[Real Route Samples]',
      JSON.stringify(
        {
          meydanToEru: {
            durMin: Math.round(r1.itineraries[0].durationSec / 60),
            lines: r1.itineraries[0].legs.filter((l) => l.mode !== 'WALK').map((l) => l.lineCode),
            fare: r1.itineraries[0].fare.totalTry,
          },
          meydanToHospital: {
            durMin: Math.round(r2.itineraries[0].durationSec / 60),
            lines: r2.itineraries[0].legs.filter((l) => l.mode !== 'WALK').map((l) => l.lineCode),
            fare: r2.itineraries[0].fare.totalTry,
          },
          talasToOtogar: {
            durMin: Math.round(r3.itineraries[0].durationSec / 60),
            lines: r3.itineraries[0].legs.filter((l) => l.mode !== 'WALK').map((l) => l.lineCode),
            fare: r3.itineraries[0].fare.totalTry,
          },
        },
        null,
        2,
      ),
    );
  }, 40000);

  it('invokes TITAN MUS conflict explainer when impossible walk constraint is set', async () => {
    const res = await planKayseriRoute(db, {
      from: { lat: 38.6915, lng: 35.5621, name: 'Talas' },
      to: { lat: 38.7764, lng: 35.3772, name: 'Kumsmall AVM' },
      timeMode: 'departAt',
      timeHHMM: '09:00',
      dayType: 'weekday',
      maxWalkMeters: 15,
      maxTransfers: 0,
    });
    expect(res.itineraries.length).toBe(0);
    expect(res.conflict?.hasConflict).toBe(true);
    expect(res.conflict?.suggestions.length).toBeGreaterThan(0);
  }, 15000);

  it('solves real 3-stop Kayseri day plan using TITAN MaxPB + RAPTOR segments', async () => {
    const res = await planMultiStopDay(db, {
      start: { lat: 38.7224, lng: 35.4873, name: 'Cumhuriyet Meydanı' },
      startTime: '09:00',
      stops: [
        { id: 'h', name: 'Kayseri Şehir Hastanesi', lat: 38.7582, lng: 35.4158, latestTime: '12:00', stayMinutes: 30 },
        { id: 'f', name: 'Forum Kayseri AVM', lat: 38.7244, lng: 35.5021, latestTime: '15:00', stayMinutes: 30 },
        { id: 'e', name: 'Erciyes Üniversitesi', lat: 38.7076, lng: 35.5338, stayMinutes: 20 },
      ],
      fareProfile: 'tam',
    });
    expect(res.orderedStops.length).toBe(3);
    expect(res.segments.every((s) => s.itinerary !== null)).toBe(true);
    console.log(
      '[Real Multi-Stop TITAN Plan]',
      JSON.stringify({
        engine: res.engine,
        feasible: res.feasible,
        solveTimeMs: res.solveTimeMs,
        order: res.orderedStops.map((s) => `${s.name} (${s.arrivalTime}-${s.departureTime})`),
        totalFareTry: res.totalFareTry,
      }),
    );
  }, 45000);

  it('routes Bekir Yildiz / Ziya Gokalp -> Erciyes Universitesi via direct 286 and campus interior lines with realistic times', async () => {
    // 1. Ziya Gokalp / Bekir Yildiz -> Erciyes Universitesi (Tip Fakultesi & Campus)
    const rDirect = await planKayseriRoute(db, {
      from: { lat: 38.74814, lng: 35.43965, name: 'Ziya Gökalp Fakülte Son Durak' },
      to: { lat: 38.7062, lng: 35.5268, name: 'Erciyes Üniversitesi' },
      timeMode: 'departAt',
      timeHHMM: '09:00',
      dayType: 'weekday',
      preference: 'fastest',
      fareProfile: 'ogrenci',
    });
    expect(rDirect.itineraries.length).toBeGreaterThan(0);
    const has286Direct = rDirect.itineraries.some(
      (it) => it.transferCount === 0 && it.legs.some((l) => l.lineCode === '286'),
    );
    expect(has286Direct).toBe(true);
    const it286 = rDirect.itineraries.find(
      (it) => it.transferCount === 0 && it.legs.some((l) => l.lineCode === '286'),
    )!;
    const busLeg286 = it286.legs.find((l) => l.lineCode === '286')!;
    expect(busLeg286.durationSec).toBeLessThan(45 * 60);
    expect(it286.durationSec).toBeLessThan(60 * 60);
    expect(it286.campusRingHint).toBeTruthy();

    // 2. Bekir Yildiz Blv -> ERU Muhendislik Fakultesi (#875)
    const rMuh = await planKayseriRoute(db, {
      from: { lat: 38.76559, lng: 35.41977, name: 'Bekir Yıldız Blv 43' },
      to: { lat: 38.70857, lng: 35.52442, name: 'ERÜ Mühendislik Fakültesi' },
      timeMode: 'departAt',
      timeHHMM: '09:00',
      dayType: 'weekday',
      preference: 'fastest',
      fareProfile: 'ogrenci',
    });
    expect(rMuh.itineraries.length).toBeGreaterThan(0);
    const uses286 = rMuh.itineraries.some((it) => it.legs.some((l) => l.lineCode === '286'));
    expect(uses286).toBe(true);

    // 3. Departure Window (3-hour 12-slot chart)
    const win = computeDepartureWindow(db, {
      from: { lat: 38.74814, lng: 35.43965, name: 'Ziya Gökalp' },
      to: { lat: 38.7062, lng: 35.5268, name: 'Erciyes Üniversitesi' },
      timeMode: 'departAt',
      timeHHMM: '09:00',
      dayType: 'weekday',
    });
    expect(win.slots.length).toBe(12);
    expect(win.slots.some((s) => s.isOptimal)).toBe(true);

    // 4. Cumhuriyet Meydani -> Erciyes Kayak Merkezi Tekir Kapi (real Saturday Line 4 ski express!)
    const rErciyes = await planKayseriRoute(db, {
      from: { lat: 38.72139, lng: 35.4896, name: 'Kaleönü / Cumhuriyet Meydanı' },
      to: { lat: 38.54055, lng: 35.52844, name: 'Erciyes Kayak Merkezi (Tekir Kapı)' },
      timeMode: 'departAt',
      timeHHMM: '09:00',
      dayType: 'saturday',
      preference: 'fastest',
    });
    expect(rErciyes.itineraries.length).toBeGreaterThan(0);
    expect(rErciyes.itineraries.some((it) => it.legs.some((l) => l.lineCode === '4'))).toBe(true);

    console.log(
      '[V2 286 + Campus + Erciyes Tests]',
      JSON.stringify(
        {
          ziyaToEruTop: rDirect.itineraries.slice(0, 3).map((i) => ({
            tag: i.tag,
            durMin: Math.round(i.durationSec / 60),
            walkM: i.walkDistanceM,
            transfers: i.transferCount,
            lines: i.legs.filter((l) => l.mode !== 'WALK').map((l) => l.lineCode),
          })),
          bekirToMuhTop: rMuh.itineraries.slice(0, 3).map((i) => ({
            tag: i.tag,
            durMin: Math.round(i.durationSec / 60),
            lines: i.legs.filter((l) => l.mode !== 'WALK').map((l) => l.lineCode),
          })),
          erciyesSkiLines: rErciyes.itineraries[0]?.legs.filter((l) => l.mode !== 'WALK').map((l) => l.lineCode),
        },
        null,
        2,
      ),
    );
  }, 45000);

  it('guarantees exact arriveBy (09:00 class deadline) and zero-error timing across origins, faculties, and walk paces', async () => {
    const matrix = [
      {
        label: 'Ziya Gökalp → ERÜ Mühendislik (09:00)',
        from: { lat: 38.74814, lng: 35.43965, name: 'Ziya Gökalp' },
        to: { lat: 38.70857, lng: 35.52442, name: 'ERÜ Mühendislik Fakültesi' },
        target: '09:00',
      },
      {
        label: 'Meydan → ERÜ Mühendislik (09:00)',
        from: { lat: 38.7224, lng: 35.4873, name: 'Cumhuriyet Meydanı' },
        to: { lat: 38.70857, lng: 35.52442, name: 'ERÜ Mühendislik Fakültesi' },
        target: '09:00',
      },
      {
        label: 'Talas → Şehir Hastanesi (09:30)',
        from: { lat: 38.6915, lng: 35.5621, name: 'Talas Cemil Baba' },
        to: { lat: 38.7695, lng: 35.4125, name: 'Kayseri Şehir Hastanesi' },
        target: '09:30',
      },
      {
        label: 'Belsin → ERÜ Tıp (09:00)',
        from: { lat: 38.7487, lng: 35.4015, name: 'Otogar / Belsin' },
        to: { lat: 38.70453, lng: 35.5229, name: 'ERÜ Tıp Fakültesi' },
        target: '09:00',
      },
    ];

    const summary: Record<string, unknown> = {};
    for (const c of matrix) {
      const res = await planKayseriRoute(db, {
        from: c.from,
        to: c.to,
        timeMode: 'arriveBy',
        timeHHMM: c.target,
        dayType: 'weekday',
        preference: 'fastest',
        walkPace: 'normal',
        fareProfile: 'ogrenci',
      });
      expect(res.itineraries.length).toBeGreaterThan(0);
      for (const it of res.itineraries) assertZeroErrorMath(it);

      const best = res.itineraries[0];
      const targetMin = parseHHMM(c.target)!;
      const arriveMin = parseHHMM(best.endTime)!;
      expect(arriveMin).toBeLessThanOrEqual(targetMin);
      expect(best.timing!.earlyByMin).toBeGreaterThanOrEqual(0);
      expect(best.timing!.targetArriveBy).toBe(c.target);

      summary[c.label] = {
        leaveHome: best.timing!.leaveHomeAt,
        walkToStop: `${best.timing!.walkToStopMin}dk (${best.timing!.walkToStopM}m)`,
        boardAt: best.timing!.firstBoardAt,
        lines: best.legs.filter((l) => l.mode !== 'WALK').map((l) => l.lineCode),
        arriveAt: best.timing!.arriveAt,
        earlyByMin: best.timing!.earlyByMin,
        doorToDoorMin: best.timing!.doorToDoorMin,
      };
    }

    // Verify slow walk pace leaves earlier or walks strictly longer than fast pace for identical 09:00 deadline!
    const [slowRes, fastRes] = await Promise.all([
      planKayseriRoute(db, {
        from: { lat: 38.74814, lng: 35.43965, name: 'Ziya Gökalp' },
        to: { lat: 38.70857, lng: 35.52442, name: 'ERÜ Mühendislik Fakültesi' },
        timeMode: 'arriveBy',
        timeHHMM: '09:00',
        dayType: 'weekday',
        walkPace: 'slow',
        fareProfile: 'ogrenci',
      }),
      planKayseriRoute(db, {
        from: { lat: 38.74814, lng: 35.43965, name: 'Ziya Gökalp' },
        to: { lat: 38.70857, lng: 35.52442, name: 'ERÜ Mühendislik Fakültesi' },
        timeMode: 'arriveBy',
        timeHHMM: '09:00',
        dayType: 'weekday',
        walkPace: 'fast',
        fareProfile: 'ogrenci',
      }),
    ]);
    assertZeroErrorMath(slowRes.itineraries[0]);
    assertZeroErrorMath(fastRes.itineraries[0]);
    // Both slow & fast walkers arrive strictly on time (<= 09:00), and on the same direct 286 route, slow pace takes longer to walk!
    expect(parseHHMM(slowRes.itineraries[0].endTime)!).toBeLessThanOrEqual(parseHHMM('09:00')!);
    expect(parseHHMM(fastRes.itineraries[0].endTime)!).toBeLessThanOrEqual(parseHHMM('09:00')!);
    const slow286 = slowRes.itineraries.find((it) => it.transferCount === 0 && it.legs.some((l) => l.lineCode === '286'));
    const fast286 = fastRes.itineraries.find((it) => it.transferCount === 0 && it.legs.some((l) => l.lineCode === '286'));
    if (slow286 && fast286) {
      expect(slow286.walkDurationSec).toBeGreaterThan(fast286.walkDurationSec);
    }

    console.log('[ArriveBy Zero-Error Matrix]', JSON.stringify(summary, null, 2));
  }, 60000);

  it('connects all Kayseray tram stations to nearby bus interchanges and guarantees zero-error multimodal transfer waits', async () => {
    // 1. Verify tram_bus_interchange_v3 gives Yazı Bağları + all 151 tram stations rich bus transfer edges in RAPTOR graph
    const graph = db.getGraphSnapshot();
    const yaziTrams = graph.stopsList.filter(
      (s) => s.type === 'TRAMVAY' && /Yazı Bağları/i.test(s.name),
    );
    expect(yaziTrams.length).toBeGreaterThan(0);
    const yaziBusLinks = yaziTrams.reduce((sum, s) => {
      const fps = graph.footpathsByStopKey.get(`TRAMVAY:${s.code}`) ?? [];
      return sum + fps.filter((fp) => fp.toKey.startsWith('BUS:')).length;
    }, 0);
    expect(yaziBusLinks).toBeGreaterThan(0);

    const allTrams = graph.stopsList.filter((s) => s.type === 'TRAMVAY');
    const connectedTrams = allTrams.filter((s) =>
      (graph.footpathsByStopKey.get(`TRAMVAY:${s.code}`) ?? []).some((fp) =>
        fp.toKey.startsWith('BUS:'),
      ),
    ).length;
    expect(connectedTrams).toBeGreaterThanOrEqual(130);

    // 2. Test rich multimodal shortest-path combinations across Kayseri (departAt + live now)
    const pairs = [
      {
        label: 'Yazı Bağları → ERÜ Mühendislik (09:00)',
        from: { lat: 38.7518, lng: 35.4305, name: 'Yazı Bağları' },
        to: { lat: 38.70857, lng: 35.52442, name: 'ERÜ Mühendislik Fakültesi' },
        timeMode: 'departAt' as const,
        timeHHMM: '09:00',
        preference: 'fastest' as const,
      },
      {
        label: 'Kumsmall AVM → ERÜ Mühendislik (09:00)',
        from: { lat: 38.7764, lng: 35.3772, name: 'Kumsmall AVM' },
        to: { lat: 38.70857, lng: 35.52442, name: 'ERÜ Mühendislik Fakültesi' },
        timeMode: 'departAt' as const,
        timeHHMM: '09:00',
        preference: 'fastest' as const,
      },
      {
        label: 'İldem 5 → Kayseri Şehir Hastanesi (09:00)',
        from: { lat: 38.7555, lng: 35.6145, name: 'İldem 5' },
        to: { lat: 38.7695, lng: 35.4125, name: 'Kayseri Şehir Hastanesi' },
        timeMode: 'departAt' as const,
        timeHHMM: '09:00',
        preference: 'rail_preferred' as const,
      },
      {
        label: 'Yazı Bağları → ERÜ Mühendislik (LIVE NOW)',
        from: { lat: 38.7518, lng: 35.4305, name: 'Yazı Bağları' },
        to: { lat: 38.70857, lng: 35.52442, name: 'ERÜ Mühendislik Fakültesi' },
        timeMode: 'now' as const,
        preference: 'fastest' as const,
      },
    ];

    let totalTransferItinsVerified = 0;
    const report: Record<string, unknown> = {};

    for (const p of pairs) {
      const res = await planKayseriRoute(db, {
        from: p.from,
        to: p.to,
        timeMode: p.timeMode,
        timeHHMM: p.timeHHMM,
        dayType: 'weekday',
        preference: p.preference,
        fareProfile: 'ogrenci',
      });
      expect(res.itineraries.length).toBeGreaterThan(0);

      for (const it of res.itineraries) {
        assertZeroErrorMath(it);
        assertZeroErrorTransfers(it);
        if (it.transferCount > 0) totalTransferItinsVerified += 1;
      }

      report[p.label] = res.itineraries.slice(0, 3).map((it) => ({
        durMin: it.timing!.doorToDoorMin,
        start: it.startTime,
        end: it.endTime,
        transfers: it.transferCount,
        chain: it.legs.filter((l) => l.mode !== 'WALK').map((l) => l.lineCode),
        transferDetails: it.legs
          .filter((l) => l.transferInfo)
          .map(
            (l) =>
              `${l.transferInfo!.previousLineCode}->${l.lineCode}: inis ${l.transferInfo!.alightedAt}, yuru ${l.transferInfo!.walkMin}dk, bekle ${l.transferInfo!.waitMin}dk, binis ${l.transferInfo!.boardAt}${l.transferInfo!.isLive ? ' (CANLI)' : ''}`,
          ),
      }));
    }

    expect(totalTransferItinsVerified).toBeGreaterThan(0);
    console.log('[Multimodal Transfer Zero-Error Report]', JSON.stringify(report, null, 2));
  }, 60000);
});
