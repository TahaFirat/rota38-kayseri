import { motion } from 'framer-motion';

interface SplitFlapTextProps {
  text: string;
  size?: 'sm' | 'md' | 'lg';
  accent?: 'gold' | 'mint' | 'default';
  /** Show cute Transit-style pulsing live signal arcs inside the pill */
  live?: boolean;
  /** Force dark-surface high-contrast styling (e.g. inside obsidian banners even in Daylight theme) */
  onDark?: boolean;
  className?: string;
}

/**
 * Cute animated dual live-telemetry radar wave icon (Transit 6.0 / Apple Watch style)
 */
function LiveSignalWaves({ urgent = false }: { urgent?: boolean }) {
  return (
    <svg
      viewBox="0 0 14 14"
      className="w-3 h-3 shrink-0 -mr-0.5"
      fill="none"
      aria-hidden="true"
    >
      <motion.circle
        cx="3.5"
        cy="10.5"
        r="1.6"
        fill="currentColor"
        animate={urgent ? { scale: [1, 1.32, 1] } : { opacity: [0.85, 1, 0.85] }}
        transition={{ duration: 1.4, repeat: Infinity, ease: 'easeInOut' }}
      />
      <motion.path
        d="M3.5 6.8 A3.7 3.7 0 0 1 7.2 10.5"
        stroke="currentColor"
        strokeWidth="1.65"
        strokeLinecap="round"
        animate={{ opacity: [0.3, 1, 0.3] }}
        transition={{ duration: 1.5, repeat: Infinity, ease: 'easeInOut' }}
      />
      <motion.path
        d="M3.5 3.4 A7.1 7.1 0 0 1 10.6 10.5"
        stroke="currentColor"
        strokeWidth="1.55"
        strokeLinecap="round"
        animate={{ opacity: [0.15, 0.9, 0.15] }}
        transition={{ duration: 1.5, delay: 0.25, repeat: Infinity, ease: 'easeInOut' }}
      />
    </svg>
  );
}

/** Overlap-free vertical rolling digit (NEVER uses absolute popLayout so pills never stack!) */
function RollingChar({ char, delayIdx }: { char: string; delayIdx: number }) {
  return (
    <span className="inline-flex overflow-hidden leading-none">
      <motion.span
        key={char}
        initial={{ y: 7, opacity: 0.2 }}
        animate={{ y: 0, opacity: 1 }}
        transition={{
          type: 'spring',
          stiffness: 420,
          damping: 28,
          delay: delayIdx * 0.02,
        }}
        className="inline-block"
      >
        {char}
      </motion.span>
    </span>
  );
}

/**
 * Tactile, overlap-free iOS / Transit-inspired Live Countdown & Clock Capsule:
 * - Converts robotic "03DK" into warm human "3 dk" with smoothly rolling digits.
 * - Zero Framer `layout` / `popLayout` transforms so badges NEVER collide or stack during live polls!
 */
export function SplitFlapText({
  text,
  size = 'md',
  accent = 'default',
  live,
  onDark = false,
  className = '',
}: SplitFlapTextProps) {
  const raw = text.trim();
  const minMatch = raw.match(/^0*(\d+)\s*DK$/i);
  const isNow = /^ŞİMDİ$/i.test(raw);
  const isClock = /^\d{1,2}:\d{2}$/.test(raw);

  const minutesNum = minMatch ? Number(minMatch[1]) : null;
  const isUrgent = isNow || (minutesNum !== null && minutesNum <= 2);
  const showWaves = live ?? accent === 'mint';

  const padSize =
    size === 'sm'
      ? 'h-[28px] min-w-[54px] px-2.5 text-[12px] rounded-xl gap-1'
      : size === 'lg'
        ? 'h-[40px] min-w-[74px] px-3.5 text-[17px] rounded-2xl gap-1.5'
        : 'h-[33px] min-w-[62px] px-3 text-[14px] rounded-2xl gap-1';

  const unitSize =
    size === 'sm' ? 'text-[10px]' : size === 'lg' ? 'text-[12.5px]' : 'text-[11px]';

  let surfaceCls = '';
  if (accent === 'mint') {
    surfaceCls = onDark
      ? 'bg-emerald-400/18 text-[#4ADE80] border-emerald-400/35 shadow-[0_4px_14px_-4px_rgba(63,212,122,0.4)]'
      : 'bg-emerald-500/12 dark:bg-emerald-400/16 text-[#0E8A47] dark:text-[#4ADE80] border-emerald-500/30 dark:border-emerald-400/30 shadow-[0_4px_12px_-4px_rgba(24,169,87,0.28)]';
  } else if (accent === 'gold') {
    surfaceCls = onDark
      ? 'bg-amber-400/18 text-[#FFC933] border-amber-400/35 shadow-[0_4px_14px_-4px_rgba(255,179,0,0.35)]'
      : 'bg-amber-500/13 dark:bg-amber-400/16 text-[#B45309] dark:text-[#FFC933] border-amber-500/32 dark:border-amber-400/32 shadow-[0_4px_12px_-4px_rgba(245,158,11,0.22)]';
  } else {
    surfaceCls = onDark
      ? 'bg-white/10 text-white border-white/15'
      : 'bg-[var(--bg-subtle)] text-[var(--ink-primary)] border-[var(--border-hairline)]';
  }

  return (
    <motion.span
      animate={isUrgent && showWaves ? { scale: [1, 1.035, 1] } : undefined}
      transition={
        isUrgent && showWaves
          ? { duration: 2.2, repeat: Infinity, ease: 'easeInOut' }
          : undefined
      }
      className={`relative inline-flex items-center justify-center border font-mono-num font-extrabold tracking-tight select-none backdrop-blur-md whitespace-nowrap shrink-0 ${padSize} ${surfaceCls} ${className}`}
    >
      {/* Subtle Apple-glass top specular rim highlight */}
      <span className="pointer-events-none absolute inset-x-2 top-[1px] h-[1px] rounded-full bg-gradient-to-r from-transparent via-white/65 to-transparent opacity-70" />

      {showWaves && <LiveSignalWaves urgent={isUrgent} />}

      {isNow ? (
        <span className="font-sans font-extrabold tracking-normal text-[11px] leading-none">
          Şimdi
        </span>
      ) : minutesNum !== null ? (
        <span className="inline-flex items-baseline gap-[2.5px] leading-none">
          <span className="inline-flex">
            {String(minutesNum)
              .split('')
              .map((d, i) => (
                <RollingChar key={i} char={d} delayIdx={i} />
              ))}
          </span>
          <span className={`font-sans font-bold opacity-80 ${unitSize}`}>dk</span>
        </span>
      ) : isClock ? (
        <span className="inline-flex items-center leading-none">
          {raw.split(':')[0].split('').map((d, i) => (
            <RollingChar key={`h${i}`} char={d} delayIdx={i} />
          ))}
          <motion.span
            animate={{ opacity: [1, 0.35, 1] }}
            transition={{ duration: 1.8, repeat: Infinity, ease: 'easeInOut' }}
            className="mx-[1px] opacity-80"
          >
            :
          </motion.span>
          {raw.split(':')[1].split('').map((d, i) => (
            <RollingChar key={`m${i}`} char={d} delayIdx={i + 2} />
          ))}
        </span>
      ) : (
        <span className="inline-flex leading-none">
          {Array.from(raw).map((ch, i) => (
            <RollingChar key={i} char={ch === ' ' ? '\u00A0' : ch} delayIdx={i} />
          ))}
        </span>
      )}
    </motion.span>
  );
}
