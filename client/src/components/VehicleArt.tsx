export const STUDIO_3D_ASSETS = {
  tramIso: '/assets/3d/tram-iso.webp',
  tramSide: '/assets/3d/tram-side.webp',
  busIso: '/assets/3d/bus-iso.webp',
  busSide: '/assets/3d/bus-side.webp',
  erciyesIso: '/assets/3d/erciyes-iso.webp',
  hospitalIso: '/assets/3d/hospital-iso.webp',
  mallIso: '/assets/3d/mall-iso.webp',
  hunatCamii: '/assets/3d/hunat-camii.webp',
  kursunluCamii: '/assets/3d/kursunlu-camii.webp',
  kayseriKalesi: '/assets/3d/kayseri-kalesi.webp',
  saatKulesi: '/assets/3d/saat-kulesi.webp',
  donerKumbet: '/assets/3d/doner-kumbet.webp',
  gevherNesibe: '/assets/3d/gevher-nesibe.webp',
  camiKebir: '/assets/3d/cami-kebir.webp',
  kapaliCarsi: '/assets/3d/kapali-carsi.webp',
  sahabiyeMedresesi: '/assets/3d/sahabiye-medresesi.webp',
  seyyidBurhaneddin: '/assets/3d/seyyid-burhaneddin.webp',
  talasKonaklari: '/assets/3d/talas-konaklari.webp',
  kultepeKanis: '/assets/3d/kultepe-kanis.webp',
  agirnasSinan: '/assets/3d/agirnas-sinan.webp',
  kayseriNight: '/assets/3d/kayseri-night.webp',
  kayseriDay: '/assets/3d/kayseri-day.webp',
} as const;

export const LANDMARK_3D_ASSET_MAP: Record<string, string> = {
  'erciyes-dagi': STUDIO_3D_ASSETS.erciyesIso,
  'hunat-hatun': STUDIO_3D_ASSETS.hunatCamii,
  'kursunlu-camii': STUDIO_3D_ASSETS.kursunluCamii,
  'kayseri-kalesi': STUDIO_3D_ASSETS.kayseriKalesi,
  'saat-kulesi': STUDIO_3D_ASSETS.saatKulesi,
  'doner-kumbet': STUDIO_3D_ASSETS.donerKumbet,
  'gevher-nesibe': STUDIO_3D_ASSETS.gevherNesibe,
  'cami-kebir': STUDIO_3D_ASSETS.camiKebir,
  'kapali-carsi': STUDIO_3D_ASSETS.kapaliCarsi,
  'sahabiye-medresesi': STUDIO_3D_ASSETS.sahabiyeMedresesi,
  'seyyid-burhaneddin': STUDIO_3D_ASSETS.seyyidBurhaneddin,
  'talas-konaklari': STUDIO_3D_ASSETS.talasKonaklari,
  'kultepe-kanis': STUDIO_3D_ASSETS.kultepeKanis,
  'agirnas-sinan': STUDIO_3D_ASSETS.agirnasSinan,
};

export function getLandmark3DAsset(id: string): string {
  return LANDMARK_3D_ASSET_MAP[id] ?? STUDIO_3D_ASSETS.kayseriKalesi;
}

