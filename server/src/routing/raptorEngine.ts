import type {
  ApproachingVehicle,
  CommuteTimingBreakdown,
  ConstraintConflictResult,
  DayType,
  DepartureWindowResponse,
  DepartureWindowSlot,
  FareProfile,
  GeoPoint,
  RouteItinerary,
  RouteLeg,
  RoutePlanRequest,
  RoutePlanResponse,
  RoutePreference,
  StopType,
  TransferConnectionDetail,
  WalkPace,
} from '../../../shared/types.js';
import { fetchApproachingVehicles, fetchStopLines, fetchWalkingRoute } from '../clients/kbbClient.js';
import { GraphLinePattern, TransitDatabase, TransitGraphSnapshot } from '../db/database.js';
import type { SyncService } from '../sync/syncService.js';
import {
  estimateWalkSeconds,
  formatSecondsToHHMM,
  getKayseriNow,
  haversineMeters,
  makeStopKey,
  parseHHMM,
  sliceLineGeometry,
} from '../utils/geo.js';
import { calculateRouteFare } from './fareCalculator.js';
import { runMusAnalysis } from './titanBridge.js';

function cleanPublicStopCode(code?: string): string | undefined {
  if (!code) return undefined;
  const trimmed = code.trim();
  // Only expose clean human stop numbers (e.g. "1", "2405", "17827"), never raw UUID GUIDs
  return /^\d{1,6}$/.test(trimmed) ? trimmed : undefined;
}

const ERCIYES_CAMPUS_BOUNDS = {
  minLat: 38.698,
  maxLat: 38.716,
  minLng: 35.518,
  maxLng: 35.548,
};

function isInsideErciyesCampus(lat: number, lng: number): boolean {
  return (
    lat >= ERCIYES_CAMPUS_BOUNDS.minLat &&
    lat <= ERCIYES_CAMPUS_BOUNDS.maxLat &&
    lng >= ERCIYES_CAMPUS_BOUNDS.minLng &&
    lng <= ERCIYES_CAMPUS_BOUNDS.maxLng
  );
}

const CAMPUS_HUB_STOP_CODES = new Set(['926', '916', '875', '13309', '1207', '17775', '762', '15307', '1375', '1362']);
const CAMPUS_RING_HINT =
  'Fakülte içi devam: #916 Tıp Fakültesi durağından 552 / 555 / 556 hatları veya ERÜ Kampüs İçi Ücretsiz Ring ile tüm fakültelere (Mühendislik, Fen-Ed., Rektörlük, Eğitim) geçebilirsin.';

interface PreferenceConfig {
  maxOriginWalkM: number;
  maxDestWalkM: number;
  maxTransferWalkM: number;
  maxTransfers: number;
  walkPenaltyFactor: number;
  transferPenaltySec: number;
  tramBonusSec: number;
  railOnly?: boolean;
}

const PREF_CONFIGS: Record<RoutePreference, PreferenceConfig> = {
  fastest: {
    maxOriginWalkM: 600,
    maxDestWalkM: 600,
    maxTransferWalkM: 380,
    maxTransfers: 2,
    walkPenaltyFactor: 2.35,
    transferPenaltySec: 390,
    tramBonusSec: 110,
  },
  fewest_transfers: {
    maxOriginWalkM: 700,
    maxDestWalkM: 700,
    maxTransferWalkM: 340,
    maxTransfers: 1,
    walkPenaltyFactor: 2.3,
    transferPenaltySec: 1200,
    tramBonusSec: 100,
  },
  least_walking: {
    maxOriginWalkM: 380,
    maxDestWalkM: 380,
    maxTransferWalkM: 220,
    maxTransfers: 2,
    walkPenaltyFactor: 4.5,
    transferPenaltySec: 240,
    tramBonusSec: 40,
  },
  rail_preferred: {
    maxOriginWalkM: 880,
    maxDestWalkM: 880,
    maxTransferWalkM: 420,
    maxTransfers: 2,
    walkPenaltyFactor: 2.0,
    transferPenaltySec: 340,
    tramBonusSec: 640,
  },
  winter_safe: {
    maxOriginWalkM: 340,
    maxDestWalkM: 340,
    maxTransferWalkM: 170,
    maxTransfers: 1,
    walkPenaltyFactor: 4.8,
    transferPenaltySec: 520,
    tramBonusSec: 420,
  },
  accessible: {
    maxOriginWalkM: 320,
    maxDestWalkM: 320,
    maxTransferWalkM: 160,
    maxTransfers: 1,
    walkPenaltyFactor: 4.6,
    transferPenaltySec: 560,
    tramBonusSec: 480,
  },
};

interface Label {
  arrivalSec: number;
  score: number;
  walkM: number;
  transfers: number;
  kind: 'ORIGIN_WALK' | 'TRANSIT' | 'TRANSFER_WALK';
  prevStopKey: string | null;
  prevRound: number;
  lastLineCode?: string;
  patternId?: string;
  boardSeq?: number;
  alightSeq?: number;
  boardDepSec?: number;
  nextDepAfterSec?: number | null;
  isLive?: boolean;
  vehiclePlate?: string;
  walkDistanceM?: number;
}

function getDeparturesForDay(pattern: GraphLinePattern, dayType: DayType): number[] {
  if (dayType === 'saturday') {
    return pattern.departuresSaturdayMin.length > 0
      ? pattern.departuresSaturdayMin
      : pattern.departuresWeekdayMin;
  }
  if (dayType === 'sunday') {
    return pattern.departuresSundayMin.length > 0
      ? pattern.departuresSundayMin
      : pattern.departuresWeekdayMin;
  }
  return pattern.departuresWeekdayMin;
}

function findNextDepartureSec(
  pattern: GraphLinePattern,
  stopSeq: number,
  readySec: number,
  dayType: DayType,
  liveOverrides?: Map<string, ApproachingVehicle[]>,
  nowSec?: number,
): {
  boardDepSec: number;
  nextDepAfterSec: number | null;
  isLive: boolean;
  vehiclePlate?: string;
  lastDepSec: number | null;
} | null {
  const stop = pattern.stops[stopSeq];
  if (!stop) return null;
  const offsetSec = stop.estOffsetSec;

  // Check real-time approaching vehicle override if departing near "now"
  let liveBest: { depSec: number; plate?: string } | null = null;
  if (liveOverrides && nowSec !== undefined && Math.abs(readySec - nowSec) <= 1800) {
    const arrivals = liveOverrides.get(stop.stopKey);
    if (arrivals) {
      for (const a of arrivals) {
        if (a.lineCode === pattern.lineCode && a.lineDirection === pattern.direction && a.isLive) {
          const etaSec = nowSec + a.minutes * 60;
          if (etaSec >= readySec - 20) {
            if (!liveBest || etaSec < liveBest.depSec) {
              liveBest = { depSec: Math.max(readySec, etaSec), plate: a.plate || a.vehicleNumber };
            }
          }
        }
      }
    }
  }

  const depMins = getDeparturesForDay(pattern, dayType);
  let schedBest: number | null = null;
  let nextAfter: number | null = null;
  const lastDepSec = depMins.length > 0 ? depMins[depMins.length - 1] * 60 + offsetSec : null;

  for (let i = 0; i < depMins.length; i++) {
    const atStopSec = depMins[i] * 60 + offsetSec;
    if (atStopSec >= readySec) {
      schedBest = atStopSec;
      if (i + 1 < depMins.length) {
        nextAfter = depMins[i + 1] * 60 + offsetSec;
      }
      break;
    }
  }

  // If no more service today, wrap to earliest next-morning departure (+86400s)
  if (schedBest === null && depMins.length > 0) {
    schedBest = depMins[0] * 60 + offsetSec + 86400;
    if (depMins.length > 1) {
      nextAfter = depMins[1] * 60 + offsetSec + 86400;
    }
  }

  if (liveBest && (schedBest === null || liveBest.depSec <= schedBest + 240)) {
    return {
      boardDepSec: liveBest.depSec,
      nextDepAfterSec: schedBest && schedBest > liveBest.depSec + 90 ? schedBest : nextAfter,
      isLive: true,
      vehiclePlate: liveBest.plate,
      lastDepSec,
    };
  }

  if (schedBest === null) return null;
  return {
    boardDepSec: schedBest,
    nextDepAfterSec: nextAfter,
    isLive: false,
    lastDepSec,
  };
}

