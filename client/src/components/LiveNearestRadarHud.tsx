import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Bus, Footprints, LocateFixed, Navigation, Radio, RefreshCw, TramFront, X } from 'lucide-react';
import type { NearestRadarPayload, NearestRadarStop } from '@shared/types';
import { api } from '../lib/api';
import { formatDistance, KAYSERI_CENTER } from '../lib/format';
import { LineBadge, LiveRadarDot, SWISS_EASE, SWISS_SPRING } from './MotionPrimitives';
import { SplitFlapText } from './SplitFlapText';

interface LiveNearestRadarHudProps {
  open: boolean;
  sheetDetent?: 'peek' | 'half' | 'full';
  userLocation: { lat: number; lng: number } | null;
  gpsState: 'idle' | 'locating' | 'live' | 'fallback';
  onTriggerLocate: () => void;
  onClose: () => void;
  onSelectLine: (code: string, dir?: 1 | 2) => void;
  onRouteToStop: (pt: { lat: number; lng: number; name: string }) => void;
  onRadarUpdated?: (radar: NearestRadarPayload | null) => void;
}

const POLL_INTERVAL_MS = 5500;

/**
 * Instant 1-Tap GPS Focus + Ultra-Fast Auto-Updating Nearest Tram & Bus Live Radar HUD.
 * Polls live KBB vehicle telemetry every 5.5s with a visual pulse progress bar!
 */
