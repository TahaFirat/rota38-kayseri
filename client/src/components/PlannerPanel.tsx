import { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  Accessibility,
  AlertTriangle,
  ArrowLeft,
  ArrowUpDown,
  BarChart3,
  Briefcase,
  ChevronDown,
  ChevronRight,
  Clock,
  Footprints,
  GraduationCap,
  Home,
  Info,
  Navigation,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  Snowflake,
  TrainFront,
} from 'lucide-react';
import type {
  DepartureWindowResponse,
  ErciyesFacultyItem,
  FareProfile,
  RouteItinerary,
  RoutePlanResponse,
  RoutePreference,
  TramCorridorNetwork,
  WalkPace,
} from '@shared/types';
import { api } from '../lib/api';
import {
  formatDistance,
  formatDuration,
  formatStopCode,
  formatTry,
  getLineColor,
  KAYSERI_CENTER,
  type UserPrefs,
} from '../lib/format';
import { AnimatedTransitStrip } from './AnimatedTransitStrip';
import { CommuteAlarmCard } from './CommuteAlarmCard';
import { DepartureWindowChart } from './DepartureWindowChart';
import {
  AnimatedNumber,
  LineBadge,
  LiveRadarDot,
  ProportionalBar,
  SegmentedControl,
  StaggerItem,
  StaggerList,
  SWISS_EASE,
  SWISS_SPRING,
} from './MotionPrimitives';
import { MultiStopPlanner } from './MultiStopPlanner';
import { PlaceSearchInput, type SelectedPlace } from './PlaceSearchInput';
import { AnimatedRouteLoader, STUDIO_3D_ASSETS, StudioVehicleThumb } from './VehicleArt';

interface PlannerPanelProps {
  from: SelectedPlace | null;
  to: SelectedPlace | null;
  onChangeFrom: (p: SelectedPlace | null) => void;
  onChangeTo: (p: SelectedPlace | null) => void;
  userLocation: { lat: number; lng: number } | null;
  onRequestLocation: () => void;
  userPrefs: UserPrefs;
  onSaveHomeWork: (kind: 'home' | 'work', place: SelectedPlace) => void;
  activeItinerary: RouteItinerary | null;
  onSelectItinerary: (itinerary: RouteItinerary | null) => void;
  onStartGoMode: (itinerary: RouteItinerary) => void;
  onSelectLine: (code: string) => void;
  onScrollTop?: () => void;
  tramNetwork: TramCorridorNetwork | null;
  faculties: ErciyesFacultyItem[];
  isDark: boolean;
}

const PREF_CHIPS: Array<{ id: RoutePreference; label: string; icon?: typeof Snowflake }> = [
  { id: 'fastest', label: 'En Hızlı' },
  { id: 'fewest_transfers', label: 'Aktarmasız' },
  { id: 'least_walking', label: 'Az Yürüme' },
  { id: 'rail_preferred', label: 'Tramvay', icon: TrainFront },
  { id: 'winter_safe', label: 'Kış Modu', icon: Snowflake },
  { id: 'accessible', label: 'Erişilebilir', icon: Accessibility },
];

const ARRIVE_PRESETS = ['08:30', '09:00', '10:00', '13:00'];

const TRAM_SHORT_LABELS: Record<string, string> = {
  T1: 'Organize',
  T2: 'Talas',
  T3: 'İldem 5',
  T4: 'Anayurt',
};

const BENTO_DESTINATIONS: Array<{
  label: string;
  sub: string;
  name: string;
  lat: number;
  lng: number;
  accent: string;
  art3d: string;
}> = [
  { label: 'Erciyes Üni.', sub: '286 · T2 · 555', name: 'Erciyes Üniversitesi', lat: 38.7062, lng: 35.5268, accent: '#2563EB', art3d: STUDIO_3D_ASSETS.busIso },
  { label: 'Erciyes Dağı', sub: 'Hat 4 · 830 Tekir', name: 'Erciyes Kayak Merkezi (Tekir Kapı)', lat: 38.54055, lng: 35.52844, accent: '#FFB300', art3d: STUDIO_3D_ASSETS.erciyesIso },
  { label: 'Hunat & Kale', sub: 'T1–T4 · 286', name: 'Hunat Hatun Camii & Külliyesi', lat: 38.7208, lng: 35.4914, accent: '#D97706', art3d: STUDIO_3D_ASSETS.hunatCamii },
  { label: 'Otogar', sub: 'T1 · T3 · 680', name: 'Kayseri Şehirlerarası Otogar', lat: 38.7487, lng: 35.4015, accent: '#D92027', art3d: STUDIO_3D_ASSETS.tramIso },
  { label: 'Şehir Hast.', sub: 'T3 · 286 · 642', name: 'Kayseri Şehir Hastanesi', lat: 38.7695, lng: 35.4125, accent: '#16A34A', art3d: STUDIO_3D_ASSETS.hospitalIso },
  { label: 'Forum AVM', sub: 'T1–T4 · Merkez', name: 'Forum Kayseri AVM', lat: 38.7270, lng: 35.5065, accent: '#0EA5E9', art3d: STUDIO_3D_ASSETS.mallIso },
];

function isErciyesCampusDest(place: SelectedPlace | null): boolean {
  if (!place) return false;
  if (/erciyes|fakülte|tıp|mühendislik|rektörlük|fen|ilahiyat|teknopark/i.test(place.name)) return true;
  return place.lat >= 38.698 && place.lat <= 38.716 && place.lng >= 35.518 && place.lng <= 35.548;
}

