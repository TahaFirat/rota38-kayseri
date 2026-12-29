import { useEffect, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import { Footprints, LocateFixed, RefreshCw, Star } from 'lucide-react';
import type { ApproachingVehicle, NearbyStopBoard, Stop } from '@shared/types';
import { api } from '../lib/api';
import { formatDistance, formatStopCode, KAYSERI_CENTER, type FavoriteStop } from '../lib/format';
import {
  LineBadge,
  LiveRadarDot,
  StaggerItem,
  StaggerList,
  SWISS_SPRING,
} from './MotionPrimitives';
import { SplitFlapText } from './SplitFlapText';

interface NearbyBoardProps {
  userLocation: { lat: number; lng: number } | null;
  onRequestLocation: () => void;
  favoriteStops: FavoriteStop[];
  onToggleFavoriteStop: (stop: Stop) => void;
  onSelectLine: (code: string, direction?: 1 | 2) => void;
  onStopsLoaded: (stops: Stop[]) => void;
  onRouteToStop: (stop: Stop) => void;
}

const DISTRICT_ANCHORS = [
  { label: 'Meydan', lat: 38.7224, lng: 35.4873 },
  { label: 'Erciyes Üni.', lat: 38.70453, lng: 35.5229 },
  { label: 'Talas', lat: 38.6915, lng: 35.5621 },
  { label: 'Şehir Hast.', lat: 38.7695, lng: 35.4125 },
  { label: 'Ziya Gökalp', lat: 38.74814, lng: 35.43965 },
  { label: 'İldem', lat: 38.7555, lng: 35.6145 },
];

export function NearbyBoard({
  userLocation,
  onRequestLocation,
  favoriteStops,
  onToggleFavoriteStop,
  onSelectLine,
  onStopsLoaded,
  onRouteToStop,
}: NearbyBoardProps) {
  const [anchor, setAnchor] = useState<{ label: string; lat: number; lng: number }>({
    label: userLocation ? 'Konumum' : KAYSERI_CENTER.name,
    lat: userLocation?.lat ?? KAYSERI_CENTER.lat,
    lng: userLocation?.lng ?? KAYSERI_CENTER.lng,
  });
  const [boards, setBoards] = useState<NearbyStopBoard[]>([]);
  const [loading, setLoading] = useState(true);
  const [lastUpdated, setLastUpdated] = useState('');
  const lastStopsKeyRef = useRef<string>('');

  useEffect(() => {
    if (userLocation) {
      setAnchor({ label: 'Konumum', lat: userLocation.lat, lng: userLocation.lng });
    }
  }, [userLocation?.lat, userLocation?.lng]);

  const fetchBoards = (silent = false) => {
    if (!silent) setLoading(true);
    api
      .getNearbyStops(anchor.lat, anchor.lng, 850)
      .then((res) => {
        setBoards((prev) => {
          const prevMap = new Map(prev.map((b) => [`${b.stop.type}:${b.stop.code}`, b]));
          return res.boards.map((next) => {
            if (next.arrivals.length > 0) return next;
            const old = prevMap.get(`${next.stop.type}:${next.stop.code}`);
            return old && old.arrivals.length > 0 ? { ...next, arrivals: old.arrivals } : next;
          });
        });
        const stopsSig = res.boards.map((b) => `${b.stop.type}:${b.stop.code}`).join(',');
        if (stopsSig !== lastStopsKeyRef.current) {
          lastStopsKeyRef.current = stopsSig;
          onStopsLoaded(res.boards.map((b) => b.stop));
        }
        setLastUpdated(
          new Date().toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit', second: '2-digit' }),
        );
      })
      .catch(() => {})
      .finally(() => {
        if (!silent) setLoading(false);
      });
  };

  useEffect(() => {
    fetchBoards(false);
    const timer = setInterval(() => fetchBoards(true), 12_000);
    return () => clearInterval(timer);
  }, [anchor.lat, anchor.lng]);

  const groupArrivals = (arrivals: ApproachingVehicle[]) => {
    const map = new Map<string, ApproachingVehicle[]>();
    for (const a of arrivals) {
      const k = `${a.lineCode}:${a.lineDirection}`;
      const list = map.get(k) ?? [];
      list.push(a);
      map.set(k, list);
    }
    return Array.from(map.values())
      .map((g) => ({ first: g[0], second: g[1] ?? null }))
      .sort((a, b) => a.first.minutes - b.first.minutes);
  };

  return (
    <div className="space-y-3.5">
      {/* Location anchor pills with clean right-edge fade & zero refresh overlap */}
      <div className="flex items-center gap-2">
        <div className="relative flex-1 min-w-0">
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar py-0.5 pr-6">
            <motion.button
              type="button"
              whileTap={{ scale: 0.94 }}
              onClick={() => {
                onRequestLocation();
                if (userLocation) setAnchor({ label: 'Konumum', lat: userLocation.lat, lng: userLocation.lng });
              }}
              className={`min-h-[38px] shrink-0 inline-flex items-center gap-1.5 px-3 rounded-full text-xs font-bold border transition-colors ${
                anchor.label === 'Konumum'
                  ? 'bg-[#2F6FEC] text-white border-[#2F6FEC] shadow-sm'
                  : 'bg-[var(--bg-card)] text-[var(--ink-secondary)] border-[var(--border-hairline)]'
              }`}
            >
              <LocateFixed className="w-3.5 h-3.5" /> Konumum
            </motion.button>

            {DISTRICT_ANCHORS.map((d) => {
              const active = anchor.label === d.label;
              return (
                <motion.button
                  key={d.label}
                  type="button"
                  whileTap={{ scale: 0.94 }}
                  onClick={() => setAnchor(d)}
                  className={`relative isolate min-h-[38px] shrink-0 px-3 rounded-full text-xs font-bold transition-colors ${
                    active
                      ? 'text-[#0B0D12]'
                      : 'bg-[var(--bg-card)] text-[var(--ink-secondary)] border border-[var(--border-hairline)]'
                  }`}
                >
                  {active && (
                    <motion.span
                      layoutId="nearby-anchor-pill"
                      transition={SWISS_SPRING}
                      className="absolute inset-0 rounded-full bg-[#FFB300] shadow-sm z-0"
                    />
                  )}
                  <span className="relative z-10">{d.label}</span>
                </motion.button>
              );
            })}
          </div>
        </div>

        <motion.button
          type="button"
          whileTap={{ scale: 0.88, rotate: 90 }}
          onClick={() => fetchBoards(false)}
          aria-label="Durakları yenile"
          title="Yenile"
          className="w-10 h-10 rounded-full tactile-card flex items-center justify-center text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] shrink-0"
        >
          <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
        </motion.button>
      </div>

      {/* Favorite stops strip */}
      {favoriteStops.length > 0 && (
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
          {favoriteStops.map((fs) => (
            <motion.button
              key={`${fs.type}:${fs.code}`}
              type="button"
              whileTap={{ scale: 0.95 }}
              onClick={() => setAnchor({ label: fs.name, lat: fs.lat, lng: fs.lng })}
              className="shrink-0 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#FFB300]/15 text-[#FFB300] text-[11px] font-bold"
            >
              <Star className="w-3 h-3 fill-current" />
              {fs.name}
            </motion.button>
          ))}
        </div>
      )}

      {/* Peron Solari Departure Board Header */}
      <div className="px-3.5 py-2.5 rounded-2xl bg-[#0D1017] border border-white/10 flex items-center justify-between gap-2 text-white">
        <div className="flex items-center gap-2 min-w-0">
          <LiveRadarDot active />
          <span className="text-[11px] font-extrabold uppercase tracking-wider truncate text-white/85">
            {anchor.label} · Canlı Pano
          </span>
        </div>
        {lastUpdated && <SplitFlapText text={lastUpdated.slice(0, 5)} size="sm" accent="gold" onDark />}
      </div>

      {loading && boards.length === 0 ? (
        <div className="space-y-2.5">
          {[0, 1, 2].map((k) => (
            <div key={k} className="h-32 rounded-2xl shimmer-block border border-[var(--border-hairline)]" />
          ))}
        </div>
      ) : boards.length === 0 ? (
        <div className="p-5 rounded-2xl tactile-card text-center text-xs font-medium text-[var(--ink-muted)]">
          Bu bölgede 850 m içinde durak bulunamadı.
        </div>
      ) : (
        <StaggerList className="space-y-3">
          {boards.map(({ stop, arrivals, lines }) => {
            const isFav = favoriteStops.some((f) => f.code === stop.code && f.type === stop.type);
            const grouped = groupArrivals(arrivals);
            return (
              <StaggerItem key={`${stop.type}:${stop.code}`}>
                <div className="rounded-2xl tactile-card overflow-hidden">
                  <div className="px-4 py-3 flex items-center justify-between gap-2 bg-[var(--bg-subtle)]/75 border-b border-[var(--border-hairline)]">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span
                          className="w-2.5 h-2.5 rounded-full shrink-0"
                          style={{ backgroundColor: stop.type === 'TRAMVAY' ? '#D92027' : '#0EA5E9' }}
                        />
                        <span className="text-[13px] font-extrabold text-[var(--ink-primary)] truncate">
                          {stop.name}
                        </span>
                        {formatStopCode(stop.code) && (
                          <span className="font-mono-num text-[10.5px] text-[var(--ink-muted)] shrink-0">
                            {formatStopCode(stop.code)}
                          </span>
                        )}
                      </div>
                      <div className="mt-0.5 flex items-center gap-2 text-[11px] font-semibold text-[var(--ink-muted)]">
                        <span className="inline-flex items-center gap-1">
                          <Footprints className="w-3 h-3" /> {formatDistance(stop.distanceM ?? 0)}
                        </span>
                        <span>·</span>
                        <span>{stop.type === 'TRAMVAY' ? 'Kayseray' : 'Otobüs'}</span>
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <motion.button
                        type="button"
                        whileTap={{ scale: 0.94 }}
                        onClick={() => onRouteToStop(stop)}
                        className="min-h-[36px] px-3 rounded-xl bg-[var(--bg-card)] border border-[var(--border-hairline)] text-xs font-bold text-[var(--ink-primary)]"
                      >
                        Git
                      </motion.button>
                      <motion.button
                        type="button"
                        whileTap={{ scale: 0.8 }}
                        onClick={() => onToggleFavoriteStop(stop)}
                        aria-label="Favorilere ekle"
                        className="w-9 h-9 rounded-xl flex items-center justify-center text-[var(--ink-muted)] hover:text-[#FFB300]"
                      >
                        <Star className={`w-4 h-4 ${isFav ? 'fill-[#FFB300] text-[#FFB300]' : ''}`} />
                      </motion.button>
                    </div>
                  </div>

                  {grouped.length > 0 ? (
                    <div className="divide-y divide-[var(--border-hairline)]">
                      {grouped.slice(0, 5).map(({ first, second }) => (
                        <motion.button
                          key={`${first.lineCode}:${first.lineDirection}`}
                          type="button"
                          whileHover={{ x: 2 }}
                          onClick={() => onSelectLine(first.lineCode, first.lineDirection === 2 ? 2 : 1)}
                          className="w-full px-4 py-3 flex items-center justify-between gap-2 text-left hover:bg-[var(--bg-subtle)]/50 transition-colors"
                        >
                          <div className="flex items-center gap-3 min-w-0">
                            <LineBadge code={first.lineCode} type={first.stopType} size="md" />
                            <div className="min-w-0">
                              <div className="text-xs font-extrabold text-[var(--ink-primary)] truncate">
                                {first.lastStop || first.lineName}
                              </div>
                              <div className="text-[10.5px] font-semibold flex items-center gap-1.5 mt-1">
                                <span
                                  className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[9.5px] font-extrabold ${
                                    first.isLive ? 'eta-live-pill' : 'eta-sched-pill'
                                  }`}
                                >
                                  {first.isLive ? (
                                    <>
                                      <LiveRadarDot active size="sm" /> Canlı GPS
                                    </>
                                  ) : (
                                    <>Planlı Saat</>
                                  )}
                                </span>
                                {first.distanceKm > 0 && (
                                  <span className="font-mono-num text-[var(--ink-muted)]">
                                    {first.distanceKm.toFixed(1)} km
                                  </span>
                                )}
                              </div>
                            </div>
                          </div>

                          <div className="text-right shrink-0 flex flex-col items-end">
                            {first.minutes <= 0 ? (
                              <SplitFlapText text="ŞİMDİ" size="sm" live={first.isLive} accent="mint" />
                            ) : (
                              <SplitFlapText
                                text={`${first.minutes}DK`}
                                size="sm"
                                live={first.isLive}
                                accent={first.isLive ? 'mint' : 'gold'}
                              />
                            )}
                            {second && (
                              <div className="font-mono-num text-[10px] font-semibold text-[var(--ink-muted)] mt-1">
                                sonraki {second.minutes} dk
                              </div>
                            )}
                          </div>
                        </motion.button>
                      ))}
                    </div>
                  ) : (
                    <div className="p-3.5 space-y-2">
                      <div className="text-[11px] font-semibold text-[var(--ink-muted)]">
                        Geçen hatlar (saatler için dokun):
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {lines.slice(0, 14).map((l) => (
                          <motion.button
                            key={`${l.code}-${l.direction ?? 0}`}
                            type="button"
                            whileHover={{ scale: 1.06 }}
                            whileTap={{ scale: 0.94 }}
                            onClick={() => onSelectLine(l.code, l.direction === 2 ? 2 : 1)}
                          >
                            <LineBadge code={l.code} type={l.type} size="sm" />
                          </motion.button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              </StaggerItem>
            );
          })}
        </StaggerList>
      )}
    </div>
  );
}
