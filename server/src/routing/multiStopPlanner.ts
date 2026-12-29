import type {
  MultiStopRequest,
  MultiStopResponse,
  RouteItinerary,
  RoutePreference,
  WalkPace,
} from '../../../shared/types.js';
import { TransitDatabase } from '../db/database.js';
import {
  formatSecondsToHHMM,
  getKayseriNow,
  haversineMeters,
  parseHHMM,
} from '../utils/geo.js';
import { planKayseriRoute, runCoreRaptor } from './raptorEngine.js';
import { optimizeMultiStopOrderWithTitan, runMusAnalysis } from './titanBridge.js';

export async function planMultiStopDay(
  db: TransitDatabase,
  req: MultiStopRequest,
): Promise<MultiStopResponse> {
  const t0 = performance.now();
  const nowInfo = getKayseriNow();
  const startMin = req.startTime ? (parseHHMM(req.startTime) ?? nowInfo.minutesOfDay) : nowInfo.minutesOfDay;
  const preference: RoutePreference = req.preference ?? 'fastest';
  const walkPace: WalkPace = req.walkPace ?? 'normal';
  const fareProfile = req.fareProfile ?? 'tam';
  const stops = req.stops.slice(0, 6); // Keep clean & fast for real day plans

  if (stops.length === 0) {
    return {
      engine: 'ts_exact',
      feasible: true,
      totalDurationSec: 0,
      totalWalkM: 0,
      totalFareTry: 0,
      orderedStops: [],
      segments: [],
      solveTimeMs: Math.round(performance.now() - t0),
    };
  }

  const graph = db.getGraphSnapshot();
  const nodes = [
    { lat: req.start.lat, lng: req.start.lng, name: req.start.name },
    ...stops.map((s) => ({ lat: s.lat, lng: s.lng, name: s.name })),
  ];
  const n = stops.length;

  // Compute pairwise real RAPTOR travel duration matrix (in integer minutes)
  const matrix: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(n + 1).fill(0));
  for (let i = 0; i <= n; i++) {
    for (let j = 0; j <= n; j++) {
      if (i === j) continue;
      const cands = runCoreRaptor(graph, {
        fromLat: nodes[i].lat,
        fromLng: nodes[i].lng,
        toLat: nodes[j].lat,
        toLng: nodes[j].lng,
        startSec: startMin * 60,
        dayType: nowInfo.dayType,
        preference,
        walkPace,
        maxWalkMeters: 1200,
      });
      if (cands.length > 0) {
        matrix[i][j] = Math.max(1, Math.round(cands[0].totalDurationSec / 60));
      } else {
        const dist = haversineMeters(nodes[i].lat, nodes[i].lng, nodes[j].lat, nodes[j].lng);
        matrix[i][j] = Math.max(5, Math.round(dist / 250));
      }
    }
  }

  // Soft deadline-ordering preference so earlier latestTime windows naturally go to earlier positions
  const deadlineMins = stops.map((s) => (s.latestTime ? parseHHMM(s.latestTime) : null));
  const sortedDeadlines = deadlineMins
    .map((m, idx) => ({ idx, m: m ?? 9999 }))
    .sort((a, b) => a.m - b.m);
  const rankOfStop = new Array<number>(n).fill(0);
  sortedDeadlines.forEach((entry, rank) => {
    rankOfStop[entry.idx] = rank;
  });

  const posPenalty: number[][] = Array.from({ length: n }, (_, i) =>
    Array.from({ length: n }, (_, p) => {
      if (deadlineMins[i] === null) return 0;
      const diff = Math.max(0, p - rankOfStop[i]);
      return diff * 45;
    }),
  );

  const solved = await optimizeMultiStopOrderWithTitan({
    n,
    matrix,
    returnToStart: Boolean(req.returnToStart),
    posPenalty,
  });

  // Materialize actual time-chained RAPTOR itineraries in the optimized visit order
  const orderedStops: MultiStopResponse['orderedStops'] = [];
  const segments: MultiStopResponse['segments'] = [];
  let cursorMin = startMin;
  let prevNode = { lat: req.start.lat, lng: req.start.lng, name: req.start.name };
  let totalDurationSec = 0;
  let totalWalkM = 0;
  let totalFareTry = 0;
  let allWindowsMet = true;
  const violatedWindows: string[] = [];

  for (const stopIdx of solved.order) {
    const st = stops[stopIdx];
    const planRes = await planKayseriRoute(db, {
      from: prevNode,
      to: { lat: st.lat, lng: st.lng, name: st.name },
      timeMode: 'departAt',
      timeHHMM: formatSecondsToHHMM(cursorMin * 60),
      dayType: nowInfo.dayType,
      preference,
      walkPace,
      fareProfile,
      maxWalkMeters: 1200,
    });
    const best: RouteItinerary | null = planRes.itineraries[0] ?? null;
    segments.push({ fromName: prevNode.name, toName: st.name, itinerary: best });

    const travelMin = best ? Math.ceil(best.durationSec / 60) : matrix[0][stopIdx + 1];
    let arrivalMin = cursorMin + travelMin;
    if (best) {
      totalDurationSec += best.durationSec;
      totalWalkM += best.walkDistanceM;
      totalFareTry += best.fare.totalTry;
    }

    const earliest = st.earliestTime ? parseHHMM(st.earliestTime) : null;
    const latest = st.latestTime ? parseHHMM(st.latestTime) : null;
    if (earliest !== null && arrivalMin < earliest) {
      arrivalMin = earliest;
    }
    const windowMet = latest === null || arrivalMin <= latest;
    if (!windowMet) {
      allWindowsMet = false;
      violatedWindows.push(`${st.name} (En geç ${st.latestTime}, tahmini varış ${formatSecondsToHHMM(arrivalMin * 60)})`);
    }

    const stay = Math.max(0, st.stayMinutes ?? 20);
    const depMin = arrivalMin + stay;

    orderedStops.push({
      id: st.id,
      name: st.name,
      lat: st.lat,
      lng: st.lng,
      arrivalTime: formatSecondsToHHMM(arrivalMin * 60),
      departureTime: formatSecondsToHHMM(depMin * 60),
      stayMinutes: stay,
      earliestTime: st.earliestTime,
      latestTime: st.latestTime,
      windowMet,
    });

    cursorMin = depMin;
    prevNode = { lat: st.lat, lng: st.lng, name: st.name };
  }

  if (req.returnToStart) {
    const retPlan = await planKayseriRoute(db, {
      from: prevNode,
      to: { lat: req.start.lat, lng: req.start.lng, name: req.start.name },
      timeMode: 'departAt',
      timeHHMM: formatSecondsToHHMM(cursorMin * 60),
      dayType: nowInfo.dayType,
      preference,
      walkPace,
      fareProfile,
      maxWalkMeters: 1200,
    });
    const bestRet = retPlan.itineraries[0] ?? null;
    segments.push({ fromName: prevNode.name, toName: req.start.name, itinerary: bestRet });
    if (bestRet) {
      totalDurationSec += bestRet.durationSec;
      totalWalkM += bestRet.walkDistanceM;
      totalFareTry += bestRet.fare.totalTry;
    }
  }

  let conflict: MultiStopResponse['conflict'];
  if (!allWindowsMet) {
    const labels = [
      `Başlangıç saati (${formatSecondsToHHMM(startMin * 60)})`,
      ...violatedWindows,
    ];
    const mus = await runMusAnalysis(labels, [labels.map((_, i) => i)]);
    conflict = {
      hasConflict: true,
      engine: mus.engine,
      conflictingLabels: mus.musLabels,
      explanation: `En uygun sıra seçildi ancak bazı zaman pencereleri çakışıyor: ${violatedWindows.join('; ')}.`,
      suggestions: [
        {
          label: 'Başlangıç saatini 30 dk öne al veya kalış sürelerini kısalt',
          relaxedParams: {},
        },
      ],
    };
  }

  return {
    engine: solved.engine,
    feasible: allWindowsMet,
    totalDurationSec,
    totalWalkM: Math.round(totalWalkM),
    totalFareTry: Math.round(totalFareTry * 100) / 100,
    orderedStops,
    segments,
    conflict,
    solveTimeMs: Math.round(performance.now() - t0),
  };
}
