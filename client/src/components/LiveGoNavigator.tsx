import { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  Award,
  Bell,
  BellOff,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Footprints,
  Navigation,
  X,
} from 'lucide-react';
import type { RouteItinerary } from '@shared/types';
import { formatDistance, getLineColor } from '../lib/format';
import { AnimatedTransitStrip } from './AnimatedTransitStrip';
import { logTripToPassport } from './KayseriPassport';
import { LineBadge, LiveRadarDot, SWISS_EASE, TactileSlider } from './MotionPrimitives';
import { SplitFlapText } from './SplitFlapText';

interface LiveGoNavigatorProps {
  itinerary: RouteItinerary;
  onExit: () => void;
  isDark: boolean;
}

export function LiveGoNavigator({ itinerary, onExit }: LiveGoNavigatorProps) {
  const [legIdx, setLegIdx] = useState(0);
  const [stopOffset, setStopOffset] = useState(0);
  const [alertsEnabled, setAlertsEnabled] = useState(false);
  const [gpsStatus, setGpsStatus] = useState<'idle' | 'tracking' | 'denied'>('idle');
  const [stampedToast, setStampedToast] = useState<string | null>(null);

  const leg = itinerary.legs[legIdx] ?? itinerary.legs[0];
  const stops = leg?.intermediateStops ?? [];
  const totalStops = Math.max(1, stops.length - 1);
  const remainingStops = leg?.mode === 'WALK' ? 0 : Math.max(0, totalStops - stopOffset);
  const isGetOffSoon = leg?.mode !== 'WALK' && remainingStops > 0 && remainingStops <= 2;
  const isGetOffNow = leg?.mode !== 'WALK' && stops.length > 0 && remainingStops === 0;

  useEffect(() => {
    setStopOffset(0);
  }, [legIdx]);

  useEffect(() => {
    if (!('geolocation' in navigator)) return;
    const watchId = navigator.geolocation.watchPosition(
      (pos) => {
        setGpsStatus('tracking');
        if (leg?.mode !== 'WALK' && stops.length > 1) {
          let bestIdx = 0;
          let bestD = Infinity;
          for (let i = 0; i < stops.length; i++) {
            const dLat = stops[i].lat - pos.coords.latitude;
            const dLng = stops[i].lng - pos.coords.longitude;
            const d2 = dLat * dLat + dLng * dLng;
            if (d2 < bestD) {
              bestD = d2;
              bestIdx = i;
            }
          }
          if (bestD < 0.000025) setStopOffset(bestIdx);
        }
      },
      () => setGpsStatus('denied'),
      { enableHighAccuracy: true, maximumAge: 5000 },
    );
    return () => navigator.geolocation.clearWatch(watchId);
  }, [leg, stops]);

  useEffect(() => {
    if (!alertsEnabled || !('Notification' in window) || Notification.permission !== 'granted') return;
    if (isGetOffNow) {
      new Notification('Rota38 — İniş Durağı!', { body: `${leg.to.name} durağında inin.` });
    } else if (remainingStops === 2) {
      new Notification('Rota38 — Hazırlanın', { body: `${leg.to.name} durağına 2 durak kaldı.` });
    }
  }, [alertsEnabled, isGetOffNow, remainingStops, leg?.to.name]);

  const toggleAlerts = async () => {
    if (!('Notification' in window)) return;
    if (Notification.permission === 'granted') {
      setAlertsEnabled((v) => !v);
      return;
    }
    const perm = await Notification.requestPermission();
    if (perm === 'granted') setAlertsEnabled(true);
  };

  const completeAndStamp = () => {
    const res = logTripToPassport(itinerary);
    const msg =
      res.newlyUnlocked.length > 0
        ? `Pasaport mührü açıldı: ${res.newlyUnlocked[0]}!`
        : 'Yolculuk Kayseri Pasaportuna işlendi ✓';
    setStampedToast(msg);
    setTimeout(() => onExit(), 1300);
  };

  if (!leg) return null;
  const legColor = getLineColor(leg.lineCode, leg.mode);
  const estRemMin = Math.max(
    1,
    leg.mode === 'WALK'
      ? Math.round(leg.durationSec / 60)
      : Math.round((leg.durationSec / 60) * (remainingStops / Math.max(1, totalStops))),
  );
  const upcomingStops = stops.slice(stopOffset + 1, stopOffset + 5);

  return (
    <div className="space-y-3.5">
      {/* Rotri Dynamic Island Live Activity Bar */}
      <div className="flex items-center justify-between px-3.5 py-2.5 rounded-full bg-[#0B0D12] border border-white/12 text-white shadow-lg">
        <div className="flex items-center gap-2.5">
          <LiveRadarDot active={gpsStatus === 'tracking' || true} size="md" />
          <span className="text-[11px] font-extrabold tracking-wider uppercase text-[#FFB300]">
            CANLI REHBER
          </span>
          <span className="font-mono-num text-[11px] opacity-65">
            {legIdx + 1}/{itinerary.legs.length}
          </span>
        </div>
        <div className="flex items-center gap-1.5">
          <motion.button
            type="button"
            whileTap={{ scale: 0.9 }}
            onClick={toggleAlerts}
            title="İniş Bildirimi"
            className={`p-1.5 rounded-full transition-colors ${
              alertsEnabled ? 'bg-[#3FD47A]/25 text-[#3FD47A]' : 'bg-white/10 text-white/75'
            }`}
          >
            {alertsEnabled ? <Bell className="w-3.5 h-3.5" /> : <BellOff className="w-3.5 h-3.5" />}
          </motion.button>
          <motion.button
            type="button"
            whileTap={{ scale: 0.9 }}
            onClick={onExit}
            className="p-1.5 rounded-full bg-white/10 text-white/80 hover:bg-white/20"
            aria-label="Kapat"
          >
            <X className="w-3.5 h-3.5" />
          </motion.button>
        </div>
      </div>

      {/* Stamp Unlocked Toast */}
      <AnimatePresence>
        {stampedToast && (
          <motion.div
            initial={{ opacity: 0, scale: 0.92, y: -8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0 }}
            className="p-3.5 rounded-2xl bg-[#182A5E] seljuk-guilloche border border-[#FFB300]/50 text-white text-xs font-extrabold flex items-center gap-2 shadow-xl"
          >
            <Award className="w-4.5 h-4.5 text-[#FFB300] shrink-0" />
            <span>{stampedToast}</span>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Urgent Get-Off Alert Pill */}
      <AnimatePresence>
        {(isGetOffSoon || isGetOffNow) && (
          <motion.div
            initial={{ opacity: 0, scale: 0.94, y: -8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.94 }}
            transition={{ duration: 0.24, ease: SWISS_EASE }}
            className={`p-3.5 rounded-2xl text-white font-extrabold text-xs flex items-center gap-2.5 shadow-lg ${
              isGetOffNow ? 'bg-[#FF3B4D]' : 'bg-[#D97706]'
            }`}
          >
            <CheckCircle2 className="w-4.5 h-4.5 shrink-0" />
            <span>
              {isGetOffNow
                ? `Bu durakta inin: ${leg.to.name}`
                : `Hazırlanın — ${leg.to.name} durağına ${remainingStops} durak kaldı!`}
            </span>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Rotri Lock-Screen Style Frosted Alighting Target Card + Solari Countdown */}
      <motion.div
        key={legIdx}
        initial={{ opacity: 0, x: 14 }}
        animate={{ opacity: 1, x: 0 }}
        transition={{ duration: 0.24, ease: SWISS_EASE }}
        className="rounded-3xl bg-[#111520] border border-white/12 text-white overflow-hidden shadow-xl"
      >
        <div className="p-4 space-y-3">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0 space-y-1">
              <div className="flex items-center gap-2">
                {leg.mode === 'WALK' ? (
                  <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#2F6FEC]/25 text-[#8FB4FF] text-xs font-extrabold">
                    <Footprints className="w-3.5 h-3.5" /> YÜRÜYÜŞ
                  </span>
                ) : (
                  <LineBadge code={leg.lineCode ?? '?'} type={leg.mode} size="md" />
                )}
                <span className="text-[11px] font-bold text-white/65 truncate">
                  {leg.mode === 'WALK' ? formatDistance(leg.distanceM) : `${leg.headsign || ''} yönü`}
                </span>
              </div>

              <div className="text-[17px] font-extrabold leading-tight tracking-tight pt-0.5">
                {leg.mode === 'WALK' ? `${leg.to.name} noktasına yürü` : `${leg.to.name} durağında in`}
              </div>
              <div className="text-[11.5px] font-semibold text-white/70">
                {leg.mode === 'WALK'
                  ? `Varış ~${leg.endTime}`
                  : `${remainingStops} durak kaldı · Şu an: ${stops[stopOffset]?.name ?? leg.from.name}`}
              </div>
            </div>

            <div className="flex flex-col items-end gap-1 shrink-0">
              <SplitFlapText
                text={`${estRemMin}DK`}
                size="md"
                live={Boolean(leg.isLive)}
                accent={isGetOffNow ? 'mint' : 'gold'}
                onDark
              />
              <span className="font-mono-num text-[10.5px] text-white/60">~{leg.endTime}</span>
            </div>
          </div>

          {/* Panoramic Erciyes & Kayseri Cultural Skyline Vehicle Strip */}
          {leg.mode !== 'WALK' && (
            <AnimatedTransitStrip
              mode={leg.mode === 'TRAMVAY' ? 'TRAMVAY' : 'BUS'}
              lineCode={leg.lineCode ?? '286'}
              color={legColor}
              stopLabels={stops.map((s) => s.name)}
              activeStopIndex={stopOffset}
              isLive={Boolean(leg.isLive)}
              isDark={true}
            />
          )}

          {/* Continuous Colored Vertical Remaining Stops Rail (Rotri #04) */}
          {leg.mode !== 'WALK' && upcomingStops.length > 0 && (
            <div className="pt-1 space-y-1.5">
              {upcomingStops.map((st, idx) => {
                const isAlight = st.name === leg.to.name || stopOffset + 1 + idx === stops.length - 1;
                return (
                  <div key={`${st.code}-${idx}`} className="flex items-center justify-between gap-2 text-xs">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span
                        className={`rounded-full shrink-0 ${isAlight ? 'w-3 h-3 ring-4 ring-[#FFB300]/25' : 'w-2 h-2'}`}
                        style={{ backgroundColor: isAlight ? '#FFB300' : legColor }}
                      />
                      <span className={`truncate ${isAlight ? 'font-extrabold text-[#FFB300]' : 'font-medium text-white/80'}`}>
                        {st.name}
                      </span>
                    </div>
                    <span className="font-mono-num text-[10.5px] text-white/55 shrink-0">{st.estTime}</span>
                  </div>
                );
              })}
            </div>
          )}

          {leg.mode === 'WALK' && leg.walkSteps && leg.walkSteps.length > 0 && (
            <div className="space-y-1.5 pt-1 border-t border-white/10">
              {leg.walkSteps.slice(0, 4).map((st, idx) => (
                <div key={idx} className="flex items-center justify-between text-xs font-medium text-white/80">
                  <span className="inline-flex items-center gap-1.5 truncate">
                    <Navigation className="w-3 h-3 text-[#8FB4FF] shrink-0" />
                    {st.instruction}
                  </span>
                  <span className="font-mono-num text-[11px] font-bold text-white/60 shrink-0 ml-2">
                    {formatDistance(st.distanceM)}
                  </span>
                </div>
              ))}
            </div>
          )}

          {leg.mode !== 'WALK' && stops.length > 1 && (
            <div className="pt-1 border-t border-white/10">
              <div className="flex items-center justify-between text-[10.5px] font-bold text-white/60 mb-1">
                <span>Durak ilerlemesi (GPS / Manuel)</span>
                <span className="font-mono-num">
                  {stopOffset + 1}/{stops.length}
                </span>
              </div>
              <TactileSlider
                min={0}
                max={stops.length - 1}
                value={stopOffset}
                onChange={setStopOffset}
                accentColor={legColor}
                ariaLabel="Durak ilerlemesi"
              />
            </div>
          )}
        </div>
      </motion.div>

      {/* Stepper Controls */}
      <div className="grid grid-cols-2 gap-2.5">
        <motion.button
          type="button"
          whileTap={{ scale: 0.96 }}
          disabled={legIdx === 0}
          onClick={() => setLegIdx((i) => Math.max(0, i - 1))}
          className="py-3 rounded-2xl tactile-card text-xs font-extrabold flex items-center justify-center gap-1 disabled:opacity-40"
        >
          <ChevronLeft className="w-4 h-4" /> Önceki
        </motion.button>
        {legIdx < itinerary.legs.length - 1 ? (
          <motion.button
            type="button"
            whileTap={{ scale: 0.96 }}
            onClick={() => setLegIdx((i) => Math.min(itinerary.legs.length - 1, i + 1))}
            className="py-3 rounded-2xl bg-[var(--accent-primary)] text-white text-xs font-extrabold flex items-center justify-center gap-1 shadow-md"
          >
            Sonraki Adım <ChevronRight className="w-4 h-4" />
          </motion.button>
        ) : (
          <motion.button
            type="button"
            whileTap={{ scale: 0.96 }}
            onClick={completeAndStamp}
            className="py-3 rounded-2xl bg-[#FFB300] text-[#0B0D12] text-xs font-extrabold flex items-center justify-center gap-1.5 shadow-md"
          >
            <Award className="w-4 h-4" /> Tamamla & Mühürle
          </motion.button>
        )}
      </div>
    </div>
  );
}
