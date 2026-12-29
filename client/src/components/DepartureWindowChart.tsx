import { useState } from 'react';
import { motion } from 'framer-motion';
import { Clock, Sparkles } from 'lucide-react';
import type { DepartureWindowResponse } from '@shared/types';
import { SWISS_EASE } from './MotionPrimitives';

interface DepartureWindowChartProps {
  data: DepartureWindowResponse | null;
  loading: boolean;
  selectedDepartHHMM: string | null;
  onSelectDepart: (hhmm: string) => void;
}

/**
 * Rotri-inspired "Ne Zaman Çıkayım?" 3-hour vertical pill bar chart.
 * Compares 12 real RAPTOR departure slots across the next 3 hours and highlights
 * the shortest/optimal Kayseri transit window in Erciyes Amber (#FFB300).
 */
export function DepartureWindowChart({
  data,
  loading,
  selectedDepartHHMM,
  onSelectDepart,
}: DepartureWindowChartProps) {
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  if (loading) {
    return (
      <div className="p-3.5 rounded-2xl tactile-card space-y-2.5">
        <div className="h-3.5 w-36 rounded-md shimmer-block" />
        <div className="flex items-end gap-1.5 h-20 pt-2">
          {Array.from({ length: 12 }).map((_, i) => (
            <div
              key={i}
              className="flex-1 rounded-full shimmer-block"
              style={{ height: `${38 + ((i * 19) % 52)}%` }}
            />
          ))}
        </div>
      </div>
    );
  }

  if (!data || data.slots.length === 0) return null;

  const validDurs = data.slots.map((s) => s.durationMin).filter((d) => d > 0);
  if (validDurs.length === 0) return null;

  const minDur = Math.min(...validDurs);
  const maxDur = Math.max(...validDurs, minDur + 10);

  const activeIdx =
    hoveredIdx !== null
      ? hoveredIdx
      : selectedDepartHHMM
        ? Math.max(0, data.slots.findIndex((s) => s.departHHMM === selectedDepartHHMM))
        : data.bestSlotIndex;
  const activeSlot = data.slots[activeIdx] ?? data.slots[data.bestSlotIndex];

  return (
    <div className="p-3.5 rounded-2xl tactile-card space-y-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-xs font-extrabold text-[var(--ink-primary)]">
          <Clock className="w-3.5 h-3.5 text-[#FFB300]" />
          <span>Ne Zaman Çıkayım?</span>
        </div>
        {activeSlot && activeSlot.durationMin > 0 && (
          <div className="flex items-center gap-1.5 text-[11px] font-mono-num font-bold">
            <span className="text-[var(--ink-muted)]">{activeSlot.departHHMM}</span>
            <span className="text-[var(--ink-muted)]">→</span>
            <span className="text-[var(--ink-primary)]">{activeSlot.arriveHHMM}</span>
            <span
              className={`px-2 py-0.5 rounded-full font-extrabold ${
                activeSlot.isOptimal
                  ? 'bg-[#FFB300] text-[#0B0D12]'
                  : 'bg-[var(--bg-subtle)] text-[var(--ink-primary)]'
              }`}
            >
              {activeSlot.durationMin} dk
            </span>
          </div>
        )}
      </div>

      {/* 12 vertical rounded-pill duration bars */}
      <div className="grid grid-cols-12 gap-1.5 items-end h-[78px] pt-2">
        {data.slots.map((slot, idx) => {
          const isSelected = selectedDepartHHMM
            ? slot.departHHMM === selectedDepartHHMM
            : idx === data.bestSlotIndex;
          const isHovered = hoveredIdx === idx;
          const norm =
            slot.durationMin > 0
              ? 0.34 + 0.66 * ((slot.durationMin - minDur) / Math.max(1, maxDur - minDur))
              : 0.14;
          const pct = Math.round(norm * 100);

          return (
            <button
              key={slot.departHHMM}
              type="button"
              onMouseEnter={() => setHoveredIdx(idx)}
              onMouseLeave={() => setHoveredIdx(null)}
              onClick={() => slot.durationMin > 0 && onSelectDepart(slot.departHHMM)}
              disabled={slot.durationMin === 0}
              className="group flex flex-col items-center justify-end h-full gap-1 cursor-pointer disabled:opacity-30"
              title={`${slot.departHHMM} kalkış · ${slot.durationMin} dk (${slot.primaryLines.join(' → ')})`}
            >
              <motion.span
                initial={{ scaleY: 0 }}
                animate={{ scaleY: 1 }}
                transition={{ duration: 0.35, delay: idx * 0.025, ease: SWISS_EASE }}
                style={{
                  height: `${pct}%`,
                  transformOrigin: 'bottom center',
                }}
                className={`w-full rounded-full transition-colors ${
                  slot.isOptimal
                    ? 'bg-[#FFB300] shadow-[0_0_12px_rgba(255,179,0,0.45)]'
                    : isSelected
                      ? 'bg-[var(--accent-primary)]'
                      : isHovered
                        ? 'bg-[var(--ink-secondary)]'
                        : 'bg-[var(--border-strong)]'
                }`}
              />
              <span className="font-mono-num text-[9px] font-bold text-[var(--ink-muted)] leading-none">
                {idx % 3 === 0 ? slot.departHHMM.slice(0, 5) : ''}
              </span>
            </button>
          );
        })}
      </div>

      {activeSlot && activeSlot.durationMin > 0 && (
        <div className="flex items-center justify-between text-[11px] font-semibold text-[var(--ink-secondary)] pt-0.5 border-t border-[var(--border-hairline)]">
          <span className="inline-flex items-center gap-1 truncate">
            {activeSlot.isOptimal && <Sparkles className="w-3 h-3 text-[#FFB300] shrink-0" />}
            {activeSlot.isOptimal ? 'En hızlı pencere:' : 'Seçili slot:'}{' '}
            <strong className="font-mono-num text-[var(--ink-primary)]">
              {activeSlot.primaryLines.join(' → ') || 'Direkt'}
            </strong>
          </span>
          <span className="text-[10.5px] text-[var(--ink-muted)] shrink-0 ml-2">
            Saate dokun → uygula
          </span>
        </div>
      )}
    </div>
  );
}