export function PlannerPanel({
  from,
  to,
  onChangeFrom,
  onChangeTo,
  userLocation,
  onRequestLocation,
  userPrefs,
  onSaveHomeWork,
  activeItinerary,
  onSelectItinerary,
  onStartGoMode,
  onSelectLine,
  onScrollTop,
  tramNetwork,
  faculties,
  isDark,
}: PlannerPanelProps) {
  const [subMode, setSubMode] = useState<'ab' | 'multistop'>('ab');
  const [preference, setPreference] = useState<RoutePreference>('fastest');
  const [walkPace, setWalkPace] = useState<WalkPace>('normal');
  const [fareProfile, setFareProfile] = useState<FareProfile>('ogrenci');
  const [timeMode, setTimeMode] = useState<'now' | 'departAt' | 'arriveBy'>('now');
  const [timeHHMM, setTimeHHMM] = useState('09:00');
  const [maxWalkOverride, setMaxWalkOverride] = useState<number | undefined>(undefined);
  const [maxTransfersOverride, setMaxTransfersOverride] = useState<number | undefined>(undefined);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [response, setResponse] = useState<RoutePlanResponse | null>(null);
  const [detailOpen, setDetailOpen] = useState(false);
  const [expandedLegIdx, setExpandedLegIdx] = useState<number | null>(null);
  const [showFilters, setShowFilters] = useState(false);

  const [showWindowChart, setShowWindowChart] = useState(false);
  const [windowData, setWindowData] = useState<DepartureWindowResponse | null>(null);
  const [windowLoading, setWindowLoading] = useState(false);

  useEffect(() => {
    if (subMode !== 'ab' || !from || !to) {
      if (!to) {
        setResponse(null);
        setDetailOpen(false);
      }
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);

    api
      .planRoute({
        from,
        to,
        timeMode,
        timeHHMM: timeMode !== 'now' ? timeHHMM : undefined,
        preference,
        walkPace,
        fareProfile,
        maxWalkMeters: maxWalkOverride,
        maxTransfers: maxTransfersOverride,
      })
      .then((res) => {
        if (cancelled) return;
        setResponse(res);
        setExpandedLegIdx(null);
        onSelectItinerary(res.itineraries[0] ?? null);
      })
      .catch((e) => {
        if (!cancelled) setError(e instanceof Error ? e.message : 'Rota hesaplanamadı');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [
    subMode,
    from?.lat,
    from?.lng,
    to?.lat,
    to?.lng,
    preference,
    walkPace,
    fareProfile,
    timeMode,
    timeHHMM,
    maxWalkOverride,
    maxTransfersOverride,
  ]);

  // Fetch "Ne Zaman Çıkayım?" 3-hour departure bar chart when opened
  useEffect(() => {
    if (!showWindowChart || !from || !to) return;
    let cancelled = false;
    setWindowLoading(true);
    api
      .getDepartureWindow({
        from,
        to,
        timeMode,
        timeHHMM: timeMode !== 'now' ? timeHHMM : undefined,
        preference,
        walkPace,
        maxWalkMeters: maxWalkOverride,
        maxTransfers: maxTransfersOverride,
      })
      .then((res) => {
        if (!cancelled) setWindowData(res);
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setWindowLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [showWindowChart, from?.lat, from?.lng, to?.lat, to?.lng, timeMode, timeHHMM, preference, walkPace]);

  const swapEndpoints = () => {
    const prevFrom = from;
    onChangeFrom(to);
    onChangeTo(prevFrom);
    setDetailOpen(false);
  };

  const quickRouteTo = (dest: SelectedPlace) => {
    if (!from) {
      onChangeFrom(
        userLocation
          ? { name: 'Konumum', lat: userLocation.lat, lng: userLocation.lng }
          : { name: KAYSERI_CENTER.name, lat: KAYSERI_CENTER.lat, lng: KAYSERI_CENTER.lng },
      );
    }
    setDetailOpen(false);
    onChangeTo(dest);
    onScrollTop?.();
  };

  const openItineraryDetail = (it: RouteItinerary) => {
    onSelectItinerary(it);
    setExpandedLegIdx(null);
    setDetailOpen(true);
    onScrollTop?.();
  };

  const primaryTransitLeg = activeItinerary?.legs.find((l) => l.mode !== 'WALK') ?? null;
  const showFacultyBar = isErciyesCampusDest(to) && faculties.length > 0;
  const totalOptions = response?.itineraries.length ?? 0;

  return (
    <div className="space-y-3">
      {/* Plain-Turkish 2-Mode Switcher */}
      <SegmentedControl
        layoutId="planner-submode-pill"
        value={subMode}
        onChange={(next) => {
          setSubMode(next);
          setDetailOpen(false);
          onScrollTop?.();
        }}
        options={[
          { id: 'ab', label: 'Tek Rota' },
          { id: 'multistop', label: 'Çoklu Durak (Tur)' },
        ]}
      />

      {subMode === 'multistop' ? (
        <motion.div
          key="multistop"
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.2, ease: SWISS_EASE }}
        >
          <MultiStopPlanner
            userLocation={userLocation}
            preference={preference}
            walkPace={walkPace}
            fareProfile={fareProfile}
            onFocusItinerary={onSelectItinerary}
          />
        </motion.div>
      ) : detailOpen && activeItinerary && !loading ? (
        /* DEDICATED ROUTE DETAIL VIEW: Instant, deadlock-free open (zero AnimatePresence wait!) */
        <motion.div
          key={`detail-${activeItinerary.id}`}
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.2, ease: SWISS_EASE }}
          className="space-y-3.5"
        >
            <div className="flex items-center justify-between gap-2">
              <motion.button
                type="button"
                whileTap={{ scale: 0.94 }}
                onClick={() => {
                  setDetailOpen(false);
                  onScrollTop?.();
                }}
                className="min-h-[40px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full tactile-card text-xs font-extrabold text-[var(--ink-primary)]"
              >
                <ArrowLeft className="w-4 h-4 text-[#FFB300]" />
                <span>Diğer Seçenekler ({totalOptions})</span>
              </motion.button>

              <span className="font-mono-num text-xs font-extrabold px-3 py-1.5 rounded-full bg-[var(--bg-subtle)] text-[var(--ink-primary)]">
                {formatTry(activeItinerary.fare.totalTry)}
              </span>
            </div>

            {/* Killer Feature: Plain-Turkish Wake-Up & Leave-Home Calculator */}
            <CommuteAlarmCard itinerary={activeItinerary} onStartGoMode={onStartGoMode} />

            {/* Panoramic Studio 3D Kayseri + Gliding Bus/Tram Scene */}
            {primaryTransitLeg && (
              <AnimatedTransitStrip
                mode={primaryTransitLeg.mode === 'TRAMVAY' ? 'TRAMVAY' : 'BUS'}
                lineCode={primaryTransitLeg.lineCode ?? '286'}
                color={getLineColor(primaryTransitLeg.lineCode, primaryTransitLeg.mode)}
                stopLabels={
                  primaryTransitLeg.intermediateStops?.map((s) => s.name) ?? [
                    primaryTransitLeg.from.name,
                    primaryTransitLeg.to.name,
                  ]
                }
                isLive={Boolean(primaryTransitLeg.isLive)}
                isDark={isDark}
              />
            )}

            {/* Honest ERÜ Campus Ring Continuation Note */}
            {activeItinerary.campusRingHint && (
              <div className="p-3.5 rounded-2xl tactile-card border-[#14B8A6]/40 flex items-start gap-2.5 text-xs">
                <Info className="w-4 h-4 text-[#14B8A6] shrink-0 mt-0.5" />
                <div className="text-[var(--ink-secondary)] leading-relaxed font-medium">
                  <strong className="text-[var(--ink-primary)] font-extrabold">Fakülte içi devam: </strong>
                  {activeItinerary.campusRingHint.replace(/^Fakülte içi devam:\s*/i, '')}
                </div>
              </div>
            )}

            {/* Step-by-Step Plain-Turkish Journey Instructions */}
            <div className="space-y-2">
              <div className="px-0.5 text-xs font-extrabold text-[var(--ink-primary)]">
                Adım Adım Yol Tarifi
              </div>

              {activeItinerary.legs.map((leg, i) => {
                const isWalk = leg.mode === 'WALK';
                const isFinalLeg = i === activeItinerary.legs.length - 1;
                const color = getLineColor(leg.lineCode, leg.mode);
                const stopCount = Math.max(0, (leg.intermediateStops?.length ?? 2) - 1);
                const isOpen = expandedLegIdx === i;
                const cleanToCode = formatStopCode(leg.to.stopCode);
                const cleanFromCode = formatStopCode(leg.from.stopCode);

                return (
                  <div key={i} className="space-y-2">
                    {!isWalk && (leg.transferInfo || leg.transferRisk) && (
                      <div
                        className={`p-3 rounded-2xl text-xs space-y-1.5 border ${
                          (leg.transferInfo?.risk ?? leg.transferRisk) === 'tight'
                            ? 'bg-[var(--warn-amber-soft)] border-[var(--warn-amber)]/40 text-[var(--warn-amber)]'
                            : 'bg-[var(--live-green-soft)] border-[var(--live-green)]/35 text-[var(--live-green)]'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2 font-extrabold">
                          <span className="inline-flex items-center gap-1.5">
                            {(leg.transferInfo?.risk ?? leg.transferRisk) === 'tight' ? (
                              <ShieldAlert className="w-4 h-4 shrink-0" />
                            ) : (
                              <ShieldCheck className="w-4 h-4 shrink-0" />
                            )}
                            {leg.transferInfo ? (
                              <span>
                                {leg.transferInfo.previousMode === 'TRAMVAY'
                                  ? `${leg.transferInfo.previousLineCode} tramvayından inince`
                                  : `${leg.transferInfo.previousLineCode} otobüsünden inince`}{' '}
                                {leg.transferInfo.waitMin <= 0
                                  ? `${leg.lineCode} hemen geliyor`
                                  : `${leg.transferInfo.waitMin} dk sonra ${leg.lineCode} geliyor`}
                              </span>
                            ) : (
                              <span>
                                {leg.transferRisk === 'tight'
                                  ? `Hızlı aktarma (${Math.max(1, Math.round((leg.transferSlackSec ?? 0) / 60))} dk bekleme)`
                                  : `Rahat aktarma (${Math.max(1, Math.round((leg.transferSlackSec ?? 0) / 60))} dk bekleme)`}
                              </span>
                            )}
                          </span>
                          <span className="font-mono-num text-[11px] shrink-0">
                            {leg.transferInfo?.boardAt ?? leg.startTime}
                          </span>
                        </div>

                        {leg.transferInfo && (
                          <div className="flex items-center justify-between gap-2 text-[11px] font-semibold text-[var(--ink-secondary)]">
                            <span className="truncate">
                              {leg.transferInfo.alightedAt} iniş
                              {leg.transferInfo.walkMin > 0
                                ? ` · ${leg.transferInfo.walkMin} dk (${formatDistance(leg.transferInfo.walkM)}) yürü · ${leg.transferInfo.arrivedAtStopAt} duraktasın`
                                : ' · Aynı duraktan aktarma'}
                            </span>
                            {leg.transferInfo.isLive && (
                              <span className="inline-flex items-center gap-1 text-[10px] font-extrabold text-[var(--live-green)] shrink-0">
                                <LiveRadarDot active size="sm" /> Canlı
                              </span>
                            )}
                          </div>
                        )}

                        {(leg.transferInfo?.backupAt || leg.backupDepartureAfter) && (
                          <div className="text-[10.5px] font-bold opacity-85">
                            Kaçırırsan bir sonraki {leg.lineCode}:{' '}
                            <span className="font-mono-num">
                              {leg.transferInfo?.backupAt ?? leg.backupDepartureAfter}
                            </span>
                            {leg.transferInfo?.backupExtraMin
                              ? ` (+${leg.transferInfo.backupExtraMin} dk)`
                              : ''}
                          </div>
                        )}
                      </div>
                    )}

                    <motion.div
                      initial={{ opacity: 0, y: 6 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{ delay: i * 0.04, duration: 0.22, ease: SWISS_EASE }}
                      className="rounded-2xl p-3.5 tactile-card"
                      style={{
                        background: isDark
                          ? `linear-gradient(135deg, ${color}2e 0%, #131b31 78%)`
                          : `linear-gradient(135deg, ${color}0e 0%, #ffffff 78%)`,
                        borderColor: `${color}44`,
                      }}
                    >
                      <div className="flex items-stretch gap-3">
                        <div className="flex flex-col items-center pt-1 shrink-0">
                          <span
                            className="w-3.5 h-3.5 rounded-full shrink-0"
                            style={{
                              backgroundColor: isWalk ? 'var(--bg-card)' : color,
                              border: `2.5px solid ${color}`,
                            }}
                          />
                          <span
                            className={`w-0.5 flex-1 min-h-[28px] mt-1 rounded-full ${
                              isWalk ? 'walk-rail-animated' : ''
                            }`}
                            style={!isWalk ? { backgroundColor: color, opacity: 0.9 } : undefined}
                          />
                        </div>

                        <div className="min-w-0 flex-1 space-y-1.5">
                          <div className="flex items-center justify-between gap-2">
                            {isWalk ? (
                              <span className="inline-flex items-center gap-1.5 text-xs font-extrabold text-[var(--track-blue)]">
                                <Footprints className="w-3.5 h-3.5" />
                                {formatDuration(leg.durationSec)} yürü · {formatDistance(leg.distanceM)}
                              </span>
                            ) : (
                              <div className="flex items-center gap-2 min-w-0">
                                <button
                                  type="button"
                                  onClick={() => leg.lineCode && onSelectLine(leg.lineCode)}
                                  className="min-h-[32px] inline-flex items-center hover:scale-105 transition-transform"
                                >
                                  <LineBadge code={leg.lineCode ?? '?'} type={leg.mode} size="sm" />
                                </button>
                                <span className="text-xs font-extrabold text-[var(--ink-primary)] truncate">
                                  {leg.headsign || leg.lineName} yönü
                                </span>
                              </div>
                            )}
                            <span className="font-mono-num text-xs font-extrabold text-[var(--ink-primary)] shrink-0">
                              {leg.startTime}
                            </span>
                          </div>

                          {isWalk ? (
                            <div className="text-xs font-medium text-[var(--ink-secondary)] leading-snug">
                              <strong className="font-bold text-[var(--ink-primary)]">{leg.to.name}</strong>
                              {cleanToCode && !isFinalLeg && (
                                <span className="font-mono-num text-[10.5px] opacity-65 ml-1">{cleanToCode}</span>
                              )}{' '}
                              {isFinalLeg ? 'hedefine yürü' : 'durağına yürü'}
                              <span className="text-[11px] text-[var(--ink-muted)] ml-1.5 font-mono-num">
                                (Varış {leg.endTime})
                              </span>
                            </div>
                          ) : (
                            <div className="space-y-2">
                              <div className="text-xs text-[var(--ink-secondary)] leading-snug">
                                <strong className="font-bold text-[var(--ink-primary)]">{leg.from.name}</strong>
                                {cleanFromCode && (
                                  <span className="font-mono-num text-[10.5px] opacity-65 ml-1">{cleanFromCode}</span>
                                )}{' '}
                                durağından bin →{' '}
                                <strong className="font-bold text-[var(--ink-primary)]">{leg.to.name}</strong>
                                {cleanToCode && (
                                  <span className="font-mono-num text-[10.5px] opacity-65 ml-1">{cleanToCode}</span>
                                )}{' '}
                                durağında in{' '}
                                <span className="font-mono-num text-[11px] font-bold text-[var(--ink-primary)]">
                                  ({leg.endTime})
                                </span>
                              </div>

                              <div className="flex items-center justify-between gap-2 text-[11px]">
                                <div className="flex items-center gap-2 flex-wrap">
                                  <span
                                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10.5px] font-extrabold ${
                                      leg.isLive ? 'eta-live-pill' : 'eta-sched-pill'
                                    }`}
                                  >
                                    {leg.isLive ? (
                                      <>
                                        <LiveRadarDot active size="sm" /> Canlı GPS
                                      </>
                                    ) : (
                                      <>Planlı Saat</>
                                    )}
                                  </span>
                                  <span className="font-semibold text-[var(--ink-muted)]">
                                    {stopCount} durak · {formatDuration(leg.durationSec)}
                                  </span>
                                </div>

                                {leg.intermediateStops && leg.intermediateStops.length > 2 && (
                                  <button
                                    type="button"
                                    onClick={() => setExpandedLegIdx(isOpen ? null : i)}
                                    className="min-h-[36px] px-2.5 rounded-xl bg-[var(--bg-subtle)] inline-flex items-center gap-1 text-[11px] font-extrabold text-[var(--ink-primary)]"
                                  >
                                    Duraklar
                                    <ChevronDown
                                      className={`w-3.5 h-3.5 transition-transform ${isOpen ? 'rotate-180' : ''}`}
                                    />
                                  </button>
                                )}
                              </div>

                              <AnimatePresence>
                                {isOpen && leg.intermediateStops && (
                                  <motion.div
                                    initial={{ opacity: 0, height: 0 }}
                                    animate={{ opacity: 1, height: 'auto' }}
                                    exit={{ opacity: 0, height: 0 }}
                                    className="overflow-hidden"
                                  >
                                    <div
                                      className="mt-1 pl-3 border-l-2 space-y-1.5 py-1"
                                      style={{ borderColor: `${color}66` }}
                                    >
                                      {leg.intermediateStops.map((st, idx) => (
                                        <div
                                          key={`${st.code}-${idx}`}
                                          className="flex items-center justify-between text-[11.5px]"
                                        >
                                          <span className="text-[var(--ink-secondary)] truncate">{st.name}</span>
                                          <span className="font-mono-num text-[11px] text-[var(--ink-muted)] shrink-0 ml-2">
                                            {st.estTime}
                                          </span>
                                        </div>
                                      ))}
                                    </div>
                                  </motion.div>
                                )}
                              </AnimatePresence>
                            </div>
                          )}
                        </div>
                      </div>
                    </motion.div>
                  </div>
                );
              })}
            </div>
          </motion.div>
        ) : (
          /* MAIN SINGLE-ROUTE PLANNER + OPTIONS LIST */
          <motion.div
            key="ab"
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.18, ease: SWISS_EASE }}
            className="space-y-3"
          >
            {/* Origin / Destination Capsule */}
            <div className="relative rounded-3xl tactile-card p-1.5">
              <div className="pointer-events-none absolute left-[22px] top-[30px] bottom-[30px] w-[2px] rounded-full bg-gradient-to-b from-[#FFB300] to-[#FF3B4D]" />

              <PlaceSearchInput
                placeholder="Nereden? (Konumun, mahalle veya durak)"
                value={from}
                onSelect={(p) => {
                  setMaxWalkOverride(undefined);
                  setMaxTransfersOverride(undefined);
                  setDetailOpen(false);
                  onChangeFrom(p);
                }}
                onSelectLine={onSelectLine}
                dotColor="#FFB300"
                dotRing
                borderless
                userLocation={userLocation}
                onRequestLocation={onRequestLocation}
              />

              <div className="mx-3.5 h-px bg-[var(--border-hairline)]" />

              <PlaceSearchInput
                placeholder="Nereye gitmek istiyorsun? (Örn. Müh. Fak.)"
                value={to}
                onSelect={(p) => {
                  setMaxWalkOverride(undefined);
                  setMaxTransfersOverride(undefined);
                  setDetailOpen(false);
                  onChangeTo(p);
                }}
                onSelectLine={onSelectLine}
                dotColor="#FF3B4D"
                borderless
              />

              <motion.button
                type="button"
                whileHover={{ scale: 1.06 }}
                whileTap={{ rotate: 180, scale: 0.88 }}
                transition={SWISS_SPRING}
                onClick={swapEndpoints}
                aria-label="Başlangıç ve varışı değiştir"
                title="Yönü değiştir"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 z-10 w-10 h-10 rounded-full bg-[#FFB300] text-[#0B0D12] shadow-md flex items-center justify-center"
              >
                <ArrowUpDown className="w-4 h-4" />
              </motion.button>
            </div>

            {/* Direct 1-Tap Time Mode Bar: Şimdi | Çıkış Saati | Varış Saati (Citymapper gold standard!) */}
            {to && (
              <div className="space-y-2">
                <SegmentedControl
                  layoutId="direct-time-mode-pill"
                  size="sm"
                  value={timeMode}
                  onChange={(m) => {
                    setTimeMode(m);
                    setDetailOpen(false);
                  }}
                  options={[
                    { id: 'now', label: 'Şimdi Çık' },
                    { id: 'arriveBy', label: 'Varış Saati' },
                    { id: 'departAt', label: 'Çıkış Saati' },
                  ]}
                />

                <AnimatePresence>
                  {timeMode !== 'now' && (
                    <motion.div
                      initial={{ opacity: 0, height: 0 }}
                      animate={{ opacity: 1, height: 'auto' }}
                      exit={{ opacity: 0, height: 0 }}
                      transition={{ duration: 0.2, ease: SWISS_EASE }}
                      className="overflow-hidden"
                    >
                      <div className="p-3 rounded-2xl bg-[var(--erciyes-amber-soft)] border border-[#FFB300]/35 space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <label
                            htmlFor="route-target-time"
                            className="inline-flex items-center gap-1.5 text-xs font-extrabold text-[var(--ink-primary)]"
                          >
                            <Clock className="w-4 h-4 text-[#FFB300]" />
                            <span>
                              {timeMode === 'arriveBy'
                                ? 'Saat kaçta orada olmalısın?'
                                : 'Saat kaçta çıkmak istiyorsun?'}
                            </span>
                          </label>
                          <input
                            id="route-target-time"
                            type="time"
                            value={timeHHMM}
                            onChange={(e) => setTimeHHMM(e.target.value)}
                            className="min-h-[40px] font-mono-num text-sm font-extrabold px-3 rounded-xl bg-[var(--bg-card)] text-[var(--ink-primary)] border border-[#FFB300]/50 shadow-xs"
                          />
                        </div>

                        {timeMode === 'arriveBy' && (
                          <div className="space-y-1.5">
                            <span className="block text-[11px] font-bold text-[var(--ink-secondary)]">Hızlı ders saatleri:</span>
                            <div className="grid grid-cols-4 gap-1.5">
                              {ARRIVE_PRESETS.map((preset) => (
                                <button
                                  key={preset}
                                  type="button"
                                  onClick={() => setTimeHHMM(preset)}
                                  className={`min-h-[36px] rounded-xl font-mono-num text-xs font-extrabold transition-all ${
                                    timeHHMM === preset
                                      ? 'bg-[#FFB300] text-[#0B0D12] shadow-xs'
                                      : 'bg-[var(--bg-card)] text-[var(--ink-primary)] border border-[var(--border-hairline)]'
                                  }`}
                                >
                                  {preset}
                                </button>
                              ))}
                            </div>
                          </div>
                        )}
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            )}

            {/* Erciyes Üniversitesi Faculty Gate Picker */}
            <AnimatePresence>
              {showFacultyBar && (
                <motion.div
                  initial={{ opacity: 0, height: 0 }}
                  animate={{ opacity: 1, height: 'auto' }}
                  exit={{ opacity: 0, height: 0 }}
                  className="overflow-hidden"
                >
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between px-0.5 text-[11px] font-extrabold text-[var(--ink-muted)]">
                      <span className="inline-flex items-center gap-1 text-[var(--amber-ink)]">
                        <GraduationCap className="w-3.5 h-3.5" /> Hangi fakülteye gidiyorsun?
                      </span>
                      <span className="font-mono-num text-[10.5px]">286 · 555 · T2</span>
                    </div>
                    <div className="relative">
                      <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar py-0.5 pr-6">
                        {faculties.map((f) => {
                          const active = to?.name === f.name;
                          return (
                            <motion.button
                              key={f.id}
                              type="button"
                              whileTap={{ scale: 0.94 }}
                              onClick={() => onChangeTo({ name: f.name, lat: f.lat, lng: f.lng })}
                              className={`min-h-[38px] shrink-0 px-3 rounded-full text-xs font-extrabold border transition-all ${
                                active
                                  ? 'bg-[#FFB300] text-[#0B0D12] border-[#FFB300] shadow-xs'
                                  : 'bg-[var(--bg-card)] text-[var(--ink-secondary)] border-[var(--border-hairline)] hover:border-[#FFB300]/50'
                              }`}
                            >
                              {f.shortName}
                            </motion.button>
                          );
                        })}
                      </div>
                      <div
                        className="pointer-events-none absolute right-0 top-0 bottom-0 w-7"
                        style={{
                          background: isDark
                            ? 'linear-gradient(90deg, transparent, rgba(13,20,38,0.94))'
                            : 'linear-gradient(90deg, transparent, rgba(255,255,255,0.92))',
                        }}
                      />
                    </div>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>

            {/* Zero-Overlap Quick Actions Row (Wraps gracefully on 390px, >= 40px touch height!) */}
            <div className="flex items-center flex-wrap gap-1.5">
              <motion.button
                type="button"
                whileTap={{ scale: 0.94 }}
                onClick={() => {
                  if (userPrefs.home) quickRouteTo(userPrefs.home);
                  else if (to) onSaveHomeWork('home', to);
                }}
                className="min-h-[38px] inline-flex items-center gap-1.5 px-3 rounded-full text-xs font-extrabold tactile-card text-[var(--ink-primary)]"
              >
                <Home className="w-3.5 h-3.5 text-[#FFB300]" />
                {userPrefs.home ? 'Ev' : to ? 'Ev Olarak Kaydet' : 'Ev'}
              </motion.button>

              <motion.button
                type="button"
                whileTap={{ scale: 0.94 }}
                onClick={() => {
                  if (userPrefs.work) quickRouteTo(userPrefs.work);
                  else if (to) onSaveHomeWork('work', to);
                }}
                className="min-h-[38px] inline-flex items-center gap-1.5 px-3 rounded-full text-xs font-extrabold tactile-card text-[var(--ink-primary)]"
              >
                <Briefcase className="w-3.5 h-3.5 text-[#2F6FEC]" />
                {userPrefs.work ? 'Okul' : to ? 'Okul Kaydet' : 'Okul'}
              </motion.button>

              {to && (
                <motion.button
                  type="button"
                  whileTap={{ scale: 0.94 }}
                  onClick={() => setShowWindowChart((v) => !v)}
                  className={`min-h-[38px] inline-flex items-center gap-1.5 px-3 rounded-full text-xs font-extrabold border transition-all ${
                    showWindowChart
                      ? 'bg-[#FFB300] text-[#0B0D12] border-[#FFB300]'
                      : 'bg-[var(--bg-card)] text-[var(--ink-primary)] border-[var(--border-hairline)] hover:border-[#FFB300]/50'
                  }`}
                >
                  <BarChart3 className="w-3.5 h-3.5" />
                  <span>Saat Karşılaştır</span>
                </motion.button>
              )}

              <motion.button
                type="button"
                whileTap={{ scale: 0.94 }}
                onClick={() => setShowFilters((s) => !s)}
                className={`ml-auto min-h-[38px] inline-flex items-center gap-1.5 px-3 rounded-full text-xs font-extrabold border transition-all ${
                  showFilters
                    ? 'bg-[var(--accent-primary)] text-white border-[var(--accent-primary)]'
                    : 'bg-[var(--bg-card)] text-[var(--ink-secondary)] border-[var(--border-hairline)]'
                }`}
              >
                <SlidersHorizontal className="w-3.5 h-3.5" />
                <span>
                  {fareProfile === 'ogrenci'
                    ? 'Öğrenci'
                    : fareProfile === 'ogretmen'
                      ? 'Öğretmen'
                      : fareProfile === 'temassiz'
                        ? 'Temassız'
                        : 'Tam'}
                </span>
              </motion.button>
            </div>

            {/* Expandable 3-Hour Departure Window Chart */}
            <AnimatePresence>
              {showWindowChart && to && (
                <motion.div
                  initial={{ opacity: 0, height: 0 }}
                  animate={{ opacity: 1, height: 'auto' }}
                  exit={{ opacity: 0, height: 0 }}
                  transition={{ duration: 0.24, ease: SWISS_EASE }}
                  className="overflow-hidden"
                >
                  <DepartureWindowChart
                    data={windowData}
                    loading={windowLoading}
                    selectedDepartHHMM={timeMode === 'departAt' ? timeHHMM : null}
                    onSelectDepart={(hhmm) => {
                      setTimeMode('departAt');
                      setTimeHHMM(hhmm);
                    }}
                  />
                </motion.div>
              )}
            </AnimatePresence>

            {/* Expandable Tariff & Walk Speed Settings */}
            <AnimatePresence>
              {showFilters && (
                <motion.div
                  initial={{ opacity: 0, height: 0 }}
                  animate={{ opacity: 1, height: 'auto' }}
                  exit={{ opacity: 0, height: 0 }}
                  transition={{ duration: 0.22, ease: SWISS_EASE }}
                  className="overflow-hidden"
                >
                  <div className="p-3.5 rounded-2xl tactile-card space-y-3">
                    <div className="space-y-1.5">
                      <div className="text-[11px] font-extrabold text-[var(--ink-muted)]">
                        Kart38 Tarifesi
                      </div>
                      <SegmentedControl
                        layoutId="fare-profile-pill"
                        size="sm"
                        value={fareProfile}
                        onChange={setFareProfile}
                        options={[
                          { id: 'ogrenci', label: 'Öğrenci' },
                          { id: 'tam', label: 'Tam' },
                          { id: 'ogretmen', label: 'Öğretmen' },
                          { id: 'temassiz', label: 'Temassız' },
                        ]}
                      />
                    </div>
                    <div className="space-y-1.5">
                      <div className="text-[11px] font-extrabold text-[var(--ink-muted)]">
                        Yürüyüş Hızın (durağa yürüme süresini etkiler)
                      </div>
                      <SegmentedControl
                        layoutId="walk-pace-pill"
                        size="sm"
                        value={walkPace}
                        onChange={setWalkPace}
                        options={[
                          { id: 'slow', label: 'Yavaş' },
                          { id: 'normal', label: 'Normal' },
                          { id: 'fast', label: 'Hızlı' },
                        ]}
                      />
                    </div>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>

            {/* Preference Pills with Right Fade */}
            {to && (
              <div className="relative">
                <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar py-0.5 pr-6">
                  {PREF_CHIPS.map((c) => {
                    const active = preference === c.id;
                    const Icon = c.icon;
                    return (
                      <motion.button
                        key={c.id}
                        type="button"
                        whileTap={{ scale: 0.93 }}
                        onClick={() => {
                          setPreference(c.id);
                          setMaxWalkOverride(undefined);
                          setMaxTransfersOverride(undefined);
                        }}
                        className={`relative isolate min-h-[38px] shrink-0 inline-flex items-center gap-1.5 px-3 rounded-full text-xs font-extrabold transition-colors ${
                          active
                            ? 'text-white'
                            : 'bg-[var(--bg-card)] text-[var(--ink-secondary)] border border-[var(--border-hairline)] hover:border-[var(--border-strong)]'
                        }`}
                      >
                        {active && (
                          <motion.span
                            layoutId="route-pref-active"
                            transition={SWISS_SPRING}
                            className="absolute inset-0 rounded-full bg-[var(--accent-primary)] shadow-sm z-0"
                          />
                        )}
                        <span className="relative z-10 inline-flex items-center gap-1">
                          {Icon && <Icon className="w-3.5 h-3.5" />}
                          {c.label}
                        </span>
                      </motion.button>
                    );
                  })}
                </div>
                <div
                  className="pointer-events-none absolute right-0 top-0 bottom-0 w-7"
                  style={{
                    background: isDark
                      ? 'linear-gradient(90deg, transparent, rgba(13,20,38,0.94))'
                      : 'linear-gradient(90deg, transparent, rgba(255,255,255,0.92))',
                  }}
                />
              </div>
            )}

            {/* HOME STATE: Kayseray Live Network + All-Studio-3D Kayseri Quick Destinations */}
            {!to && (
              <StaggerList className="space-y-4 pt-0.5">
                {tramNetwork && tramNetwork.lines.length > 0 && (
                  <StaggerItem>
                    <div className="space-y-2">
                      <div className="flex items-center justify-between px-0.5">
                        <span className="text-xs font-extrabold text-[var(--ink-primary)]">
                          Kayseray Tramvay Hatları
                        </span>
                        <span className="inline-flex items-center gap-1.5 text-[11px] font-bold text-[var(--live-green)]">
                          <LiveRadarDot active /> Canlı Takip
                        </span>
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        {tramNetwork.lines.map((line) => (
                          <motion.button
                            key={line.code}
                            type="button"
                            whileHover={{ y: -2, scale: 1.015 }}
                            whileTap={{ scale: 0.96 }}
                            onClick={() => onSelectLine(line.code)}
                            className="relative overflow-hidden p-3 rounded-2xl text-left text-white shadow-md"
                            style={{
                              background: `linear-gradient(135deg, ${line.color} 0%, ${line.color}cc 100%)`,
                              boxShadow: `0 10px 22px -10px ${line.color}99`,
                            }}
                          >
                            <div className="flex items-center justify-between gap-1">
                              <span className="font-mono-num text-sm font-extrabold">{line.code}</span>
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-black/25 text-[10px] font-bold shrink-0">
                                <LiveRadarDot active={line.vehicles.length > 0} />
                                {line.vehicles.length > 0 ? `${line.vehicles.length} araç` : `${line.stops.length} durak`}
                              </span>
                            </div>
                            <div className="mt-1 flex items-end justify-between gap-1">
                              <span className="text-xs font-extrabold opacity-95 truncate">
                                {TRAM_SHORT_LABELS[line.code] ?? line.name.split('–')[0]}
                              </span>
                              <StudioVehicleThumb
                                mode="TRAMVAY"
                                moving={false}
                                className="w-14 h-9 -mr-1 -mb-1 shrink-0"
                              />
                            </div>
                          </motion.button>
                        ))}
                      </div>
                    </div>
                  </StaggerItem>
                )}

                <StaggerItem>
                  <div className="space-y-2">
                    <div className="px-0.5 text-xs font-extrabold text-[var(--ink-primary)]">
                      Nereye Gideceksin? (Tek Dokunuş)
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      {BENTO_DESTINATIONS.map((dest) => (
                        <motion.button
                          key={dest.label}
                          type="button"
                          whileHover={{ y: -2, scale: 1.015 }}
                          whileTap={{ scale: 0.96 }}
                          onClick={() => quickRouteTo({ name: dest.name, lat: dest.lat, lng: dest.lng })}
                          className="group p-2.5 rounded-2xl tactile-card text-left flex items-center gap-2.5 min-h-[64px]"
                          style={{
                            background: isDark
                              ? `linear-gradient(145deg, ${dest.accent}33 0%, #131b31 74%)`
                              : `linear-gradient(145deg, ${dest.accent}12 0%, #ffffff 74%)`,
                          }}
                        >
                          <div className="w-12 h-12 rounded-xl bg-black/5 dark:bg-white/5 flex items-center justify-center shrink-0 p-0.5 transition-transform duration-200 group-hover:scale-110">
                            <img
                              src={dest.art3d}
                              alt={dest.label}
                              decoding="async"
                              draggable={false}
                              className="w-full h-full object-contain drop-shadow-[0_4px_8px_rgba(0,0,0,0.34)]"
                            />
                          </div>
                          <div className="min-w-0">
                            <div className="text-[12.5px] font-extrabold text-[var(--ink-primary)] truncate">
                              {dest.label}
                            </div>
                            <div className="text-[10.5px] font-semibold text-[var(--ink-muted)] truncate mt-0.5">
                              {dest.sub}
                            </div>
                          </div>
                        </motion.button>
                      ))}
                    </div>
                  </div>
                </StaggerItem>
              </StaggerList>
            )}

            {/* Animated Panoramic Kayseri Loader */}
            {loading && <AnimatedRouteLoader isDark={isDark} />}

            {error && (
              <div className="p-3.5 rounded-2xl bg-[var(--danger-red-soft)] text-[var(--danger-red)] text-xs font-bold">
                {error}
              </div>
            )}

            {/* Plain-Turkish No-Route Explainer (ZERO internal jargon!) */}
            {!loading && response?.conflict && response.itineraries.length === 0 && (
              <motion.div
                initial={{ opacity: 0, scale: 0.96 }}
                animate={{ opacity: 1, scale: 1 }}
                className="p-4 rounded-2xl bg-[var(--warn-amber-soft)] border border-[var(--warn-amber)]/35 space-y-2.5"
              >
                <div className="flex items-center gap-1.5 text-xs font-extrabold text-[var(--warn-amber)]">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>Seçtiğin filtrelerle uygun sefer bulunamadı</span>
                </div>
                <p className="text-xs font-medium text-[var(--ink-primary)] leading-relaxed">
                  {response.conflict.explanation}
                </p>
                <div className="flex flex-wrap gap-2">
                  {response.conflict.suggestions.map((s, idx) => (
                    <motion.button
                      key={idx}
                      type="button"
                      whileTap={{ scale: 0.95 }}
                      onClick={() => {
                        if (s.relaxedParams.preference) setPreference(s.relaxedParams.preference);
                        if (s.relaxedParams.maxWalkMeters) setMaxWalkOverride(s.relaxedParams.maxWalkMeters);
                        if (s.relaxedParams.maxTransfers !== undefined) {
                          setMaxTransfersOverride(s.relaxedParams.maxTransfers);
                        }
                      }}
                      className="min-h-[38px] px-3.5 py-1.5 rounded-xl tactile-card text-xs font-extrabold text-[var(--ink-primary)]"
                    >
                      {s.label}
                    </motion.button>
                  ))}
                </div>
              </motion.div>
            )}

            {/* ONE-GLANCE ROUTE OPTION CARDS (Tap any card -> instant Wake-Up Calculator & Step-by-Step Detail!) */}
            {!loading && response && response.itineraries.length > 0 && (
              <StaggerList className="space-y-2.5">
                <div className="flex items-center justify-between px-0.5 text-[11px] font-bold text-[var(--ink-muted)]">
                  <span>{response.itineraries.length} ulaşım seçeneği bulundu</span>
                  <span>Detay & kalkış saati için dokun →</span>
                </div>

                {response.itineraries.map((it) => {
                  const selected = activeItinerary?.id === it.id;
                  const transitLegs = it.legs.filter((l) => l.mode !== 'WALK');
                  const firstTransit = transitLegs[0];
                  const leadColor = firstTransit
                    ? getLineColor(firstTransit.lineCode, firstTransit.mode)
                    : '#8FB4FF';
                  const t = it.timing;

                  return (
                    <StaggerItem key={it.id}>
                      <motion.div
                        whileHover={{ y: -2 }}
                        whileTap={{ scale: 0.99 }}
                        onClick={() => openItineraryDetail(it)}
                        className="relative cursor-pointer rounded-3xl p-4 tactile-card overflow-hidden"
                        style={{
                          background: selected
                            ? isDark
                              ? `linear-gradient(135deg, ${leadColor}36 0%, #131b31 70%)`
                              : `linear-gradient(135deg, ${leadColor}14 0%, #ffffff 72%)`
                            : undefined,
                          borderColor: selected ? leadColor : undefined,
                          boxShadow: selected ? `0 12px 28px -10px ${leadColor}55` : undefined,
                        }}
                      >
                        <div className="space-y-2.5">
                          {/* Row 1: Duration + Clear Tag | Leave -> Arrive + Neutral Price */}
                          <div className="flex items-start justify-between gap-2">
                            <div className="space-y-1">
                              <div className="flex items-baseline gap-2 flex-wrap">
                                <AnimatedNumber
                                  value={t?.doorToDoorMin ?? Math.max(1, Math.round(it.durationSec / 60))}
                                  suffix="dk"
                                  className="text-2xl font-extrabold text-[var(--ink-primary)] leading-none"
                                />
                                <span
                                  className="text-[10.5px] font-extrabold px-2.5 py-0.5 rounded-full text-white"
                                  style={{ backgroundColor: leadColor }}
                                >
                                  {it.tag}
                                </span>
                              </div>
                              <div className="font-mono-num text-xs font-extrabold text-[var(--ink-secondary)]">
                                {it.startTime} çık → {it.endTime} var
                                {t?.earlyByMin !== undefined && t.earlyByMin >= 0 && (
                                  <span className="ml-1.5 text-[10.5px] font-sans font-extrabold text-[var(--live-green)]">
                                    ({t.earlyByMin === 0 ? 'tam zamanında' : `${t.earlyByMin} dk erken`})
                                  </span>
                                )}
                              </div>
                            </div>

                            <div className="flex flex-col items-end gap-1 shrink-0">
                              <span className="font-mono-num text-xs font-extrabold px-2.5 py-1 rounded-full bg-[var(--bg-subtle)] text-[var(--ink-primary)] border border-[var(--border-hairline)]">
                                {formatTry(it.fare.totalTry)}
                              </span>
                            </div>
                          </div>

                          {/* Row 2: Horizontal Leg Chain + Studio 3D Vehicle */}
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-1 flex-wrap">
                              {it.legs.map((leg, i) => {
                                const durMin = Math.max(1, Math.round(leg.durationSec / 60));
                                return (
                                  <span key={i} className="inline-flex items-center gap-1">
                                    {i > 0 && <ChevronRight className="w-3 h-3 text-[var(--ink-muted)]" />}
                                    {leg.mode === 'WALK' ? (
                                      <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md bg-[var(--bg-subtle)] text-[10.5px] font-bold text-[var(--ink-secondary)]">
                                        <Footprints className="w-3 h-3" /> {durMin} dk
                                      </span>
                                    ) : (
                                      <span className="inline-flex items-center gap-1">
                                        <LineBadge code={leg.lineCode ?? '?'} type={leg.mode} size="sm" />
                                        <span className="font-mono-num text-[10.5px] font-bold text-[var(--ink-secondary)]">
                                          {durMin} dk
                                        </span>
                                      </span>
                                    )}
                                  </span>
                                );
                              })}
                            </div>

                            {firstTransit && (
                              <div className="shrink-0">
                                <StudioVehicleThumb
                                  mode={firstTransit.mode === 'TRAMVAY' ? 'TRAMVAY' : 'BUS'}
                                  moving={selected}
                                  className="w-13 h-10"
                                />
                              </div>
                            )}
                          </div>

                          <ProportionalBar legs={it.legs} />

                          {/* Row 3: Plain Status + Clear Detail / Start CTA */}
                          <div className="flex items-center justify-between gap-2 pt-0.5">
                            <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[var(--ink-secondary)] min-w-0 truncate">
                              {it.hasLiveData ? (
                                <span className="inline-flex items-center gap-1 text-[var(--live-green)] font-extrabold shrink-0">
                                  <LiveRadarDot active size="sm" /> Canlı
                                </span>
                              ) : (
                                <span className="text-[10.5px] font-bold text-[var(--ink-muted)] shrink-0">
                                  Planlı Saat
                                </span>
                              )}
                              <span>·</span>
                              <span className="truncate">
                                {it.transferCount === 0 ? 'Aktarmasız' : `${it.transferCount} aktarma`} · {formatDistance(it.walkDistanceM)}
                              </span>
                            </div>

                            <div className="flex items-center gap-1.5 shrink-0">
                              <motion.button
                                type="button"
                                whileTap={{ scale: 0.94 }}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  openItineraryDetail(it);
                                }}
                                className="min-h-[38px] px-3 rounded-full bg-[var(--bg-subtle)] text-[var(--ink-primary)] text-xs font-extrabold"
                              >
                                Saatler
                              </motion.button>
                              <motion.button
                                type="button"
                                whileTap={{ scale: 0.94 }}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onSelectItinerary(it);
                                  onStartGoMode(it);
                                }}
                                className="min-h-[38px] inline-flex items-center gap-1 px-3.5 rounded-full bg-[#FFB300] text-[#0B0D12] text-xs font-extrabold shadow-sm"
                              >
                                <Navigation className="w-3.5 h-3.5" /> Başlat
                              </motion.button>
                            </div>
                          </div>

                          {it.lastServiceWarning && (
                            <div className="flex items-center gap-1.5 text-[11px] font-bold text-[var(--warn-amber)]">
                              <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                              <span>{it.lastServiceWarning}</span>
                            </div>
                          )}
                        </div>
                      </motion.div>
                    </StaggerItem>
                  );
                })}
              </StaggerList>
            )}
          </motion.div>
        )}
    </div>
  );
}
