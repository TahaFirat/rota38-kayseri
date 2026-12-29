import { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowLeftRight,
  Bus,
  Clock,
  ExternalLink,
  RefreshCw,
  Search,
  TramFront,
} from 'lucide-react';
import type { DayType, LineDetail, LineSummary } from '@shared/types';
import { api } from '../lib/api';
import { getLineColor } from '../lib/format';
import { AnimatedTransitStrip } from './AnimatedTransitStrip';
import {
  LineBadge,
  LiveRadarDot,
  SegmentedControl,
  StaggerItem,
  StaggerList,
  SWISS_EASE,
} from './MotionPrimitives';
import { SplitFlapText } from './SplitFlapText';
import { KayseriVehicleBadge3D, StudioVehicleThumb } from './VehicleArt';

interface LinesExplorerProps {
  selectedLineCode: string | null;
  selectedDirection: 1 | 2;
  onSelectLineCode: (code: string | null, dir?: 1 | 2) => void;
  onLineDetailLoaded: (detail: LineDetail | null) => void;
  isDark: boolean;
}

const ERCIYES_SPECIAL_CODES = new Set([
  '4',
  '5',
  '829',
  '830',
  '839',
  '286',
  '285',
  '552',
  '554',
  '555',
  '556',
  '642',
  '680',
  '19',
]);

const DETAIL_POLL_MS = 6500;
const CATALOG_POLL_MS = 12000;

