import { useEffect, useRef, useState } from 'react';
import {
  Box,
  Car,
  ChevronDown,
  ChevronUp,
  CreditCard,
  Cross,
  Landmark,
  Layers,
  Map as MapIcon,
  Moon,
  Sun,
} from 'lucide-react';
import { motion } from 'framer-motion';
import type {
  CityServicePoint,
  ErciyesFacultyItem,
  Kart38Point,
  KayseriCulturalLandmark,
  LineDetail,
  NearestRadarPayload,
  RouteItinerary,
  Stop,
  SyncStatus,
  TramCorridorNetwork,
} from '@shared/types';
import { CityMobilityHub } from './components/CityMobilityHub';
import { LinesExplorer } from './components/LinesExplorer';
import { LiquidGlassTabBar, type LiquidNavTab } from './components/LiquidGlassTabBar';
import { LiveGoNavigator } from './components/LiveGoNavigator';
import { LiveNearestRadarHud } from './components/LiveNearestRadarHud';
import { LiveRadarDot, SWISS_EASE, SWISS_SPRING } from './components/MotionPrimitives';
import { NearbyBoard } from './components/NearbyBoard';
import { type SelectedPlace } from './components/PlaceSearchInput';
import { PlannerPanel } from './components/PlannerPanel';
import { api } from './lib/api';
import {
  getKayseriClock,
  KAYSERI_CENTER,
  loadUserPrefs,
  saveUserPrefs,
  type UserPrefs,
} from './lib/format';
import {
  type ActiveMapLayers,
  KayseriMap2D,
  type MapCameraPreset,
} from './map/KayseriMap2D';

type NavTab = 'plan' | 'nearby' | 'lines' | 'city';
type SheetDetent = 'peek' | 'half' | 'full';