export function LiveNearestRadarHud({
  open,
  sheetDetent = 'half',
  userLocation,
  gpsState,
  onTriggerLocate,
  onClose,
  onSelectLine,
  onRouteToStop,
  onRadarUpdated,
}: LiveNearestRadarHudProps) {
  const [radar, setRadar] = useState<NearestRadarPayload | null>(null);
  const [loading, setLoading] = useState(false);
  const [tickKey, setTickKey] = useState(0);
  const lastGoodTramRef = useRef<{ code: string; arrivals: NearestRadarStop['arrivals']; ts: number } | null>(null);
  const lastGoodBusRef = useRef<{ code: string; arrivals: NearestRadarStop['arrivals']; ts: number } | null>(null);
  const lastEmittedRadarKeyRef = useRef<string>('');

  const targetLat = userLocation?.lat ?? KAYSERI_CENTER.lat;
  const targetLng = userLocation?.lng ?? KAYSERI_CENTER.lng;

  const stabilizeStop = (
    incoming: NearestRadarStop | null,
    ref: React.MutableRefObject<{ code: string; arrivals: NearestRadarStop['arrivals']; ts: number } | null>,
  ): NearestRadarStop | null => {
    if (!incoming) return null;
    const now = Date.now();
    if (incoming.arrivals.length > 0) {
      ref.current = { code: incoming.stop.code, arrivals: incoming.arrivals, ts: now };
      return incoming;
    }
    // Hold last-known-good arrivals for up to 35s during transient upstream KBB blips!
    if (ref.current && ref.current.code === incoming.stop.code && now - ref.current.ts < 35_000) {
      const elapsedMin = Math.floor((now - ref.current.ts) / 60_000);
      return {
        ...incoming,
        arrivals: ref.current.arrivals.map((a) => ({ ...a, minutes: Math.max(0, a.minutes - elapsedMin) })),
      };
    }
    return incoming;
  };

  const fetchNow = async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const raw = await api.getNearestRadar(targetLat, targetLng);
      const stabilized: NearestRadarPayload = {
        ...raw,
        nearestTram: stabilizeStop(raw.nearestTram, lastGoodTramRef),
        nearestBus: stabilizeStop(raw.nearestBus, lastGoodBusRef),
      };
      setRadar(stabilized);
      setTickKey((k) => k + 1);

      // Only notify map when stop identities or walk minutes actually change (ZERO 5.5s map marker blinking!)
      const sig = `${stabilized.nearestTram?.stop.code ?? ''}:${stabilized.nearestTram?.walkMin ?? ''}|${stabilized.nearestBus?.stop.code ?? ''}:${stabilized.nearestBus?.walkMin ?? ''}`;
      if (sig !== lastEmittedRadarKeyRef.current) {
        lastEmittedRadarKeyRef.current = sig;
        onRadarUpdated?.(stabilized);
      }
    } catch {
      // keep previous snapshot seamlessly on transient error
    } finally {
      if (!silent) setLoading(false);
    }
  };

  useEffect(() => {
    if (!open) {
      lastEmittedRadarKeyRef.current = '';
      onRadarUpdated?.(null);
      return;
    }
    void fetchNow(false);
    const timer = setInterval(() => void fetchNow(true), POLL_INTERVAL_MS);
    return () => clearInterval(timer);
  }, [open, targetLat, targetLng]);

  const renderStopCard = (
    kind: 'tram' | 'bus',
    item: NearestRadarStop | null,
  ) => {
    const isTram = kind === 'tram';
    if (!item) {
      return (
        <div className="p-2.5 rounded-2xl bg-[var(--bg-subtle)]/70 text-[11px] font-semibold text-[var(--ink-muted)]">
          Yakında {isTram ? 'tramvay istasyonu' : 'otobüs durağı'} bulunamadı.
        </div>
      );
    }

    const soonest = item.arrivals.slice(0, 2);
    return (
      <div className="p-3 rounded-2xl bg-[var(--bg-card)]/90 border border-[var(--border-hairline)] space-y-2">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 text-[10px] font-extrabold uppercase tracking-wider">
              {isTram ? (
                <TramFront className="w-3.5 h-3.5 text-[#D92027]" />
              ) : (
                <Bus className="w-3.5 h-3.5 text-[#0EA5E9]" />
              )}
              <span className={isTram ? 'text-[#D92027]' : 'text-[#0EA5E9]'}>
                {isTram ? 'En Yakın Tramvay' : 'En Yakın Otobüs'}
              </span>
            </div>
            <div className="text-xs font-extrabold text-[var(--ink-primary)] truncate mt-0.5">
              {item.stop.name}
            </div>
            <div className="inline-flex items-center gap-1 text-[10.5px] font-semibold text-[var(--ink-muted)]">
              <Footprints className="w-3 h-3" />
              <span>
                {item.walkMin} dk yürü · {formatDistance(item.stop.distanceM ?? 0)}
              </span>
            </div>
          </div>

          <motion.button
            type="button"
            whileTap={{ scale: 0.92 }}
            onClick={() =>
              onRouteToStop({ lat: item.stop.lat, lng: item.stop.lng, name: item.stop.name })
            }
            className="min-h-[32px] shrink-0 inline-flex items-center gap-1 px-2.5 rounded-xl bg-[#FFB300] text-[#0B0D12] text-[10.5px] font-extrabold shadow-xs"
          >
            <Navigation className="w-3 h-3" /> Yürü
          </motion.button>
        </div>

        {soonest.length > 0 ? (
          <div className="space-y-1.5">
            {soonest.map((a, idx) => (
              <motion.button
                key={`${a.lineCode}-${a.lineDirection}-${a.lastStop}-${idx}`}
                type="button"
                whileTap={{ scale: 0.98 }}
                onClick={() => onSelectLine(a.lineCode, a.lineDirection === 2 ? 2 : 1)}
                className="w-full px-2.5 py-1.5 rounded-xl bg-[var(--bg-subtle)]/85 hover:bg-[var(--bg-subtle)] flex items-center justify-between gap-2 text-left transition-colors"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <LineBadge code={a.lineCode} type={a.stopType} size="sm" />
                  <span className="text-[11px] font-bold text-[var(--ink-primary)] truncate">
                    {a.lastStop || a.lineName}
                  </span>
                </div>
                <div className="shrink-0 flex items-center">
                  <SplitFlapText
                    text={a.minutes <= 0 ? 'ŞİMDİ' : `${a.minutes}DK`}
                    size="sm"
                    live={a.isLive}
                    accent={a.isLive ? 'mint' : 'gold'}
                  />
                </div>
              </motion.button>
            ))}
          </div>
        ) : (
          <div className="flex items-center gap-1.5 flex-wrap">
            <span className="text-[10.5px] font-semibold text-[var(--ink-muted)]">Geçen hatlar:</span>
            {item.lines.slice(0, 5).map((l) => (
              <button key={`${l.code}-${l.direction ?? 0}`} type="button" onClick={() => onSelectLine(l.code, 1)}>
                <LineBadge code={l.code} type={l.type} size="sm" />
              </button>
            ))}
          </div>
        )}
      </div>
    );
  };

  return (
    <>
      {/* 1-Tap Floating Liquid Glass GPS Focus Button (Dynamic safe-area & sheet-detent aware!) */}
      <motion.button
        type="button"
        whileHover={{ scale: 1.05 }}
        whileTap={{ scale: 0.92 }}
        transition={SWISS_SPRING}
        onClick={onTriggerLocate}
        aria-label="Konumuma odaklan ve en yakın canlı durakları göster"
        title="Konumuma odaklan · En yakın canlı durak & tramvay"
        className={`pointer-events-auto fixed md:absolute right-3 md:right-4 ${
          sheetDetent === 'peek'
            ? 'bottom-[calc(158px+var(--safe-bottom))]'
            : sheetDetent === 'full'
              ? 'bottom-[calc(52dvh+14px)] max-md:opacity-0 max-md:pointer-events-none'
              : 'bottom-[calc(52dvh+14px)]'
        } md:bottom-20 z-20 inline-flex items-center gap-2 min-h-[44px] px-3.5 rounded-full transition-all shadow-xl ${
          open
            ? 'bg-[#2F6FEC] text-white border border-white/30 shadow-blue-500/35'
            : 'liquid-glass text-[var(--ink-primary)] hover:border-[#FFB300]/70'
        }`}
      >
        <span className="relative flex items-center justify-center">
          {(gpsState === 'live' || gpsState === 'locating' || open) && (
            <span className="live-radar-ring absolute inset-0 rounded-full bg-current opacity-50" />
          )}
          <LocateFixed className={`relative w-4.5 h-4.5 ${gpsState === 'locating' ? 'animate-spin' : ''}`} />
        </span>
        <span className="text-xs font-extrabold hidden sm:inline">
          {gpsState === 'locating' ? 'Konum Alınıyor...' : 'Konumum & Yakın'}
        </span>
      </motion.button>

      {/* Live Auto-Updating Nearest Tram & Bus Floating Liquid Glass HUD Card */}
      <AnimatePresence>
        {open && (
          <motion.div
            initial={{ opacity: 0, y: 18, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 14, scale: 0.96 }}
            transition={{ duration: 0.24, ease: SWISS_EASE }}
            className="pointer-events-auto fixed md:absolute left-3 right-3 md:left-auto md:right-4 top-[calc(var(--safe-top)+104px)] md:top-[72px] max-h-[calc(100dvh-var(--safe-top)-var(--safe-bottom)-266px)] md:max-h-[calc(100dvh-96px)] md:w-[348px] z-30 flex flex-col rounded-[26px] liquid-glass-sheet overflow-hidden"
          >
            {/* Header + 5.5s Live Countdown Sweep Bar */}
            <div className="shrink-0 px-3.5 pt-3 pb-2.5 border-b border-[var(--border-hairline)] space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="w-7 h-7 rounded-xl bg-[#2F6FEC]/20 text-[#2F6FEC] flex items-center justify-center shrink-0">
                    <Radio className="w-4 h-4" />
                  </span>
                  <div className="min-w-0">
                    <div className="text-xs font-extrabold text-[var(--ink-primary)] truncate">
                      {gpsState === 'live' ? 'Konumuna En Yakın Canlı Araç' : 'En Yakın Canlı Duraklar'}
                    </div>
                    <div className="flex items-center gap-1.5 text-[10px] font-mono-num font-bold text-[var(--live-green)]">
                      <LiveRadarDot active size="sm" />
                      <span>
                        Canlı · {radar?.clockHHMMSS ?? 'güncelleniyor'}
                        {gpsState === 'fallback' ? ' · Meydan' : ''}
                      </span>
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-1 shrink-0">
                  <motion.button
                    type="button"
                    whileTap={{ scale: 0.88, rotate: 90 }}
                    onClick={() => void fetchNow(false)}
                    aria-label="Şimdi yenile"
                    className="w-8 h-8 rounded-full bg-[var(--bg-subtle)] flex items-center justify-center text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
                  </motion.button>
                  <motion.button
                    type="button"
                    whileTap={{ scale: 0.88 }}
                    onClick={onClose}
                    aria-label="Canlı radarı kapat"
                    className="w-8 h-8 rounded-full bg-[var(--bg-subtle)] flex items-center justify-center text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]"
                  >
                    <X className="w-3.5 h-3.5" />
                  </motion.button>
                </div>
              </div>

              {/* Smooth 5.5s Live Auto-Refresh Progress Line */}
              <div className="h-[2.5px] w-full rounded-full bg-[var(--border-hairline)] overflow-hidden">
                <motion.div
                  key={tickKey}
                  initial={{ scaleX: 0 }}
                  animate={{ scaleX: 1 }}
                  transition={{ duration: POLL_INTERVAL_MS / 1000, ease: 'linear' }}
                  style={{ transformOrigin: 'left center' }}
                  className="h-full w-full bg-gradient-to-r from-[#2F6FEC] via-[#3FD47A] to-[#FFB300]"
                />
              </div>
            </div>

            <div className="flex-1 min-h-0 p-3 space-y-2 overflow-y-auto rota-scroll">
              {loading && !radar ? (
                <div className="space-y-2">
                  <div className="h-24 rounded-2xl shimmer-block" />
                  <div className="h-24 rounded-2xl shimmer-block" />
                </div>
              ) : (
                <>
                  {renderStopCard('tram', radar?.nearestTram ?? null)}
                  {renderStopCard('bus', radar?.nearestBus ?? null)}
                </>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}
