interface SplitFlapTextProps {
  text: string;
  size?: 'sm' | 'md' | 'lg';
  accent?: 'gold' | 'mint' | 'default';
  live?: boolean;
  onDark?: boolean;
  className?: string;
}

/** Pure CSS GPU live signal icon (zero JS animation loops!) */
function LiveSignalWaves() {
  return (
    <svg viewBox="0 0 14 14" className="w-3 h-3 shrink-0 -mr-0.5" fill="none" aria-hidden="true">
      <circle cx="3.5" cy="10.5" r="1.6" fill="currentColor" />
      <path
        d="M3.5 6.8 A3.7 3.7 0 0 1 7.2 10.5"
        stroke="currentColor"
        strokeWidth="1.65"
        strokeLinecap="round"
        className="rota-signal-arc-1"
      />
      <path
        d="M3.5 3.4 A7.1 7.1 0 0 1 10.6 10.5"
        stroke="currentColor"
        strokeWidth="1.55"
        strokeLinecap="round"
        className="rota-signal-arc-2"
      />
    </svg>
  );
}

/**
 * Ultra-fast 60 FPS iOS-native Live Countdown & Clock Capsule:
 * - Zero JS Framer Motion loops, zero backdrop-blur repaints, zero pill overlap!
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
  const minutesNum = minMatch ? Number(minMatch[1]) : null;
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
      ? 'bg-emerald-400/18 text-[#4ADE80] border-emerald-400/35'
      : 'bg-emerald-500/12 dark:bg-emerald-400/16 text-[#0E8A47] dark:text-[#4ADE80] border-emerald-500/30 dark:border-emerald-400/30';
  } else if (accent === 'gold') {
    surfaceCls = onDark
      ? 'bg-amber-400/18 text-[#FFC933] border-amber-400/35'
      : 'bg-amber-500/13 dark:bg-amber-400/16 text-[#B45309] dark:text-[#FFC933] border-amber-500/32 dark:border-amber-400/32';
  } else {
    surfaceCls = onDark
      ? 'bg-white/10 text-white border-white/15'
      : 'bg-[var(--bg-subtle)] text-[var(--ink-primary)] border-[var(--border-hairline)]';
  }

  return (
    <span
      className={`relative inline-flex items-center justify-center border font-mono-num font-extrabold tracking-tight select-none whitespace-nowrap shrink-0 ${padSize} ${surfaceCls} ${className}`}
    >
      {showWaves && <LiveSignalWaves />}

      {isNow ? (
        <span className="font-sans font-extrabold tracking-normal text-[11px] leading-none">
          Şimdi
        </span>
      ) : minutesNum !== null ? (
        <span className="inline-flex items-baseline gap-[2px] leading-none">
          <span>{minutesNum}</span>
          <span className={`font-sans font-bold opacity-80 ${unitSize}`}>dk</span>
        </span>
      ) : (
        <span className="inline-flex leading-none">{raw}</span>
      )}
    </span>
  );
}
