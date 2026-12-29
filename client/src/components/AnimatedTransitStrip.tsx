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
 * 60 FPS GPU-Composited Panoramic Kayseri Studio 3D Showcase Strip:
 * - Zero JS Framer Motion infinite loops (100% pure CSS GPU translate3d + opacity).
 * - Wide feathered horizontal mask + smooth opacity dissolve so tram & bus NEVER shrink
 *   or clip abruptly — they glide smoothly forward and gently fade away like mist, then
 *   softly materialize again from the left!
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
    ? Math.min(72, Math.max(6, (activeStopIndex / (count - 1)) * 66 + 6))
    : null;

  const first = stopLabels[0] ?? 'Başlangıç';
  const last = stopLabels[stopLabels.length - 1] ?? 'Varış';
  const visibleNodes = Math.min(6, count);

  const backdropSrc = isDark ? STUDIO_3D_ASSETS.kayseriNight : STUDIO_3D_ASSETS.kayseriDay;
  const vehicleSrc = mode === 'TRAMVAY' ? STUDIO_3D_ASSETS.tramSide : STUDIO_3D_ASSETS.busSide;

  return (
    <div className="relative h-[168px] w-full rounded-2xl overflow-hidden border border-[var(--border-hairline)] shadow-sm select-none bg-[#0B0E16]">
      {/* Static High-Crisp Panoramic Studio 3D Kayseri + Erciyes Diorama (zero GPU zoom lag!) */}
      <img
        src={backdropSrc}
        alt="Kayseri ve Erciyes"
        decoding="async"
        draggable={false}
        className="absolute inset-0 w-full h-full object-cover object-center"
      />

      {/* Balanced Studio Scrim */}
      <div
        className="pointer-events-none absolute inset-0"
        style={{
          background: isDark
            ? 'linear-gradient(180deg, rgba(10,13,20,0.44) 0%, rgba(10,13,20,0.06) 42%, rgba(10,13,20,0.72) 78%, rgba(10,13,20,0.92) 100%)'
            : 'linear-gradient(180deg, rgba(15,23,42,0.24) 0%, rgba(15,23,42,0.02) 44%, rgba(15,23,42,0.56) 78%, rgba(15,23,42,0.84) 100%)',
        }}
      />

      {/* Top Floating Status & Line Badge Pills */}
      <div className="absolute top-2.5 left-2.5 right-2.5 z-20 flex items-center justify-between gap-2">
        <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-black/55 border border-white/15 text-[10.5px] font-extrabold text-white">
          <LiveRadarDot active={isLive} size="sm" />
          <span>{isLive ? 'Canlı' : `${count} Durak`}</span>
        </div>

        <div className="inline-flex items-center gap-1.5 px-1.5 py-0.5 rounded-full bg-black/55 border border-white/15">
          <LineBadge code={lineCode} type={mode} size="sm" />
        </div>
      </div>

      {/* Crisp Transit Rail */}
      <div className="absolute left-5 right-5 bottom-[34px] h-[4px] rounded-full bg-white/25 overflow-hidden">
        <div
          className="h-full rounded-full opacity-95"
          style={{
            width: progressPct !== null ? `${Math.min(100, progressPct + 12)}%` : '100%',
            background: `linear-gradient(90deg, ${color}, #FFB300)`,
          }}
        />
      </div>

      {/* Stop Nodes along the rail */}
      <div className="absolute left-5 right-5 bottom-[31px] flex items-center justify-between z-10">
        {Array.from({ length: visibleNodes }).map((_, idx) => {
          const isEnd = idx === 0 || idx === visibleNodes - 1;
          return (
            <span
              key={idx}
              className={`rounded-full border-2 border-white ${isEnd ? 'w-3 h-3' : 'w-2 h-2'}`}
              style={{ backgroundColor: isEnd ? color : 'rgba(255,255,255,0.88)' }}
            />
          );
        })}
      </div>

      {/* Pure GPU Smooth Fade-In / Fade-Out Forward Vehicle Track (NEVER shrinks or clips hard!) */}
      <div className="rota-vehicle-track pointer-events-none absolute inset-x-0 bottom-[34px] h-[56px] z-20 overflow-hidden">
        {progressPct !== null ? (
          <div
            className="absolute bottom-0 transition-[left] duration-500 ease-out"
            style={{ left: `${progressPct}%` }}
          >
            <div className="rota-vehicle-bob relative">
              <div className="pointer-events-none absolute -bottom-1 left-2 right-2 h-1.5 rounded-full bg-black/50" />
              <img
                src={vehicleSrc}
                alt={mode === 'TRAMVAY' ? `Kayseray ${lineCode}` : `Otobüs ${lineCode}`}
                decoding="async"
                draggable={false}
                className={
                  mode === 'TRAMVAY'
                    ? 'relative z-10 h-[34px] w-auto object-contain'
                    : 'relative z-10 h-[46px] w-auto object-contain'
                }
              />
            </div>
          </div>
        ) : (
          <div className="rota-vehicle-glide absolute inset-x-0 bottom-0">
            <div className="rota-vehicle-bob relative inline-block">
              <div className="pointer-events-none absolute -bottom-1 left-2 right-2 h-1.5 rounded-full bg-black/45" />
              <img
                src={vehicleSrc}
                alt={mode === 'TRAMVAY' ? `Kayseray ${lineCode}` : `Otobüs ${lineCode}`}
                decoding="async"
                draggable={false}
                className={
                  mode === 'TRAMVAY'
                    ? 'relative z-10 h-[34px] w-auto object-contain'
                    : 'relative z-10 h-[46px] w-auto object-contain'
                }
              />
            </div>
          </div>
        )}
      </div>

      {/* Bottom Origin -> Destination Labels */}
      <div className="pointer-events-none absolute bottom-2 left-3 right-3 z-20 flex items-center justify-between gap-2 text-[10.5px] font-extrabold text-white">
        <span className="truncate max-w-[46%] px-2.5 py-0.5 rounded-full bg-black/55 border border-white/12">
          {first}
        </span>
        <span className="truncate max-w-[46%] px-2.5 py-0.5 rounded-full bg-black/55 border border-white/12">
          {last}
        </span>
      </div>
    </div>
  );
}