function formatHHMMSS(iso?: string): string {
  const d = iso ? new Date(iso) : new Date();
  return d.toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

export function LinesExplorer({
  selectedLineCode,
  selectedDirection,
  onSelectLineCode,
  onLineDetailLoaded,
  isDark,
}: LinesExplorerProps) {
  const [lines, setLines] = useState<LineSummary[]>([]);
  const [catalogClock, setCatalogClock] = useState<string>('');
  const [refreshingCatalog, setRefreshingCatalog] = useState(false);
  const [query, setQuery] = useState('');
  const [typeFilter, setTypeFilter] = useState<'ALL' | 'TRAMVAY' | 'BUS' | 'ERCIYES'>('ALL');
  const [detail, setDetail] = useState<LineDetail | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [detailTick, setDetailTick] = useState(0);
  const [tab, setTab] = useState<'stops' | 'schedule'>('stops');
  const [dayTab, setDayTab] = useState<DayType>('weekday');

  // Live auto-refreshing lines catalog with real countdowns & GPS vehicle counts!
  const fetchCatalog = (silent = false) => {
    if (!silent) setRefreshingCatalog(true);
    api
      .getLines(undefined, undefined, true)
      .then((res) => {
        setLines(res.lines);
        setCatalogClock(formatHHMMSS(res.fetchedAt));
      })
      .catch(() => {})
      .finally(() => {
        if (!silent) setRefreshingCatalog(false);
      });
  };

  useEffect(() => {
    fetchCatalog(false);
    const timer = setInterval(() => fetchCatalog(true), CATALOG_POLL_MS);
    return () => clearInterval(timer);
  }, []);

  // Ultra-fast 6.5-second live polling on active Line Detail!
  useEffect(() => {
    if (!selectedLineCode) {
      setDetail(null);
      onLineDetailLoaded(null);
      return;
    }

    let cancelled = false;
    const load = (isFirst: boolean) => {
      if (isFirst) setLoadingDetail(true);
      api
        .getLineDetail(selectedLineCode, selectedDirection)
        .then((d) => {
          if (cancelled) return;
          setDetail((prev) => {
            const keepVehicles =
              d.vehicles.length === 0 &&
              prev &&
              prev.code === d.code &&
              prev.direction === d.direction &&
              prev.vehicles.length > 0;
            const merged = keepVehicles ? { ...d, vehicles: prev.vehicles } : d;
            onLineDetailLoaded(merged);
            return merged;
          });
          setDetailTick((t) => t + 1);
          if (isFirst) setDayTab(d.nextDepartures.todayDayType);
        })
        .catch(() => {})
        .finally(() => {
          if (!cancelled && isFirst) setLoadingDetail(false);
        });
    };

    load(true);
    const timer = setInterval(() => load(false), DETAIL_POLL_MS);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [selectedLineCode, selectedDirection]);

  if (selectedLineCode) {
    const color = getLineColor(selectedLineCode, detail?.type);
    const scheduleTimes =
      dayTab === 'saturday'
        ? detail?.schedulePlan.saturday ?? []
        : dayTab === 'sunday'
          ? detail?.schedulePlan.sunday ?? []
          : detail?.schedulePlan.weekday ?? [];
    const nextUp = detail?.nextDepartures.upcoming[0] ?? null;
    const nextInMin = detail?.nextDepartures.nextDepartureInMin;

    return (
      <motion.div
        initial={{ opacity: 0, x: 14 }}
        animate={{ opacity: 1, x: 0 }}
        transition={{ duration: 0.22, ease: SWISS_EASE }}
        className="space-y-3.5"
      >
        <div className="flex items-center justify-between gap-2">
          <motion.button
            type="button"
            whileTap={{ scale: 0.94 }}
            onClick={() => onSelectLineCode(null)}
            className="min-h-[38px] inline-flex items-center gap-1.5 px-2.5 rounded-full tactile-card text-xs font-extrabold text-[var(--ink-primary)]"
          >
            <ArrowLeft className="w-4 h-4 text-[#FFB300]" /> Tüm Hatlar
          </motion.button>

          <div className="flex items-center gap-1.5">
            <motion.button
              type="button"
              whileTap={{ scale: 0.9, rotate: 90 }}
              onClick={() => {
                if (!selectedLineCode) return;
                api
                  .getLineDetail(selectedLineCode, selectedDirection)
                  .then((d) => {
                    setDetail(d);
                    setDetailTick((t) => t + 1);
                    onLineDetailLoaded(d);
                  })
                  .catch(() => {});
              }}
              aria-label="Hattı anlık yenile"
              className="w-9 h-9 rounded-full tactile-card flex items-center justify-center text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]"
            >
              <RefreshCw className="w-3.5 h-3.5" />
            </motion.button>
            <motion.button
              type="button"
              whileTap={{ scale: 0.94 }}
              onClick={() => onSelectLineCode(selectedLineCode, selectedDirection === 1 ? 2 : 1)}
              className="min-h-[38px] inline-flex items-center gap-1.5 px-3 rounded-full tactile-card text-xs font-extrabold text-[var(--ink-primary)]"
            >
              <ArrowLeftRight className="w-3.5 h-3.5 text-[#FFB300]" /> Yön Değiştir
            </motion.button>
          </div>
        </div>

        {loadingDetail && !detail ? (
          <div className="space-y-2.5">
            <div className="h-36 rounded-2xl shimmer-block" />
            <div className="h-44 rounded-2xl shimmer-block" />
          </div>
        ) : detail ? (
          <>
            {/* Ultra-Live Line Hero + Solari Countdown + 6.5s Real-Time Pulse Bar */}
            <div className="rounded-3xl tactile-card overflow-hidden">
              <div className="p-4 text-white space-y-2" style={{ backgroundColor: color }}>
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono-num text-xl font-extrabold tracking-tight">{detail.code}</span>
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-black/28 text-[11px] font-bold">
                    <LiveRadarDot active={detail.vehicles.length > 0} />
                    {detail.vehicles.length > 0
                      ? `${detail.vehicles.length} canlı araç yolda`
                      : `${detail.stops.length} durak`}
                  </span>
                </div>
                <div className="text-xs font-bold opacity-95 leading-snug">
                  {detail.directionLabel || detail.name}
                </div>
                <div className="flex items-center justify-between text-[10.5px] font-mono-num font-bold opacity-85 pt-0.5">
                  <span>Canlı güncelleme · {formatHHMMSS(detail.fetchedAt)}</span>
                  <span>6 sn’de bir</span>
                </div>
                <div className="h-[2.5px] w-full rounded-full bg-black/20 overflow-hidden">
                  <motion.div
                    key={detailTick}
                    initial={{ scaleX: 0 }}
                    animate={{ scaleX: 1 }}
                    transition={{ duration: DETAIL_POLL_MS / 1000, ease: 'linear' }}
                    style={{ transformOrigin: 'left center' }}
                    className="h-full w-full bg-white/85"
                  />
                </div>
              </div>

              <div className="grid grid-cols-3 divide-x divide-white/10 text-center py-3 px-2 bg-[#0D1017] text-white">
                <div className="flex flex-col items-center gap-1">
                  <span className="text-[9.5px] font-bold uppercase tracking-wider text-white/60">
                    {nextInMin !== null && nextInMin !== undefined
                      ? nextInMin <= 0
                        ? 'Şimdi Kalkıyor'
                        : `${nextInMin} dk sonra`
                      : 'Sıradaki'}
                  </span>
                  <SplitFlapText
                    text={
                      nextInMin !== null && nextInMin !== undefined && nextInMin <= 59
                        ? nextInMin <= 0
                          ? 'ŞİMDİ'
                          : `${nextInMin}DK`
                        : nextUp ?? '--:--'
                    }
                    size="sm"
                    live={detail.vehicles.length > 0}
                    accent="mint"
                    onDark
                  />
                  {nextUp && (
                    <span className="font-mono-num text-[10px] text-white/55">{nextUp}</span>
                  )}
                </div>
                <div className="flex flex-col items-center gap-1">
                  <span className="text-[9.5px] font-bold uppercase tracking-wider text-white/60">İlk Sefer</span>
                  <SplitFlapText text={detail.nextDepartures.firstDeparture ?? '--:--'} size="sm" onDark />
                </div>
                <div className="flex flex-col items-center gap-1">
                  <span className="text-[9.5px] font-bold uppercase tracking-wider text-white/60">Son Sefer</span>
                  <SplitFlapText text={detail.nextDepartures.lastDeparture ?? '--:--'} size="sm" accent="gold" onDark />
                </div>
              </div>
            </div>

            {/* Active Live Vehicles Quick Telemetry Strip */}
            {detail.vehicles.length > 0 && (
              <div className="p-3 rounded-2xl tactile-card space-y-2">
                <div className="flex items-center justify-between text-[11px] font-extrabold text-[var(--ink-primary)]">
                  <span className="inline-flex items-center gap-1.5">
                    <LiveRadarDot active size="sm" /> Hat Üzerindeki Canlı Araçlar ({detail.vehicles.length})
                  </span>
                  <span className="text-[10px] font-semibold text-[var(--ink-muted)]">GPS Anlık</span>
                </div>
                <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-0.5">
                  {detail.vehicles.slice(0, 8).map((v) => (
                    <div
                      key={v.vehicleNumber || v.plate}
                      className="shrink-0 p-2.5 rounded-xl bg-[var(--bg-subtle)] border border-[var(--border-hairline)] min-w-[168px] space-y-1"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono-num text-[11px] font-extrabold text-[var(--ink-primary)]">
                          {v.plate || v.vehicleNumber}
                        </span>
                        <span
                          className="font-mono-num text-[10.5px] font-extrabold px-1.5 py-0.5 rounded-md text-white"
                          style={{ backgroundColor: color }}
                        >
                          {v.minutesToNextStop <= 0 ? 'Durakta' : `${v.minutesToNextStop} dk`}
                        </span>
                      </div>
                      <div className="text-[10.5px] font-semibold text-[var(--ink-secondary)] truncate">
                        → {v.nextStopName || v.currentStopName}
                      </div>
                      <div className="font-mono-num text-[10px] text-[var(--ink-muted)]">
                        {v.speed > 0 ? `${v.speed} km/s · ` : ''}
                        {v.distanceToNextStopKm > 0 ? `${Math.round(v.distanceToNextStopKm * 1000)} m` : 'Yaklaşıyor'}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {detail.announcements.length > 0 && (
              <div className="p-3 rounded-2xl bg-[var(--warn-amber-soft)] border border-[var(--warn-amber)]/30 space-y-1.5">
                <div className="flex items-center gap-1.5 text-xs font-extrabold text-[var(--warn-amber)]">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  Resmi Hat Duyurusu ({detail.announcements.length})
                </div>
                {detail.announcements.slice(0, 2).map((a) => (
                  <a
                    key={a.id}
                    href={a.url}
                    target="_blank"
                    rel="noreferrer"
                    className="flex items-center justify-between gap-2 text-xs font-semibold text-[var(--ink-primary)] hover:underline"
                  >
                    <span className="truncate">{a.title}</span>
                    <ExternalLink className="w-3.5 h-3.5 shrink-0 opacity-60" />
                  </a>
                ))}
              </div>
            )}

            <AnimatedTransitStrip
              mode={detail.type === 'TRAMVAY' ? 'TRAMVAY' : 'BUS'}
              lineCode={detail.code}
              color={color}
              stopLabels={detail.stops.map((s) => s.name)}
              isLive={detail.vehicles.length > 0}
              isDark={isDark}
            />

            <SegmentedControl
              layoutId="line-detail-tab"
              value={tab}
              onChange={setTab}
              options={[
                { id: 'stops', label: `Duraklar & Canlı Süre (${detail.stops.length})` },
                { id: 'schedule', label: `Saatler (${scheduleTimes.length})` },
              ]}
            />

            {tab === 'stops' ? (
                <motion.div
                  key="stops"
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.2, ease: SWISS_EASE }}
                  className="rounded-2xl tactile-card p-3.5"
                >
                  {detail.stops.map((st, idx) => {
                    const vehHere = detail.vehicles.filter((v) => v.currentStopIndex === idx);
                    const isEnd = idx === 0 || idx === detail.stops.length - 1;
                    const liveEta = st.liveEtaMin;
                    return (
                      <div key={`${st.code}-${idx}`} className="relative flex items-stretch gap-3">
                        <div className="flex flex-col items-center w-4 shrink-0">
                          <span
                            className={`rounded-full z-10 mt-1 ${isEnd ? 'w-3.5 h-3.5' : 'w-2.5 h-2.5'}`}
                            style={{
                              backgroundColor: vehHere.length > 0 ? '#3FD47A' : isEnd ? color : 'var(--bg-card)',
                              border: `2.5px solid ${vehHere.length > 0 ? '#3FD47A' : color}`,
                            }}
                          />
                          {idx < detail.stops.length - 1 && (
                            <span
                              className="w-0.5 flex-1 min-h-[26px]"
                              style={{ backgroundColor: color, opacity: 0.45 }}
                            />
                          )}
                        </div>
                        <div className="flex-1 pb-3 min-w-0">
                          <div className="flex items-center justify-between gap-2">
                            <span
                              className={`text-xs truncate ${
                                isEnd ? 'font-extrabold text-[var(--ink-primary)]' : 'font-semibold text-[var(--ink-primary)]'
                              }`}
                            >
                              {st.name}
                            </span>

                            {liveEta !== null && liveEta !== undefined ? (
                              <span
                                className={`shrink-0 inline-flex items-center gap-1 font-mono-num text-[10.5px] font-extrabold px-2 py-0.5 rounded-full ${
                                  liveEta <= 3
                                    ? 'bg-[var(--live-green-soft)] text-[var(--live-green)]'
                                    : 'bg-[var(--bg-subtle)] text-[var(--ink-primary)]'
                                }`}
                              >
                                <LiveRadarDot active={liveEta <= 5} size="sm" />
                                {liveEta <= 0 ? 'Şimdi' : `${liveEta} dk`}
                              </span>
                            ) : (
                              <span className="font-mono-num text-[10.5px] font-semibold text-[var(--ink-muted)] shrink-0">
                                {idx === 0 ? '0 dk' : `+${Math.round(st.estOffsetSec / 60)} dk`}
                              </span>
                            )}
                          </div>

                          {vehHere.map((v) => (
                            <motion.div
                              key={v.vehicleNumber || v.plate}
                              initial={{ scale: 0.9, opacity: 0 }}
                              animate={{ scale: 1, opacity: 1 }}
                              className="mt-1.5 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-bold text-white shadow-sm"
                              style={{ backgroundColor: color }}
                            >
                              {detail.type === 'TRAMVAY' ? (
                                <TramFront className="w-3.5 h-3.5" />
                              ) : (
                                <Bus className="w-3.5 h-3.5" />
                              )}
                              <span className="font-mono-num">{v.plate || v.vehicleNumber}</span>
                              {v.speed > 0 && (
                                <>
                                  <span>·</span>
                                  <span className="font-mono-num">{v.speed} km/s</span>
                                </>
                              )}
                              {v.distanceToNextStopKm > 0 && (
                                <span className="opacity-90 font-mono-num">
                                  ({Math.round(v.distanceToNextStopKm * 1000)}m →)
                                </span>
                              )}
                            </motion.div>
                          ))}
                        </div>
                      </div>
                    );
                  })}
                </motion.div>
              ) : (
                <motion.div
                  key="schedule"
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -6 }}
                  transition={{ duration: 0.2, ease: SWISS_EASE }}
                  className="space-y-3"
                >
                  <SegmentedControl
                    layoutId="line-day-tab"
                    size="sm"
                    value={dayTab}
                    onChange={setDayTab}
                    options={[
                      { id: 'weekday', label: 'Haftaiçi' },
                      { id: 'saturday', label: 'Cumartesi' },
                      { id: 'sunday', label: 'Pazar' },
                    ]}
                  />

                  {scheduleTimes.length > 0 ? (
                    <div className="grid grid-cols-5 gap-1.5 p-3 rounded-2xl tactile-card">
                      {scheduleTimes.map((t, i) => {
                        const isNext = dayTab === detail.nextDepartures.todayDayType && t === nextUp;
                        return (
                          <div
                            key={`${t}-${i}`}
                            className={`font-mono-num text-xs py-2 rounded-xl text-center font-bold transition-transform ${
                              isNext
                                ? 'bg-[#FFB300] text-[#0B0D12] shadow-md scale-105'
                                : 'bg-[var(--bg-subtle)] text-[var(--ink-primary)]'
                            }`}
                          >
                            {t}
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <div className="p-5 rounded-2xl tactile-card text-center text-xs text-[var(--ink-muted)] flex items-center justify-center gap-2">
                      <Clock className="w-4 h-4" /> Bu gün için planlı sefer yok.
                    </div>
                  )}
                </motion.div>
              )}
          </>
        ) : null}
      </motion.div>
    );
  }

  const trams = lines.filter((l) => l.type === 'TRAMVAY');
  const qLower = query.trim().toLocaleLowerCase('tr-TR');
  const filtered = lines.filter((l) => {
    if (typeFilter === 'TRAMVAY' && l.type !== 'TRAMVAY') return false;
    if (typeFilter === 'BUS' && l.type !== 'BUS') return false;
    if (typeFilter === 'ERCIYES' && !ERCIYES_SPECIAL_CODES.has(l.code)) return false;
    if (!qLower) return true;
    return (
      l.code.toLowerCase().includes(qLower) ||
      l.name.toLocaleLowerCase('tr-TR').includes(qLower) ||
      l.dir1Label.toLocaleLowerCase('tr-TR').includes(qLower)
    );
  });

  const MODE_STRIP: Array<{
    id: 'ALL' | 'TRAMVAY' | 'BUS' | 'ERCIYES';
    label: string;
    kind: 'all' | 'tram' | 'bus' | 'mountain';
    color: string;
  }> = [
    { id: 'ALL', label: 'Tümü', kind: 'all', color: '#FFB300' },
    { id: 'TRAMVAY', label: 'Tramvay', kind: 'tram', color: '#D92027' },
    { id: 'BUS', label: 'Otobüs', kind: 'bus', color: '#0EA5E9' },
    { id: 'ERCIYES', label: 'Erciyes', kind: 'mountain', color: '#FFB300' },
  ];

  const TRAM_CARD_CORRIDOR: Record<string, string> = {
    T1: 'İldem ↔ Organize',
    T2: 'Meydan ↔ Talas',
    T3: 'Kumsmall ↔ İldem',
    T4: 'Meydan ↔ Anayurt',
  };

  const showTramHero = !query && (typeFilter === 'ALL' || typeFilter === 'TRAMVAY') && trams.length > 0;
  const listItems =
    showTramHero && typeFilter === 'ALL' ? filtered.filter((l) => l.type !== 'TRAMVAY') : filtered;

  return (
    <div className="space-y-3.5">
      {/* Live Search + Instant Refresh Bar */}
      <div className="flex items-center gap-2">
        <div className="flex-1 flex items-center gap-2.5 px-3.5 min-h-[46px] rounded-2xl tactile-card">
          <Search className="w-4 h-4 text-[var(--ink-muted)] shrink-0" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Hat no veya semt ara (286, 555, T2, 4...)"
            className="w-full py-2.5 bg-transparent text-[13.5px] font-semibold text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] outline-none"
          />
        </div>
        <motion.button
          type="button"
          whileTap={{ scale: 0.9, rotate: 90 }}
          onClick={() => fetchCatalog(false)}
          aria-label="Hat saatlerini canlı yenile"
          className="w-11 h-11 rounded-2xl tactile-card flex items-center justify-center text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] shrink-0"
        >
          <RefreshCw className={`w-4 h-4 ${refreshingCatalog ? 'animate-spin text-[#FFB300]' : ''}`} />
        </motion.button>
      </div>

      {/* Live Pulse Status Banner */}
      <div className="px-3 py-1.5 rounded-xl bg-[var(--bg-subtle)]/75 flex items-center justify-between text-[11px] font-bold">
        <span className="inline-flex items-center gap-1.5 text-[var(--live-green)]">
          <LiveRadarDot active size="sm" /> Canlı Sefer & Dakika Takibi
        </span>
        <span className="font-mono-num text-[var(--ink-muted)]">{catalogClock || 'Canlı'}</span>
      </div>

      {/* Rotri-Inspired 3D Miniature Vehicle Mode Strip */}
      <div className="grid grid-cols-4 gap-2">
        {MODE_STRIP.map((m) => {
          const active = typeFilter === m.id;
          return (
            <motion.button
              key={m.id}
              type="button"
              whileHover={{ y: -2 }}
              whileTap={{ scale: 0.94 }}
              onClick={() => setTypeFilter(m.id)}
              className={`p-2 rounded-2xl flex flex-col items-center gap-1 border transition-all ${
                active ? 'bg-[var(--erciyes-amber-soft)] border-[#FFB300] shadow-sm' : 'tactile-card'
              }`}
            >
              <KayseriVehicleBadge3D kind={m.kind} className="w-11 h-11" />
              <span
                className={`text-[10.5px] font-extrabold leading-tight truncate max-w-full ${
                  active ? 'text-[var(--amber-ink)]' : 'text-[var(--ink-secondary)]'
                }`}
              >
                {m.label}
              </span>
            </motion.button>
          );
        })}
      </div>

      {/* Flagship Kayseray T1-T4 Live Hero Bento Grid */}
      {showTramHero && (
        <div className="grid grid-cols-2 gap-2">
          {trams.map((t) => {
            const c = getLineColor(t.code, 'TRAMVAY');
            const liveCount = t.activeVehiclesCount ?? 0;
            const nextMin = t.nextDepartureInMin;
            return (
              <motion.button
                key={t.code}
                type="button"
                whileHover={{ y: -2, scale: 1.01 }}
                whileTap={{ scale: 0.97 }}
                onClick={() => onSelectLineCode(t.code, 1)}
                className="relative overflow-hidden text-left p-3 rounded-2xl text-white shadow-md space-y-1.5"
                style={{
                  background: `linear-gradient(135deg, ${c} 0%, ${c}dd 100%)`,
                  boxShadow: `0 10px 24px -8px ${c}80`,
                }}
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="font-mono-num text-base font-extrabold">{t.code}</span>
                  <span className="inline-flex items-center gap-1 font-mono-num text-[10px] font-extrabold px-2 py-0.5 rounded-full bg-black/28">
                    <LiveRadarDot active={liveCount > 0} size="sm" />
                    {nextMin !== null && nextMin !== undefined
                      ? nextMin <= 0
                        ? 'Şimdi'
                        : `${nextMin} dk`
                      : liveCount > 0
                        ? `${liveCount} araç`
                        : `${Math.max(t.stopCountDir1, t.stopCountDir2)} d`}
                  </span>
                </div>
                <div className="flex items-end justify-between gap-1">
                  <div className="min-w-0">
                    <div className="text-[11px] font-extrabold leading-snug opacity-95 truncate">
                      {TRAM_CARD_CORRIDOR[t.code] ?? t.name}
                    </div>
                    {liveCount > 0 && (
                      <div className="text-[9.5px] font-bold opacity-80">{liveCount} canlı tramvay</div>
                    )}
                  </div>
                  <StudioVehicleThumb mode="TRAMVAY" className="w-13 h-9 shrink-0 -mr-1 -mb-1" />
                </div>
              </motion.button>
            );
          })}
        </div>
      )}

      {/* Live Countdown Lines List */}
      <StaggerList className="space-y-2">
        {listItems.slice(0, 75).map((l) => {
          const nextMin = l.nextDepartureInMin;
          const liveVeh = l.activeVehiclesCount ?? 0;
          return (
            <StaggerItem key={l.code}>
              <motion.button
                type="button"
                whileHover={{ x: 2 }}
                whileTap={{ scale: 0.99 }}
                onClick={() => onSelectLineCode(l.code, 1)}
                className="w-full p-3 rounded-2xl tactile-card flex items-center justify-between gap-2.5 text-left"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <LineBadge code={l.code} type={l.type} size="md" />
                  <div className="min-w-0">
                    <div className="text-xs font-extrabold text-[var(--ink-primary)] truncate">{l.name}</div>
                    <div className="flex items-center gap-1.5 mt-0.5 text-[10.5px] font-semibold text-[var(--ink-muted)] truncate">
                      {liveVeh > 0 && (
                        <span className="inline-flex items-center gap-1 text-[var(--live-green)] font-extrabold shrink-0">
                          <LiveRadarDot active size="sm" /> {liveVeh} araç
                        </span>
                      )}
                      {liveVeh > 0 && <span>·</span>}
                      <span className="truncate">{l.dir1Label || `${Math.max(l.stopCountDir1, l.stopCountDir2)} durak`}</span>
                    </div>
                  </div>
                </div>

                <div className="flex flex-col items-end gap-0.5 shrink-0">
                  {nextMin !== null && nextMin !== undefined ? (
                    <>
                      <span
                        className={`font-mono-num text-[11px] font-extrabold px-2 py-0.5 rounded-full ${
                          nextMin <= 5
                            ? 'bg-[var(--live-green-soft)] text-[var(--live-green)]'
                            : nextMin <= 20
                              ? 'bg-[var(--erciyes-amber-soft)] text-[var(--amber-ink)]'
                              : 'bg-[var(--bg-subtle)] text-[var(--ink-primary)]'
                        }`}
                      >
                        {nextMin <= 0 ? 'Şimdi' : nextMin < 60 ? `${nextMin} dk` : l.nextDepartureHHMM}
                      </span>
                      {l.nextDepartureHHMM && nextMin < 60 && (
                        <span className="font-mono-num text-[9.5px] font-bold text-[var(--ink-muted)]">
                          {l.nextDepartureHHMM}
                        </span>
                      )}
                    </>
                  ) : (
                    <span className="font-mono-num text-[10.5px] font-bold text-[var(--ink-muted)]">
                      {Math.max(l.stopCountDir1, l.stopCountDir2)} durak
                    </span>
                  )}
                </div>
              </motion.button>
            </StaggerItem>
          );
        })}
      </StaggerList>
    </div>
  );
}
