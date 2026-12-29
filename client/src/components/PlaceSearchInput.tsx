import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Compass, LocateFixed, MapPin, Search, X } from 'lucide-react';
import type { SearchResultPayload } from '@shared/types';
import { api } from '../lib/api';
import { formatStopCode } from '../lib/format';
import { LineBadge, SWISS_EASE } from './MotionPrimitives';

export interface SelectedPlace {
  name: string;
  lat: number;
  lng: number;
  stopCode?: string;
  stopType?: 'BUS' | 'TRAMVAY';
}

interface PlaceSearchInputProps {
  placeholder: string;
  value: SelectedPlace | null;
  onSelect: (place: SelectedPlace | null) => void;
  onSelectLine?: (code: string) => void;
  dotColor?: string;
  dotRing?: boolean;
  borderless?: boolean;
  userLocation?: { lat: number; lng: number } | null;
  onRequestLocation?: () => void;
}

export function PlaceSearchInput({
  placeholder,
  value,
  onSelect,
  onSelectLine,
  dotColor = '#0f1215',
  dotRing = false,
  borderless = false,
  userLocation,
  onRequestLocation,
}: PlaceSearchInputProps) {
  const [text, setText] = useState(value?.name ?? '');
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [results, setResults] = useState<SearchResultPayload | null>(null);
  const boxRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setText(value?.name ?? '');
  }, [value?.name]);

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, []);

  useEffect(() => {
    if (!open) return;
    const trimmed = text.trim();
    const timer = setTimeout(() => {
      setLoading(true);
      api
        .search(trimmed)
        .then((res) => setResults(res))
        .catch(() => {})
        .finally(() => setLoading(false));
    }, trimmed.length === 0 ? 0 : 160);
    return () => clearTimeout(timer);
  }, [text, open]);

  const choose = (place: SelectedPlace) => {
    onSelect(place);
    setText(place.name);
    setOpen(false);
  };

  return (
    <div ref={boxRef} className="relative">
      <div
        className={`flex items-center gap-2.5 px-3.5 min-h-[46px] transition-all ${
          borderless
            ? 'rounded-xl hover:bg-[var(--bg-subtle)]/60 focus-within:bg-[var(--bg-subtle)]/75'
            : 'rounded-2xl bg-[var(--bg-card)] border border-[var(--border-hairline)] focus-within:border-[var(--border-strong)] shadow-xs'
        }`}
      >
        <span
          className="w-2.5 h-2.5 rounded-full shrink-0"
          style={
            dotRing
              ? { border: `2.5px solid ${dotColor}`, backgroundColor: 'transparent' }
              : { backgroundColor: dotColor }
          }
        />
        <input
          type="text"
          value={text}
          onFocus={() => setOpen(true)}
          onChange={(e) => {
            setText(e.target.value);
            setOpen(true);
            if (!e.target.value.trim()) onSelect(null);
          }}
          placeholder={placeholder}
          className="w-full bg-transparent text-[14px] font-semibold text-[var(--ink-primary)] placeholder:font-medium placeholder:text-[var(--ink-muted)] outline-none"
        />
        {text && (
          <motion.button
            type="button"
            whileTap={{ scale: 0.85 }}
            onClick={() => {
              setText('');
              onSelect(null);
            }}
            aria-label="Temizle"
            className="text-[var(--ink-muted)] hover:text-[var(--ink-primary)] w-9 h-9 flex items-center justify-center rounded-full hover:bg-[var(--bg-subtle)] shrink-0"
          >
            <X className="w-4 h-4" />
          </motion.button>
        )}
        {onRequestLocation && (
          <motion.button
            type="button"
            whileTap={{ scale: 0.9 }}
            onClick={() => {
              onRequestLocation();
              if (userLocation) {
                choose({ name: 'Konumum', lat: userLocation.lat, lng: userLocation.lng });
              }
            }}
            aria-label="Mevcut konumumu kullan"
            title="Mevcut Konumum"
            className="text-[#2F6FEC] hover:bg-[#2F6FEC]/12 w-9 h-9 flex items-center justify-center rounded-xl transition-colors shrink-0 mr-8"
          >
            <LocateFixed className="w-4 h-4" />
          </motion.button>
        )}
      </div>

      <AnimatePresence>
        {open && (
          <motion.div
            initial={{ opacity: 0, y: -6, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -6, scale: 0.98 }}
            transition={{ duration: 0.18, ease: SWISS_EASE }}
            className="absolute left-0 right-0 top-[calc(100%+8px)] z-50 max-h-80 overflow-y-auto rota-scroll rounded-2xl bg-[var(--bg-card)] border border-[var(--border-strong)] shadow-2xl p-2"
          >
            {userLocation && (
              <button
                type="button"
                onClick={() => choose({ name: 'Konumum', lat: userLocation.lat, lng: userLocation.lng })}
                className="w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-left hover:bg-[var(--bg-subtle)] transition-colors"
              >
                <span className="w-7 h-7 rounded-xl bg-[#1D5FD6]/12 text-[#1D5FD6] flex items-center justify-center shrink-0">
                  <LocateFixed className="w-4 h-4" />
                </span>
                <span className="text-xs font-bold text-[var(--ink-primary)]">Mevcut Konumum (GPS)</span>
              </button>
            )}

            {loading && !results && (
              <div className="px-3 py-4 text-xs text-[var(--ink-muted)] flex items-center gap-2">
                <Search className="w-3.5 h-3.5 animate-pulse" /> Aranıyor...
              </div>
            )}

            {results && results.guides.length > 0 && (
              <div className="mb-1.5">
                <div className="px-3 py-1 text-[10px] font-extrabold uppercase tracking-wider text-[var(--ink-muted)]">
                  Kayseri Odakları
                </div>
                {results.guides.slice(0, 6).map((g) => (
                  <button
                    key={g.id}
                    type="button"
                    onClick={() => choose({ name: g.title, lat: g.lat, lng: g.lng })}
                    className="w-full flex items-center justify-between gap-2 px-3 py-2 rounded-xl text-left hover:bg-[var(--bg-subtle)] transition-colors"
                  >
                    <div className="min-w-0 flex items-center gap-2.5">
                      <Compass className="w-4 h-4 text-[var(--ink-muted)] shrink-0" />
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-[var(--ink-primary)] truncate">{g.title}</div>
                        <div className="text-[11px] text-[var(--ink-muted)] truncate">{g.subtitle}</div>
                      </div>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      {g.keyLines.slice(0, 2).map((code) => (
                        <LineBadge key={code} code={code} size="sm" />
                      ))}
                    </div>
                  </button>
                ))}
              </div>
            )}

            {results && results.stops.length > 0 && (
              <div className="mb-1.5">
                <div className="px-3 py-1 text-[10px] font-extrabold uppercase tracking-wider text-[var(--ink-muted)]">
                  Duraklar
                </div>
                {results.stops.slice(0, 6).map((s) => (
                  <button
                    key={`${s.type}:${s.code}`}
                    type="button"
                    onClick={() =>
                      choose({ name: s.name, lat: s.lat, lng: s.lng, stopCode: s.code, stopType: s.type })
                    }
                    className="w-full flex items-center justify-between gap-2 px-3 py-2 rounded-xl text-left hover:bg-[var(--bg-subtle)] transition-colors"
                  >
                    <div className="min-w-0 flex items-center gap-2.5">
                      <span
                        className="w-2.5 h-2.5 rounded-full shrink-0"
                        style={{ backgroundColor: s.type === 'TRAMVAY' ? '#C81E1E' : '#0F6E6E' }}
                      />
                      <span className="text-xs font-semibold text-[var(--ink-primary)] truncate">{s.name}</span>
                    </div>
                    <span className="font-mono-num text-[10.5px] text-[var(--ink-muted)] shrink-0">
                      {formatStopCode(s.code) ?? (s.type === 'TRAMVAY' ? 'Kayseray' : 'Durak')}
                    </span>
                  </button>
                ))}
              </div>
            )}

            {results && results.addresses.length > 0 && (
              <div className="mb-1.5">
                <div className="px-3 py-1 text-[10px] font-extrabold uppercase tracking-wider text-[var(--ink-muted)]">
                  Adresler
                </div>
                {results.addresses.slice(0, 5).map((a) => (
                  <button
                    key={a.id}
                    type="button"
                    onClick={() => choose({ name: a.title || a.displayName, lat: a.lat, lng: a.lng })}
                    className="w-full flex items-start gap-2.5 px-3 py-2 rounded-xl text-left hover:bg-[var(--bg-subtle)] transition-colors"
                  >
                    <MapPin className="w-4 h-4 text-[var(--ink-muted)] shrink-0 mt-0.5" />
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-[var(--ink-primary)] truncate">{a.title}</div>
                      <div className="text-[11px] text-[var(--ink-muted)] truncate">{a.displayName}</div>
                    </div>
                  </button>
                ))}
              </div>
            )}

            {onSelectLine && results && results.lines.length > 0 && (
              <div>
                <div className="px-3 py-1 text-[10px] font-extrabold uppercase tracking-wider text-[var(--ink-muted)]">
                  Hatlar
                </div>
                {results.lines.slice(0, 5).map((l) => (
                  <button
                    key={`${l.type}:${l.code}`}
                    type="button"
                    onClick={() => {
                      onSelectLine(l.code);
                      setOpen(false);
                    }}
                    className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-left hover:bg-[var(--bg-subtle)] transition-colors"
                  >
                    <LineBadge code={l.code} type={l.type} size="sm" />
                    <span className="text-xs font-semibold text-[var(--ink-primary)] truncate">{l.name}</span>
                  </button>
                ))}
              </div>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
