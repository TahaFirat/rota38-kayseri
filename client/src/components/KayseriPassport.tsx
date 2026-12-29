import { useState } from 'react';
import { motion } from 'framer-motion';
import { Award, Leaf, MapPin, RotateCcw } from 'lucide-react';
import type { RouteItinerary } from '@shared/types';
import { SWISS_EASE } from './MotionPrimitives';

export interface PassportTripRecord {
  id: string;
  dateIso: string;
  from: string;
  to: string;
  lines: string[];
  distanceKm: number;
  stopsCount: number;
  co2SavedG: number;
}

export interface KayseriPassportState {
  trips: PassportTripRecord[];
  unlockedStamps: string[];
}

const STORAGE_KEY = 'rota38_passport_v1';

export const KAYSERI_STAMPS = [
  { id: 'meydan', title: 'CUMHURİYET MEYDANI', code: 'KY-01', color: '#D92027', match: /meydan|kale|saat|hunat|kurşunlu|sahabiye/i },
  { id: 'carsi', title: 'KAPALI ÇARŞI & CAMİ KEBİR', code: 'ÇRŞ-38', color: '#D97706', match: /kapalı çarşı|bedesten|cami kebir|ulu camii/i },
  { id: 'eru', title: 'ERCİYES ÜNİVERSİTESİ', code: 'ERÜ-38', color: '#1D63DC', match: /erciyes|fakülte|tıp|mühendislik|rektörlük|286|555|552/i },
  { id: 'talas', title: 'TARİHİ TALAS & KONAKLAR', code: 'TLS-02', color: '#16A34A', match: /talas|yaman dede|anayurt|mevlana|bahçelievler/i },
  { id: 'erciyes-dag', title: 'ERCİYES ZİRVE 3917M', code: 'ERC-3917', color: '#FFB300', match: /kayak|tekir|hacılar kapı|dağ|^4$|^5$|830/i },
  { id: 'sinan', title: 'MİMAR SİNAN & AĞIRNAS', code: 'SNN-1489', color: '#8B5CF6', match: /ağırnas|mimar sinan|kurşunlu|^65$|^655$|^720$/i },
  { id: 'kultepe', title: 'KÜLTEPE 4000 YIL', code: 'KLT-2000', color: '#EA580C', match: /kültepe|kaniş|karum|^226$|^729$|^730$/i },
  { id: 'kayseray', title: 'KAYSERAY T1–T4', code: 'RAY-38', color: '#0EA5E9', match: /^T[1-4]$/i },
  { id: 'hastane', title: 'ŞEHİR HASTANESİ', code: 'SH-38', color: '#14B8A6', match: /şehir hast|otogar|kumsmall|bekir yıldız/i },
];

export function loadPassport(): KayseriPassportState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { trips: [], unlockedStamps: [] };
    const parsed = JSON.parse(raw) as Partial<KayseriPassportState>;
    return {
      trips: Array.isArray(parsed.trips) ? parsed.trips : [],
      unlockedStamps: Array.isArray(parsed.unlockedStamps) ? parsed.unlockedStamps : [],
    };
  } catch {
    return { trips: [], unlockedStamps: [] };
  }
}

