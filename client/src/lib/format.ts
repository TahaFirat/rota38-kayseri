import type { StopType } from '@shared/types';

export const KAYSERI_CENTER = { lat: 38.7224, lng: 35.4873, name: 'Cumhuriyet Meydanı' };

export const TRAM_COLORS: Record<string, string> = {
  T1: '#D92027',
  T2: '#1D63DC',
  T3: '#16A34A',
  T4: '#D97706',
};

export function isTramLine(code?: string, type?: StopType | 'WALK'): boolean {
  if (type === 'TRAMVAY') return true;
  return Boolean(code && /^T[1-4]$/i.test(code));
}

export function getLineColor(code?: string, type?: StopType | 'WALK'): string {
  if (type === 'WALK') return '#8FB4FF';
  const up = (code ?? '').toUpperCase();
  if (TRAM_COLORS[up]) return TRAM_COLORS[up];
  if (up === '4' || up === '5') return '#FFB300'; // Erciyes Mountain lines!
  if (['286', '285', '642', '680', '19'].includes(up)) return '#0EA5E9'; // Major campus/hospital express trunks
  if (['552', '554', '555', '556'].includes(up)) return '#14B8A6'; // Erciyes campus interior ring corridor
  return '#0E7490';
}

/** Never display ugly raw UUID GUIDs as stop codes — only crisp numeric Kayseri stop codes! */
export function formatStopCode(code?: string): string | null {
  if (!code) return null;
  const clean = code.trim();
  return /^\d{1,6}$/.test(clean) ? `#${clean}` : null;
}

export function formatDuration(seconds: number): string {
  const mins = Math.max(1, Math.round(seconds / 60));
  if (mins < 60) return `${mins} dk`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m === 0 ? `${h} sa` : `${h} sa ${m} dk`;
}

export function formatDistance(meters: number): string {
  if (meters < 1000) return `${Math.round(meters)} m`;
  return `${(meters / 1000).toFixed(1).replace('.', ',')} km`;
}

export function formatTry(amount: number): string {
  if (amount <= 0) return 'Ücretsiz';
  return `₺${amount.toFixed(2).replace('.', ',')}`;
}

export interface SavedPlace {
  label: string;
  name: string;
  lat: number;
  lng: number;
}

export interface FavoriteStop {
  code: string;
  type: StopType;
  name: string;
  lat: number;
  lng: number;
}

const PREFS_KEY = 'rota38_user_prefs_v1';

export interface UserPrefs {
  home: SavedPlace | null;
  work: SavedPlace | null;
  favoriteStops: FavoriteStop[];
  favoriteLines: string[];
}

export function loadUserPrefs(): UserPrefs {
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (!raw) return { home: null, work: null, favoriteStops: [], favoriteLines: ['T1', 'T2'] };
    const parsed = JSON.parse(raw) as Partial<UserPrefs>;
    return {
      home: parsed.home ?? null,
      work: parsed.work ?? null,
      favoriteStops: parsed.favoriteStops ?? [],
      favoriteLines: parsed.favoriteLines ?? ['T1', 'T2'],
    };
  } catch {
    return { home: null, work: null, favoriteStops: [], favoriteLines: ['T1', 'T2'] };
  }
}

export function saveUserPrefs(prefs: UserPrefs): void {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // ignore
  }
}

export function getKayseriClock(): string {
  return new Intl.DateTimeFormat('tr-TR', {
    timeZone: 'Europe/Istanbul',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date());
}
