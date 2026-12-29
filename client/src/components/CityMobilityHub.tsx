import { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import {
  Award,
  Bike,
  Box,
  Calculator,
  Car,
  CreditCard,
  Cross,
  ExternalLink,
  Landmark,
  Megaphone,
  Mountain,
  Navigation,
  Phone,
  Ticket,
  Utensils,
} from 'lucide-react';
import type {
  Announcement,
  CityServicePoint,
  Kart38Point,
  KayseriCulturalLandmark,
  OfficialFaresPayload,
} from '@shared/types';
import { api } from '../lib/api';
import { formatDistance, formatTry, KAYSERI_CENTER } from '../lib/format';
import { KayseriPassport } from './KayseriPassport';
import {
  AnimatedNumber,
  LineBadge,
  SegmentedControl,
  SpringSwitch,
  StaggerItem,
  StaggerList,
  SWISS_EASE,
  SWISS_SPRING,
  TactileSlider,
} from './MotionPrimitives';
import { STUDIO_3D_ASSETS, StudioLandmarkArt } from './VehicleArt';

interface CityMobilityHubProps {
  userLocation: { lat: number; lng: number } | null;
  culturalLandmarks: KayseriCulturalLandmark[];
  onRouteToPoint: (pt: { lat: number; lng: number; name: string }) => void;
  onFocusLandmark3D: (lm: KayseriCulturalLandmark) => void;
  onToggleMapLayer: (layer: 'kart38' | 'parking' | 'pharmacy' | 'ticket' | 'culture') => void;
  onSelectLine: (code: string) => void;
  isDark: boolean;
}

type HubSection = 'culture' | 'passport' | 'kart38' | 'parking' | 'pharmacy' | 'announcements';
type CultureFilter = 'all' | 'seljuk' | 'bazaar' | 'ancient' | 'mountain';

const KAYSERI_TASTES = [
  {
    name: 'Kayseri Mantısı & Yağlama',
    spot: 'Kaleiçi & Cumhuriyet Meydanı çevresi',
    lat: 38.7211,
    lng: 35.4892,
    lines: ['T1', 'T2', 'T3', 'T4'],
  },
  {
    name: 'Pastırma & Sucuk Çarşısı',
    spot: 'Tarihi Kapalı Çarşı & Kazancılar',
    lat: 38.7200,
    lng: 35.4864,
    lines: ['T1', 'T2', '20', '25'],
  },
  {
    name: 'Nevzine & Tarihi Konak Kahvesi',
    spot: 'Tarihi Talas & Yaman Dede Sokağı',
    lat: 38.68987,
    lng: 35.56935,
    lines: ['T2', '26', '28'],
  },
];

export function CityMobilityHub({
  userLocation,
  culturalLandmarks,
  onRouteToPoint,
  onFocusLandmark3D,
  onToggleMapLayer,
  onSelectLine,
  isDark,
}: CityMobilityHubProps) {
  const [section, setSection] = useState<HubSection>('culture');
  const [cultureFilter, setCultureFilter] = useState<CultureFilter>('all');
  const [fares, setFares] = useState<OfficialFaresPayload | null>(null);
  const [kart38, setKart38] = useState<Kart38Point[]>([]);
  const [kioskOnly, setKioskOnly] = useState(true);
  const [parking, setParking] = useState<CityServicePoint[]>([]);
  const [pharmacies, setPharmacies] = useState<CityServicePoint[]>([]);
  const [tickets, setTickets] = useState<CityServicePoint[]>([]);
  const [announcements, setAnnouncements] = useState<Announcement[]>([]);

  const [monthlyRides, setMonthlyRides] = useState(55);
  const [calcProfile, setCalcProfile] = useState<'tam' | 'ogrenci'>('ogrenci');

  const refLat = userLocation?.lat ?? KAYSERI_CENTER.lat;
  const refLng = userLocation?.lng ?? KAYSERI_CENTER.lng;

  useEffect(() => {
    api.getFares().then(setFares).catch(() => {});
    api.getAnnouncements().then((r) => setAnnouncements(r.announcements)).catch(() => {});
  }, []);

  useEffect(() => {
    if (section === 'kart38') {
      api.getKart38(refLat, refLng, kioskOnly).then((r) => setKart38(r.points)).catch(() => {});
    } else if (section === 'parking') {
      api.getParking().then((r) => setParking(r.points)).catch(() => {});
    } else if (section === 'pharmacy') {
      api.getPharmacies().then((r) => setPharmacies(r.points)).catch(() => {});
      api.getTickets().then((r) => setTickets(r.points)).catch(() => {});
    }
  }, [section, refLat, refLng, kioskOnly]);

  const singleRate = fares
    ? calcProfile === 'ogrenci'
      ? fares.singleRides.ogrenci
      : fares.singleRides.tam
    : calcProfile === 'ogrenci'
      ? 27
      : 48;
  const singleMonthlyCost = monthlyRides * singleRate;
  const bestSub =
    calcProfile === 'ogrenci'
      ? { name: 'Öğrenci 150 Biniş', cost: 780 }
      : monthlyRides <= 50
        ? { name: 'Tam 50 Biniş', cost: 1900 }
        : { name: 'Tam 100 Biniş', cost: 2200 };
  const savings = singleMonthlyCost - bestSub.cost;

  const TABS: Array<{ id: HubSection; label: string; icon: typeof CreditCard }> = [
    { id: 'culture', label: 'Kültür', icon: Landmark },
    { id: 'passport', label: 'Pasaport', icon: Award },
    { id: 'kart38', label: 'Kart38', icon: CreditCard },
    { id: 'parking', label: 'Otopark', icon: Car },
    { id: 'pharmacy', label: 'Eczane', icon: Cross },
    { id: 'announcements', label: 'Duyuru', icon: Megaphone },
  ];

  return (
    <div className="space-y-3.5">
      {/* Sub-Navigation Pills with subtle right-edge scroll cue */}
      <div className="relative">
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar py-0.5 pr-6">
        {TABS.map((t) => {
          const Icon = t.icon;
          const active = section === t.id;
          return (
            <motion.button
              key={t.id}
              type="button"
              whileTap={{ scale: 0.94 }}
              onClick={() => setSection(t.id)}
              className={`relative isolate min-h-[38px] shrink-0 inline-flex items-center gap-1.5 px-3.5 rounded-full text-xs font-extrabold transition-colors ${
                active
                  ? 'text-[#0B0D12]'
                  : 'bg-[var(--bg-card)] text-[var(--ink-secondary)] border border-[var(--border-hairline)]'
              }`}
            >
              {active && (
                <motion.span
                  layoutId="city-hub-tab"
                  transition={SWISS_SPRING}
                  className="absolute inset-0 rounded-full bg-[#FFB300] shadow-sm z-0"
                />
              )}
              <span className="relative z-10 inline-flex items-center gap-1.5">
                <Icon className="w-3.5 h-3.5" /> {t.label}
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

      {section === 'culture' && (
          <motion.div
            key="culture"
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.2, ease: SWISS_EASE }}
            className="space-y-3"
          >
            {/* Panoramic Studio 3D Kayseri & Erciyes Cultural Heritage Hero */}
            <div className="relative rounded-3xl overflow-hidden border border-[#FFB300]/30 text-white h-[156px] shadow-lg select-none bg-[#0D111A]">
              <motion.img
                src={isDark ? STUDIO_3D_ASSETS.kayseriNight : STUDIO_3D_ASSETS.kayseriDay}
                alt="Kayseri ve Erciyes 3D Panoraması"
                decoding="async"
                draggable={false}
                animate={{ scale: [1.02, 1.07, 1.02] }}
                transition={{ duration: 24, repeat: Infinity, ease: 'easeInOut' }}
                className="absolute inset-0 w-full h-full object-cover object-center"
              />
              <div
                className="pointer-events-none absolute inset-0"
                style={{
                  background: isDark
                    ? 'linear-gradient(180deg, rgba(10,13,20,0.52) 0%, rgba(10,13,20,0.16) 44%, rgba(10,13,20,0.88) 100%)'
                    : 'linear-gradient(180deg, rgba(15,23,42,0.34) 0%, rgba(15,23,42,0.06) 44%, rgba(15,23,42,0.82) 100%)',
                }}
              />
              <div className="relative z-10 h-full p-4 flex flex-col justify-between">
                <div className="flex items-center justify-between">
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-black/45 backdrop-blur-md border border-white/15 font-mono-num text-[9.5px] font-extrabold uppercase tracking-[0.14em] text-[#FFB300]">
                    <Mountain className="w-3 h-3" /> Selçuklu · Mimar Sinan · Erciyes
                  </span>
                </div>
                <div>
                  <div className="text-[17px] font-extrabold tracking-tight drop-shadow-sm">
                    Kayseri Kültür & Miras Rehberi
                  </div>
                  <div className="text-[11px] text-white/85 font-medium mt-0.5">
                    {culturalLandmarks.length} ikonik 3D eser · Selçuklu’dan Kültepe’ye tek dokunuşla ulaş.
                  </div>
                </div>
              </div>
            </div>

            {/* Cultural Category Filter Pills */}
            <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar py-0.5">
              {(
                [
                  ['all', `Tümü (${culturalLandmarks.length})`],
                  ['seljuk', 'Camii & Medrese'],
                  ['bazaar', 'Çarşı & Talas'],
                  ['ancient', 'Kültepe & Sinan'],
                  ['mountain', 'Erciyes'],
                ] as const
              ).map(([fid, flbl]) => {
                const active = cultureFilter === fid;
                return (
                  <motion.button
                    key={fid}
                    type="button"
                    whileTap={{ scale: 0.94 }}
                    onClick={() => setCultureFilter(fid)}
                    className={`min-h-[34px] shrink-0 px-3 rounded-full text-[11px] font-extrabold border transition-all ${
                      active
                        ? 'bg-[#FFB300] text-[#0B0D12] border-[#FFB300] shadow-xs'
                        : 'bg-[var(--bg-card)] text-[var(--ink-secondary)] border-[var(--border-hairline)]'
                    }`}
                  >
                    {flbl}
                  </motion.button>
                );
              })}
            </div>

            <StaggerList className="space-y-2.5">
              {culturalLandmarks
                .filter((lm) => {
                  if (cultureFilter === 'all') return true;
                  if (cultureFilter === 'seljuk') return ['camii', 'medrese', 'kumbet', 'kale', 'meydan'].includes(lm.category);
                  if (cultureFilter === 'bazaar') return ['carsi', 'konak'].includes(lm.category) && lm.id !== 'agirnas-sinan';
                  if (cultureFilter === 'ancient') return lm.category === 'antik' || lm.id === 'agirnas-sinan' || lm.id === 'kursunlu-camii';
                  if (cultureFilter === 'mountain') return lm.category === 'dag';
                  return true;
                })
                .map((lm) => (
                <StaggerItem key={lm.id}>
                  <div className="group p-3.5 rounded-2xl tactile-card space-y-2.5">
                    <div className="flex items-start gap-3">
                      {/* Bespoke Studio 3D Monument Sculpture Pedestal */}
                      <button
                        type="button"
                        onClick={() => onFocusLandmark3D(lm)}
                        title="Haritada İncele"
                        className="relative w-16 h-16 rounded-2xl shrink-0 flex items-center justify-center p-1 overflow-hidden border border-[var(--border-hairline)]"
                        style={{
                          background: isDark
                            ? 'radial-gradient(circle at 50% 60%, rgba(255,196,46,0.22) 0%, rgba(13,20,38,0.92) 75%)'
                            : 'radial-gradient(circle at 50% 60%, rgba(255,179,0,0.14) 0%, rgba(243,244,246,0.95) 75%)',
                        }}
                      >
                        <StudioLandmarkArt landmarkId={lm.id} alt={lm.name} className="w-14 h-14" />
                      </button>

                      <div className="flex-1 min-w-0">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="text-[10px] font-extrabold uppercase tracking-wide text-[var(--amber-ink)] truncate">
                              {lm.era}
                            </div>
                            <div className="text-[13px] font-extrabold text-[var(--ink-primary)] mt-0.5 leading-snug">
                              {lm.name}
                            </div>
                            <div className="text-[11px] font-medium text-[var(--ink-muted)] mt-0.5 truncate">
                              {lm.nearestStop}
                            </div>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <motion.button
                              type="button"
                              whileTap={{ scale: 0.93 }}
                              onClick={() => onFocusLandmark3D(lm)}
                              className="min-h-[36px] inline-flex items-center gap-1 px-2.5 rounded-xl bg-[var(--bg-subtle)] text-[var(--ink-primary)] text-[11px] font-extrabold"
                              title="Haritada Gör"
                            >
                              <Box className="w-3.5 h-3.5 text-[#FFB300]" /> Harita
                            </motion.button>
                            <motion.button
                              type="button"
                              whileTap={{ scale: 0.93 }}
                              onClick={() => onRouteToPoint({ lat: lm.lat, lng: lm.lng, name: lm.name })}
                              className="min-h-[36px] px-3 rounded-xl bg-[#FFB300] text-[#0B0D12] text-[11px] font-extrabold shadow-xs"
                            >
                              Git →
                            </motion.button>
                          </div>
                        </div>
                      </div>
                    </div>

                    <p className="text-[11px] text-[var(--ink-secondary)] leading-relaxed">{lm.story}</p>

                    <div className="flex items-center gap-1.5 flex-wrap">
                      {lm.keyLines.map((code) => (
                        <button key={code} type="button" onClick={() => onSelectLine(code)}>
                          <LineBadge code={code} size="sm" />
                        </button>
                      ))}
                    </div>
                  </div>
                </StaggerItem>
              ))}
            </StaggerList>

            {/* Authentic Kayseri Local Culinary & Quarter Guide */}
            <div className="p-3.5 rounded-2xl tactile-card border-[#FFB300]/25 space-y-2.5">
              <div className="flex items-center gap-1.5 text-xs font-extrabold text-[var(--amber-ink)]">
                <Utensils className="w-4 h-4" />
                <span>Kayseri’nin Lezzet Durakları</span>
              </div>
              <div className="space-y-2">
                {KAYSERI_TASTES.map((item) => (
                  <div
                    key={item.name}
                    className="p-2.5 rounded-xl bg-[var(--bg-subtle)]/80 flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-extrabold text-[var(--ink-primary)] truncate">{item.name}</div>
                      <div className="text-[10.5px] font-medium text-[var(--ink-muted)] truncate">{item.spot}</div>
                    </div>
                    <motion.button
                      type="button"
                      whileTap={{ scale: 0.94 }}
                      onClick={() => onRouteToPoint({ lat: item.lat, lng: item.lng, name: item.spot })}
                      className="min-h-[34px] shrink-0 px-3 rounded-xl bg-[#FFB300] text-[#0B0D12] text-[11px] font-extrabold"
                    >
                      Git →
                    </motion.button>
                  </div>
                ))}
              </div>
            </div>

            <div className="p-3.5 rounded-2xl bg-[var(--bg-subtle)] border border-[var(--border-hairline)] space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-extrabold inline-flex items-center gap-1.5">
                  <Bike className="w-4 h-4 text-[var(--live-green)]" /> KAYBİS Bisiklet
                </span>
                {fares && (
                  <a
                    href={fares.officialLinks.kaybisInfo}
                    target="_blank"
                    rel="noreferrer"
                    className="text-xs font-bold text-[var(--live-green)] inline-flex items-center gap-1 hover:underline"
                  >
                    Resmi Rehber <ExternalLink className="w-3 h-3" />
                  </a>
                )}
              </div>
              <p className="text-[11px] text-[var(--ink-secondary)] leading-relaxed">
                KAYBİS istasyon dolulukları oturum korumalı olduğundan Paybis / Kayseri Ulaşım uygulaması üzerinden QR ile anlık izlenir.
              </p>
            </div>
          </motion.div>
        )}

        {section === 'passport' && (
          <motion.div
            key="passport"
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.22, ease: SWISS_EASE }}
          >
            <KayseriPassport />
          </motion.div>
        )}

        {section === 'kart38' && fares && (
          <motion.div
            key="kart38"
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.2, ease: SWISS_EASE }}
            className="space-y-3.5"
          >
            <div className="p-4 rounded-2xl tactile-card space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-extrabold">Resmi Kart38 Tarifesi</span>
                <span className="font-mono-num text-[10.5px] font-bold px-2 py-0.5 rounded-full bg-[var(--bg-subtle)] text-[var(--ink-muted)]">
                  {fares.effectiveDate}
                </span>
              </div>
              <div className="grid grid-cols-2 gap-2 text-xs">
                <div className="p-2.5 rounded-xl bg-[var(--bg-subtle)] flex items-baseline justify-between">
                  <span className="text-[var(--ink-secondary)] font-semibold">Tam</span>
                  <span className="font-mono-num text-sm font-extrabold">{formatTry(fares.singleRides.tam)}</span>
                </div>
                <div className="p-2.5 rounded-xl bg-[var(--bg-subtle)] flex items-baseline justify-between">
                  <span className="text-[var(--ink-secondary)] font-semibold">Öğrenci</span>
                  <span className="font-mono-num text-sm font-extrabold">{formatTry(fares.singleRides.ogrenci)}</span>
                </div>
                <div className="p-2.5 rounded-xl bg-[var(--bg-subtle)] flex items-baseline justify-between">
                  <span className="text-[var(--ink-secondary)] font-semibold">Öğretmen</span>
                  <span className="font-mono-num text-sm font-extrabold">{formatTry(fares.singleRides.ogretmen)}</span>
                </div>
                <div className="p-2.5 rounded-xl bg-[var(--bg-subtle)] flex items-baseline justify-between">
                  <span className="text-[var(--ink-secondary)] font-semibold">Aktarma</span>
                  <span className="font-mono-num text-xs font-extrabold">
                    {formatTry(fares.singleRides.transferTam)} / {formatTry(fares.singleRides.transferOgrenci)}
                  </span>
                </div>
              </div>
              <div className="flex items-center justify-between text-[11px] font-medium text-[var(--ink-muted)]">
                <span>Erken ({fares.singleRides.earlyWindow}): {formatTry(fares.singleRides.earlyTam)}</span>
                <a
                  href={fares.officialLinks.kart38Online}
                  target="_blank"
                  rel="noreferrer"
                  className="font-bold text-[#FFB300] inline-flex items-center gap-1 hover:underline"
                >
                  Online Yükle <ExternalLink className="w-3 h-3" />
                </a>
              </div>
            </div>

            <div className="p-4 rounded-2xl tactile-card space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-extrabold inline-flex items-center gap-1.5">
                  <Calculator className="w-4 h-4 text-[#FFB300]" /> Abonman Hesapla
                </span>
                <div className="w-36">
                  <SegmentedControl
                    layoutId="calc-prof"
                    size="sm"
                    value={calcProfile}
                    onChange={setCalcProfile}
                    options={[
                      { id: 'ogrenci', label: 'Öğrenci' },
                      { id: 'tam', label: 'Tam' },
                    ]}
                  />
                </div>
              </div>

              <div>
                <div className="flex justify-between text-xs font-bold mb-1">
                  <span className="text-[var(--ink-secondary)]">Aylık biniş</span>
                  <AnimatedNumber value={monthlyRides} suffix=" biniş" className="text-sm font-extrabold" />
                </div>
                <TactileSlider
                  min={10}
                  max={140}
                  step={5}
                  value={monthlyRides}
                  onChange={setMonthlyRides}
                  accentColor={savings > 0 ? '#3FD47A' : '#FFB300'}
                  ariaLabel="Aylık biniş sayısı"
                />
              </div>

              <div className="p-3 rounded-xl bg-[var(--bg-subtle)] flex items-center justify-between">
                <div>
                  <div className="text-xs font-extrabold text-[var(--ink-primary)]">
                    {savings > 0 ? `${bestSub.name} daha kârlı` : 'Tek biniş daha ekonomik'}
                  </div>
                  <div className="font-mono-num text-[11px] font-semibold text-[var(--ink-muted)] mt-0.5">
                    {formatTry(singleMonthlyCost)} vs {formatTry(bestSub.cost)}
                  </div>
                </div>
                {savings > 0 && (
                  <span className="font-mono-num text-sm font-extrabold text-[var(--live-green)]">
                    +<AnimatedNumber value={Math.round(savings)} suffix="₺" />
                  </span>
                )}
              </div>
            </div>

            <div className="space-y-2.5">
              <div className="flex items-center justify-between px-0.5">
                <span className="text-xs font-extrabold">Kart38 Noktaları ({kart38.length})</span>
                <div className="flex items-center gap-3">
                  <SpringSwitch checked={kioskOnly} onChange={setKioskOnly} label="Kiosk" />
                  <button
                    type="button"
                    onClick={() => onToggleMapLayer('kart38')}
                    className="text-xs font-bold text-[#FFB300] hover:underline"
                  >
                    Harita
                  </button>
                </div>
              </div>

              <StaggerList className="space-y-2">
                {kart38.slice(0, 12).map((k) => (
                  <StaggerItem key={k.id}>
                    <div className="p-3 rounded-2xl tactile-card flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-xs font-extrabold text-[var(--ink-primary)] truncate">{k.name}</div>
                        <div className="text-[11px] font-medium text-[var(--ink-muted)] truncate mt-0.5">
                          {k.distanceM !== undefined ? `${formatDistance(k.distanceM)} · ` : ''}
                          {k.address || (k.isKiosk ? '7/24 Kiosk' : 'Yetkili Bayi')}
                        </div>
                      </div>
                      <motion.button
                        type="button"
                        whileTap={{ scale: 0.9 }}
                        onClick={() => onRouteToPoint({ lat: k.lat, lng: k.lng, name: k.name })}
                        className="shrink-0 p-2 rounded-xl bg-[var(--bg-subtle)] text-[var(--ink-primary)]"
                        title="Rota Çiz"
                      >
                        <Navigation className="w-3.5 h-3.5" />
                      </motion.button>
                    </div>
                  </StaggerItem>
                ))}
              </StaggerList>
            </div>
          </motion.div>
        )}

        {section === 'parking' && (
          <motion.div
            key="parking"
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.2, ease: SWISS_EASE }}
            className="space-y-3"
          >
            <div className="flex items-center justify-between px-0.5">
              <span className="text-xs font-extrabold">Canlı Otoparklar ({parking.length})</span>
              <button
                type="button"
                onClick={() => onToggleMapLayer('parking')}
                className="text-xs font-bold text-[#2F6FEC] hover:underline"
              >
                Haritada Göster
              </button>
            </div>

            {fares && (
              <div className="grid grid-cols-2 gap-2 text-[11px]">
                {fares.parking.slice(0, 4).map((p, i) => (
                  <div key={i} className="p-2.5 rounded-xl bg-[var(--bg-subtle)]">
                    <div className="text-[var(--ink-muted)] font-medium truncate">{p.detail}</div>
                    <div className="font-mono-num text-xs font-extrabold text-[var(--ink-primary)] mt-0.5">
                      {p.price}
                    </div>
                  </div>
                ))}
              </div>
            )}

            <StaggerList className="space-y-2">
              {parking.map((p) => {
                const pct =
                  p.capacity && p.available !== null
                    ? Math.max(0, Math.min(100, Math.round((p.available / p.capacity) * 100)))
                    : null;
                return (
                  <StaggerItem key={p.id}>
                    <div className="p-3.5 rounded-2xl tactile-card space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <div className="text-xs font-extrabold text-[var(--ink-primary)] truncate">{p.name}</div>
                          <div className="text-[11px] font-medium text-[var(--ink-muted)] truncate mt-0.5">
                            {p.primaryInfo || p.address} {p.secondaryInfo ? `· ${p.secondaryInfo}` : ''}
                          </div>
                        </div>
                        <motion.button
                          type="button"
                          whileTap={{ scale: 0.94 }}
                          onClick={() => onRouteToPoint({ lat: p.lat, lng: p.lng, name: p.name })}
                          className="shrink-0 px-3 py-1.5 rounded-xl bg-[var(--bg-subtle)] text-xs font-bold text-[var(--ink-primary)]"
                        >
                          Git
                        </motion.button>
                      </div>
                      {pct !== null && (
                        <div className="h-2 w-full rounded-full bg-[var(--bg-subtle)] overflow-hidden">
                          <motion.div
                            initial={{ width: 0 }}
                            animate={{ width: `${pct}%` }}
                            transition={{ duration: 0.5, ease: SWISS_EASE }}
                            className="h-full rounded-full"
                            style={{
                              backgroundColor: pct > 25 ? '#3FD47A' : pct > 8 ? '#FFB300' : '#FF3B4D',
                            }}
                          />
                        </div>
                      )}
                    </div>
                  </StaggerItem>
                );
              })}
            </StaggerList>
          </motion.div>
        )}

        {section === 'pharmacy' && (
          <motion.div
            key="pharmacy"
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.2, ease: SWISS_EASE }}
            className="space-y-3"
          >
            <div className="flex items-center justify-between px-0.5">
              <span className="text-xs font-extrabold">Nöbetçi Eczaneler ({pharmacies.length})</span>
              <button
                type="button"
                onClick={() => onToggleMapLayer('pharmacy')}
                className="text-xs font-bold text-[var(--danger-red)] hover:underline"
              >
                Haritada Göster
              </button>
            </div>
            <StaggerList className="space-y-2">
              {pharmacies.slice(0, 15).map((p) => (
                <StaggerItem key={p.id}>
                  <div className="p-3.5 rounded-2xl tactile-card flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-xs font-extrabold text-[var(--ink-primary)] truncate">{p.name}</div>
                      <div className="text-[11px] font-medium text-[var(--ink-muted)] truncate mt-0.5">
                        {p.address || p.primaryInfo}
                      </div>
                      {p.phone && (
                        <a
                          href={`tel:${p.phone}`}
                          className="inline-flex items-center gap-1 font-mono-num text-[11px] font-bold text-[#2F6FEC] mt-1"
                        >
                          <Phone className="w-3 h-3" /> {p.phone}
                        </a>
                      )}
                    </div>
                    <motion.button
                      type="button"
                      whileTap={{ scale: 0.94 }}
                      onClick={() => onRouteToPoint({ lat: p.lat, lng: p.lng, name: p.name })}
                      className="shrink-0 px-3 py-1.5 rounded-xl bg-[var(--bg-subtle)] text-xs font-bold text-[var(--ink-primary)]"
                    >
                      Rota
                    </motion.button>
                  </div>
                </StaggerItem>
              ))}
            </StaggerList>

            {tickets.length > 0 && (
              <div className="space-y-2 pt-2 border-t border-[var(--border-hairline)]">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-extrabold inline-flex items-center gap-1.5">
                    <Ticket className="w-4 h-4" /> Bilet Gişeleri ({tickets.length})
                  </span>
                  <button
                    type="button"
                    onClick={() => onToggleMapLayer('ticket')}
                    className="text-xs font-bold text-[#14B8A6] hover:underline"
                  >
                    Harita
                  </button>
                </div>
                {tickets.slice(0, 6).map((t) => (
                  <div key={t.id} className="p-2.5 rounded-xl bg-[var(--bg-subtle)] flex items-center justify-between text-xs">
                    <span className="font-bold truncate">{t.name}</span>
                    <button
                      type="button"
                      onClick={() => onRouteToPoint({ lat: t.lat, lng: t.lng, name: t.name })}
                      className="font-bold text-[#14B8A6] shrink-0 ml-2"
                    >
                      Rota →
                    </button>
                  </div>
                ))}
              </div>
            )}
          </motion.div>
        )}

        {section === 'announcements' && (
          <motion.div
            key="announcements"
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.2, ease: SWISS_EASE }}
            className="space-y-2.5"
          >
            <StaggerList className="space-y-2">
              {announcements.map((a) => (
                <StaggerItem key={a.id}>
                  <a
                    href={a.url}
                    target="_blank"
                    rel="noreferrer"
                    className="block p-3.5 rounded-2xl tactile-card space-y-1.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[10px] font-extrabold uppercase tracking-wider text-[#FFB300]">
                        {a.category === 'duyuru' ? 'Resmi Duyuru' : 'Haber'}
                      </span>
                      <span className="font-mono-num text-[10.5px] font-semibold text-[var(--ink-muted)]">
                        {a.date}
                      </span>
                    </div>
                    <div className="text-xs font-extrabold text-[var(--ink-primary)] leading-snug">{a.title}</div>
                    {a.affectedLines.length > 0 && (
                      <div className="flex items-center gap-1 flex-wrap pt-0.5">
                        {a.affectedLines.slice(0, 6).map((code) => (
                          <LineBadge key={code} code={code} size="sm" />
                        ))}
                      </div>
                    )}
                  </a>
                </StaggerItem>
              ))}
            </StaggerList>
          </motion.div>
        )}
    </div>
  );
}