export function logTripToPassport(itinerary: RouteItinerary): {
  state: KayseriPassportState;
  newlyUnlocked: string[];
} {
  const prev = loadPassport();
  const transitLegs = itinerary.legs.filter((l) => l.mode !== 'WALK');
  const lines = transitLegs.map((l) => l.lineCode ?? '').filter(Boolean);
  const totalMeters = transitLegs.reduce((acc, l) => acc + l.distanceM, 0);
  const distKm = Math.max(0.4, Math.round((totalMeters / 1000) * 10) / 10);
  const stopsCount = transitLegs.reduce(
    (acc, l) => acc + Math.max(1, (l.intermediateStops?.length ?? 2) - 1),
    0,
  );
  // Conservative EU/EEA average car vs urban public transit CO2 delta (~120g/km)
  const co2SavedG = Math.round(distKm * 120);

  const fromName = itinerary.legs[0]?.from.name ?? 'Kayseri';
  const toName = itinerary.legs[itinerary.legs.length - 1]?.to.name ?? 'Hedef';
  const corpus = [fromName, toName, ...lines].join(' ');

  const newlyUnlocked: string[] = [];
  const nextStamps = new Set(prev.unlockedStamps);
  for (const st of KAYSERI_STAMPS) {
    if (!nextStamps.has(st.id) && (st.match.test(corpus) || lines.some((c) => st.match.test(c)))) {
      nextStamps.add(st.id);
      newlyUnlocked.push(st.title);
    }
  }

  const record: PassportTripRecord = {
    id: `${Date.now()}`,
    dateIso: new Date().toISOString(),
    from: fromName,
    to: toName,
    lines,
    distanceKm: distKm,
    stopsCount,
    co2SavedG,
  };

  const state: KayseriPassportState = {
    trips: [record, ...prev.trips].slice(0, 40),
    unlockedStamps: Array.from(nextStamps),
  };

  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // ignore storage errors
  }

  return { state, newlyUnlocked };
}

/**
 * Peron-inspired analog Kayseri Yolculuk Pasaportu:
 * Deep Anatolian Navy cover + Seljuk geometric guilloché + warm parchment boarding-pass strip
 * + authentic unlockable Kayseri ink stamps.
 */
