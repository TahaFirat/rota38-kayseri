import type { FareBreakdown, FareProfile, RouteLeg } from '../../../shared/types.js';
import { OFFICIAL_FARES } from '../data/officialData.js';
import { parseHHMM } from '../utils/geo.js';

export function isEarlyTariffMinute(minutesOfDay: number): boolean {
  const m = ((minutesOfDay % 1440) + 1440) % 1440;
  return m >= 5 * 60 && m <= 6 * 60 + 45;
}

export function calculateRouteFare(
  legs: RouteLeg[],
  profile: FareProfile = 'tam',
): FareBreakdown {
  const transitLegs = legs.filter((l) => l.mode === 'BUS' || l.mode === 'TRAMVAY');
  const rates = OFFICIAL_FARES.singleRides;

  if (transitLegs.length === 0) {
    return {
      profile,
      isEarlyTariff: false,
      boardings: 0,
      transfers: 0,
      totalTry: 0,
      breakdownText: 'Sadece yürüyüş (Ücretsiz)',
      effectiveDate: OFFICIAL_FARES.effectiveDate,
      sourceNote: OFFICIAL_FARES.singleRideSourceNote,
    };
  }

  let total = 0;
  let boardings = 0;
  let transfers = 0;
  let firstBoardingMin: number | null = null;
  let prevLineCode: string | null = null;
  let usedEarly = false;

  for (const leg of transitLegs) {
    const startMin = parseHHMM(leg.startTime) ?? 8 * 60;
    const early = isEarlyTariffMinute(startMin);
    const baseFare =
      profile === 'ogrenci'
        ? early
          ? rates.earlyOgrenci
          : rates.ogrenci
        : profile === 'ogretmen'
          ? early
            ? rates.earlyOgretmen
            : rates.ogretmen
          : profile === 'temassiz'
            ? early
              ? rates.earlyTam
              : rates.temassiz
            : early
              ? rates.earlyTam
              : rates.tam;

    // 60-minute transfer window from first boarding, different line, Kart38 (non-credit-card)
    const elapsedFromFirst =
      firstBoardingMin !== null ? (startMin - firstBoardingMin + 1440) % 1440 : Infinity;
    const isTransferEligible =
      firstBoardingMin !== null &&
      profile !== 'temassiz' &&
      elapsedFromFirst <= rates.transferWindowMinutes &&
      Boolean(leg.lineCode) &&
      leg.lineCode !== prevLineCode &&
      transfers === 0;

    if (isTransferEligible) {
      const transferFee = profile === 'ogrenci' ? rates.transferOgrenci : rates.transferTam;
      total += transferFee;
      transfers++;
    } else {
      if (early) usedEarly = true;
      total += baseFare;
      boardings++;
      if (firstBoardingMin === null) {
        firstBoardingMin = startMin;
      }
    }
    prevLineCode = leg.lineCode ?? null;
  }

  const roundedTotal = Math.round(total * 100) / 100;
  const profileLabel =
    profile === 'ogrenci'
      ? 'Öğrenci'
      : profile === 'ogretmen'
        ? 'Öğretmen'
        : profile === 'temassiz'
          ? 'Temassız Kart'
          : 'Tam Kart38';

  const parts: string[] = [`${profileLabel}`];
  if (usedEarly) parts.push('Erken Ulaşım (05:00–06:45)');
  if (transfers > 0) parts.push(`${boardings} biniş + ${transfers} aktarma (60 dk)`);
  else if (boardings > 1) parts.push(`${boardings} biniş`);
  else parts.push('1 biniş');

  return {
    profile,
    isEarlyTariff: usedEarly,
    boardings,
    transfers,
    totalTry: roundedTotal,
    breakdownText: parts.join(' • '),
    effectiveDate: OFFICIAL_FARES.effectiveDate,
    sourceNote: OFFICIAL_FARES.singleRideSourceNote,
  };
}
