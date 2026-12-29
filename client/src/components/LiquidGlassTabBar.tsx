import { useEffect, useRef, useState } from 'react';
import { motion, useMotionValue, useSpring, useTransform } from 'framer-motion';
import { Compass, Radio, Route } from 'lucide-react';
import { STUDIO_3D_ASSETS } from './VehicleArt';

export type LiquidNavTab = 'plan' | 'nearby' | 'city' | 'lines';

interface LiquidGlassTabBarProps {
  activeTab: LiquidNavTab;
  onChangeTab: (tab: LiquidNavTab) => void;
  isDark: boolean;
}

const TABS: Array<{
  id: LiquidNavTab;
  label: string;
  icon?: typeof Route;
  useBus3D?: boolean;
}> = [
  { id: 'plan', label: 'Rota', icon: Route },
  { id: 'nearby', label: 'Duraklar', icon: Radio },
  { id: 'city', label: 'Kayseri', icon: Compass },
  { id: 'lines', label: 'Hatlar', useBus3D: true },
];

/**
 * Apple iOS 26-Inspired Draggable / Scrubbable Liquid Glass Tab Bar:
 * - Supports both crisp 1-tap switching AND press-and-hold horizontal sliding!
 * - A refractive translucent glass droplet lens tracks the pointer continuously with
 *   velocity-reactive liquid stretch, dynamic specular sheen, haptic boundary tick,
 *   and optical icon magnification beneath the lens.
 */