export function KayseriPassport() {
  const [passport, setPassport] = useState<KayseriPassportState>(() => loadPassport());

  const totalKm = passport.trips.reduce((a, b) => a + b.distanceKm, 0);
  const totalStops = passport.trips.reduce((a, b) => a + b.stopsCount, 0);
  const totalCo2Kg = passport.trips.reduce((a, b) => a + b.co2SavedG, 0) / 1000;

  const resetPassport = () => {
    const empty = { trips: [], unlockedStamps: [] };
    setPassport(empty);
    try {
      localStorage.removeItem(STORAGE_KEY);
    } catch {
      // ignore
    }
  };

  return (
    <div className="space-y-3.5">
      {/* Deep Navy Guilloché Booklet Cover */}
      <motion.div
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.28, ease: SWISS_EASE }}
        className="relative rounded-3xl overflow-hidden shadow-xl border border-[#FFB300]/30 bg-[#182A5E] seljuk-guilloche text-white"
      >
        <div className="p-4 pb-3 space-y-2.5">
          <div className="flex items-center justify-between">
            <div>
              <div className="font-mono-num text-[9.5px] font-bold tracking-[0.22em] text-[#FFC933]/90 uppercase">
                TR · KAYSERİ · 38
              </div>
              <div className="text-base font-extrabold tracking-tight mt-0.5">
                Yolculuk Pasaportu
              </div>
            </div>
            <div className="w-10 h-10 rounded-2xl bg-[#FFB300]/18 border border-[#FFB300]/45 flex items-center justify-center text-[#FFC933]">
              <Award className="w-5 h-5" />
            </div>
          </div>

          {/* Warm Analog Parchment Boarding-Pass Strip */}
          <div className="rounded-2xl bg-[#EBE4D4] text-[#1E2433] p-3 shadow-inner space-y-2">
            <div className="grid grid-cols-3 gap-2 text-center divide-x divide-[#1E2433]/12">
              <div>
                <div className="font-mono-num text-lg font-extrabold leading-none">
                  {passport.trips.length}
                </div>
                <div className="text-[10px] font-bold opacity-70 mt-1">Yolculuk</div>
              </div>
              <div>
                <div className="font-mono-num text-lg font-extrabold leading-none">
                  {totalKm.toFixed(1)}
                </div>
                <div className="text-[10px] font-bold opacity-70 mt-1">Toplam km</div>
              </div>
              <div>
                <div className="font-mono-num text-lg font-extrabold leading-none text-[#16794B]">
                  {totalCo2Kg.toFixed(1)}
                </div>
                <div className="text-[10px] font-bold opacity-70 mt-1 inline-flex items-center gap-0.5">
                  <Leaf className="w-2.5 h-2.5 text-[#16794B]" /> kg CO₂
                </div>
              </div>
            </div>

            <div className="pt-1.5 border-t border-dashed border-[#1E2433]/22 flex items-center justify-between font-mono-num text-[9.5px] font-bold tracking-wider opacity-70">
              <span>P&lt;TURKAYSERI&lt;&lt;ROTA38&lt;&lt;&lt;&lt;</span>
              <span>{totalStops} DURAK</span>
            </div>
          </div>
        </div>
      </motion.div>

      {/* Kayseri Analog Ink Stamp Grid */}
      <div className="space-y-2">
        <div className="flex items-center justify-between px-0.5">
          <span className="text-xs font-extrabold text-[var(--ink-primary)]">
            Kayseri Mühürleri ({passport.unlockedStamps.length}/{KAYSERI_STAMPS.length})
          </span>
          {passport.trips.length > 0 && (
            <button
              type="button"
              onClick={resetPassport}
              className="inline-flex items-center gap-1 text-[10.5px] font-bold text-[var(--ink-muted)] hover:text-[var(--danger-red)]"
            >
              <RotateCcw className="w-3 h-3" /> Sıfırla
            </button>
          )}
        </div>

        <div className="grid grid-cols-2 gap-2">
          {KAYSERI_STAMPS.map((st, idx) => {
            const unlocked = passport.unlockedStamps.includes(st.id);
            const tilt = idx % 2 === 0 ? '-rotate-2' : 'rotate-2';
            return (
              <div
                key={st.id}
                className={`p-3 rounded-2xl border-2 border-dashed flex flex-col items-center justify-center text-center gap-1 transition-all ${tilt} ${
                  unlocked
                    ? 'bg-[var(--bg-card)] shadow-sm opacity-100'
                    : 'bg-[var(--bg-subtle)]/50 border-[var(--border-hairline)] opacity-45'
                }`}
                style={unlocked ? { borderColor: st.color } : undefined}
              >
                <span
                  className="font-mono-num text-[10px] font-extrabold px-2 py-0.5 rounded-full"
                  style={{
                    backgroundColor: unlocked ? `${st.color}22` : 'var(--bg-subtle)',
                    color: unlocked ? st.color : 'var(--ink-muted)',
                  }}
                >
                  {st.code}
                </span>
                <span className="text-[10.5px] font-extrabold tracking-tight text-[var(--ink-primary)] leading-tight">
                  {st.title}
                </span>
                <span className="text-[9.5px] font-bold text-[var(--ink-muted)]">
                  {unlocked ? 'MÜHÜRLENDİ ✓' : 'GO ile keşfet'}
                </span>
              </div>
            );
          })}
        </div>
      </div>

      {/* Recent Logged Trips */}
      {passport.trips.length > 0 ? (
        <div className="space-y-1.5">
          <div className="text-[11px] font-extrabold uppercase tracking-wider text-[var(--ink-muted)] px-0.5">
            Son Kayıtlı Yolculuklar
          </div>
          {passport.trips.slice(0, 5).map((tr) => (
            <div
              key={tr.id}
              className="p-2.5 rounded-xl tactile-card flex items-center justify-between gap-2 text-xs"
            >
              <div className="min-w-0">
                <div className="font-extrabold text-[var(--ink-primary)] truncate">
                  {tr.from} → {tr.to}
                </div>
                <div className="text-[10.5px] font-mono-num text-[var(--ink-muted)]">
                  {tr.lines.join(' · ')} · {tr.distanceKm} km · -{tr.co2SavedG}g CO₂
                </div>
              </div>
              <MapPin className="w-3.5 h-3.5 text-[#FFB300] shrink-0" />
            </div>
          ))}
        </div>
      ) : (
        <div className="p-3.5 rounded-2xl bg-[var(--bg-subtle)] text-center text-[11.5px] font-semibold text-[var(--ink-secondary)]">
          Bir rotada <strong>BAŞLA (GO)</strong> modunu tamamladığında yolculuğun buraya işlenir ve Kayseri mühürleri açılır.
        </div>
      )}
    </div>
  );
}