interface RawCandidate {
  endStopKey: string;
  round: number;
  destWalkM: number;
  destWalkSec: number;
  probeStartSec: number;
  arrivalSec: number;
  totalDurationSec: number;
  totalWalkM: number;
  transferCount: number;
  score: number;
  signature: string;
  labelsByRound: Map<string, Label>[];
}

export function runCoreRaptor(
  graph: TransitGraphSnapshot,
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
): RawCandidate[] {
  const baseCfg = PREF_CONFIGS[params.preference] ?? PREF_CONFIGS.fastest;
  const maxOriginWalk = params.maxWalkMeters ?? baseCfg.maxOriginWalkM;
  const destInCampus = isInsideErciyesCampus(params.toLat, params.toLng);
  const maxDestWalk = params.maxWalkMeters ?? (destInCampus ? Math.max(baseCfg.maxDestWalkM, 880) : baseCfg.maxDestWalkM);
  const effectiveTransferCap = Math.max(baseCfg.maxTransferWalkM, destInCampus ? 400 : 0);
  const maxTransferWalk =
    params.maxWalkMeters !== undefined
      ? Math.min(effectiveTransferCap, params.maxWalkMeters)
      : effectiveTransferCap;
  const maxTransfers = params.maxTransfers ?? baseCfg.maxTransfers;
  const maxRounds = Math.min(3, Math.max(1, maxTransfers + 1));

  // Locate reachable origin and destination stops
  const originStops: Array<{ stopKey: string; distM: number; walkSec: number }> = [];
  const destStopsMap = new Map<string, { distM: number; walkSec: number }>();

  for (const s of graph.stopsList) {
    const key = makeStopKey(s.type, s.code);
    if (!graph.patternsByStopKey.has(key)) continue;

    const dFrom = haversineMeters(params.fromLat, params.fromLng, s.lat, s.lng);
    if (dFrom <= maxOriginWalk) {
      const roadDist = Math.round(dFrom * 1.2);
      originStops.push({
        stopKey: key,
        distM: roadDist,
        walkSec: estimateWalkSeconds(roadDist, params.walkPace),
      });
    }

    const dTo = haversineMeters(params.toLat, params.toLng, s.lat, s.lng);
    const campusHubBoost = destInCampus && CAMPUS_HUB_STOP_CODES.has(s.code) && dTo <= 980;
    if (dTo <= maxDestWalk || campusHubBoost) {
      const roadDist = Math.round(dTo * 1.18);
      destStopsMap.set(key, {
        distM: roadDist,
        walkSec: estimateWalkSeconds(roadDist, params.walkPace),
      });
    }
  }

  originStops.sort((a, b) => a.distM - b.distM);
  const tramOrigins = originStops.filter((s) => s.stopKey.startsWith('TRAMVAY:')).slice(0, 4);
  const busOrigins = originStops.filter((s) => !s.stopKey.startsWith('TRAMVAY:')).slice(0, 24);
  const seedOrigin = [...tramOrigins, ...busOrigins].sort((a, b) => a.distM - b.distM);

  if (seedOrigin.length === 0 || destStopsMap.size === 0) {
    return [];
  }

  const labelsByRound: Map<string, Label>[] = Array.from({ length: maxRounds + 1 }, () => new Map());
  const bestOverallScore = new Map<string, number>();
  let markedStops = new Set<string>();

  // Round 0: Origin walk to nearby stops
  for (const os of seedOrigin) {
    const arrSec = params.startSec + os.walkSec;
    const score = os.walkSec * baseCfg.walkPenaltyFactor;
    labelsByRound[0].set(os.stopKey, {
      arrivalSec: arrSec,
      score,
      walkM: os.distM,
      transfers: 0,
      kind: 'ORIGIN_WALK',
      prevStopKey: null,
      prevRound: -1,
      walkDistanceM: os.distM,
    });
    bestOverallScore.set(os.stopKey, score);
    markedStops.add(os.stopKey);
  }

  for (let round = 1; round <= maxRounds; round++) {
    const prevLabels = labelsByRound[round - 1];
    const currLabels = labelsByRound[round];
    const nextMarked = new Set<string>();

    // Collect patterns serving marked stops at their earliest marked stop sequence
    const patternEarliestSeq = new Map<string, number>();
    for (const stopKey of markedStops) {
      const entries = graph.patternsByStopKey.get(stopKey);
      if (!entries) continue;
      for (const e of entries) {
        const cur = patternEarliestSeq.get(e.patternId);
        if (cur === undefined || e.seq < cur) {
          patternEarliestSeq.set(e.patternId, e.seq);
        }
      }
    }

    // Scan each pattern forward
    for (const [patternId, startSeq] of patternEarliestSeq) {
      const pattern = graph.patternsById.get(patternId);
      if (!pattern || pattern.stops.length < 2) continue;

      let activeBoardSeq = -1;
      let activeBoardStopKey = '';
      let activeTripDepAtStop0 = 0;
      let activeBoardDepSec = 0;
      let activeNextDepAfter: number | null = null;
      let activeIsLive = false;
      let activePlate: string | undefined;
      let activePrevScore = Infinity;
      let activePrevWalkM = 0;
      let activePrevArrSec = 0;

      for (let seq = startSeq; seq < pattern.stops.length; seq++) {
        const st = pattern.stops[seq];

        // Can we alight here from our currently boarded trip?
        if (activeBoardSeq >= 0 && seq > activeBoardSeq) {
          const rideSec = Math.max(
            45,
            st.estOffsetSec - pattern.stops[activeBoardSeq].estOffsetSec,
          );
          const alightSec = activeBoardDepSec + rideSec;
          const waitAndRideSec = alightSec - activePrevArrSec;
          const transferCost = round > 1 ? baseCfg.transferPenaltySec : 0;
          const tramBonus = pattern.type === 'TRAMVAY' ? Math.min(waitAndRideSec * 0.35, baseCfg.tramBonusSec) : 0;
          const candScore = activePrevScore + waitAndRideSec + transferCost - tramBonus;

          const existingCurr = currLabels.get(st.stopKey);
          const bestPrev = bestOverallScore.get(st.stopKey) ?? Infinity;
          if ((!existingCurr || candScore < existingCurr.score) && candScore < bestPrev + 420) {
            currLabels.set(st.stopKey, {
              arrivalSec: alightSec,
              score: candScore,
              walkM: activePrevWalkM,
              transfers: round - 1,
              kind: 'TRANSIT',
              prevStopKey: activeBoardStopKey,
              prevRound: round - 1,
              lastLineCode: pattern.lineCode,
              patternId,
              boardSeq: activeBoardSeq,
              alightSeq: seq,
              boardDepSec: activeBoardDepSec,
              nextDepAfterSec: activeNextDepAfter,
              isLive: activeIsLive,
              vehiclePlate: activePlate,
            });
            if (candScore < bestPrev) {
              bestOverallScore.set(st.stopKey, candScore);
            }
            nextMarked.add(st.stopKey);
          }
        }

        // Can we board a better/earlier trip at this stop from round - 1?
        const prevLbl = prevLabels.get(st.stopKey);
        if (prevLbl) {
          // Never re-board the exact same line (even across a TRANSFER_WALK!)
          if (prevLbl.lastLineCode !== pattern.lineCode) {
            const readySec = prevLbl.arrivalSec + (round > 1 ? 75 : 0);
            const dep = findNextDepartureSec(
              pattern,
              seq,
              readySec,
              params.dayType,
              round === 1 ? params.liveOverrides : undefined,
              params.nowSec,
            );
            if (dep) {
              const tripAt0 = dep.boardDepSec - st.estOffsetSec;
              const isBetterBoard =
                activeBoardSeq < 0 ||
                tripAt0 < activeTripDepAtStop0 - 15 ||
                (Math.abs(tripAt0 - activeTripDepAtStop0) <= 60 && prevLbl.score < activePrevScore);

              if (isBetterBoard) {
                activeBoardSeq = seq;
                activeBoardStopKey = st.stopKey;
                activeTripDepAtStop0 = tripAt0;
                activeBoardDepSec = dep.boardDepSec;
                activeNextDepAfter = dep.nextDepAfterSec;
                activeIsLive = dep.isLive;
                activePlate = dep.vehiclePlate;
                activePrevScore = prevLbl.score;
                activePrevWalkM = prevLbl.walkM;
                activePrevArrSec = prevLbl.arrivalSec;
              }
            }
          }
        }
      }
    }

    // Relax transfer footpaths from stops newly reached in this round (except final round)
    if (round < maxRounds) {
      const newlyReached = Array.from(nextMarked);
      for (const fromKey of newlyReached) {
        const fromLbl = currLabels.get(fromKey);
        if (!fromLbl || fromLbl.kind !== 'TRANSIT') continue;
        const fps = graph.footpathsByStopKey.get(fromKey);
        if (!fps) continue;
        for (const fp of fps) {
          if (fp.distanceM > maxTransferWalk) continue;
          const roadDist = Math.round(fp.distanceM * 1.18);
          const walkSec = estimateWalkSeconds(roadDist, params.walkPace);
          const arrSec = fromLbl.arrivalSec + walkSec;
          const candScore = fromLbl.score + walkSec * baseCfg.walkPenaltyFactor;
          const existing = currLabels.get(fp.toKey);
          if (!existing || candScore < existing.score) {
            currLabels.set(fp.toKey, {
              arrivalSec: arrSec,
              score: candScore,
              walkM: fromLbl.walkM + roadDist,
              transfers: fromLbl.transfers,
              kind: 'TRANSFER_WALK',
              prevStopKey: fromKey,
              prevRound: round,
              lastLineCode: fromLbl.lastLineCode,
              walkDistanceM: roadDist,
            });
            nextMarked.add(fp.toKey);
          }
        }
      }
    }

    markedStops = nextMarked;
    if (markedStops.size === 0) break;
  }

  // Collect best candidates per unique line-sequence signature
  const bestBySig = new Map<string, RawCandidate>();

  for (let round = 1; round <= maxRounds; round++) {
    for (const [stopKey, destInfo] of destStopsMap) {
      const lbl = labelsByRound[round].get(stopKey);
      if (!lbl || lbl.kind !== 'TRANSIT') continue;

      const totalArrSec = lbl.arrivalSec + destInfo.walkSec;
      const totalDurSec = totalArrSec - params.startSec;
      if (totalDurSec <= 0 || totalDurSec > 4.5 * 3600) continue;

      const totalWalkM = lbl.walkM + destInfo.distM;
      const finalScore = lbl.score + destInfo.walkSec * baseCfg.walkPenaltyFactor;

      // Build line signature for deduplication
      const sigParts: string[] = [];
      let curKey: string | null = stopKey;
      let curR = round;
      let guard = 0;
      while (curKey && curR >= 0 && guard++ < 10) {
        const step = labelsByRound[curR].get(curKey);
        if (!step) break;
        if (step.kind === 'TRANSIT' && step.patternId) {
          const pat = graph.patternsById.get(step.patternId);
          if (pat) sigParts.push(`${pat.lineCode}:${pat.direction}`);
        }
        curKey = step.prevStopKey;
        curR = step.prevRound;
      }
      const signature = sigParts.reverse().join('>');
      if (!signature) continue;

      const prevBest = bestBySig.get(signature);
      if (!prevBest || finalScore < prevBest.score) {
        bestBySig.set(signature, {
          endStopKey: stopKey,
          round,
          destWalkM: destInfo.distM,
          destWalkSec: destInfo.walkSec,
          probeStartSec: params.startSec,
          arrivalSec: totalArrSec,
          totalDurationSec: totalDurSec,
          totalWalkM,
          transferCount: lbl.transfers,
          score: finalScore,
          signature,
          labelsByRound,
        });
      }
    }
  }

  return Array.from(bestBySig.values()).sort((a, b) => a.score - b.score);
}

