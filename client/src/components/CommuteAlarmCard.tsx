import { useState } from 'react';
import { motion } from 'framer-motion';
import { AlarmClock, Bus, CheckCircle2, DoorOpen, Flag, Footprints, Navigation } from 'lucide-react';
import type { RouteItinerary } from '@shared/types';
import { formatDistance } from '../lib/format';
import { SplitFlapText } from './SplitFlapText';
import { SWISS_EASE } from './MotionPrimitives';

interface CommuteAlarmCardProps {
  itinerary: RouteItinerary;
  onStartGoMode: (itinerary: RouteItinerary) => void;
}

const PREP_OPTIONS = [
  { min: 0, label: 'Hazırım' },
  { min: 15, label: '15 dk' },
  { min: 30, label: '30 dk' },
  { min: 45, label: '45 dk' },
  { min: 60, label: '1 saat' },
];

function subtractMinutesHHMM(hhmm: string, mins: number): string {
  const m = hhmm.match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return hhmm;
  const total = (Number(m[1]) * 60 + Number(m[2]) - mins + 1440) % 1440;
  const h = Math.floor(total / 60);
  const mm = total % 60;
  return `${String(h).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

/** Exact Turkish vowel & consonant harmony suffix for HH:MM (e.g. 07:56’da, 08:53’te, 09:00’da, 07:40’ta) */
function trAtTime(hhmm: string): string {
  const m = hhmm.match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return `${hhmm}’de`;
  const hour = Number(m[1]);
  const min = Number(m[2]);
  const n = min === 0 ? hour : min;
  const last = n % 10;
  if (n === 0) return `${hhmm}’da`;
  if (last === 0) {
    if (n === 40) return `${hhmm}’ta`;
    if (n === 10 || n === 30) return `${hhmm}’da`;
    return `${hhmm}’de`; // 20, 50
  }
  if (last === 3 || last === 4 || last === 5) return `${hhmm}’te`;
  if (last === 6 || last === 9) return `${hhmm}’da`;
  return `${hhmm}’de`; // 1, 2, 7, 8
}

/**
 * Plain-Turkish "Kaçta Kalkmalıyım / Evden Çıkmalıyım?" Commute Calculator Card.
 * Backed by single-source-of-truth OSRM walk + real schedule math from itinerary.timing.
 */
export function CommuteAlarmCard({ itinerary, onStartGoMode }: CommuteAlarmCardProps) {
  const [prepMin, setPrepMin] = useState<number>(itinerary.timing?.targetArriveBy ? 30 : 0);

  const t = itinerary.timing;
  const leaveAt = t?.leaveHomeAt ?? itinerary.startTime;
  const arriveAt = t?.arriveAt ?? itinerary.endTime;
  const wakeAt = prepMin > 0 ? subtractMinutesHHMM(leaveAt, prepMin) : null;
  const firstTransit = itinerary.legs.find((l) => l.mode !== 'WALK');
  const leaveInMin = t?.leaveInMinutes ?? itinerary.leaveInMin;

  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.24, ease: SWISS_EASE }}
      className="rounded-3xl p-4 tactile-card border-[#FFB300]/35 space-y-3.5"
      style={{
        background:
          'linear-gradient(150deg, rgba(255,179,0,0.13) 0%, var(--bg-card) 52%)',
      }}
    >
      {/* Top Headline: Leave-Home / Wake-Up Answer in 1 Glance */}
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <div className="inline-flex items-center gap-1.5 text-[11px] font-extrabold text-[var(--amber-ink)]">
            <AlarmClock className="w-3.5 h-3.5 shrink-0" />
            <span>
              {t?.targetArriveBy
                ? `${t.targetArriveBy} varışı için kesin zaman planın`
                : 'Kapıdan kapıya kesin saat planın'}
            </span>
          </div>

          <div className="text-[15px] font-extrabold text-[var(--ink-primary)] leading-snug">
            {wakeAt ? (
              <>
                <span className="font-mono-num text-[var(--amber-ink)]">{trAtTime(wakeAt)}</span> kalk ·{' '}
                <span className="font-mono-num">{trAtTime(leaveAt)}</span> evden çık
              </>
            ) : leaveInMin !== undefined && leaveInMin > 0 ? (
              <>
                <span className="font-mono-num text-[var(--amber-ink)]">{leaveInMin} dk</span> sonra evden çık (
                <span className="font-mono-num">{leaveAt}</span>)
              </>
            ) : (
              <>
                Saat <span className="font-mono-num text-[var(--amber-ink)]">{trAtTime(leaveAt)}</span> evden çık
              </>
            )}
          </div>

          {t?.earlyByMin !== undefined && (
            <div
              className={`inline-flex items-center gap-1 text-[11px] font-extrabold px-2.5 py-0.5 rounded-full ${
                t.earlyByMin >= 0
                  ? 'bg-[var(--live-green-soft)] text-[var(--live-green)]'
                  : 'bg-[var(--warn-amber-soft)] text-[var(--warn-amber)]'
              }`}
            >
              <CheckCircle2 className="w-3 h-3 shrink-0" />
              {t.earlyByMin > 0
                ? `${trAtTime(arriveAt)} oradasın (${t.earlyByMin} dk erken)`
                : t.earlyByMin === 0
                  ? `Tam ${trAtTime(arriveAt)} oradasın`
                  : `En erken ${trAtTime(arriveAt)} varıyor (${Math.abs(t.earlyByMin)} dk geç)`}
            </div>
          )}
        </div>

        <div className="shrink-0 flex flex-col items-end">
          <SplitFlapText text={wakeAt ?? leaveAt} size="sm" accent="gold" />
          <span className="text-[10px] font-bold text-[var(--ink-muted)] mt-1">
            {wakeAt ? 'Uyanma saati' : 'Evden çıkış'}
          </span>
        </div>
      </div>

      {/* Interactive Prep / Wake-Up Duration Selector */}
      <div className="space-y-1.5">
        <div className="text-[11px] font-bold text-[var(--ink-secondary)]">
          Hazırlanman kaç dakika sürer?
        </div>
        <div className="grid grid-cols-5 gap-1.5">
          {PREP_OPTIONS.map((opt) => {
            const active = prepMin === opt.min;
            return (
              <motion.button
                key={opt.min}
                type="button"
                whileTap={{ scale: 0.94 }}
                onClick={() => setPrepMin(opt.min)}
                className={`min-h-[36px] rounded-xl text-[11px] font-extrabold border transition-all ${
                  active
                    ? 'bg-[#FFB300] text-[#0B0D12] border-[#FFB300] shadow-xs'
                    : 'bg-[var(--bg-subtle)] text-[var(--ink-secondary)] border-transparent hover:border-[var(--border-strong)]'
                }`}
              >
                {opt.label}
              </motion.button>
            );
          })}
        </div>
      </div>

      {/* Exact 4-Step Visual Breakdown (Zero Math Contradictions!) */}
      <div className="grid grid-cols-2 gap-2 text-[11.5px]">
        <div className="p-2.5 rounded-2xl bg-[var(--bg-subtle)]/80 space-y-0.5">
          <div className="flex items-center gap-1.5 text-[10.5px] font-bold text-[var(--ink-muted)]">
            <DoorOpen className="w-3.5 h-3.5 text-[#FFB300]" /> Evden çıkış
          </div>
          <div className="font-mono-num text-sm font-extrabold text-[var(--ink-primary)]">{leaveAt}</div>
          <div className="text-[10.5px] font-medium text-[var(--ink-secondary)] truncate">
            {t && t.walkToStopM > 0
              ? `Durağa ${t.walkToStopMin} dk yürü (${formatDistance(t.walkToStopM)})`
              : 'Zaten duraktasın'}
          </div>
        </div>

        <div className="p-2.5 rounded-2xl bg-[var(--bg-subtle)]/80 space-y-0.5">
          <div className="flex items-center gap-1.5 text-[10.5px] font-bold text-[var(--ink-muted)]">
            <Bus className="w-3.5 h-3.5 text-[#0EA5E9]" /> {firstTransit?.lineCode ? `${firstTransit.lineCode} biniş` : 'Yürüyüş'}
          </div>
          <div className="font-mono-num text-sm font-extrabold text-[var(--ink-primary)]">
            {t?.firstBoardAt ?? leaveAt}
          </div>
          <div className="text-[10.5px] font-medium text-[var(--ink-secondary)] truncate">
            {t?.firstStopName
              ? `${t.firstStopWaitMin > 0 ? `${t.firstStopWaitMin} dk durak payı · ` : ''}${t.firstStopName}`
              : 'Direkt yürüyüş'}
          </div>
        </div>

        <div className="p-2.5 rounded-2xl bg-[var(--bg-subtle)]/80 space-y-0.5">
          <div className="flex items-center gap-1.5 text-[10.5px] font-bold text-[var(--ink-muted)]">
            <Footprints className="w-3.5 h-3.5 text-[#8FB4FF]" /> Toplam yürüyüş
          </div>
          <div className="font-mono-num text-sm font-extrabold text-[var(--ink-primary)]">
            {itinerary.walkDistanceM > 0
              ? `${Math.max(1, Math.round(itinerary.walkDurationSec / 60))} dk`
              : '0 dk'}
          </div>
          <div className="text-[10.5px] font-medium text-[var(--ink-secondary)] truncate">
            {itinerary.walkDistanceM > 0 ? formatDistance(itinerary.walkDistanceM) : 'Kapı önü durak'}
          </div>
        </div>

        <div className="p-2.5 rounded-2xl bg-[var(--bg-subtle)]/80 space-y-0.5">
          <div className="flex items-center gap-1.5 text-[10.5px] font-bold text-[var(--ink-muted)]">
            <Flag className="w-3.5 h-3.5 text-[#3FD47A]" /> Hedefe varış
          </div>
          <div className="font-mono-num text-sm font-extrabold text-[var(--ink-primary)]">{arriveAt}</div>
          <div className="text-[10.5px] font-medium text-[var(--ink-secondary)] truncate">
            Toplam {t?.doorToDoorMin ?? Math.max(1, Math.round(itinerary.durationSec / 60))} dk · {itinerary.fare.breakdownText}
          </div>
        </div>
      </div>

      {/* Primary Unmistakable CTA */}
      <motion.button
        type="button"
        whileHover={{ scale: 1.01 }}
        whileTap={{ scale: 0.97 }}
        onClick={() => onStartGoMode(itinerary)}
        className="w-full min-h-[46px] rounded-2xl bg-[#FFB300] text-[#0B0D12] text-sm font-extrabold flex items-center justify-center gap-2 shadow-md shadow-amber-500/20"
      >
        <Navigation className="w-4 h-4" /> Yolculuğu Canlı Başlat
      </motion.button>
    </motion.div>
  );
}
