import { useState } from 'react';
import { motion } from 'framer-motion';
import { AlertTriangle, ArrowRight, Clock, Plus, Route, Sparkles, Trash2 } from 'lucide-react';
import type {
  FareProfile,
  MultiStopItem,
  MultiStopResponse,
  RouteItinerary,
  RoutePreference,
  WalkPace,
} from '@shared/types';
import { api } from '../lib/api';
import { formatDistance, formatDuration, formatTry, KAYSERI_CENTER } from '../lib/format';
import {
  AnimatedNumber,
  LineBadge,
  SpringSwitch,
  StaggerItem,
  StaggerList,
} from './MotionPrimitives';
import { PlaceSearchInput, type SelectedPlace } from './PlaceSearchInput';

interface MultiStopPlannerProps {
  userLocation: { lat: number; lng: number } | null;
  preference: RoutePreference;
  walkPace: WalkPace;
  fareProfile: FareProfile;
  onFocusItinerary: (itinerary: RouteItinerary | null) => void;
}

const QUICK_PRESETS = [
  { name: 'Erciyes Üniversitesi', lat: 38.7076, lng: 35.5338 },
  { name: 'Kayseri Şehir Hastanesi', lat: 38.7582, lng: 35.4158 },
  { name: 'Forum Kayseri AVM', lat: 38.7244, lng: 35.5021 },
  { name: 'Şehirlerarası Otogar', lat: 38.7495, lng: 35.3997 },
  { name: 'Talas Cemil Baba', lat: 38.6915, lng: 35.5621 },
];