const STOP_BOARDING_BUFFER_SEC = 120; // 2-minute calm arrival cushion at the departure stop
const MIN_VISIBLE_WALK_M = 25; // Do not emit redundant "0 m / 1 dk" walks when already at the stop

interface MaterializedResult {
  itinerary: RouteItinerary;
  exactStartSec: number;
  exactEndSec: number;
}

async function materializeCandidate(
  db: TransitDatabase,
  graph: TransitGraphSnapshot,
  cand: RawCandidate,
  params: {
    from: { lat: number; lng: number; name: string };
    to: { lat: number; lng: number; name: string };
    startSec: number;
    timeMode: 'now' | 'departAt' | 'arriveBy';
    targetArriveSec?: number;
    nowSec?: number;
    liveOverrides?: Map<string, ApproachingVehicle[]>;
    dayType: DayType;
    walkPace: WalkPace;
    fareProfile: FareProfile;
  },
  idx: number,
  tag: string,
): Promise<MaterializedResult> {
  // Backtrack chain from endStopKey back to Round 0
  const chain: Array<{ stopKey: string; label: Label }> = [];
  let curKey: string | null = cand.endStopKey;
  let curR = cand.round;
  let guard = 0;
  while (curKey && curR >= 0 && guard++ < 12) {
    const lbl = cand.labelsByRound[curR].get(curKey);
    if (!lbl) break;
    chain.push({ stopKey: curKey, label: lbl });
    curKey = lbl.prevStopKey;
    curR = lbl.prevRound;
  }
  chain.reverse();

  // Pre-fetch all OSRM walking legs in parallel for speed & accuracy
  const originItem = chain.find((c) => c.label.kind === 'ORIGIN_WALK');
  const originStop = originItem ? graph.stopsByKey.get(originItem.stopKey) : undefined;
  const finalStop = graph.stopsByKey.get(cand.endStopKey);

  const [originWalkRes, destWalkRes] = await Promise.all([
    originStop
      ? fetchWalkingRoute(
          { lat: params.from.lat, lng: params.from.lng },
          { lat: originStop.lat, lng: originStop.lng },
        )
      : Promise.resolve(null),
    finalStop
      ? fetchWalkingRoute(
          { lat: finalStop.lat, lng: finalStop.lng },
          { lat: params.to.lat, lng: params.to.lng },
        )
      : Promise.resolve(null),
  ]);

  const hasOriginWalk = Boolean(originWalkRes && originWalkRes.distanceM >= MIN_VISIBLE_WALK_M);
  const originWalkM = hasOriginWalk && originWalkRes ? Math.round(originWalkRes.distanceM) : 0;
  const originWalkSec = hasOriginWalk ? estimateWalkSeconds(originWalkM, params.walkPace) : 0;

  const hasDestWalk = Boolean(destWalkRes && destWalkRes.distanceM >= MIN_VISIBLE_WALK_M);
  const destWalkM = hasDestWalk && destWalkRes ? Math.round(destWalkRes.distanceM) : 0;
  const destWalkSec = hasDestWalk ? estimateWalkSeconds(destWalkM, params.walkPace) : 0;

  const legs: RouteLeg[] = [];
  let hasLiveData = false;
  let lastServiceWarning: string | undefined;

  let leaveHomeSec = params.startSec;
  let curSec = params.startSec;
  let firstTransitHandled = false;
  let firstStopName: string | undefined;
  let firstBoardSec: number | undefined;
  let firstStopWaitSec = 0;
  let inVehicleSec = 0;
  let transferWaitSec = 0;
  let prevTransitMeta: {
    mode: 'TRAMVAY' | 'BUS';
    lineCode: string;
    alightStopName: string;
    alightSec: number;
  } | null = null;
  let pendingTransferWalk = { walkSec: 0, walkM: 0 };

  for (const item of chain) {
    const lbl = item.label;
    const toStop = graph.stopsByKey.get(item.stopKey);
    if (!toStop) continue;

    if (lbl.kind === 'ORIGIN_WALK') {
      // Deferred until first transit leg fixes exact optimal leaveHomeSec!
      continue;
    } else if (lbl.kind === 'TRANSFER_WALK' && lbl.prevStopKey) {
      const fromStop = graph.stopsByKey.get(lbl.prevStopKey);
      if (!fromStop) continue;
      const walkRes = await fetchWalkingRoute(
        { lat: fromStop.lat, lng: fromStop.lng },
        { lat: toStop.lat, lng: toStop.lng },
      );
      if (walkRes.distanceM >= MIN_VISIBLE_WALK_M) {
        const walkSec = Math.max(60, estimateWalkSeconds(walkRes.distanceM, params.walkPace));
        const wStart = curSec;
        const wEnd = curSec + walkSec;
        curSec = wEnd;
        pendingTransferWalk = { walkSec, walkM: Math.round(walkRes.distanceM) };
        legs.push({
          mode: 'WALK',
          durationSec: walkSec,
          distanceM: Math.round(walkRes.distanceM),
          startTime: formatSecondsToHHMM(wStart),
          endTime: formatSecondsToHHMM(wEnd),
          from: {
            name: fromStop.name,
            lat: fromStop.lat,
            lng: fromStop.lng,
            stopCode: cleanPublicStopCode(fromStop.code),
            stopType: fromStop.type,
          },
          to: {
            name: toStop.name,
            lat: toStop.lat,
            lng: toStop.lng,
            stopCode: cleanPublicStopCode(toStop.code),
            stopType: toStop.type,
          },
          geometry: walkRes.geometry,
          geometrySource: walkRes.source,
          walkSteps: walkRes.steps,
        });
      } else {
        pendingTransferWalk = { walkSec: 0, walkM: 0 };
      }
    } else if (lbl.kind === 'TRANSIT' && lbl.patternId && lbl.boardSeq !== undefined && lbl.alightSeq !== undefined) {
      const pattern = graph.patternsById.get(lbl.patternId);
      if (!pattern) continue;
      const boardStop = pattern.stops[lbl.boardSeq];
      const alightStop = pattern.stops[lbl.alightSeq];
      if (!boardStop || !alightStop) continue;

      const rideSec = Math.max(60, alightStop.estOffsetSec - boardStop.estOffsetSec);
      let boardDepSec = lbl.boardDepSec ?? params.startSec;
      let nextDepAfterSec = lbl.nextDepAfterSec ?? null;
      let isLive = Boolean(lbl.isLive);
      let vehiclePlate = lbl.vehiclePlate;
      let transferInfo: TransferConnectionDetail | undefined;

      if (!firstTransitHandled) {
        firstTransitHandled = true;
        firstStopName = boardStop.name;

        // Ensure true OSRM origin walk can physically catch this boarding in now/departAt mode!
        if (params.timeMode !== 'arriveBy') {
          const minCatchSec = params.startSec + originWalkSec;
          if (boardDepSec < minCatchSec) {
            const refreshed = findNextDepartureSec(
              pattern,
              lbl.boardSeq,
              minCatchSec,
              params.dayType,
              params.liveOverrides,
              params.nowSec,
            );
            if (refreshed) {
              boardDepSec = refreshed.boardDepSec;
              nextDepAfterSec = refreshed.nextDepAfterSec;
              isLive = refreshed.isLive;
              vehiclePlate = refreshed.vehiclePlate;
            }
          }
          // Compute exact optimal leave-home time: no dead standing in the cold!
          const idealLeave = boardDepSec - STOP_BOARDING_BUFFER_SEC - originWalkSec;
          leaveHomeSec = Math.max(params.startSec, idealLeave);
        } else {
          // In arriveBy mode, back-calculate exact leave-home time directly from this vehicle's boarding!
          leaveHomeSec = Math.max(0, boardDepSec - STOP_BOARDING_BUFFER_SEC - originWalkSec);
        }

        const arriveAtFirstStopSec = leaveHomeSec + originWalkSec;
        firstStopWaitSec = Math.max(0, boardDepSec - arriveAtFirstStopSec);
        firstBoardSec = boardDepSec;

        if (hasOriginWalk && originWalkRes && originStop) {
          legs.push({
            mode: 'WALK',
            durationSec: originWalkSec,
            distanceM: originWalkM,
            startTime: formatSecondsToHHMM(leaveHomeSec),
            endTime: formatSecondsToHHMM(arriveAtFirstStopSec),
            from: { name: params.from.name, lat: params.from.lat, lng: params.from.lng },
            to: {
              name: originStop.name,
              lat: originStop.lat,
              lng: originStop.lng,
              stopCode: cleanPublicStopCode(originStop.code),
              stopType: originStop.type,
            },
            geometry: originWalkRes.geometry,
            geometrySource: originWalkRes.source,
            walkSteps: originWalkRes.steps,
          });
        }
        curSec = arriveAtFirstStopSec;
      } else {
        // LIVE-AWARE TRANSFER VERIFICATION:
        // After getting off vehicle 1 + true OSRM transfer walk, query real-time GPS vehicles at THIS exact transfer stop!
        const arrivedAtTransferStopSec = curSec;
        const minTransferReadySec = arrivedAtTransferStopSec + 60;

        let liveTransferOverrides: Map<string, ApproachingVehicle[]> | undefined;
        if (
          params.timeMode === 'now' &&
          params.nowSec !== undefined &&
          minTransferReadySec >= params.nowSec - 60 &&
          minTransferReadySec <= params.nowSec + 45 * 60
        ) {
          const liveArrivals = await fetchApproachingVehicles(boardStop.code, boardStop.type).catch(() => []);
          if (liveArrivals.length > 0) {
            liveTransferOverrides = new Map([[boardStop.stopKey, liveArrivals]]);
          }
        }

        const refreshed = findNextDepartureSec(
          pattern,
          lbl.boardSeq,
          minTransferReadySec,
          params.dayType,
          liveTransferOverrides,
          params.nowSec,
        );
        if (refreshed) {
          boardDepSec = refreshed.boardDepSec;
          nextDepAfterSec = refreshed.nextDepAfterSec;
          isLive = refreshed.isLive;
          vehiclePlate = refreshed.vehiclePlate;
        } else if (boardDepSec < minTransferReadySec) {
          boardDepSec = minTransferReadySec;
        }

        if (prevTransitMeta) {
          const waitMin = Math.max(
            0,
            Math.floor(boardDepSec / 60) - Math.floor(arrivedAtTransferStopSec / 60),
          );
          const walkMin =
            pendingTransferWalk.walkM >= MIN_VISIBLE_WALK_M
              ? Math.max(
                  1,
                  Math.floor(arrivedAtTransferStopSec / 60) - Math.floor(prevTransitMeta.alightSec / 60),
                )
              : 0;
          const backupExtraMin =
            nextDepAfterSec && nextDepAfterSec > boardDepSec
              ? Math.max(1, Math.floor(nextDepAfterSec / 60) - Math.floor(boardDepSec / 60))
              : undefined;
          transferInfo = {
            previousMode: prevTransitMeta.mode,
            previousLineCode: prevTransitMeta.lineCode,
            alightedStopName: prevTransitMeta.alightStopName,
            alightedAt: formatSecondsToHHMM(prevTransitMeta.alightSec),
            walkMin,
            walkM: pendingTransferWalk.walkM,
            arrivedAtStopAt: formatSecondsToHHMM(arrivedAtTransferStopSec),
            waitMin,
            boardAt: formatSecondsToHHMM(boardDepSec),
            isLive,
            backupAt: nextDepAfterSec ? formatSecondsToHHMM(nextDepAfterSec) : null,
            backupExtraMin,
            risk: waitMin <= 3 ? 'tight' : 'comfortable',
          };
        }
        pendingTransferWalk = { walkSec: 0, walkM: 0 };
      }

      const waitSec = Math.max(0, boardDepSec - curSec);
      const isTransferBoarding = legs.some((l) => l.mode === 'BUS' || l.mode === 'TRAMVAY');
      const transferSlackSec = isTransferBoarding && waitSec < 43200 ? waitSec : undefined;
      if (transferSlackSec !== undefined) transferWaitSec += transferSlackSec;
      const transferRisk: 'tight' | 'comfortable' | undefined =
        transferSlackSec !== undefined
          ? transferSlackSec <= 180
            ? 'tight'
            : 'comfortable'
          : undefined;

      const alightSec = boardDepSec + rideSec;
      inVehicleSec += rideSec;
      curSec = alightSec;
      prevTransitMeta = {
        mode: pattern.type === 'TRAMVAY' ? 'TRAMVAY' : 'BUS',
        lineCode: pattern.lineCode,
        alightStopName: alightStop.name,
        alightSec,
      };

      if (isLive) hasLiveData = true;
      if (boardDepSec >= 86400) {
        lastServiceWarning = 'Gece hizmet dışı — yarın sabahın ilk seferi gösteriliyor';
      } else {
        const deps = getDeparturesForDay(pattern, params.dayType);
        if (deps.length > 0) {
          const lastAtStop = deps[deps.length - 1] * 60 + boardStop.estOffsetSec;
          const remaining = Math.round((lastAtStop - boardDepSec) / 60);
          if (remaining >= 0 && remaining <= 40) {
            lastServiceWarning = `${pattern.lineCode} son sefere yaklaşıyor (Son kalkış ~${formatSecondsToHHMM(lastAtStop)})`;
          }
        }
      }

      const fullShape = db.getLineShape(pattern.lineCode, pattern.direction);
      const sliced = sliceLineGeometry(
        fullShape,
        boardStop.lat,
        boardStop.lng,
        alightStop.lat,
        alightStop.lng,
      );
      const distM = Math.max(
        100,
        Math.round(alightStop.cumDistM - boardStop.cumDistM) ||
          Math.round(haversineMeters(boardStop.lat, boardStop.lng, alightStop.lat, alightStop.lng)),
      );

      const intermediateStops = pattern.stops.slice(lbl.boardSeq, lbl.alightSeq + 1).map((s) => ({
        code: s.code,
        name: s.name,
        lat: s.lat,
        lng: s.lng,
        estTime: formatSecondsToHHMM(boardDepSec + (s.estOffsetSec - boardStop.estOffsetSec)),
      }));

      legs.push({
        mode: pattern.type === 'TRAMVAY' ? 'TRAMVAY' : 'BUS',
        durationSec: rideSec,
        distanceM: distM,
        startTime: formatSecondsToHHMM(boardDepSec),
        endTime: formatSecondsToHHMM(alightSec),
        from: {
          name: boardStop.name,
          lat: boardStop.lat,
          lng: boardStop.lng,
          stopCode: cleanPublicStopCode(boardStop.code),
          stopType: boardStop.type,
        },
        to: {
          name: alightStop.name,
          lat: alightStop.lat,
          lng: alightStop.lng,
          stopCode: cleanPublicStopCode(alightStop.code),
          stopType: alightStop.type,
        },
        lineCode: pattern.lineCode,
        lineName: pattern.lineName,
        direction: pattern.direction,
        headsign: pattern.stops[pattern.stops.length - 1]?.name ?? pattern.directionLabel,
        isLive,
        waitSec: waitSec < 43200 ? waitSec : 0,
        vehiclePlate,
        nextDepartureAfter: nextDepAfterSec ? formatSecondsToHHMM(nextDepAfterSec) : null,
        transferSlackSec,
        transferRisk,
        backupDepartureAfter: nextDepAfterSec ? formatSecondsToHHMM(nextDepAfterSec) : null,
        transferInfo,
        intermediateStops,
        geometry: sliced,
        geometrySource: fullShape.length > 2 ? 'official_line' : 'straight_estimate',
      });
    }
  }

  // Final walk from alighting stop to exact destination
  if (hasDestWalk && destWalkRes && finalStop) {
    const wStart = curSec;
    const wEnd = curSec + destWalkSec;
    curSec = wEnd;
    legs.push({
      mode: 'WALK',
      durationSec: destWalkSec,
      distanceM: destWalkM,
      startTime: formatSecondsToHHMM(wStart),
      endTime: formatSecondsToHHMM(wEnd),
      from: {
        name: finalStop.name,
        lat: finalStop.lat,
        lng: finalStop.lng,
        stopCode: cleanPublicStopCode(finalStop.code),
        stopType: finalStop.type,
      },
      to: { name: params.to.name, lat: params.to.lat, lng: params.to.lng },
      geometry: destWalkRes.geometry,
      geometrySource: destWalkRes.source,
      walkSteps: destWalkRes.steps,
    });
  }

  // Single-source-of-truth exact door-to-door totals!
  const exactStartSec = leaveHomeSec;
  const exactEndSec = Math.max(exactStartSec + 60, curSec);
  const doorToDoorSec = exactEndSec - exactStartSec;

  const walkDistanceM = legs.filter((l) => l.mode === 'WALK').reduce((a, b) => a + b.distanceM, 0);
  const walkDurationSec = legs.filter((l) => l.mode === 'WALK').reduce((a, b) => a + b.durationSec, 0);
  const transitLegs = legs.filter((l) => l.mode !== 'WALK');
  const startTime = formatSecondsToHHMM(exactStartSec);
  const endTime = formatSecondsToHHMM(exactEndSec);

  const touchesCampusHub =
    isInsideErciyesCampus(params.to.lat, params.to.lng) &&
    transitLegs.some(
      (l) =>
        l.to.stopCode === '926' ||
        l.to.stopCode === '916' ||
        /TIP FAKÜLTESİ|HASTANELER|ERCİYES ÜNİVERSİTESİ/i.test(l.to.name),
    );

  const leaveInMinutes =
    params.timeMode === 'now' && params.nowSec !== undefined
      ? Math.max(0, Math.floor(exactStartSec / 60) - Math.floor(params.nowSec / 60))
      : undefined;

  const displayedStartMin = Math.floor(exactStartSec / 60);
  const displayedEndMin = Math.floor(exactEndSec / 60);
  const displayedDoorToDoorMin = Math.max(1, displayedEndMin - displayedStartMin);

  const earlyByMin =
    params.timeMode === 'arriveBy' && params.targetArriveSec !== undefined
      ? Math.floor(params.targetArriveSec / 60) - displayedEndMin
      : undefined;

  if (earlyByMin !== undefined && earlyByMin < 0 && !lastServiceWarning) {
    lastServiceWarning = `Bu saat için en erken sefer hedef saatten ${Math.abs(earlyByMin)} dk sonra varıyor`;
  }

  const timing: CommuteTimingBreakdown = {
    leaveHomeAt: startTime,
    leaveInMinutes,
    walkToStopMin: hasOriginWalk ? Math.max(1, Math.round(originWalkSec / 60)) : 0,
    walkToStopM: originWalkM,
    firstStopName,
    firstBoardAt: firstBoardSec !== undefined ? formatSecondsToHHMM(firstBoardSec) : undefined,
    firstStopWaitMin: Math.round(firstStopWaitSec / 60),
    inVehicleMin: Math.max(1, Math.round(inVehicleSec / 60)),
    transferWaitMin: Math.round(transferWaitSec / 60),
    walkToDestMin: hasDestWalk ? Math.max(1, Math.round(destWalkSec / 60)) : 0,
    walkToDestM: destWalkM,
    arriveAt: endTime,
    doorToDoorMin: displayedDoorToDoorMin,
    targetArriveBy:
      params.timeMode === 'arriveBy' && params.targetArriveSec !== undefined
        ? formatSecondsToHHMM(params.targetArriveSec)
        : undefined,
    earlyByMin,
  };

  const itinerary: RouteItinerary = {
    id: `itin-${idx}-${cand.signature}`,
    tag,
    startTime,
    endTime,
    durationSec: displayedDoorToDoorMin * 60,
    walkDistanceM: Math.round(walkDistanceM),
    walkDurationSec: Math.round(walkDurationSec),
    transferCount: Math.max(0, transitLegs.length - 1),
    hasLiveData,
    lastServiceWarning,
    campusRingHint: touchesCampusHub ? CAMPUS_RING_HINT : undefined,
    leaveInMin: leaveInMinutes,
    timing,
    fare: calculateRouteFare(legs, params.fareProfile),
    legs,
  };

  return { itinerary, exactStartSec, exactEndSec };
}

