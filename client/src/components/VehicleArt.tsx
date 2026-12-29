import { motion } from 'framer-motion';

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

/**
 * Crisp Studio 3D isometric miniature vehicle/landmark cutouts
 * (Rotri-grade pre-rendered .webp with zero WebGL overhead).
 */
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
          className="absolute -left-0.5 top-0 w-[72%] h-[72%] object-contain drop-shadow-[0_4px_8px_rgba(0,0,0,0.34)]"
        />
        <img
          src={STUDIO_3D_ASSETS.busIso}
          alt="Kayseri Otobüs"
          decoding="async"
          draggable={false}
          className="absolute -right-0.5 bottom-0 w-[74%] h-[74%] object-contain drop-shadow-[0_5px_10px_rgba(0,0,0,0.42)]"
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
      className={`object-contain select-none drop-shadow-[0_6px_12px_rgba(0,0,0,0.34)] ${className}`}
    />
  );
}

/**
 * Studio 3D transparent isometric vehicle thumbnail for Route Cards & Kayseray Hero Bento.
 */
export function StudioVehicleThumb({
  mode,
  moving = false,
  className = 'w-14 h-12',
}: {
  mode: 'TRAMVAY' | 'BUS';
  moving?: boolean;
  className?: string;
}) {
  const src = mode === 'TRAMVAY' ? STUDIO_3D_ASSETS.tramIso : STUDIO_3D_ASSETS.busIso;
  return (
    <motion.img
      src={src}
      alt={mode === 'TRAMVAY' ? 'Kayseray 3D' : 'Kayseri Otobüs 3D'}
      decoding="async"
      draggable={false}
      animate={moving ? { y: [0, -2, 0] } : { y: 0 }}
      transition={moving ? { duration: 3.4, repeat: Infinity, ease: 'easeInOut' } : undefined}
      className={`object-contain select-none drop-shadow-[0_8px_14px_rgba(0,0,0,0.36)] ${className}`}
    />
  );
}

/**
 * Studio 3D Kayseri Cultural Landmark Sculpture (transparent .webp on subtle pedestal glow).
 */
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
      draggable={false}
      className={`object-contain select-none drop-shadow-[0_8px_16px_rgba(0,0,0,0.36)] transition-transform duration-300 group-hover:scale-105 ${className}`}
    />
  );
}

/**
 * Panoramic Studio 3D Kayseri + Erciyes Loading Banner with serene gliding bus miniature.
 */
export function AnimatedRouteLoader({
  label = 'En akıllı Kayseri rotası hesaplanıyor...',
  isDark = true,
}: {
  label?: string;
  isDark?: boolean;
}) {
  const diorama = isDark ? STUDIO_3D_ASSETS.kayseriNight : STUDIO_3D_ASSETS.kayseriDay;
  return (
    <div className="relative overflow-hidden rounded-3xl tactile-card p-3 space-y-2.5">
      <div className="relative h-28 rounded-2xl overflow-hidden border border-[var(--border-hairline)]">
        <img
          src={diorama}
          alt="Kayseri Erciyes Panorama"
          className="absolute inset-0 w-full h-full object-cover object-center scale-105"
        />
        <div
          className="absolute inset-0"
          style={{
            background: isDark
              ? 'linear-gradient(180deg, rgba(11,13,18,0.18) 0%, rgba(11,13,18,0.78) 100%)'
              : 'linear-gradient(180deg, rgba(255,255,255,0.06) 0%, rgba(15,23,42,0.58) 100%)',
          }}
        />
        <div className="absolute bottom-3 left-3 right-3 h-1 rounded-full bg-white/25 overflow-hidden">
          <motion.div
            className="h-full w-1/3 rounded-full bg-gradient-to-r from-transparent via-[#FFB300] to-transparent"
            animate={{ x: ['-100%', '340%'] }}
            transition={{ duration: 2.2, repeat: Infinity, ease: 'easeInOut' }}
          />
        </div>
        <motion.div
          className="absolute bottom-2.5 flex items-end"
          initial={{ left: '-30%', opacity: 0 }}
          animate={{ left: ['-30%', '108%'], opacity: [0, 1, 1, 0] }}
          transition={{
            left: { duration: 4.8, repeat: Infinity, repeatType: 'loop', ease: 'linear' },
            opacity: { duration: 4.8, times: [0, 0.1, 0.86, 1], repeat: Infinity, repeatType: 'loop', ease: 'linear' },
          }}
        >
          <motion.img
            src={STUDIO_3D_ASSETS.busSide}
            alt="Kayseri Otobüsü"
            draggable={false}
            animate={{ y: [0, -1.6, 0], rotate: [0, -0.5, 0.3, 0] }}
            transition={{ duration: 1.3, repeat: Infinity, ease: 'easeInOut' }}
            className="h-10 w-auto object-contain drop-shadow-[0_6px_12px_rgba(0,0,0,0.55)]"
          />
        </motion.div>
      </div>
      <div className="flex items-center justify-center gap-2 text-xs font-extrabold text-[var(--ink-secondary)]">
        <span className="w-2 h-2 rounded-full bg-[#FFB300] animate-ping" />
        <span>{label}</span>
      </div>
    </div>
  );
}
