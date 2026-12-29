import { motion } from 'framer-motion';
import { LineBadge, LiveRadarDot } from './MotionPrimitives';
import { STUDIO_3D_ASSETS } from './VehicleArt';

interface AnimatedTransitStripProps {
  mode: 'TRAMVAY' | 'BUS';
  lineCode: string;
  color: string;
  stopLabels: string[];
  activeStopIndex?: number;
  isLive?: boolean;
  isDark: boolean;
}

/**
 * Rotri-Grade Panoramic Kayseri Studio 3D Showcase Strip:
 * - Pre-rendered Mount Erciyes + Kayseri Kalesi + Saat Kulesi + Hunat Camii diorama backdrop.
 * - Adorable ONE-WAY FORWARD drive loop: vehicle glides smoothly left -> right across Kayseri,
 *   casts a warm headlight beam ahead with playful micro-suspension bob and tiny trailing breeze puffs,
 *   exits gently off the right edge, and re-enters seamlessly from behind (left) — NEVER reverses!
 */
export function AnimatedTransitStrip({
  mode,
  lineCode,
  color,
  stopLabels,
  activeStopIndex = 0,
  isLive = false,
  isDark,
}: AnimatedTransitStripProps) {
  const count = Math.max(2, stopLabels.length);
  const hasExplicitStop = activeStopIndex > 0;
  const progressPct = hasExplicitStop
    ? Math.min(72, Math.max(4, (activeStopIndex / (count - 1)) * 68 + 4))
    : null;

  const first = stopLabels[0] ?? 'Başlangıç';
  const last = stopLabels[stopLabels.length - 1] ?? 'Varış';
  const visibleNodes = Math.min(7, count);

  const backdropSrc = isDark ? STUDIO_3D_ASSETS.kayseriNight : STUDIO_3D_ASSETS.kayseriDay;
  const vehicleSrc = mode === 'TRAMVAY' ? STUDIO_3D_ASSETS.tramSide : STUDIO_3D_ASSETS.busSide;

  return (
    <div className="relative h-[184px] w-full rounded-2xl overflow-hidden border border-[var(--border-hairline)] shadow-md select-none bg-[#0B0E16]">
      {/* Panoramic Studio 3D Kayseri + Erciyes Diorama with subtle cinematic breath */}
      <motion.img
        src={backdropSrc}
        alt="Kayseri ve Erciyes 3D Sahnesi"
        decoding="async"
        draggable={false}
        className="absolute inset-0 w-full h-full object-cover object-center"
        animate={{ scale: [1.02, 1.07, 1.02] }}
        transition={{ duration: 24, repeat: Infinity, ease: 'easeInOut' }}
      />

      {/* Balanced Studio Scrim */}
      <div
        className="pointer-events-none absolute inset-0"
        style={{
          background: isDark
            ? 'linear-gradient(180deg, rgba(10,13,20,0.48) 0%, rgba(10,13,20,0.08) 40%, rgba(10,13,20,0.72) 78%, rgba(10,13,20,0.92) 100%)'
            : 'linear-gradient(180deg, rgba(15,23,42,0.28) 0%, rgba(15,23,42,0.02) 42%, rgba(15,23,42,0.58) 78%, rgba(15,23,42,0.84) 100%)',
        }}
      />

      {/* Top Floating Status & Line Badge Pills */}
      <div className="absolute top-2.5 left-2.5 right-2.5 z-20 flex items-center justify-between gap-2">
        <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-black/45 backdrop-blur-md border border-white/15 text-[10.5px] font-extrabold text-white shadow-sm">
          <LiveRadarDot active={isLive} size="sm" />
          <span>{isLive ? 'Canlı Sürüş' : `${count} Durak`}</span>
        </div>

        <div className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-black/45 backdrop-blur-md border border-white/15">
          <LineBadge code={lineCode} type={mode} size="sm" />
        </div>
      </div>

      {/* Luminous Frosted Transit Rail */}
      <div className="absolute left-5 right-5 bottom-[36px] h-[5px] rounded-full bg-white/22 backdrop-blur-xs overflow-hidden">
        <div
          className="h-full rounded-full opacity-90"
          style={{
            width: progressPct !== null ? `${Math.min(100, progressPct + 14)}%` : '100%',
            background: `linear-gradient(90deg, ${color}, #FFB300)`,
          }}
        />
        <motion.div
          className="absolute inset-y-0 w-1/3 rounded-full"
          style={{
            background: 'linear-gradient(90deg, transparent, rgba(255,255,255,0.82), transparent)',
          }}
          animate={{ x: ['-120%', '360%'] }}
          transition={{ duration: 4.2, repeat: Infinity, ease: 'linear' }}
        />
      </div>

      {/* Stop Nodes along the rail with gentle twinkling glow */}
      <div className="absolute left-5 right-5 bottom-[33px] flex items-center justify-between z-10">
        {Array.from({ length: visibleNodes }).map((_, idx) => {
          const isEnd = idx === 0 || idx === visibleNodes - 1;
          return (
            <motion.span
              key={idx}
              animate={isEnd ? { scale: [1, 1.18, 1] } : undefined}
              transition={isEnd ? { duration: 2.8, delay: idx * 0.4, repeat: Infinity, ease: 'easeInOut' } : undefined}
              className={`rounded-full border-2 border-white shadow-sm ${
                isEnd ? 'w-3 h-3' : 'w-2 h-2'
              }`}
              style={{ backgroundColor: isEnd ? color : 'rgba(255,255,255,0.85)' }}
            />
          );
        })}
      </div>

      {/* Cute Strictly One-Way Forward Vehicle Loop (Exits right, re-enters smoothly from behind left!) */}
      <motion.div
        className="absolute bottom-[36px] z-20 pointer-events-none flex items-end"
        initial={progressPct !== null ? { left: `${progressPct}%`, opacity: 1 } : { left: '-34%', opacity: 0 }}
        animate={
          progressPct !== null
            ? { left: `${progressPct}%`, opacity: 1 }
            : {
                left: ['-34%', '112%'],
                opacity: [0, 1, 1, 1, 0],
              }
        }
        transition={
          progressPct !== null
            ? { type: 'spring', stiffness: 120, damping: 22 }
            : {
                left: { duration: 9.4, repeat: Infinity, repeatType: 'loop', ease: 'linear' },
                opacity: {
                  duration: 9.4,
                  times: [0, 0.08, 0.5, 0.88, 1],
                  repeat: Infinity,
                  repeatType: 'loop',
                  ease: 'linear',
                },
              }
        }
      >
        {/* Cute tiny animated breeze/wheel puffs trailing behind */}
        <div className="relative flex items-center -mr-2 mb-1.5">
          <motion.span
            animate={{ x: [2, -14], y: [0, -5], opacity: [0.65, 0], scale: [0.55, 1.35] }}
            transition={{ duration: 1.15, repeat: Infinity, ease: 'easeOut' }}
            className="w-2 h-2 rounded-full bg-white/65 blur-[1px]"
          />
          <motion.span
            animate={{ x: [0, -18], y: [1, -3], opacity: [0.5, 0], scale: [0.45, 1.15] }}
            transition={{ duration: 1.15, delay: 0.45, repeat: Infinity, ease: 'easeOut' }}
            className="w-1.5 h-1.5 rounded-full bg-[#FFE27A]/70 blur-[0.8px] -ml-1"
          />
        </div>

        {/* Vehicle with cozy suspension bob & subtle joyful tilt */}
        <motion.div
          className="relative"
          animate={{ y: [0, -1.8, 0, -1.0, 0], rotate: [0, -0.55, 0.35, -0.25, 0] }}
          transition={{ duration: 1.55, repeat: Infinity, ease: 'easeInOut' }}
        >
          {/* Soft ground contact shadow */}
          <div className="pointer-events-none absolute -bottom-1 left-2 right-2 h-2 rounded-full bg-black/55 blur-[3px]" />

          <img
            src={vehicleSrc}
            alt={mode === 'TRAMVAY' ? `Kayseray ${lineCode}` : `Kayseri Otobüs ${lineCode}`}
            decoding="async"
            draggable={false}
            className={
              mode === 'TRAMVAY'
                ? 'relative z-10 h-[35px] w-auto object-contain drop-shadow-[0_6px_12px_rgba(0,0,0,0.62)]'
                : 'relative z-10 h-[49px] w-auto object-contain drop-shadow-[0_6px_12px_rgba(0,0,0,0.62)]'
            }
          />

          {/* Cozy warm headlight beam casting gently ahead on the track */}
          <motion.span
            aria-hidden="true"
            animate={{ opacity: isDark ? [0.55, 0.9, 0.55] : [0.22, 0.42, 0.22] }}
            transition={{ duration: 1.8, repeat: Infinity, ease: 'easeInOut' }}
            className="pointer-events-none absolute -right-8 bottom-1.5 w-10 h-5 rounded-r-full blur-[4px]"
            style={{
              background:
                'linear-gradient(90deg, rgba(255,230,130,0.92) 0%, rgba(255,215,90,0.35) 55%, transparent 100%)',
            }}
          />
        </motion.div>
      </motion.div>

      {/* Bottom Origin -> Destination Frosted Labels */}
      <div className="pointer-events-none absolute bottom-2 left-3 right-3 z-20 flex items-center justify-between gap-2 text-[10.5px] font-extrabold text-white">
        <span className="truncate max-w-[46%] px-2.5 py-0.5 rounded-full bg-black/50 backdrop-blur-md border border-white/12">
          {first}
        </span>
        <span className="truncate max-w-[46%] px-2.5 py-0.5 rounded-full bg-black/50 backdrop-blur-md border border-white/12">
          {last}
        </span>
      </div>
    </div>
  );
}