async function diagnoseConflict(
  graph: TransitGraphSnapshot,
  req: RoutePlanRequest,
  startSec: number,
  dayType: DayType,
  walkPace: WalkPace,
): Promise<ConstraintConflictResult> {
  const labels: string[] = [];
  const relaxProbes: Array<{
    label: string;
    relaxKey: 'walk' | 'transfers' | 'preference';
    relaxedReq: Partial<RoutePlanRequest>;
    succeedsWhenRelaxed: boolean;
  }> = [];

  const pref = req.preference ?? 'fastest';
  const curWalk = req.maxWalkMeters ?? PREF_CONFIGS[pref].maxOriginWalkM;
  const curTransfers = req.maxTransfers ?? PREF_CONFIGS[pref].maxTransfers;

  const probe = (walkM: number, transfers: number, p: RoutePreference) =>
    runCoreRaptor(graph, {
      fromLat: req.from.lat,
      fromLng: req.from.lng,
      toLat: req.to.lat,
      toLng: req.to.lng,
      startSec,
      dayType,
      preference: p,
      walkPace,
      maxWalkMeters: walkM,
      maxTransfers: transfers,
    }).length > 0;

  if (curWalk < 1400) {
    labels.push(`Yürüyüş sınırı (≤${curWalk} m)`);
    relaxProbes.push({
      label: `Yürüyüş sınırını 1200 m'ye çıkar`,
      relaxKey: 'walk',
      relaxedReq: { maxWalkMeters: 1200 },
      succeedsWhenRelaxed: probe(1400, curTransfers, pref),
    });
  }
  if (curTransfers < 2) {
    labels.push(`Aktarma sınırı (≤${curTransfers})`);
    relaxProbes.push({
      label: '2 aktarmaya kadar izin ver',
      relaxKey: 'transfers',
      relaxedReq: { maxTransfers: 2 },
      succeedsWhenRelaxed: probe(curWalk, 2, pref),
    });
  }
  if (pref !== 'fastest') {
    labels.push(`Özel mod (${pref})`);
    relaxProbes.push({
      label: 'Standart En Hızlı moda geç',
      relaxKey: 'preference',
      relaxedReq: { preference: 'fastest', maxWalkMeters: 1200, maxTransfers: 2 },
      succeedsWhenRelaxed: probe(1200, 2, 'fastest'),
    });
  }

  // Build failed constraint subset combinations for MUS solver
  const failedSubsets: number[][] = [];
  if (labels.length > 0) {
    failedSubsets.push(labels.map((_, i) => i));
    for (let i = 0; i < relaxProbes.length; i++) {
      if (!relaxProbes[i].succeedsWhenRelaxed) {
        failedSubsets.push(labels.map((_, j) => j).filter((j) => j !== i));
      }
    }
  }

  const mus = await runMusAnalysis(labels, failedSubsets);
  const suggestions = relaxProbes
    .filter((p) => p.succeedsWhenRelaxed)
    .map((p) => ({ label: p.label, relaxedParams: p.relaxedReq }));

  if (suggestions.length === 0 && probe(1600, 2, 'fastest')) {
    suggestions.push({
      label: 'Yürüyüş (1600 m) ve 2 aktarma sınırını genişlet',
      relaxedParams: { maxWalkMeters: 1600, maxTransfers: 2, preference: 'fastest' },
    });
  }

  const explanation =
    mus.musLabels.length > 0
      ? `Seçili kısıtlar birlikte sağlanamıyor: ${mus.musLabels.join(' + ')}.`
      : 'Bu iki nokta arasında senkronize durak ağı içinde doğrudan toplu taşıma bağlantısı bulunamadı.';

  return {
    hasConflict: true,
    engine: mus.engine,
    conflictingLabels: mus.musLabels,
    explanation,
    suggestions,
  };
}

