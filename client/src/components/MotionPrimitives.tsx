import type { ReactNode } from 'react';
import { motion } from 'framer-motion';
import { Bus, Footprints, TramFront } from 'lucide-react';
import type { RouteLeg, StopType } from '@shared/types';
import { getLineColor, isTramLine } from '../lib/format';

export const SWISS_SPRING = { type: 'spring' as const, stiffness: 460, damping: 34, mass: 0.85 };
export const SOFT_SPRING = { type: 'spring' as const, stiffness: 320, damping: 28, mass: 0.9 };
export const SWISS_EASE = [0.22, 1, 0.36, 1] as const;

/** Overlap-free vertical odometer counter for live numbers */
export function AnimatedNumber({
  value,
  suffix = '',
  className = '',
}: {
  value: number | string;
  suffix?: string;
  className?: string;
}) {
  return (
    <span className={`inline-flex items-baseline overflow-hidden font-mono-num ${className}`}>
      <motion.span
        key={String(value)}
        initial={{ y: 8, opacity: 0.25 }}
        animate={{ y: 0, opacity: 1 }}
        transition={{ duration: 0.22, ease: SWISS_EASE }}
        className="inline-block"
      >
        {value}
      </motion.span>
      {suffix && <span className="ml-0.5 text-[0.68em] font-semibold opacity-70">{suffix}</span>}
    </span>
  );
}

/** Transit App pulsing live GPS radar indicator */
export function LiveRadarDot({ active = true, size = 'sm' }: { active?: boolean; size?: 'sm' | 'md' }) {
  const dim = size === 'md' ? 'h-2.5 w-2.5' : 'h-2 w-2';
  if (!active) {
    return <span className={`inline-block rounded-full bg-[var(--ink-muted)] opacity-45 ${dim}`} />;
  }
  return (
    <span className={`relative inline-flex items-center justify-center ${dim}`}>
      <span className="live-radar-ring absolute inset-0 rounded-full bg-[var(--live-green)]" />
      <span className={`relative rounded-full bg-[var(--live-green)] ${dim}`} />
    </span>
  );
}

/** Tactile pill badge with subtle depth & micro-press feedback */
export function LineBadge({
  code,
  type,
  size = 'md',
}: {
  code: string;
  type?: StopType | 'WALK';
  size?: 'sm' | 'md' | 'lg';
}) {
  const tram = isTramLine(code, type);
  const bg = getLineColor(code, type);
  const pad =
    size === 'sm'
      ? 'px-2 py-0.5 text-[11px] gap-1 rounded-lg'
      : size === 'lg'
        ? 'px-3 py-1.5 text-sm gap-1.5 rounded-xl'
        : 'px-2.5 py-1 text-xs gap-1.5 rounded-lg';

  return (
    <span
      className={`inline-flex items-center font-mono-num font-bold tracking-tight text-white shrink-0 shadow-xs ${pad}`}
      style={{
        backgroundColor: bg,
        boxShadow: `0 2px 8px ${bg}40, inset 0 1px 0 rgba(255,255,255,0.28)`,
      }}
    >
      {type === 'WALK' ? (
        <Footprints className="w-3 h-3" />
      ) : tram ? (
        <TramFront className="w-3.5 h-3.5" />
      ) : (
        <Bus className="w-3.5 h-3.5" />
      )}
      <span>{code}</span>
    </span>
  );
}

/** SBB Mobile / Citymapper proportional animated route strip */
export function ProportionalBar({ legs }: { legs: RouteLeg[] }) {
  const total = Math.max(1, legs.reduce((acc, l) => acc + l.durationSec, 0));
  return (
    <div className="flex items-center gap-1.5 w-full h-2.5 rounded-full overflow-hidden bg-[var(--bg-subtle)] p-[2px]">
      {legs.map((leg, i) => {
        const pct = Math.max(7, (leg.durationSec / total) * 100);
        const color = leg.mode === 'WALK' ? 'var(--ink-muted)' : getLineColor(leg.lineCode, leg.mode);
        return (
          <motion.div
            key={`${leg.mode}-${leg.lineCode ?? i}-${i}`}
            initial={{ scaleX: 0, opacity: 0.4 }}
            animate={{ scaleX: 1, opacity: leg.mode === 'WALK' ? 0.42 : 1 }}
            transition={{ duration: 0.42, delay: i * 0.06, ease: SWISS_EASE }}
            style={{
              width: `${pct}%`,
              backgroundColor: color,
              transformOrigin: 'left center',
            }}
            className="h-full rounded-full"
          />
        );
      })}
    </div>
  );
}