/** Crisp 60fps Studio 3D miniature badge (zero heavy CSS drop-shadow filter repaints!) */
export function KayseriVehicleBadge3D({
  kind,
  className = 'w-11 h-11',
}: {
  kind: 'tram' | 'bus' | 'mountain' | 'all';
  color?: string;
  className?: string;
}) {
  if (kind === 'all') {
    return (
      <div className={`relative select-none ${className}`}>
        <img
          src={STUDIO_3D_ASSETS.tramIso}
          alt="Kayseray"
          decoding="async"
          draggable={false}
          className="absolute -left-0.5 top-0 w-[72%] h-[72%] object-contain"
        />
        <img
          src={STUDIO_3D_ASSETS.busIso}
          alt="Kayseri Otobüs"
          decoding="async"
          draggable={false}
          className="absolute -right-0.5 bottom-0 w-[74%] h-[74%] object-contain"
        />
      </div>
    );
  }

  const src =
    kind === 'tram'
      ? STUDIO_3D_ASSETS.tramIso
      : kind === 'mountain'
        ? STUDIO_3D_ASSETS.erciyesIso
        : STUDIO_3D_ASSETS.busIso;
  const alt =
    kind === 'tram' ? 'Kayseray Tramvay' : kind === 'mountain' ? 'Erciyes Dağı' : 'Kayseri Otobüs';

  return (
    <img
      src={src}
      alt={alt}
      decoding="async"
      draggable={false}
      className={`object-contain select-none ${className}`}
    />
  );
}

/** Lightweight 60fps Studio 3D vehicle thumbnail (zero infinite JS loops!) */
export function StudioVehicleThumb({
  mode,
  className = 'w-14 h-12',
}: {
  mode: 'TRAMVAY' | 'BUS';
  moving?: boolean;
  className?: string;
}) {
  const src = mode === 'TRAMVAY' ? STUDIO_3D_ASSETS.tramIso : STUDIO_3D_ASSETS.busIso;
  return (
    <img
      src={src}
      alt={mode === 'TRAMVAY' ? 'Kayseray' : 'Kayseri Otobüs'}
      decoding="async"
      draggable={false}
      className={`object-contain select-none ${className}`}
    />
  );
}

/** Studio 3D Kayseri Cultural Landmark Sculpture */
export function StudioLandmarkArt({
  landmarkId,
  alt,
  className = 'w-16 h-16',
}: {
  landmarkId: string;
  alt: string;
  className?: string;
}) {
  return (
    <img
      src={getLandmark3DAsset(landmarkId)}
      alt={alt}
      decoding="async"
      loading="lazy"
      draggable={false}
      className={`object-contain select-none ${className}`}
    />
  );
}

/** Silky GPU-composited Loading Banner with soft fade-in/fade-out gliding Kayseri bus */
export function AnimatedRouteLoader({
  label = 'Rota hesaplanıyor...',
  isDark = false,
}: {
  label?: string;
  isDark?: boolean;
}) {
  const diorama = isDark ? STUDIO_3D_ASSETS.kayseriNight : STUDIO_3D_ASSETS.kayseriDay;
  return (
    <div className="relative overflow-hidden rounded-3xl tactile-card p-3 space-y-2">
      <div className="relative h-24 rounded-2xl overflow-hidden border border-[var(--border-hairline)]">
        <img
          src={diorama}
          alt="Kayseri Erciyes"
          decoding="async"
          className="absolute inset-0 w-full h-full object-cover object-center"
        />
        <div
          className="absolute inset-0"
          style={{
            background: isDark
              ? 'linear-gradient(180deg, rgba(11,13,18,0.18) 0%, rgba(11,13,18,0.78) 100%)'
              : 'linear-gradient(180deg, rgba(255,255,255,0.06) 0%, rgba(15,23,42,0.56) 100%)',
          }}
        />
        <div className="absolute bottom-2.5 left-3 right-3 h-1 rounded-full bg-white/30" />
        <div className="rota-vehicle-track pointer-events-none absolute inset-x-0 bottom-2.5 h-12 overflow-hidden">
          <div className="rota-vehicle-glide-fast absolute inset-x-0 bottom-0">
            <img
              src={STUDIO_3D_ASSETS.busSide}
              alt="Kayseri Otobüsü"
              draggable={false}
              className="rota-vehicle-bob h-10 w-auto object-contain"
            />
          </div>
        </div>
      </div>
      <div className="flex items-center justify-center gap-2 text-xs font-extrabold text-[var(--ink-secondary)]">
        <span className="w-2 h-2 rounded-full bg-[#FFB300]" />
        <span>{label}</span>
      </div>
    </div>
  );
}