export async function planKayseriRoute(
  db: TransitDatabase,
  req: RoutePlanRequest,
  sync?: SyncService,
): Promise<RoutePlanResponse> {
  const nowInfo = getKayseriNow();
  const dayType: DayType = req.dayType ?? nowInfo.dayType;
  const preference: RoutePreference = req.preference ?? 'fastest';
  const walkPace: WalkPace = req.walkPace ?? 'normal';
  const fareProfile: FareProfile = req.fareProfile ?? 'tam';
  const timeMode = req.timeMode ?? 'now';

  const parsedTimeMin = timeMode !== 'now' && req.timeHHMM ? parseHHMM(req.timeHHMM) : null;
  const targetArriveSec = timeMode === 'arriveBy' && parsedTimeMin !== null ? parsedTimeMin * 60 : undefined;
  const nowSec = nowInfo.minutesOfDay * 60;
  const startMin =
    timeMode === 'departAt' && parsedTimeMin !== null
      ? parsedTimeMin
      : timeMode === 'arriveBy' && parsedTimeMin !== null
        ? Math.max(0, parsedTimeMin - 60)
        : nowInfo.minutesOfDay;
  const startSec = startMin * 60;

  // ON-DEMAND DIRECT BUS DISCOVERY: ensure EVERY real bus line serving stops near origin & destination is synced!
  if (sync) {
    const nearFrom = db.getStopsNearby(req.from.lat, req.from.lng, 520, 4).filter((s) => s.type === 'BUS');
    const nearTo = db.getStopsNearby(req.to.lat, req.to.lng, 560, 4).filter((s) => s.type === 'BUS');
    const probeStops = [...nearFrom, ...nearTo];
    const discovered = new Map<string, string>();
    await Promise.allSettled(
      probeStops.map(async (st) => {
        const lines = await fetchStopLines(st.code, 'BUS');
        for (const l of lines) {
          if (l.type === 'BUS' && l.code && !discovered.has(l.code)) {
            discovered.set(l.code, l.name);
          }
        }
      }),
    );
    const missing: Array<[string, string]> = [];
    const existingCodes = new Set(db.getAllLines().map((l) => l.code));
    for (const [code, name] of discovered) {
      if (!existingCodes.has(code)) missing.push([code, name]);
    }
    if (missing.length > 0) {
      await Promise.allSettled(missing.slice(0, 12).map(([code, name]) => sync.ensureLineSynced(code, name)));
    }
  }

  const graph = db.getGraphSnapshot();
  const counts = db.getCounts();

  const liveOverrides = new Map<string, ApproachingVehicle[]>();
  if (timeMode === 'now') {
    const nearbyAll = db.getStopsNearby(req.from.lat, req.from.lng, 760, 14);
    const tramNear = nearbyAll.filter((s) => s.type === 'TRAMVAY').slice(0, 3);
    const busNear = nearbyAll.filter((s) => s.type === 'BUS').slice(0, 6);
    const liveSeedStops = [...tramNear, ...busNear];
    await Promise.allSettled(
      liveSeedStops.map(async (st) => {
        const arrivals = await fetchApproachingVehicles(st.code, st.type);
        if (arrivals.length > 0) {
          liveOverrides.set(makeStopKey(st.type, st.code), arrivals);
        }
      }),
    );
  }

  let rawCandidates: RawCandidate[] = [];

  if (timeMode === 'arriveBy' && targetArriveSec !== undefined) {
    // EXACT ARRIVE-BY BACKWARD SWEEP: probe 14 departure offsets (10..138 min before target)
    // to find the LATEST departure for every viable route that guarantees arriving ON TIME!
    const destCampus = isInsideErciyesCampus(req.to.lat, req.to.lng);
    const offsetsMin = [10, 18, 26, 34, 42, 50, 58, 66, 75, 85, 96, 108, 122, 138];
    const bestOnTimeBySig = new Map<string, RawCandidate>();
    const bestFallbackBySig = new Map<string, RawCandidate>();

    const recordCandidate = (c: RawCandidate) => {
      // Allow +90s pre-OSRM tolerance; post-OSRM check enforces exact <= targetArriveSec
      if (c.arrivalSec <= targetArriveSec + 90) {
        const prev = bestOnTimeBySig.get(c.signature);
        // Prefer LATEST departure (highest probeStartSec / arrivalSec <= target) to maximize sleep!
        if (
          !prev ||
          c.arrivalSec > prev.arrivalSec + 60 ||
          (Math.abs(c.arrivalSec - prev.arrivalSec) <= 60 && c.score < prev.score)
        ) {
          bestOnTimeBySig.set(c.signature, c);
        }
      } else {
        const prev = bestFallbackBySig.get(c.signature);
        if (!prev || c.arrivalSec < prev.arrivalSec) {
          bestFallbackBySig.set(c.signature, c);
        }
      }
    };

    for (const offMin of offsetsMin) {
      const probeSec = targetArriveSec - offMin * 60;
      if (probeSec < 0) continue;
      const runMain = runCoreRaptor(graph, {
        fromLat: req.from.lat,
        fromLng: req.from.lng,
        toLat: req.to.lat,
        toLng: req.to.lng,
        startSec: probeSec,
        dayType,
        preference,
        walkPace,
        maxWalkMeters: req.maxWalkMeters,
        maxTransfers: req.maxTransfers,
      });
      for (const c of runMain) recordCandidate(c);

      if (!req.maxWalkMeters && !req.maxTransfers) {
        const runDirect = runCoreRaptor(graph, {
          fromLat: req.from.lat,
          fromLng: req.from.lng,
          toLat: req.to.lat,
          toLng: req.to.lng,
          startSec: probeSec,
          dayType,
          preference: 'fewest_transfers',
          walkPace,
          maxWalkMeters: destCampus ? 920 : 720,
          maxTransfers: 0,
        });
        for (const c of runDirect) recordCandidate(c);
      }
    }

    // If strict walk radius found nothing on time, gently widen walk radius once
    if (bestOnTimeBySig.size === 0 && !req.maxWalkMeters) {
      for (const offMin of [25, 45, 65, 90, 115]) {
        const probeSec = targetArriveSec - offMin * 60;
        if (probeSec < 0) continue;
        const wider = runCoreRaptor(graph, {
          fromLat: req.from.lat,
          fromLng: req.from.lng,
          toLat: req.to.lat,
          toLng: req.to.lng,
          startSec: probeSec,
          dayType,
          preference,
          walkPace,
          maxWalkMeters: 950,
          maxTransfers: req.maxTransfers,
        });
        for (const c of wider) recordCandidate(c);
      }
    }

    const onTimePool = Array.from(bestOnTimeBySig.values()).sort((a, b) => {
      const aEarly = Math.max(0, targetArriveSec - a.arrivalSec);
      const bEarly = Math.max(0, targetArriveSec - b.arrivalSec);
      const aRank = a.totalDurationSec + aEarly * 0.65 + (a.transferCount === 0 ? -360 : a.transferCount * 420);
      const bRank = b.totalDurationSec + bEarly * 0.65 + (b.transferCount === 0 ? -360 : b.transferCount * 420);
      return aRank - bRank;
    });
    const fallbackPool = Array.from(bestFallbackBySig.values())
      .filter((c) => !bestOnTimeBySig.has(c.signature))
      .sort((a, b) => a.arrivalSec - b.arrivalSec);

    rawCandidates = onTimePool.length > 0 ? onTimePool : fallbackPool;
  } else {
    rawCandidates = runCoreRaptor(graph, {
      fromLat: req.from.lat,
      fromLng: req.from.lng,
      toLat: req.to.lat,
      toLng: req.to.lng,
      startSec,
      dayType,
      preference,
      walkPace,
      maxWalkMeters: req.maxWalkMeters,
      maxTransfers: req.maxTransfers,
      liveOverrides,
      nowSec,
    });

    // Gently widen to 950m ONLY if tight human-friendly walk radius (<580m) returned < 2 options
    if (rawCandidates.length < 2 && !req.maxWalkMeters) {
      const wider = runCoreRaptor(graph, {
        fromLat: req.from.lat,
        fromLng: req.from.lng,
        toLat: req.to.lat,
        toLng: req.to.lng,
        startSec,
        dayType,
        preference,
        walkPace,
        maxWalkMeters: 950,
        maxTransfers: req.maxTransfers,
        liveOverrides,
        nowSec,
      });
      const seen = new Set(rawCandidates.map((c) => c.signature));
      for (const wc of wider) {
        if (!seen.has(wc.signature)) {
          rawCandidates.push(wc);
          seen.add(wc.signature);
        }
      }
    }

    // Always check direct 0-transfer & rail-preferred alternatives so direct campus/hospital buses (e.g. 286, 642, 285, 680) ALWAYS surface!
    if (!req.maxWalkMeters && !req.maxTransfers) {
      const destCampus = isInsideErciyesCampus(req.to.lat, req.to.lng);
      const extras = [
        ...runCoreRaptor(graph, {
          fromLat: req.from.lat,
          fromLng: req.from.lng,
          toLat: req.to.lat,
          toLng: req.to.lng,
          startSec,
          dayType,
          preference: 'fewest_transfers',
          walkPace,
          maxWalkMeters: destCampus ? 920 : 720,
          maxTransfers: 0,
          liveOverrides,
          nowSec,
        }),
        ...runCoreRaptor(graph, {
          fromLat: req.from.lat,
          fromLng: req.from.lng,
          toLat: req.to.lat,
          toLng: req.to.lng,
          startSec,
          dayType,
          preference: 'rail_preferred',
          walkPace,
          liveOverrides,
          nowSec,
        }),
      ];
      const seen = new Set(rawCandidates.map((c) => c.signature));
      for (const ex of extras.slice(0, 6)) {
        if (!seen.has(ex.signature)) {
          rawCandidates.push(ex);
          seen.add(ex.signature);
        }
      }
    }
  }

  // Reserve top slots across ALL Pareto categories: direct 0-transfer + fastest multimodal + tram+bus hybrid!
  const directFirst = rawCandidates.filter((c) => c.transferCount === 0).slice(0, 3);
  const railHybrid = rawCandidates.filter(
    (c) =>
      c.transferCount >= 1 &&
      /(^|>)T[1-4]:/.test(c.signature) &&
      c.signature.split('>').some((p) => !/^T[1-4]:/.test(p)),
  ).slice(0, 2);
  const pickedSet = new Set([...directFirst, ...railHybrid].map((c) => c.signature));
  const chosen = [
    ...directFirst,
    ...railHybrid,
    ...rawCandidates.filter((c) => !pickedSet.has(c.signature)).slice(0, 4),
  ].slice(0, 7);
  const fromName = req.from.name?.trim() || 'Başlangıç';
  const toName = req.to.name?.trim() || 'Hedef';

  const itineraries: RouteItinerary[] = [];

  const directCrowM = haversineMeters(req.from.lat, req.from.lng, req.to.lat, req.to.lng);
  if (directCrowM <= 1150) {
    const walkRoute = await fetchWalkingRoute(
      { lat: req.from.lat, lng: req.from.lng },
      { lat: req.to.lat, lng: req.to.lng },
    );
    const wSec = estimateWalkSeconds(walkRoute.distanceM, walkPace);
    if (walkRoute.distanceM <= 1500) {
      const walkStartSec =
        timeMode === 'arriveBy' && targetArriveSec !== undefined
          ? Math.max(0, targetArriveSec - wSec - 60)
          : startSec;
      const walkEndSec = walkStartSec + wSec;
      const walkLeg: RouteLeg = {
        mode: 'WALK',
        durationSec: wSec,
        distanceM: Math.round(walkRoute.distanceM),
        startTime: formatSecondsToHHMM(walkStartSec),
        endTime: formatSecondsToHHMM(walkEndSec),
        from: { name: fromName, lat: req.from.lat, lng: req.from.lng },
        to: { name: toName, lat: req.to.lat, lng: req.to.lng },
        geometry: walkRoute.geometry,
        geometrySource: walkRoute.source,
        walkSteps: walkRoute.steps,
      };
      itineraries.push({
        id: 'itin-walk-direct',
        tag: 'Yürüyerek',
        startTime: walkLeg.startTime,
        endTime: walkLeg.endTime,
        durationSec: wSec,
        walkDistanceM: Math.round(walkRoute.distanceM),
        walkDurationSec: wSec,
        transferCount: 0,
        hasLiveData: false,
        timing: {
          leaveHomeAt: walkLeg.startTime,
          leaveInMinutes: timeMode === 'now' ? 0 : undefined,
          walkToStopMin: 0,
          walkToStopM: 0,
          firstStopWaitMin: 0,
          inVehicleMin: 0,
          transferWaitMin: 0,
          walkToDestMin: Math.max(1, Math.round(wSec / 60)),
          walkToDestM: Math.round(walkRoute.distanceM),
          arriveAt: walkLeg.endTime,
          doorToDoorMin: Math.max(1, Math.round(wSec / 60)),
          targetArriveBy: targetArriveSec !== undefined ? formatSecondsToHHMM(targetArriveSec) : undefined,
          earlyByMin: targetArriveSec !== undefined ? Math.round((targetArriveSec - walkEndSec) / 60) : undefined,
        },
        fare: calculateRouteFare([walkLeg], fareProfile),
        legs: [walkLeg],
      });
    }
  }

  const builtMaterialized = await Promise.all(
    chosen.map(async (cand, idx) => {
      let mat = await materializeCandidate(
        db,
        graph,
        cand,
        {
          from: { lat: req.from.lat, lng: req.from.lng, name: fromName },
          to: { lat: req.to.lat, lng: req.to.lng, name: toName },
          startSec: cand.probeStartSec,
          timeMode,
          targetArriveSec,
          nowSec,
          liveOverrides: timeMode === 'now' ? liveOverrides : undefined,
          dayType,
          walkPace,
          fareProfile,
        },
        idx,
        'Alternatif',
      );

      // POST-OSRM ARRIVE-BY GUARANTEE: if true OSRM walk nudged arrival past targetArriveSec, step back 15-35 min!
      if (timeMode === 'arriveBy' && targetArriveSec !== undefined && mat.exactEndSec > targetArriveSec) {
        const destCampus = isInsideErciyesCampus(req.to.lat, req.to.lng);
        for (const stepBackMin of [15, 30, 48]) {
          const retryStartSec = cand.probeStartSec - stepBackMin * 60;
          if (retryStartSec < 0) break;
          const retryPool = runCoreRaptor(graph, {
            fromLat: req.from.lat,
            fromLng: req.from.lng,
            toLat: req.to.lat,
            toLng: req.to.lng,
            startSec: retryStartSec,
            dayType,
            preference: cand.transferCount === 0 ? 'fewest_transfers' : preference,
            walkPace,
            maxWalkMeters: req.maxWalkMeters ?? (destCampus ? 920 : undefined),
            maxTransfers: cand.transferCount === 0 ? 0 : req.maxTransfers,
          });
          const sameSig = retryPool.find((r) => r.signature === cand.signature) ?? retryPool[0];
          if (!sameSig) continue;
          const retryMat = await materializeCandidate(
            db,
            graph,
            sameSig,
            {
              from: { lat: req.from.lat, lng: req.from.lng, name: fromName },
              to: { lat: req.to.lat, lng: req.to.lng, name: toName },
              startSec: sameSig.probeStartSec,
              timeMode,
              targetArriveSec,
              nowSec,
              dayType,
              walkPace,
              fareProfile,
            },
            idx,
            'Alternatif',
          );
          if (retryMat.exactEndSec <= targetArriveSec) {
            mat = retryMat;
            break;
          }
          if (retryMat.exactEndSec < mat.exactEndSec) {
            mat = retryMat;
          }
        }
      }
      return mat;
    }),
  );

  // Re-rank materialized itineraries by TRUE OSRM street walk distance + directness + arriveBy exactness
  const destInCampus = isInsideErciyesCampus(req.to.lat, req.to.lng);
  const walkWeight =
    preference === 'least_walking' || preference === 'winter_safe' || preference === 'accessible'
      ? 4.2
      : 2.15;
  const transferWeight = preference === 'fewest_transfers' ? 1200 : 540;

  const rankedBuilt = builtMaterialized
    .map((mat) => {
      const it = mat.itinerary;
      const maxSingleWalk = Math.max(0, ...it.legs.filter((l) => l.mode === 'WALK').map((l) => l.distanceM));
      const walkThreshold = destInCampus && it.transferCount === 0 ? 1050 : 840;
      const barrierPenalty = maxSingleWalk > walkThreshold ? (maxSingleWalk - walkThreshold) * 3.8 : 0;
      const directBonus = it.transferCount === 0 ? -320 : 0;
      let deadlinePenalty = 0;
      if (timeMode === 'arriveBy' && targetArriveSec !== undefined) {
        if (mat.exactEndSec > targetArriveSec) {
          // Strongly penalize arriving late so on-time options ALWAYS win!
          deadlinePenalty = 20_000 + (mat.exactEndSec - targetArriveSec) * 4;
        } else {
          // Mildly prefer arriving 3..15 min before target rather than 45 min too early (maximizes sleep!)
          const earlySec = targetArriveSec - mat.exactEndSec;
          deadlinePenalty = Math.max(0, earlySec - 600) * 0.55;
        }
      }
      const trueScore =
        it.durationSec +
        it.walkDurationSec * (walkWeight - 1) +
        it.transferCount * transferWeight +
        barrierPenalty +
        directBonus +
        deadlinePenalty;
      return { it, trueScore, maxSingleWalk };
    })
    .sort((a, b) => a.trueScore - b.trueScore);

  const sane = rankedBuilt.filter((r) => r.maxSingleWalk <= (destInCampus ? 1200 : 1000));
  const winners = (sane.length > 0 ? sane : rankedBuilt).slice(0, 5).map((r, idx) => {
    const it = r.it;
    const transitLegs = it.legs.filter((l) => l.mode !== 'WALK');
    const hasTram = transitLegs.some((l) => l.mode === 'TRAMVAY');
    const hasCampusRing = transitLegs.some((l) => ['552', '554', '555', '556'].includes(l.lineCode ?? ''));
    const tag =
      idx === 0
        ? it.transferCount === 0
          ? hasTram
            ? 'Direkt Tramvay'
            : 'Direkt Otobüs'
          : hasCampusRing
            ? 'Fakülte İçi'
            : preference === 'winter_safe'
              ? 'Kış Önerisi'
              : 'En Hızlı'
        : it.transferCount === 0
          ? hasTram
            ? 'Direkt Tramvay'
            : 'Direkt · Aktarmasız'
          : hasCampusRing
            ? 'Fakülte İçi Ring'
            : hasTram
              ? 'Tramvaylı'
              : 'Alternatif';
    return { ...it, tag };
  });

  itineraries.push(...winners);

  let conflict: ConstraintConflictResult | undefined;
  if (itineraries.length === 0) {
    conflict = await diagnoseConflict(graph, req, startSec, dayType, walkPace);
  }

  return {
    itineraries,
    conflict,
    dayType,
    queriedAt: nowInfo.iso,
    syncReady: {
      trams: counts.tramLinesCount >= 4,
      busLinesCount: counts.busLinesCount,
      stopsCount: counts.stopsCount,
    },
  };
}