/** Apple iOS-style morphing segmented control with spring-gliding active pill (replaces ugly native <select> / flat tabs) */
export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  layoutId,
  size = 'md',
}: {
  options: Array<{ id: T; label: string; icon?: ReactNode }>;
  value: T;
  onChange: (val: T) => void;
  layoutId: string;
  size?: 'sm' | 'md';
}) {
  return (
    <div
      className={`relative inline-flex w-full items-center rounded-2xl bg-[var(--bg-subtle)] border border-[var(--border-hairline)] ${
        size === 'sm' ? 'p-1 gap-0.5' : 'p-1 gap-1'
      }`}
    >
      {options.map((opt) => {
        const active = opt.id === value;
        return (
          <button
            key={opt.id}
            type="button"
            onClick={() => onChange(opt.id)}
            className={`relative z-10 flex-1 inline-flex items-center justify-center gap-1.5 font-bold transition-colors rounded-xl ${
              size === 'sm' ? 'py-1.5 px-2 text-[11px]' : 'py-2 px-3 text-xs'
            } ${active ? 'text-[var(--ink-primary)]' : 'text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'}`}
          >
            {active && (
              <motion.span
                layoutId={layoutId}
                transition={SWISS_SPRING}
                className="absolute inset-0 -z-10 rounded-xl bg-[var(--bg-card)] border border-[var(--border-hairline)] shadow-sm"
              />
            )}
            {opt.icon}
            <span className="truncate">{opt.label}</span>
          </button>
        );
      })}
    </div>
  );
}

/** Smooth iOS spring toggle switch (replaces ugly native <input type="checkbox">) */
export function SpringSwitch({
  checked,
  onChange,
  label,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  label?: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className="inline-flex items-center gap-2 cursor-pointer group"
    >
      {label && <span className="text-xs font-semibold text-[var(--ink-secondary)] group-hover:text-[var(--ink-primary)]">{label}</span>}
      <span
        className={`relative inline-flex h-6 w-10 items-center rounded-full p-0.5 transition-colors duration-200 ${
          checked ? 'bg-[var(--live-green)]' : 'bg-[var(--border-strong)]'
        }`}
      >
        <motion.span
          animate={{ x: checked ? 16 : 0 }}
          transition={SWISS_SPRING}
          className="h-5 w-5 rounded-full bg-white shadow-sm"
        />
      </span>
    </button>
  );
}

/** Custom tactile range slider with animated filled progress track */
export function TactileSlider({
  min,
  max,
  step = 1,
  value,
  onChange,
  accentColor = 'var(--accent-primary)',
  ariaLabel,
}: {
  min: number;
  max: number;
  step?: number;
  value: number;
  onChange: (v: number) => void;
  accentColor?: string;
  ariaLabel?: string;
}) {
  const pct = max > min ? ((value - min) / (max - min)) * 100 : 0;
  return (
    <div className="relative flex items-center w-full h-7 select-none">
      <div className="relative w-full h-2 rounded-full bg-[var(--bg-subtle)] overflow-hidden">
        <motion.div
          className="h-full rounded-full"
          style={{ backgroundColor: accentColor }}
          animate={{ width: `${pct}%` }}
          transition={{ duration: 0.12 }}
        />
      </div>
      <motion.div
        className="pointer-events-none absolute w-5 h-5 rounded-full bg-white border-2 shadow-md"
        style={{ borderColor: accentColor }}
        animate={{ left: `calc(${pct}% - 10px)` }}
        transition={{ duration: 0.12 }}
      />
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        aria-label={ariaLabel}
        onChange={(e) => onChange(Number(e.target.value))}
        className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
      />
    </div>
  );
}

/** Staggered spring list container for silky card entrances */
export function StaggerList({ children, className = '' }: { children: ReactNode; className?: string }) {
  return (
    <motion.div
      initial="hidden"
      animate="visible"
      variants={{
        hidden: {},
        visible: { transition: { staggerChildren: 0.045 } },
      }}
      className={className}
    >
      {children}
    </motion.div>
  );
}

export function StaggerItem({ children, className = '' }: { children: ReactNode; className?: string }) {
  return (
    <motion.div
      variants={{
        hidden: { opacity: 0, y: 12, scale: 0.985 },
        visible: {
          opacity: 1,
          y: 0,
          scale: 1,
          transition: { duration: 0.28, ease: SWISS_EASE },
        },
      }}
      className={className}
    >
      {children}
    </motion.div>
  );
}