export function LiquidGlassTabBar({ activeTab, onChangeTab, isDark }: LiquidGlassTabBarProps) {
  const barRef = useRef<HTMLDivElement | null>(null);
  const [barWidth, setBarWidth] = useState(0);
  const [isScrubbing, setIsScrubbing] = useState(false);
  const [scrubIdx, setScrubIdx] = useState<number>(() =>
    Math.max(0, TABS.findIndex((t) => t.id === activeTab)),
  );
  const lastHapticIdxRef = useRef<number>(-1);
  const prevClientXRef = useRef<number>(0);

  const activeIdx = Math.max(0, TABS.findIndex((t) => t.id === activeTab));
  const visualIdx = isScrubbing ? scrubIdx : activeIdx;

  // Raw & spring-smoothed pixel X offset of the liquid lens left edge
  const rawX = useMotionValue(0);
  const smoothX = useSpring(rawX, { stiffness: 460, damping: 32, mass: 0.72 });

  // Elastic liquid stretch on horizontal drag velocity
  const rawStretch = useMotionValue(1);
  const smoothStretchX = useSpring(rawStretch, { stiffness: 360, damping: 22 });
  const smoothStretchY = useTransform(smoothStretchX, [1, 1.24], [1, 0.91]);

  // Optical lens elevation scale when pressed/scrubbing
  const rawLensScale = useMotionValue(1);
  const smoothLensScale = useSpring(rawLensScale, { stiffness: 420, damping: 26 });

  const pad = 5;
  const innerWidth = Math.max(0, barWidth - pad * 2);
  const slotWidth = innerWidth / TABS.length;

  useEffect(() => {
    const el = barRef.current;
    if (!el) return;
    const measure = () => setBarWidth(el.clientWidth);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Snap lens cleanly to active tab whenever not scrubbing
  useEffect(() => {
    if (!isScrubbing && slotWidth > 0) {
      rawX.set(activeIdx * slotWidth);
      setScrubIdx(activeIdx);
    }
  }, [activeIdx, slotWidth, isScrubbing, rawX]);

  const indexFromClientX = (clientX: number): { idx: number; clampedLeft: number } => {
    const el = barRef.current;
    if (!el || slotWidth <= 0) return { idx: activeIdx, clampedLeft: 0 };
    const rect = el.getBoundingClientRect();
    const rel = clientX - rect.left - pad;
    const maxLeft = innerWidth - slotWidth;
    const clampedLeft = Math.max(0, Math.min(maxLeft, rel - slotWidth / 2));
    const idx = Math.max(0, Math.min(TABS.length - 1, Math.floor(rel / slotWidth)));
    return { idx, clampedLeft };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    e.currentTarget.setPointerCapture(e.pointerId);
    prevClientXRef.current = e.clientX;
    setIsScrubbing(true);
    rawLensScale.set(1.09);

    const { idx, clampedLeft } = indexFromClientX(e.clientX);
    rawX.set(clampedLeft);
    setScrubIdx(idx);
    lastHapticIdxRef.current = idx;
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isScrubbing) return;
    const dx = Math.abs(e.clientX - prevClientXRef.current);
    prevClientXRef.current = e.clientX;

    // Velocity-proportional liquid glass elongation
    const stretch = Math.min(1.22, 1 + dx * 0.011);
    rawStretch.set(stretch);

    const { idx, clampedLeft } = indexFromClientX(e.clientX);
    rawX.set(clampedLeft);

    if (idx !== lastHapticIdxRef.current) {
      lastHapticIdxRef.current = idx;
      setScrubIdx(idx);
      onChangeTab(TABS[idx].id);
      if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
        try {
          navigator.vibrate(8);
        } catch {
          // Ignore unsupported vibrate
        }
      }
    }
  };

  const finishScrub = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isScrubbing) return;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // Ignore if already released
    }
    const { idx } = indexFromClientX(e.clientX);
    setIsScrubbing(false);
    rawLensScale.set(1);
    rawStretch.set(1);
    setScrubIdx(idx);
    if (slotWidth > 0) rawX.set(idx * slotWidth);
    onChangeTab(TABS[idx].id);
  };

  return (
    <div
      ref={barRef}
      role="tablist"
      aria-label="Ana gezinme çubuğu (dokun veya basılı tutup kaydır)"
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={finishScrub}
      onPointerCancel={finishScrub}
      className={`apple-liquid-glass-bar relative select-none touch-none rounded-[26px] p-[5px] cursor-grab active:cursor-grabbing ${
        isDark ? 'apple-liquid-dark' : 'apple-liquid-light'
      }`}
    >
      {/* Floating Refractive Liquid Glass Droplet Lens */}
      {slotWidth > 0 && (
        <motion.div
          aria-hidden="true"
          className={`apple-liquid-lens pointer-events-none absolute top-[5px] bottom-[5px] left-[5px] rounded-[21px] z-0 ${
            isScrubbing ? 'apple-liquid-lens-active' : ''
          }`}
          style={{
            width: slotWidth,
            x: smoothX,
            scale: smoothLensScale,
            scaleX: smoothStretchX,
            scaleY: smoothStretchY,
          }}
        >
          {/* Specular optical rim gloss */}
          <span className="pointer-events-none absolute inset-x-3 top-[1px] h-[2px] rounded-full bg-gradient-to-r from-transparent via-white/75 to-transparent opacity-85" />
          <span
            className="pointer-events-none absolute inset-0 rounded-[21px] transition-opacity duration-200"
            style={{
              opacity: isScrubbing ? 1 : 0.45,
              background:
                'radial-gradient(ellipse at 50% 0%, rgba(255, 179, 0, 0.28) 0%, transparent 72%)',
            }}
          />
        </motion.div>
      )}

      {/* 4 Uniform Interactive Tab Slots */}
      <div className="relative z-10 grid grid-cols-4">
        {TABS.map((item, idx) => {
          const Icon = item.icon;
          const isCurrent = visualIdx === idx;
          return (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={isCurrent}
              onClick={(e) => {
                // Handled by pointer lifecycle for mouse/touch; keep keyboard activation working cleanly!
                if (e.detail === 0) onChangeTab(item.id);
              }}
              className="min-h-[54px] py-1.5 px-1 rounded-[21px] flex flex-col items-center justify-center gap-0.5 focus:outline-none"
            >
              <motion.div
                animate={{
                  scale: isCurrent ? (isScrubbing ? 1.18 : 1.07) : 0.96,
                  y: isCurrent ? (isScrubbing ? -2 : -0.5) : 0,
                }}
                transition={{ type: 'spring', stiffness: 460, damping: 24 }}
                className={`flex items-center justify-center ${
                  isCurrent
                    ? isDark
                      ? 'text-[#FFB300]'
                      : 'text-[#0D1016]'
                    : 'text-[var(--ink-muted)]'
                }`}
              >
                {item.useBus3D ? (
                  <img
                    src={STUDIO_3D_ASSETS.busIso}
                    alt="Hatlar"
                    draggable={false}
                    className={`w-7 h-6 object-contain transition-all ${
                      isCurrent
                        ? 'drop-shadow-[0_4px_10px_rgba(255,179,0,0.45)] opacity-100'
                        : 'opacity-75 grayscale-[20%]'
                    }`}
                  />
                ) : Icon ? (
                  <Icon className="w-[19px] h-[19px]" strokeWidth={isCurrent ? 2.4 : 2} />
                ) : null}
              </motion.div>

              <motion.span
                animate={{
                  scale: isCurrent && isScrubbing ? 1.06 : 1,
                }}
                className={`text-[10.5px] leading-tight transition-colors ${
                  isCurrent
                    ? isDark
                      ? 'font-extrabold text-[#FFB300]'
                      : 'font-extrabold text-[#0D1016]'
                    : 'font-bold text-[var(--ink-muted)]'
                }`}
              >
                {item.label}
              </motion.span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