/**
 * Computes a 3-hour (12 x 15-min slot) departure optimization chart in-memory via RAPTOR
 * so commuters can see the shortest trip window at a glance ("Ne Zaman Çıkayım?").
 */
export function computeDepartureWindow(
  db: TransitDatabase,
  req: RoutePlanRequest,
): DepartureWindowResponse {
  const nowInfo = getKayseriNow();
  const dayType: DayType = req.dayType ?? nowInfo.dayType;
  const preference: RoutePreference = req.preference ?? 'fastest';
  const walkPace: WalkPace = req.walkPace ?? 'normal';
  const graph = db.getGraphSnapshot();

  let baseMin = nowInfo.minutesOfDay;
  if (req.timeMode === 'departAt' && req.timeHHMM) {
    const parsed = parseHHMM(req.timeHHMM);
    if (parsed !== null) baseMin = parsed;
  } else if (req.timeMode === 'arriveBy' && req.timeHHMM) {
    const parsed = parseHHMM(req.timeHHMM);
    if (parsed !== null) baseMin = Math.max(0, parsed - 120);
  }

  const rawSlots: Array<{
    departHHMM: string;
    arriveHHMM: string;
    durationMin: number;
    transferCount: number;
    primaryLines: string[];
  }> = [];

  for (let i = 0; i < 12; i++) {
    const slotMin = (baseMin + i * 15) % 1440;
    const slotSec = slotMin * 60;
    const cands = runCoreRaptor(graph, {
      fromLat: req.from.lat,
      fromLng: req.from.lng,
      toLat: req.to.lat,
      toLng: req.to.lng,
      startSec: slotSec,
      dayType,
      preference,
      walkPace,
      maxWalkMeters: req.maxWalkMeters,
      maxTransfers: req.maxTransfers,
    });

    if (cands.length > 0) {
      const best = cands[0];
      const durMin = Math.max(1, Math.round(best.totalDurationSec / 60));
      const lines = best.signature
        .split('>')
        .map((p) => p.split(':')[0])
        .filter(Boolean);
      rawSlots.push({
        departHHMM: formatSecondsToHHMM(slotSec),
        arriveHHMM: formatSecondsToHHMM(best.arrivalSec),
        durationMin: durMin,
        transferCount: best.transferCount,
        primaryLines: lines,
      });
    } else {
      rawSlots.push({
        departHHMM: formatSecondsToHHMM(slotSec),
        arriveHHMM: '--:--',
        durationMin: 0,
        transferCount: 0,
        primaryLines: [],
      });
    }
  }

  let bestSlotIndex = 0;
  let bestDur = Infinity;
  rawSlots.forEach((s, idx) => {
    if (s.durationMin > 0 && s.durationMin < bestDur) {
      bestDur = s.durationMin;
      bestSlotIndex = idx;
    }
  });

  const slots: DepartureWindowSlot[] = rawSlots.map((s, idx) => ({
    ...s,
    isOptimal: idx === bestSlotIndex && s.durationMin > 0,
  }));

  return { slots, bestSlotIndex, dayType };
}