export function App() {
  const [tab, setTab] = useState<NavTab>('plan');
  const [viewMode, setViewMode] = useState<'2d' | '3d'>(() =>
    typeof window !== 'undefined' && window.innerWidth < 768 ? '2d' : '3d',
  );
  const [isDark, setIsDark] = useState(false);
  const [clock, setClock] = useState(getKayseriClock());
  const [sheetDetent, setSheetDetent] = useState<SheetDetent>('half');

  const desktopScrollRef = useRef<HTMLDivElement | null>(null);
  const mobileScrollRef = useRef<HTMLDivElement | null>(null);
  const dragStartYRef = useRef<number | null>(null);

  const [syncStatus, setSyncStatus] = useState<SyncStatus | null>(null);
  const [tramNetwork, setTramNetwork] = useState<TramCorridorNetwork | null>(null);
  const [culturalLandmarks, setCulturalLandmarks] = useState<KayseriCulturalLandmark[]>([]);
  const [faculties, setFaculties] = useState<ErciyesFacultyItem[]>([]);
  const [cameraTarget, setCameraTarget] = useState<MapCameraPreset | null>(null);

  const [userLocation, setUserLocation] = useState<{ lat: number; lng: number } | null>(null);
  const [gpsState, setGpsState] = useState<'idle' | 'locating' | 'live' | 'fallback'>('idle');
  const [radarOpen, setRadarOpen] = useState(false);
  const [radarHighlight, setRadarHighlight] = useState<NearestRadarPayload | null>(null);
  const [userPrefs, setUserPrefs] = useState<UserPrefs>(() => loadUserPrefs());

  const [fromPlace, setFromPlace] = useState<SelectedPlace | null>({
    name: KAYSERI_CENTER.name,
    lat: KAYSERI_CENTER.lat,
    lng: KAYSERI_CENTER.lng,
  });
  const [toPlace, setToPlace] = useState<SelectedPlace | null>(null);
  const [activeItinerary, setActiveItinerary] = useState<RouteItinerary | null>(null);
  const [goModeItinerary, setGoModeItinerary] = useState<RouteItinerary | null>(null);

  const [selectedLineCode, setSelectedLineCode] = useState<string | null>(null);
  const [selectedDirection, setSelectedDirection] = useState<1 | 2>(1);
  const [selectedLineDetail, setSelectedLineDetail] = useState<LineDetail | null>(null);
  const [nearbyStops, setNearbyStops] = useState<Stop[]>([]);

  const [layers, setLayers] = useState<ActiveMapLayers>(() => ({
    trams: true,
    culture: typeof window === 'undefined' ? true : window.innerWidth >= 768,
    kart38: false,
    parking: false,
    pharmacy: false,
    ticket: false,
  }));
  const [kart38Points, setKart38Points] = useState<Kart38Point[]>([]);
  const [parkingPoints, setParkingPoints] = useState<CityServicePoint[]>([]);
  const [pharmacyPoints, setPharmacyPoints] = useState<CityServicePoint[]>([]);
  const [ticketPoints, setTicketPoints] = useState<CityServicePoint[]>([]);

  const scrollPanelsToTop = () => {
    desktopScrollRef.current?.scrollTo({ top: 0, behavior: 'auto' });
    mobileScrollRef.current?.scrollTo({ top: 0, behavior: 'auto' });
  };

  useEffect(() => {
    document.documentElement.classList.toggle('dark', isDark);
    const themeColor = isDark ? '#080C18' : '#F5F6F8';
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', themeColor);
    const w = window as unknown as {
      Capacitor?: {
        isNativePlatform?: () => boolean;
        Plugins?: { StatusBar?: { setStyle?: (opts: { style: string }) => Promise<void> } };
      };
    };
    if (w.Capacitor?.isNativePlatform?.()) {
      w.Capacitor.Plugins?.StatusBar?.setStyle?.({ style: isDark ? 'DARK' : 'LIGHT' }).catch(() => {});
    }
  }, [isDark]);

  useEffect(() => {
    scrollPanelsToTop();
  }, [tab, goModeItinerary]);

  useEffect(() => {
    const t = setInterval(() => setClock(getKayseriClock()), 15_000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    const loadCore = () => {
      api.getSyncStatus().then(setSyncStatus).catch(() => {});
      api
        .getTramNetwork()
        .then((next) => {
          setTramNetwork((prev) => {
            if (!prev) return next;
            return {
              lines: next.lines.map((nl) => {
                if (nl.vehicles.length > 0) return nl;
                const old = prev.lines.find((ol) => ol.code === nl.code);
                return old && old.vehicles.length > 0 ? { ...nl, vehicles: old.vehicles } : nl;
              }),
            };
          });
        })
        .catch(() => {});
    };
    loadCore();
    api
      .getCulture()
      .then((r) => {
        setCulturalLandmarks(r.landmarks);
        setFaculties(r.faculties);
      })
      .catch(() => {});
    const timer = setInterval(loadCore, 20_000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    if (layers.kart38 && kart38Points.length === 0) {
      api.getKart38().then((r) => setKart38Points(r.points)).catch(() => {});
    }
    if (layers.parking && parkingPoints.length === 0) {
      api.getParking().then((r) => setParkingPoints(r.points)).catch(() => {});
    }
    if (layers.pharmacy && pharmacyPoints.length === 0) {
      api.getPharmacies().then((r) => setPharmacyPoints(r.points)).catch(() => {});
    }
    if (layers.ticket && ticketPoints.length === 0) {
      api.getTickets().then((r) => setTicketPoints(r.points)).catch(() => {});
    }
  }, [layers]);

  const requestLocation = () => {
    if (!('geolocation' in navigator)) {
      setGpsState('fallback');
      return;
    }
    setGpsState('locating');
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const loc = { lat: pos.coords.latitude, lng: pos.coords.longitude };
        setUserLocation(loc);
        setGpsState('live');
      },
      () => setGpsState('fallback'),
      { enableHighAccuracy: true, timeout: 7000 },
    );
  };

  const handleFocusMyLocationRadar = () => {
    setRadarOpen(true);
    setSheetDetent('peek');
    const focusPoint = (lat: number, lng: number) => {
      setCameraTarget({
        lat,
        lng,
        zoom: 15.6,
        pitch: viewMode === '3d' ? 48 : 0,
        bearing: viewMode === '3d' ? -12 : 0,
        ts: Date.now(),
      });
    };

    if (!('geolocation' in navigator)) {
      setGpsState('fallback');
      focusPoint(userLocation?.lat ?? KAYSERI_CENTER.lat, userLocation?.lng ?? KAYSERI_CENTER.lng);
      return;
    }

    setGpsState('locating');
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const loc = { lat: pos.coords.latitude, lng: pos.coords.longitude };
        setUserLocation(loc);
        setGpsState('live');
        focusPoint(loc.lat, loc.lng);
      },
      () => {
        setGpsState('fallback');
        focusPoint(userLocation?.lat ?? KAYSERI_CENTER.lat, userLocation?.lng ?? KAYSERI_CENTER.lng);
      },
      { enableHighAccuracy: true, timeout: 5500 },
    );
  };

  const handleToggleLayer = (key: keyof ActiveMapLayers) => {
    setLayers((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const handleRouteToPoint = (pt: { lat: number; lng: number; name: string }) => {
    if (!fromPlace) {
      setFromPlace(
        userLocation
          ? { name: 'Konumum', lat: userLocation.lat, lng: userLocation.lng }
          : { name: KAYSERI_CENTER.name, lat: KAYSERI_CENTER.lat, lng: KAYSERI_CENTER.lng },
      );
    }
    setToPlace({ name: pt.name, lat: pt.lat, lng: pt.lng });
    setSelectedLineCode(null);
    setSelectedLineDetail(null);
    setGoModeItinerary(null);
    setTab('plan');
    setSheetDetent('full');
  };

  const handleFocusLandmark3D = (lm: KayseriCulturalLandmark) => {
    setViewMode('3d');
    setLayers((prev) => ({ ...prev, culture: true }));
    setSheetDetent('peek');
    setCameraTarget({
      lat: lm.lat,
      lng: lm.lng,
      zoom: lm.id === 'erciyes-dagi' ? 13.0 : 15.6,
      pitch: 50,
      bearing: lm.id === 'erciyes-dagi' ? 165 : -18,
      ts: Date.now(),
    });
  };

  const handleSelectLine = (code: string, dir: 1 | 2 = 1) => {
    setSelectedLineCode(code);
    setSelectedDirection(dir);
    setActiveItinerary(null);
    setGoModeItinerary(null);
    setTab('lines');
    setSheetDetent('half');
  };

  const handleSaveHomeWork = (kind: 'home' | 'work', place: SelectedPlace) => {
    const next: UserPrefs = {
      ...userPrefs,
      [kind]: { label: kind === 'home' ? 'Ev' : 'Okul', name: place.name, lat: place.lat, lng: place.lng },
    };
    setUserPrefs(next);
    saveUserPrefs(next);
  };

  const handleToggleFavStop = (stop: Stop) => {
    const exists = userPrefs.favoriteStops.some((f) => f.code === stop.code && f.type === stop.type);
    const nextStops = exists
      ? userPrefs.favoriteStops.filter((f) => !(f.code === stop.code && f.type === stop.type))
      : [...userPrefs.favoriteStops, { code: stop.code, type: stop.type, name: stop.name, lat: stop.lat, lng: stop.lng }];
    const next = { ...userPrefs, favoriteStops: nextStops };
    setUserPrefs(next);
    saveUserPrefs(next);
  };

  const handleSheetPointerDown = (e: React.PointerEvent) => {
    dragStartYRef.current = e.clientY;
  };

  const handleSheetPointerUp = (e: React.PointerEvent) => {
    if (dragStartYRef.current === null) return;
    const dy = e.clientY - dragStartYRef.current;
    dragStartYRef.current = null;
    if (Math.abs(dy) < 28) {
      // Tap cycles nicely: peek -> half -> full -> half
      setSheetDetent((d) => (d === 'peek' ? 'half' : d === 'half' ? 'full' : 'half'));
      return;
    }
    if (dy < -28) {
      // Swiped UP
      setSheetDetent((d) => (d === 'peek' ? 'half' : 'full'));
    } else {
      // Swiped DOWN
      setSheetDetent((d) => (d === 'full' ? 'half' : 'peek'));
    }
  };

  const sheetHeightClass =
    sheetDetent === 'peek'
      ? 'h-[calc(146px+var(--safe-bottom))]'
      : sheetDetent === 'full'
        ? 'h-[calc(100dvh-var(--safe-top)-110px)]'
        : 'h-[52dvh]';

  const LAYER_PILLS = [
    ['trams', 'Tramvay', Layers],
    ['culture', 'Kültür', Landmark],
    ['parking', 'Otopark', Car],
    ['kart38', 'Kart38', CreditCard],
    ['pharmacy', 'Eczane', Cross],
  ] as const;

  const panelBody = goModeItinerary ? (
    <LiveGoNavigator
      itinerary={goModeItinerary}
      onExit={() => setGoModeItinerary(null)}
      isDark={isDark}
    />
  ) : tab === 'plan' ? (
    <PlannerPanel
      from={fromPlace}
      to={toPlace}
      onChangeFrom={setFromPlace}
      onChangeTo={(p) => {
        setToPlace(p);
        if (p) setSheetDetent('full');
      }}
      userLocation={userLocation}
      onRequestLocation={requestLocation}
      userPrefs={userPrefs}
      onSaveHomeWork={handleSaveHomeWork}
      activeItinerary={activeItinerary}
      onSelectItinerary={(it) => {
        setActiveItinerary(it);
        if (it) setSelectedLineDetail(null);
      }}
      onStartGoMode={(it) => {
        setActiveItinerary(it);
        setGoModeItinerary(it);
        setSheetDetent('half');
      }}
      onSelectLine={(code) => handleSelectLine(code, 1)}
      onScrollTop={scrollPanelsToTop}
      tramNetwork={tramNetwork}
      faculties={faculties}
      isDark={isDark}
    />
  ) : tab === 'nearby' ? (
    <NearbyBoard
      userLocation={userLocation}
      onRequestLocation={requestLocation}
      favoriteStops={userPrefs.favoriteStops}
      onToggleFavoriteStop={handleToggleFavStop}
      onSelectLine={handleSelectLine}
      onStopsLoaded={setNearbyStops}
      onRouteToStop={(s) => handleRouteToPoint({ lat: s.lat, lng: s.lng, name: s.name })}
    />
  ) : tab === 'lines' ? (
    <LinesExplorer
      selectedLineCode={selectedLineCode}
      selectedDirection={selectedDirection}
      onSelectLineCode={(code, dir) => {
        setSelectedLineCode(code);
        if (dir) setSelectedDirection(dir);
        if (!code) setSelectedLineDetail(null);
      }}
      onLineDetailLoaded={setSelectedLineDetail}
      isDark={isDark}
    />
  ) : (
    <CityMobilityHub
      userLocation={userLocation}
      culturalLandmarks={culturalLandmarks}
      onRouteToPoint={handleRouteToPoint}
      onFocusLandmark3D={handleFocusLandmark3D}
      onToggleMapLayer={(layer) => handleToggleLayer(layer)}
      onSelectLine={(code) => handleSelectLine(code, 1)}
      isDark={isDark}
    />
  );

  const renderBottomNav = (_layoutPrefix: string) => (
    <LiquidGlassTabBar
      activeTab={tab as LiquidNavTab}
      isDark={isDark}
      onChangeTab={(nextTab) => {
        setGoModeItinerary(null);
        setTab(nextTab);
        if (sheetDetent === 'peek') setSheetDetent('half');
      }}
    />
  );

  const renderViewToggle = (layoutId: string) => (
    <div className="relative flex items-center p-1 rounded-full liquid-glass">
      {(
        [
          ['2d', '2D', MapIcon],
          ['3d', '3D', Box],
        ] as const
      ).map(([mode, lbl, Icon]) => {
        const active = viewMode === mode;
        return (
          <button
            key={mode}
            type="button"
            onClick={() => setViewMode(mode)}
            className={`relative isolate min-h-[32px] inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-extrabold transition-colors ${
              active ? 'text-[#0B0D12]' : 'text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
            }`}
          >
            {active && (
              <motion.span
                layoutId={layoutId}
                transition={SWISS_SPRING}
                className="absolute inset-0 z-0 rounded-full bg-[#FFB300] shadow-sm"
              />
            )}
            <Icon className="relative z-10 w-3.5 h-3.5" />
            <span className="relative z-10">{lbl}</span>
          </button>
        );
      })}
    </div>
  );

  return (
    <div className="relative w-full h-full overflow-hidden bg-[var(--bg-canvas)]">
      {/* FULL-BLEED PURE MAPLIBRE GL KAYSERI MAP */}
      <div className="absolute inset-0 z-0">
        <KayseriMap2D
          isDark={isDark}
          viewMode={viewMode}
          tramNetwork={tramNetwork}
          selectedLine={selectedLineDetail}
          activeItinerary={activeItinerary}
          nearbyStops={nearbyStops}
          userLocation={userLocation}
          layers={layers}
          kart38Points={kart38Points}
          parkingPoints={parkingPoints}
          pharmacyPoints={pharmacyPoints}
          ticketPoints={ticketPoints}
          culturalLandmarks={culturalLandmarks}
          radarHighlight={radarHighlight}
          cameraTarget={cameraTarget}
          onSelectStop={(s) => handleRouteToPoint({ lat: s.lat, lng: s.lng, name: s.name })}
          onRouteToPoint={handleRouteToPoint}
        />
      </div>

      {/* 1-TAP GPS FOCUS + ULTRA-FAST 5.5s AUTO-UPDATING NEAREST TRAM & BUS RADAR HUD */}
      <LiveNearestRadarHud
        open={radarOpen}
        sheetDetent={sheetDetent}
        userLocation={userLocation}
        gpsState={gpsState}
        onTriggerLocate={handleFocusMyLocationRadar}
        onClose={() => setRadarOpen(false)}
        onSelectLine={(code, dir) => {
          setRadarOpen(false);
          handleSelectLine(code, dir ?? 1);
        }}
        onRouteToStop={(pt) => {
          setRadarOpen(false);
          handleRouteToPoint(pt);
        }}
        onRadarUpdated={setRadarHighlight}
      />

      {/* MOBILE CLEAN ZERO-CLUTTER TOP BAR (< 768px, Dynamic Island / Notch Safe!) */}
      <div className="md:hidden pointer-events-none absolute top-[calc(var(--safe-top)+10px)] left-[max(0.75rem,var(--safe-left))] right-[max(0.75rem,var(--safe-right))] z-20 space-y-2">
        {/* Row 1: Brand | Compact 3D Toggle + Theme */}
        <div className="flex items-center justify-between gap-2">
          <div className="pointer-events-auto inline-flex items-center gap-2 pl-1.5 pr-3 h-10 rounded-full liquid-glass">
            <span className="w-7 h-7 rounded-full bg-[#FFB300] text-[#0B0D12] font-mono-num font-extrabold text-xs flex items-center justify-center">
              38
            </span>
            <span className="text-[13px] font-extrabold tracking-tight text-[var(--ink-primary)]">Rota38</span>
          </div>

          <div className="pointer-events-auto flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => setViewMode((m) => (m === '3d' ? '2d' : '3d'))}
              aria-label="2D veya 3D harita görünümü"
              className={`h-10 px-3 rounded-full text-xs font-extrabold inline-flex items-center gap-1.5 transition-colors ${
                viewMode === '3d'
                  ? 'bg-[#FFB300] text-[#0B0D12]'
                  : 'liquid-glass text-[var(--ink-primary)]'
              }`}
            >
              {viewMode === '3d' ? <Box className="w-3.5 h-3.5" /> : <MapIcon className="w-3.5 h-3.5" />}
              <span>{viewMode === '3d' ? '3D' : '2D'}</span>
            </button>
            <button
              type="button"
              onClick={() => setIsDark((d) => !d)}
              aria-label="Açık veya koyu temaya geç"
              className="w-10 h-10 rounded-full liquid-glass flex items-center justify-center text-[var(--ink-primary)]"
            >
              {isDark ? <Sun className="w-4 h-4 text-[#FFB300]" /> : <Moon className="w-4 h-4" />}
            </button>
          </div>
        </div>

        {/* Row 2: Clean 3-Pill Map Layers (Fits 375px with ZERO right-edge clipping!) */}
        <div className="pointer-events-auto flex items-center gap-1.5">
          {(
            [
              ['trams', 'Tramvay', Layers],
              ['kart38', 'Kart38', CreditCard],
              ['pharmacy', 'Eczane', Cross],
            ] as const
          ).map(([key, lbl, Icon]) => {
            const active = layers[key];
            return (
              <button
                key={key}
                type="button"
                aria-label={`${lbl} harita katmanı`}
                onClick={() => handleToggleLayer(key)}
                className={`min-h-[34px] shrink-0 inline-flex items-center gap-1.5 px-3 rounded-full text-[11.5px] font-extrabold transition-colors ${
                  active
                    ? 'bg-[#FFB300] text-[#0B0D12]'
                    : 'liquid-glass text-[var(--ink-primary)]'
                }`}
              >
                <Icon className="w-3.5 h-3.5 shrink-0" />
                <span>{lbl}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* DESKTOP FLOATING TOP CONTROLS (>= 768px) */}
      <motion.div
        initial={{ opacity: 0, y: -12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.36, ease: SWISS_EASE }}
        className="hidden md:flex pointer-events-none absolute top-4 left-[456px] right-4 z-20 items-center justify-between gap-2"
      >
        <div className="pointer-events-auto flex items-center gap-1.5 overflow-x-auto no-scrollbar py-0.5">
          {LAYER_PILLS.map(([key, lbl, Icon]) => {
            const active = layers[key];
            return (
              <motion.button
                key={key}
                type="button"
                aria-label={`${lbl} harita katmanı`}
                whileHover={{ y: -1 }}
                whileTap={{ scale: 0.94 }}
                onClick={() => handleToggleLayer(key)}
                className={`min-h-[38px] shrink-0 inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full text-xs font-extrabold transition-all ${
                  active
                    ? 'bg-[#FFB300] text-[#0B0D12] shadow-md shadow-amber-500/20'
                    : 'liquid-glass text-[var(--ink-primary)] hover:border-[var(--border-strong)]'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{lbl}</span>
              </motion.button>
            );
          })}
        </div>

        <div className="pointer-events-auto flex items-center gap-2 shrink-0">
          {renderViewToggle('desktop-view-mode-pill')}
          <motion.button
            type="button"
            whileHover={{ scale: 1.05 }}
            whileTap={{ scale: 0.9, rotate: 20 }}
            onClick={() => setIsDark((d) => !d)}
            aria-label="Tema değiştir"
            className="w-10 h-10 rounded-full liquid-glass flex items-center justify-center text-[var(--ink-primary)]"
          >
            {isDark ? <Sun className="w-4 h-4 text-[#FFB300]" /> : <Moon className="w-4 h-4" />}
          </motion.button>

          <div className="hidden lg:flex items-center gap-2 px-3.5 h-10 rounded-full liquid-glass font-mono-num text-xs font-extrabold text-[var(--ink-primary)]">
            <LiveRadarDot active={Boolean(syncStatus?.tramsReady)} />
            <span>{clock}</span>
          </div>
        </div>
      </motion.div>

      {/* DESKTOP FLOATING FROSTED SIDE SHEET */}
      <motion.aside
        initial={{ opacity: 0, x: -24 }}
        animate={{ opacity: 1, x: 0 }}
        transition={{ duration: 0.4, ease: SWISS_EASE }}
        className="hidden md:flex flex-col absolute top-4 left-4 bottom-4 w-[424px] z-20 rounded-[28px] liquid-glass-sheet overflow-hidden"
      >
        <header className="relative px-5 py-4 flex items-center justify-between shrink-0 border-b border-[var(--border-hairline)]">
          <div className="relative z-10 flex items-center gap-3">
            <motion.div
              whileHover={{ rotate: -6, scale: 1.06 }}
              className="w-9 h-9 rounded-2xl bg-[#FFB300] text-[#0B0D12] font-mono-num font-extrabold text-sm flex items-center justify-center tracking-tighter shadow-md shadow-amber-500/30"
            >
              38
            </motion.div>
            <div>
              <div className="text-[15px] font-extrabold tracking-tight text-[var(--ink-primary)] leading-none">
                Rota38
              </div>
              <div className="text-[11px] font-semibold text-[var(--ink-muted)] mt-0.5">
                Kayseri · Erciyes Canlı Ulaşım
              </div>
            </div>
          </div>

          {syncStatus && (
            <div className="relative z-10 flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[var(--bg-subtle)] text-[11px] font-mono-num font-bold text-[var(--ink-secondary)]">
              <LiveRadarDot active={syncStatus.phase === 'ready'} />
              <span>
                {syncStatus.phase === 'ready'
                  ? `${syncStatus.busLinesCount + syncStatus.tramLinesCount} hat`
                  : `%${syncStatus.progressPct}`}
              </span>
            </div>
          )}
        </header>

        <div ref={desktopScrollRef} className="flex-1 overflow-y-auto rota-scroll px-4 py-3">
          <motion.div
            key={goModeItinerary ? 'go' : tab}
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.16, ease: SWISS_EASE }}
          >
            {panelBody}
          </motion.div>
        </div>

        <div className="px-4 pb-4 pt-2 shrink-0">{renderBottomNav('desktop')}</div>
      </motion.aside>

      {/* MOBILE SWIPEABLE 3-DETENT iOS BOTTOM SHEET (smooth CSS height transition, zero child FLIP distortion!) */}
      <section
        className={`md:hidden flex flex-col absolute left-2 right-2 bottom-2 z-20 ${sheetHeightClass} transition-[height] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] rounded-[28px] liquid-glass-sheet overflow-hidden`}
      >
        <div
          onPointerDown={handleSheetPointerDown}
          onPointerUp={handleSheetPointerUp}
          role="button"
          tabIndex={0}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              setSheetDetent((d) => (d === 'peek' ? 'half' : d === 'half' ? 'full' : 'peek'));
            }
          }}
          aria-label="Paneli büyüt veya küçült"
          className="w-full min-h-[40px] px-4 flex items-center justify-between shrink-0 cursor-grab active:cursor-grabbing touch-none select-none"
        >
          <span className="text-[11px] font-extrabold text-[var(--ink-muted)] w-16">
            {sheetDetent === 'full' ? 'Harita' : sheetDetent === 'peek' ? 'Aç' : 'Özet'}
          </span>
          <span className="w-11 h-1.5 rounded-full bg-[var(--border-strong)]" />
          <span className="w-16 flex justify-end text-[var(--ink-muted)]">
            {sheetDetent === 'full' ? <ChevronDown className="w-4 h-4" /> : <ChevronUp className="w-4 h-4" />}
          </span>
        </div>

        <div ref={mobileScrollRef} className="flex-1 overflow-y-auto rota-scroll px-3.5 pb-3">
          {panelBody}
        </div>

        <div className="px-3 pt-1.5 pb-[max(0.75rem,var(--safe-bottom))] shrink-0 border-t border-[var(--border-hairline)]/60">
          {renderBottomNav('mobile')}
        </div>
      </section>
    </div>
  );
}
export default App;