export function MultiStopPlanner({
  userLocation,
  preference,
  walkPace,
  fareProfile,
  onFocusItinerary,
}: MultiStopPlannerProps) {
  const [start, setStart] = useState<SelectedPlace>({
    name: userLocation ? 'Konumum' : KAYSERI_CENTER.name,
    lat: userLocation?.lat ?? KAYSERI_CENTER.lat,
    lng: userLocation?.lng ?? KAYSERI_CENTER.lng,
  });
  const [startTime, setStartTime] = useState('09:00');
  const [returnToStart, setReturnToStart] = useState(false);
  const [stops, setStops] = useState<MultiStopItem[]>([
    { id: 's1', name: 'Kayseri Şehir Hastanesi', lat: 38.7582, lng: 35.4158, latestTime: '11:30', stayMinutes: 30 },
    { id: 's2', name: 'Forum Kayseri AVM', lat: 38.7244, lng: 35.5021, latestTime: '14:00', stayMinutes: 30 },
    { id: 's3', name: 'Erciyes Üniversitesi', lat: 38.7076, lng: 35.5338, stayMinutes: 20 },
  ]);
  const [pickerValue, setPickerValue] = useState<SelectedPlace | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<MultiStopResponse | null>(null);

  const addStop = (place: SelectedPlace | null) => {
    if (!place || stops.length >= 6) return;
    setStops((prev) => [
      ...prev,
      { id: `s-${Date.now()}`, name: place.name, lat: place.lat, lng: place.lng, stayMinutes: 20 },
    ]);
    setPickerValue(null);
  };

  const solve = async () => {
    if (stops.length === 0) return;
    setLoading(true);
    setError(null);
    try {
      const res = await api.planMultiStop({
        start: { name: start.name, lat: start.lat, lng: start.lng },
        stops,
        returnToStart,
        startTime,
        preference,
        walkPace,
        fareProfile,
      });
      setResult(res);
      if (res.segments[0]?.itinerary) onFocusItinerary(res.segments[0].itinerary);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Sıralama hesaplanamadı');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="space-y-3.5">
      {/* Plain-Language Friendly Explanation Banner */}
      <div className="p-3.5 rounded-2xl bg-[var(--erciyes-amber-soft)] border border-[#FFB300]/30 space-y-1">
        <div className="flex items-center gap-1.5 text-xs font-extrabold text-[var(--amber-ink)]">
          <Sparkles className="w-3.5 h-3.5 shrink-0" />
          <span>Birden fazla yere mi uğrayacaksın?</span>
        </div>
        <p className="text-[11.5px] font-medium text-[var(--ink-secondary)] leading-relaxed">
          Bugün gideceğin yerleri ve saatlerini ekle; hangi sırayla gidersen en az vakit harcarsın otomatik hesaplayalım.
        </p>
      </div>

      {/* Start Point with Explicit Label */}
      <div className="space-y-1.5">
        <label className="block px-0.5 text-[11px] font-extrabold text-[var(--ink-secondary)]">
          Nereden başlıyorsun?
        </label>
        <PlaceSearchInput
          placeholder="Başlangıç noktasını yaz veya seç..."
          value={start}
          onSelect={(p) => p && setStart(p)}
          dotColor="#FFB300"
          dotRing
          userLocation={userLocation}
        />
      </div>

      {/* Clear Start Time + Return Toggle Card */}
      <div className="p-3 rounded-2xl tactile-card space-y-3">
        <div className="flex items-center justify-between gap-2">
          <label htmlFor="multistop-start-time" className="inline-flex items-center gap-1.5 text-xs font-bold text-[var(--ink-primary)]">
            <Clock className="w-4 h-4 text-[#FFB300]" />
            <span>Başlangıç saati</span>
          </label>
          <input
            id="multistop-start-time"
            type="time"
            aria-label="Başlangıç saati"
            value={startTime}
            onChange={(e) => setStartTime(e.target.value)}
            className="min-h-[40px] font-mono-num text-xs font-extrabold px-3 py-1.5 rounded-xl bg-[var(--bg-subtle)] text-[var(--ink-primary)] border border-[var(--border-hairline)]"
          />
        </div>
        <div className="pt-2.5 border-t border-[var(--border-hairline)] flex items-center justify-between gap-2">
          <span className="text-xs font-bold text-[var(--ink-secondary)]">
            Bitince başlangıç noktasına geri dön
          </span>
          <SpringSwitch checked={returnToStart} onChange={setReturnToStart} label="" />
        </div>
      </div>

      {/* Stops List (Spacious 2-Column Mobile-Safe Layout) */}
      <div className="space-y-2">
        <div className="flex items-center justify-between px-0.5">
          <span className="text-xs font-extrabold text-[var(--ink-primary)]">
            Uğranacak Yerler ({stops.length}/6)
          </span>
          <span className="text-[11px] font-bold text-[var(--ink-muted)]">
            Otomatik en kısa sıra
          </span>
        </div>

        <StaggerList className="space-y-2.5">
          {stops.map((st, idx) => (
            <StaggerItem key={st.id}>
              <div className="p-3.5 rounded-2xl tactile-card space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span className="font-mono-num text-xs font-extrabold w-7 h-7 rounded-full bg-[#FFB300] text-[#0B0D12] flex items-center justify-center shrink-0">
                      {idx + 1}
                    </span>
                    <span className="text-xs font-extrabold text-[var(--ink-primary)] truncate">
                      {st.name}
                    </span>
                  </div>
                  <motion.button
                    type="button"
                    whileTap={{ scale: 0.85 }}
                    onClick={() => setStops((prev) => prev.filter((x) => x.id !== st.id))}
                    className="w-9 h-9 rounded-xl flex items-center justify-center text-[var(--ink-muted)] hover:text-[var(--danger-red)] hover:bg-red-500/10 shrink-0"
                    aria-label={`${st.name} durağını sil`}
                  >
                    <Trash2 className="w-4 h-4" />
                  </motion.button>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <label className="space-y-1">
                    <span className="block text-[10.5px] font-bold text-[var(--ink-muted)]">
                      En geç kaçta? (İsteğe bağlı)
                    </span>
                    <input
                      type="time"
                      aria-label={`${st.name} en geç varış saati`}
                      value={st.latestTime ?? ''}
                      onChange={(e) =>
                        setStops((prev) =>
                          prev.map((x) => (x.id === st.id ? { ...x, latestTime: e.target.value || undefined } : x)),
                        )
                      }
                      className="w-full min-h-[40px] font-mono-num text-xs font-bold px-2.5 rounded-xl bg-[var(--bg-subtle)] text-[var(--ink-primary)] border border-[var(--border-hairline)]"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="block text-[10.5px] font-bold text-[var(--ink-muted)]">
                      Orada kalış (dk)
                    </span>
                    <input
                      type="number"
                      aria-label={`${st.name} kalış süresi dakika`}
                      min={0}
                      max={180}
                      step={5}
                      value={st.stayMinutes ?? 20}
                      onChange={(e) =>
                        setStops((prev) =>
                          prev.map((x) => (x.id === st.id ? { ...x, stayMinutes: Number(e.target.value) } : x)),
                        )
                      }
                      className="w-full min-h-[40px] font-mono-num text-xs font-bold px-2.5 rounded-xl bg-[var(--bg-subtle)] text-[var(--ink-primary)] border border-[var(--border-hairline)]"
                    />
                  </label>
                </div>
              </div>
            </StaggerItem>
          ))}
        </StaggerList>

        {stops.length < 6 && (
          <div className="space-y-2 pt-1">
            <PlaceSearchInput
              placeholder="Listeye yeni bir yer ekle..."
              value={pickerValue}
              onSelect={addStop}
              dotColor="#2F6FEC"
            />
            <div className="flex flex-wrap gap-1.5">
              {QUICK_PRESETS.filter((p) => !stops.some((s) => s.name === p.name)).map((p) => (
                <motion.button
                  key={p.name}
                  type="button"
                  whileTap={{ scale: 0.94 }}
                  onClick={() => addStop(p)}
                  className="min-h-[38px] inline-flex items-center gap-1 px-3 py-1.5 rounded-full text-xs font-bold bg-[var(--bg-subtle)] hover:bg-[var(--border-hairline)] text-[var(--ink-primary)]"
                >
                  <Plus className="w-3.5 h-3.5 text-[#FFB300]" /> {p.name}
                </motion.button>
              ))}
            </div>
          </div>
        )}
      </div>

      <motion.button
        type="button"
        whileHover={{ scale: 1.01 }}
        whileTap={{ scale: 0.98 }}
        disabled={loading || stops.length === 0}
        onClick={solve}
        className="w-full min-h-[46px] py-3 rounded-2xl bg-[#FFB300] text-[#0B0D12] text-sm font-extrabold flex items-center justify-center gap-2 shadow-md disabled:opacity-50"
      >
        <Route className="w-4 h-4" />
        {loading ? 'En Kısa Sıra Hesaplanıyor...' : 'En Kısa Sırayı Hesapla'}
      </motion.button>

      {error && (
        <div className="p-3 rounded-2xl bg-red-500/10 text-[var(--danger-red)] text-xs font-semibold">{error}</div>
      )}

      {result && (
        <StaggerList className="space-y-2.5 pt-1">
          <StaggerItem>
            <div className="p-3.5 rounded-2xl tactile-card flex items-center justify-between">
              <div className="flex items-center gap-4">
                <div>
                  <AnimatedNumber
                    value={Math.max(1, Math.round(result.totalDurationSec / 60))}
                    suffix="dk"
                    className="text-xl font-extrabold"
                  />
                  <div className="text-[10.5px] font-semibold text-[var(--ink-muted)]">Toplam yol</div>
                </div>
                <div className="h-8 w-px bg-[var(--border-hairline)]" />
                <div>
                  <div className="font-mono-num text-base font-extrabold">{formatTry(result.totalFareTry)}</div>
                  <div className="text-[10.5px] font-semibold text-[var(--ink-muted)]">
                    {formatDistance(result.totalWalkM)} yürüyüş
                  </div>
                </div>
              </div>
              <span className="text-[11px] font-extrabold px-2.5 py-1 rounded-xl bg-[var(--live-green-soft)] text-[var(--live-green)]">
                En Hızlı Sıra
              </span>
            </div>
          </StaggerItem>

          {result.conflict && (
            <StaggerItem>
              <div className="p-3 rounded-2xl bg-[var(--warn-amber-soft)] text-[var(--warn-amber)] text-xs space-y-1">
                <div className="font-extrabold flex items-center gap-1.5">
                  <AlertTriangle className="w-3.5 h-3.5" /> Saatler Yetişmiyor
                </div>
                <p className="text-[11px] leading-snug opacity-90">{result.conflict.explanation}</p>
              </div>
            </StaggerItem>
          )}

          {result.orderedStops.map((os, idx) => {
            const seg = result.segments[idx];
            const transitLegs = seg?.itinerary?.legs.filter((l) => l.mode !== 'WALK') ?? [];
            return (
              <StaggerItem key={os.id}>
                <motion.button
                  type="button"
                  whileHover={{ y: -2 }}
                  whileTap={{ scale: 0.99 }}
                  onClick={() => seg?.itinerary && onFocusItinerary(seg.itinerary)}
                  className="w-full text-left p-3.5 rounded-2xl tactile-card"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span className="font-mono-num text-xs font-extrabold w-6 h-6 rounded-full bg-[var(--accent-primary)] text-[var(--accent-contrast)] flex items-center justify-center shrink-0">
                        {idx + 1}
                      </span>
                      <span className="text-xs font-extrabold text-[var(--ink-primary)] truncate">{os.name}</span>
                    </div>
                    <span
                      className={`font-mono-num text-xs font-bold shrink-0 ${
                        os.windowMet ? 'text-[var(--live-green)]' : 'text-[var(--warn-amber)]'
                      }`}
                    >
                      {os.arrivalTime} → {os.departureTime}
                    </span>
                  </div>
                  {seg?.itinerary && (
                    <div className="mt-2 flex items-center justify-between gap-2 pl-8">
                      <div className="flex items-center gap-1 flex-wrap">
                        {transitLegs.length > 0 ? (
                          transitLegs.map((l, i) => (
                            <span key={i} className="inline-flex items-center gap-1">
                              {i > 0 && <ArrowRight className="w-3 h-3 text-[var(--ink-muted)]" />}
                              <LineBadge code={l.lineCode ?? '?'} type={l.mode} size="sm" />
                            </span>
                          ))
                        ) : (
                          <LineBadge code="Yürü" type="WALK" size="sm" />
                        )}
                      </div>
                      <span className="font-mono-num text-[11px] font-semibold text-[var(--ink-muted)]">
                        {formatDuration(seg.itinerary.durationSec)} · {formatTry(seg.itinerary.fare.totalTry)}
                      </span>
                    </div>
                  )}
                </motion.button>
              </StaggerItem>
            );
          })}
        </StaggerList>
      )}
    </div>
  );
}
