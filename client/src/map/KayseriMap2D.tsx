import { useEffect, useRef, useState } from 'react';
import maplibregl from 'maplibre-gl';
import { motion } from 'framer-motion';
import { Compass, GraduationCap, Landmark, Mountain } from 'lucide-react';
import type {
  CityServicePoint,
  Kart38Point,
  KayseriCulturalLandmark,
  LineDetail,
  NearestRadarPayload,
  RouteItinerary,
  Stop,
  TramCorridorNetwork,
} from '@shared/types';
import { getLandmark3DAsset } from '../components/VehicleArt';
import { getLineColor } from '../lib/format';

export interface ActiveMapLayers {
  trams: boolean;
  kart38: boolean;
  parking: boolean;
  pharmacy: boolean;
  ticket: boolean;
  culture: boolean;
}

export interface MapCameraPreset {
  lat: number;
  lng: number;
  zoom?: number;
  pitch?: number;
  bearing?: number;
  ts: number;
}

interface KayseriMap2DProps {
  isDark: boolean;
  viewMode: '2d' | '3d';
  tramNetwork: TramCorridorNetwork | null;
  selectedLine: LineDetail | null;
  activeItinerary: RouteItinerary | null;
  nearbyStops: Stop[];
  userLocation: { lat: number; lng: number } | null;
  layers: ActiveMapLayers;
  kart38Points: Kart38Point[];
  parkingPoints: CityServicePoint[];
  pharmacyPoints: CityServicePoint[];
  ticketPoints: CityServicePoint[];
  culturalLandmarks: KayseriCulturalLandmark[];
  radarHighlight?: NearestRadarPayload | null;
  cameraTarget?: MapCameraPreset | null;
  onSelectStop?: (stop: Stop) => void;
  onRouteToPoint?: (pt: { lat: number; lng: number; name: string }) => void;
}

const STYLE_LIGHT = 'https://tiles.openfreemap.org/styles/positron';
const STYLE_DARK = 'https://tiles.openfreemap.org/styles/dark';

const CAMERA_PRESETS = [
  {
    id: 'meydan',
    label: 'Meydan & Kale',
    icon: Landmark,
    center: [35.4892, 38.7218] as [number, number],
    zoom: 15.2,
    pitch: 50,
    bearing: -18,
  },
  {
    id: 'eru',
    label: 'Erciyes Üni.',
    icon: GraduationCap,
    center: [35.5285, 38.7072] as [number, number],
    zoom: 14.8,
    pitch: 48,
    bearing: 14,
  },
  {
    id: 'erciyes',
    label: 'Erciyes Dağı',
    icon: Mountain,
    center: [35.5284, 38.5405] as [number, number],
    zoom: 12.6,
    pitch: 52,
    bearing: 165,
  },
  {
    id: 'city',
    label: 'Tüm Kayseri',
    icon: Compass,
    center: [35.4873, 38.7224] as [number, number],
    zoom: 12.6,
    pitch: 42,
    bearing: -10,
  },
];

/**
 * Pure, lag-free MapLibre GL Kayseri Map (Rotri / Apple Maps architectural clarity):
 * - Zero heavy procedural Three.js render loops — silky 60fps pan, zoom, and tilt.
 * - Persistent single WebGL instance with instant Obsidian Night <-> Warm Daylight style swap.
 * - Height-clamped warm Anatolian OSM 3D buildings, luminous vector route lines,
 *   smoothly gliding live GPS badges, and crisp Studio 3D .webp Cultural Heritage medallions!
 */
export function KayseriMap2D({
  isDark,
  viewMode,
  tramNetwork,
  selectedLine,
  activeItinerary,
  nearbyStops,
  userLocation,
  layers,
  kart38Points,
  parkingPoints,
  pharmacyPoints,
  ticketPoints,
  culturalLandmarks,
  radarHighlight,
  cameraTarget,
  onSelectStop,
  onRouteToPoint,
}: KayseriMap2DProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const styleReadyRef = useRef(false);
  const currentStyleDarkRef = useRef(isDark);
  const [styleRevision, setStyleRevision] = useState(0);
  const [zoomBucket, setZoomBucket] = useState<'far' | 'close'>('far');

  const markersRef = useRef<maplibregl.Marker[]>([]);
  const userMarkerRef = useRef<maplibregl.Marker | null>(null);
  const radarMarkersRef = useRef<maplibregl.Marker[]>([]);
  const lastFittedLineKeyRef = useRef<string | null>(null);
  const vehicleMarkersRef = useRef<Map<string, { marker: maplibregl.Marker; lat: number; lng: number }>>(new Map());
  const drawAnimRef = useRef<number>(0);
  const pulseAnimRef = useRef<number>(0);

  const latestRef = useRef({
    isDark,
    viewMode,
  });
  latestRef.current = { isDark, viewMode };

  const installStyleLayers = (map: maplibregl.Map) => {
    const snap = latestRef.current;

    // 1. Subtle atmospheric horizon gradient for tilted 3D map views
    try {
      map.setSky({
        'sky-color': snap.isDark ? '#0b1224' : '#c6def8',
        'sky-horizon-blend': 0.5,
        'horizon-color': snap.isDark ? '#18243d' : '#eef4fc',
        'horizon-fog-blend': 0.65,
        'fog-color': snap.isDark ? '#0d1322' : '#e6eef7',
        'fog-ground-blend': 0.4,
      });
    } catch {
      // Ignore if style does not support sky
    }

    // 2. Clean Apple-Maps-style OSM 3D extruded buildings (clamped <= 52m, muted palette)
    try {
      const style = map.getStyle();
      const buildingSource = style.layers?.find(
        (l) => 'source-layer' in l && l['source-layer'] === 'building',
      );
      if (buildingSource && 'source' in buildingSource && buildingSource.source && !map.getLayer('rota38-3d-buildings')) {
        const labelLayerId = style.layers?.find(
          (l) => l.type === 'symbol' && l.layout && 'text-field' in l.layout,
        )?.id;
        map.addLayer(
          {
            id: 'rota38-3d-buildings',
            source: buildingSource.source,
            'source-layer': 'building',
            type: 'fill-extrusion',
            minzoom: 12.8,
            paint: {
              'fill-extrusion-color': snap.isDark
                ? [
                    'interpolate',
                    ['linear'],
                    ['min', ['coalesce', ['get', 'render_height'], 10], 52],
                    0,
                    '#1b2744',
                    16,
                    '#263961',
                    36,
                    '#355084',
                    52,
                    '#4669a8',
                  ]
                : [
                    'interpolate',
                    ['linear'],
                    ['min', ['coalesce', ['get', 'render_height'], 10], 52],
                    0,
                    '#efeae1',
                    16,
                    '#e5dfd4',
                    36,
                    '#d6dbe4',
                    52,
                    '#c6d0df',
                  ],
              'fill-extrusion-height': ['min', ['coalesce', ['get', 'render_height'], 10], 52],
              'fill-extrusion-base': ['min', ['coalesce', ['get', 'render_min_height'], 0], 40],
              'fill-extrusion-opacity': snap.isDark ? 0.72 : 0.68,
              'fill-extrusion-vertical-gradient': true,
            },
          },
          labelLayerId,
        );
      }
    } catch {
      // Ignore if basemap lacks building tiles
    }

    // 3. Kayseray T1-T4 crisp rail backbone
    if (!map.getSource('tram-backbone')) {
      map.addSource('tram-backbone', {
        type: 'geojson',
        data: { type: 'FeatureCollection', features: [] },
      });
      map.addLayer({
        id: 'tram-backbone-glow',
        type: 'line',
        source: 'tram-backbone',
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': ['get', 'color'],
          'line-width': ['interpolate', ['linear'], ['zoom'], 10, 6, 15, 13],
          'line-opacity': snap.isDark ? 0.28 : 0.16,
          'line-blur': 4,
        },
      });
      map.addLayer({
        id: 'tram-backbone-line',
        type: 'line',
        source: 'tram-backbone',
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': ['get', 'color'],
          'line-width': ['interpolate', ['linear'], ['zoom'], 10, 2.6, 15, 4.8],
          'line-opacity': 0.88,
        },
      });
    }

    // 4. Selected line layer
    if (!map.getSource('selected-line')) {
      map.addSource('selected-line', {
        type: 'geojson',
        data: { type: 'FeatureCollection', features: [] },
      });
      map.addLayer({
        id: 'selected-line-casing',
        type: 'line',
        source: 'selected-line',
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': snap.isDark ? '#0B0D12' : '#ffffff',
          'line-width': 10.5,
          'line-opacity': 0.94,
        },
      });
      map.addLayer({
        id: 'selected-line-stroke',
        type: 'line',
        source: 'selected-line',
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': ['get', 'color'],
          'line-width': 5.8,
        },
      });
    }

    // 5. Active route walking & transit vector layers (razor-crisp Rotri/Apple Maps style!)
    if (!map.getSource('active-route-walk')) {
      map.addSource('active-route-walk', {
        type: 'geojson',
        data: { type: 'FeatureCollection', features: [] },
      });
      map.addLayer({
        id: 'active-route-walk-line',
        type: 'line',
        source: 'active-route-walk',
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': snap.isDark ? '#8FB4FF' : '#334155',
          'line-width': 3.6,
          'line-opacity': 0.92,
          'line-dasharray': [1.2, 1.8],
        },
      });
    }

    if (!map.getSource('active-route-transit')) {
      map.addSource('active-route-transit', {
        type: 'geojson',
        data: { type: 'FeatureCollection', features: [] },
      });
      map.addLayer({
        id: 'active-route-transit-glow',
        type: 'line',
        source: 'active-route-transit',
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': ['get', 'color'],
          'line-width': 18,
          'line-opacity': snap.isDark ? 0.36 : 0.22,
          'line-blur': 8,
        },
      });
      map.addLayer({
        id: 'active-route-transit-casing',
        type: 'line',
        source: 'active-route-transit',
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': snap.isDark ? '#0B0D12' : '#ffffff',
          'line-width': 11,
        },
      });
      map.addLayer({
        id: 'active-route-transit-stroke',
        type: 'line',
        source: 'active-route-transit',
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': ['get', 'color'],
          'line-width': 6.2,
        },
      });
    }

    // 6. Calm luminous route flow tracer dot
    if (!map.getSource('active-route-tracer')) {
      map.addSource('active-route-tracer', {
        type: 'geojson',
        data: { type: 'FeatureCollection', features: [] },
      });
      map.addLayer({
        id: 'active-route-tracer-halo',
        type: 'circle',
        source: 'active-route-tracer',
        paint: {
          'circle-radius': 11,
          'circle-color': ['get', 'color'],
          'circle-opacity': 0.36,
          'circle-blur': 0.6,
        },
      });
      map.addLayer({
        id: 'active-route-tracer-core',
        type: 'circle',
        source: 'active-route-tracer',
        paint: {
          'circle-radius': 4.8,
          'circle-color': '#ffffff',
          'circle-stroke-width': 2.2,
          'circle-stroke-color': ['get', 'color'],
        },
      });
    }

    styleReadyRef.current = true;
    setStyleRevision((r) => r + 1);
  };

  // Single persistent MapLibre GL instance (never tears down WebGL context on theme toggle!)
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    styleReadyRef.current = false;
    currentStyleDarkRef.current = isDark;

    const map = new maplibregl.Map({
      container: el,
      style: isDark ? STYLE_DARK : STYLE_LIGHT,
      center: [35.492, 38.721],
      zoom: viewMode === '3d' ? 14.3 : 12.9,
      pitch: viewMode === '3d' ? 48 : 0,
      bearing: viewMode === '3d' ? -14 : 0,
      maxPitch: 64,
      attributionControl: false,
    });

    map.addControl(new maplibregl.NavigationControl({ showCompass: true, visualizePitch: true }), 'bottom-right');
    map.addControl(new maplibregl.AttributionControl({ compact: true }), 'bottom-left');

    map.on('load', () => installStyleLayers(map));
    map.on('zoomend', () => {
      const z = map.getZoom();
      setZoomBucket(z >= 14.2 ? 'close' : 'far');
    });

    mapRef.current = map;

    return () => {
      cancelAnimationFrame(drawAnimRef.current);
      cancelAnimationFrame(pulseAnimRef.current);
      for (const m of markersRef.current) m.remove();
      markersRef.current = [];
      for (const m of radarMarkersRef.current) m.remove();
      radarMarkersRef.current = [];
      userMarkerRef.current?.remove();
      userMarkerRef.current = null;
      for (const v of vehicleMarkersRef.current.values()) v.marker.remove();
      vehicleMarkersRef.current.clear();
      map.remove();
      mapRef.current = null;
    };
  }, []);

  // Seamless Theme Switch via map.setStyle
  useEffect(() => {
    const map = mapRef.current;
    if (!map || currentStyleDarkRef.current === isDark) return;
    currentStyleDarkRef.current = isDark;
    styleReadyRef.current = false;
    map.setStyle(isDark ? STYLE_DARK : STYLE_LIGHT);
    map.once('style.load', () => installStyleLayers(map));
  }, [isDark]);

  // Smooth 2D (flat) <-> 3D (tilted Apple Maps architectural pitch) camera morph
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    const applyMode = () => {
      if (viewMode === '3d') {
        const curZoom = map.getZoom();
        map.easeTo({
          pitch: 48,
          bearing: -14,
          zoom: Math.max(curZoom, 13.6),
          duration: 780,
          easing: (t) => 1 - Math.pow(1 - t, 3),
        });
      } else {
        map.easeTo({
          pitch: 0,
          bearing: 0,
          duration: 620,
          easing: (t) => 1 - Math.pow(1 - t, 3),
        });
      }
    };

    if (styleReadyRef.current) applyMode();
    else map.once('style.load', applyMode);
  }, [viewMode]);

  // External camera flyTo requests (cultural landmark focus)
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !cameraTarget) return;
    map.flyTo({
      center: [cameraTarget.lng, cameraTarget.lat],
      zoom: cameraTarget.zoom ?? (viewMode === '3d' ? 15.2 : 14.5),
      pitch: cameraTarget.pitch ?? (viewMode === '3d' ? 50 : 0),
      bearing: cameraTarget.bearing ?? (viewMode === '3d' ? -16 : 0),
      duration: 900,
    });
  }, [cameraTarget?.ts]);

  // Update Tram T1-T4 rail backbone
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !styleReadyRef.current) return;

    const src = map.getSource('tram-backbone') as maplibregl.GeoJSONSource | undefined;
    if (!src) return;

    if (!layers.trams || !tramNetwork) {
      src.setData({ type: 'FeatureCollection', features: [] });
      return;
    }

    const features = tramNetwork.lines
      .filter((l) => l.coordinates.length >= 2)
      .map((l) => ({
        type: 'Feature' as const,
        properties: { code: l.code, color: l.color },
        geometry: {
          type: 'LineString' as const,
          coordinates: l.coordinates.map((c) => [c.lng, c.lat]),
        },
      }));
    src.setData({ type: 'FeatureCollection', features });
  }, [tramNetwork, layers.trams, styleRevision]);

  // Update Selected Line & smoothly gliding live vehicle pills
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !styleReadyRef.current) return;

    const src = map.getSource('selected-line') as maplibregl.GeoJSONSource | undefined;
    if (!src) return;

    if (!selectedLine || selectedLine.coordinates.length < 2) {
      lastFittedLineKeyRef.current = null;
      src.setData({ type: 'FeatureCollection', features: [] });
      for (const v of vehicleMarkersRef.current.values()) v.marker.remove();
      vehicleMarkersRef.current.clear();
      return;
    }

    const color = getLineColor(selectedLine.code, selectedLine.type);
    src.setData({
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          properties: { color },
          geometry: {
            type: 'LineString',
            coordinates: selectedLine.coordinates.map((c) => [c.lng, c.lat]),
          },
        },
      ],
    });

    // Only fit camera bounds when line code or direction actually changes (NEVER yank camera on 6.5s live GPS refresh!)
    const lineKey = `${selectedLine.code}:${selectedLine.direction}`;
    if (lastFittedLineKeyRef.current !== lineKey) {
      lastFittedLineKeyRef.current = lineKey;
      const bounds = new maplibregl.LngLatBounds();
      for (const c of selectedLine.coordinates) bounds.extend([c.lng, c.lat]);
      if (!bounds.isEmpty()) {
        const isDesktop = window.innerWidth >= 768;
        map.fitBounds(bounds, {
          padding: isDesktop
            ? { top: 104, bottom: 92, left: 484, right: 80 }
            : { top: 82, bottom: 290, left: 36, right: 36 },
          duration: 720,
          pitch: viewMode === '3d' ? 46 : 0,
          maxZoom: 14.8,
        });
      }
    }

    const activeIds = new Set<string>();
    for (const v of selectedLine.vehicles) {
      const id = v.vehicleNumber || v.plate || `${v.lat},${v.lng}`;
      activeIds.add(id);
      const existing = vehicleMarkersRef.current.get(id);
      if (existing) {
        const sLat = existing.lat;
        const sLng = existing.lng;
        const eLat = v.lat;
        const eLng = v.lng;
        const t0 = performance.now();
        const glide = (now: number) => {
          const p = Math.min(1, (now - t0) / 950);
          const ease = 1 - Math.pow(1 - p, 3);
          existing.marker.setLngLat([sLng + (eLng - sLng) * ease, sLat + (eLat - sLat) * ease]);
          if (p < 1) requestAnimationFrame(glide);
        };
        requestAnimationFrame(glide);
        existing.lat = eLat;
        existing.lng = eLng;
      } else {
        const el = document.createElement('div');
        el.innerHTML = `
          <div style="background:${color};color:#fff;padding:4px 9px;border-radius:999px;font-family:'JetBrains Mono',monospace;font-size:11px;font-weight:800;border:2px solid #fff;box-shadow:0 6px 16px ${color}66;display:flex;align-items:center;gap:5px;cursor:pointer;">
            <span class="live-radar-ring" style="display:inline-block;width:6px;height:6px;border-radius:99px;background:#3FD47A;"></span>
            ${selectedLine.code}
          </div>
        `;
        const popupHtml = `
          <div style="font-size:12px;line-height:1.45">
            <div style="font-weight:800">${selectedLine.code} · ${v.plate || v.vehicleNumber}</div>
            <div style="opacity:.78;margin-top:2px">Sıradaki: ${v.nextStopName || v.currentStopName}</div>
            <div style="font-family:'JetBrains Mono',monospace;font-size:11px;margin-top:4px;font-weight:700">
              ${v.speed ? `${v.speed} km/s · ` : ''}${v.minutesToNextStop} dk sonra
            </div>
          </div>
        `;
        const marker = new maplibregl.Marker({ element: el })
          .setLngLat([v.lng, v.lat])
          .setPopup(new maplibregl.Popup({ offset: 16 }).setHTML(popupHtml))
          .addTo(map);
        vehicleMarkersRef.current.set(id, { marker, lat: v.lat, lng: v.lng });
      }
    }

    for (const [id, item] of vehicleMarkersRef.current) {
      if (!activeIds.has(id)) {
        item.marker.remove();
        vehicleMarkersRef.current.delete(id);
      }
    }
  }, [selectedLine, styleRevision]);

  // Progressive route sweep + calm luminous flow tracer
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !styleReadyRef.current) return;

    cancelAnimationFrame(drawAnimRef.current);
    cancelAnimationFrame(pulseAnimRef.current);

    const walkSrc = map.getSource('active-route-walk') as maplibregl.GeoJSONSource | undefined;
    const transitSrc = map.getSource('active-route-transit') as maplibregl.GeoJSONSource | undefined;
    const tracerSrc = map.getSource('active-route-tracer') as maplibregl.GeoJSONSource | undefined;
    if (!walkSrc || !transitSrc || !tracerSrc) return;

    if (!activeItinerary || activeItinerary.legs.length === 0) {
      walkSrc.setData({ type: 'FeatureCollection', features: [] });
      transitSrc.setData({ type: 'FeatureCollection', features: [] });
      tracerSrc.setData({ type: 'FeatureCollection', features: [] });
      return;
    }

    const bounds = new maplibregl.LngLatBounds();
    const allLegs = activeItinerary.legs.map((leg) => {
      const coords = (
        leg.geometry.length >= 2
          ? leg.geometry
          : [
              { lat: leg.from.lat, lng: leg.from.lng },
              { lat: leg.to.lat, lng: leg.to.lng },
            ]
      ).map((g) => {
        bounds.extend([g.lng, g.lat]);
        return [g.lng, g.lat] as [number, number];
      });
      return { leg, coords, color: getLineColor(leg.lineCode, leg.mode) };
    });

    if (!bounds.isEmpty()) {
      const isDesktop = window.innerWidth >= 768;
      map.fitBounds(bounds, {
        padding: isDesktop
          ? { top: 108, bottom: 112, left: 488, right: 110 }
          : { top: 82, bottom: 310, left: 40, right: 40 },
        duration: 720,
        pitch: viewMode === '3d' ? 46 : 0,
        maxZoom: 15.0,
      });
    }

    const flatPath: Array<{ coord: [number, number]; color: string }> = [];
    for (const item of allLegs) {
      for (const c of item.coords) {
        flatPath.push({ coord: c, color: item.color });
      }
    }

    const t0 = performance.now();
    const totalPts = Math.max(2, flatPath.length);
    const prefersReduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    const stepDraw = (now: number) => {
      const progress = prefersReduced ? 1 : Math.min(1, (now - t0) / 560);
      const ease = 1 - Math.pow(1 - progress, 3);
      let budget = Math.max(2, Math.round(totalPts * ease));

      const walkFeatures: GeoJSON.Feature[] = [];
      const transitFeatures: GeoJSON.Feature[] = [];

      for (const { leg, coords, color } of allLegs) {
        if (budget <= 1) break;
        const take = Math.min(coords.length, budget);
        const slice = coords.slice(0, take);
        budget -= take;
        if (slice.length < 2) continue;
        const feat: GeoJSON.Feature = {
          type: 'Feature',
          properties: { color },
          geometry: { type: 'LineString', coordinates: slice },
        };
        if (leg.mode === 'WALK') walkFeatures.push(feat);
        else transitFeatures.push(feat);
      }

      walkSrc.setData({ type: 'FeatureCollection', features: walkFeatures });
      transitSrc.setData({ type: 'FeatureCollection', features: transitFeatures });

      if (progress < 1) {
        drawAnimRef.current = requestAnimationFrame(stepDraw);
      } else if (!prefersReduced && flatPath.length > 2) {
        const startPulse = performance.now();
        const animateTracer = (ts: number) => {
          const cycle = ((ts - startPulse) % 10200) / 10200;
          const exactIdx = cycle * (flatPath.length - 1);
          const i0 = Math.floor(exactIdx);
          const i1 = Math.min(flatPath.length - 1, i0 + 1);
          const f = exactIdx - i0;
          const lng = flatPath[i0].coord[0] + (flatPath[i1].coord[0] - flatPath[i0].coord[0]) * f;
          const lat = flatPath[i0].coord[1] + (flatPath[i1].coord[1] - flatPath[i0].coord[1]) * f;
          tracerSrc.setData({
            type: 'FeatureCollection',
            features: [
              {
                type: 'Feature',
                properties: { color: flatPath[i0].color },
                geometry: { type: 'Point', coordinates: [lng, lat] },
              },
            ],
          });
          pulseAnimRef.current = requestAnimationFrame(animateTracer);
        };
        pulseAnimRef.current = requestAnimationFrame(animateTracer);
      }
    };

    drawAnimRef.current = requestAnimationFrame(stepDraw);
  }, [activeItinerary, styleRevision]);

  // Dedicated Persistent User GPS Dot (smooth position update, ZERO blinking!)
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (!userLocation) {
      userMarkerRef.current?.remove();
      userMarkerRef.current = null;
      return;
    }
    if (userMarkerRef.current) {
      userMarkerRef.current.setLngLat([userLocation.lng, userLocation.lat]);
    } else {
      const el = document.createElement('div');
      el.innerHTML = `<div style="position:relative;width:20px;height:20px;display:flex;align-items:center;justify-content:center;">
        <span class="live-radar-ring" style="position:absolute;inset:0;border-radius:999px;background:#2563EB;"></span>
        <span style="position:relative;width:13px;height:13px;border-radius:999px;background:#2563EB;border:2.5px solid #fff;box-shadow:0 3px 10px rgba(37,99,235,.55);"></span>
      </div>`;
      userMarkerRef.current = new maplibregl.Marker({ element: el })
        .setLngLat([userLocation.lng, userLocation.lat])
        .addTo(map);
    }
  }, [userLocation?.lat, userLocation?.lng]);

  // Dedicated Nearest Live Radar Beacons (never tears down cultural/other markers, cleanly offset above stop dots!)
  const radarSig = `${radarHighlight?.nearestTram?.stop.code ?? ''}:${radarHighlight?.nearestTram?.walkMin ?? ''}|${radarHighlight?.nearestBus?.stop.code ?? ''}:${radarHighlight?.nearestBus?.walkMin ?? ''}`;
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    for (const m of radarMarkersRef.current) m.remove();
    radarMarkersRef.current = [];
    if (!radarHighlight) return;

    const addRadarPin = (
      stop: Stop,
      label: string,
      bg: string,
      walkMin: number,
      anchor: 'bottom' | 'top',
      offsetY: number,
    ) => {
      const el = document.createElement('button');
      el.type = 'button';
      el.style.cssText = `display:inline-flex;align-items:center;gap:6px;padding:5px 10px;border-radius:999px;background:${bg};color:#fff;border:2px solid #fff;box-shadow:0 8px 22px ${bg}88;font-family:'Plus Jakarta Sans',sans-serif;font-size:11px;font-weight:800;cursor:pointer;white-space:nowrap;`;
      el.innerHTML = `<span class="live-radar-ring" style="display:inline-block;width:7px;height:7px;border-radius:999px;background:#fff;"></span><span>${label} · ${walkMin} dk</span>`;
      el.onclick = () => onSelectStop?.(stop);
      const marker = new maplibregl.Marker({ element: el, anchor, offset: [0, offsetY] })
        .setLngLat([stop.lng, stop.lat])
        .addTo(map);
      radarMarkersRef.current.push(marker);
    };

    if (radarHighlight.nearestTram) {
      addRadarPin(
        radarHighlight.nearestTram.stop,
        `Tramvay: ${radarHighlight.nearestTram.stop.name}`,
        '#D92027',
        radarHighlight.nearestTram.walkMin,
        'bottom',
        -12,
      );
    }
    if (radarHighlight.nearestBus) {
      addRadarPin(
        radarHighlight.nearestBus.stop,
        `Otobüs: ${radarHighlight.nearestBus.stop.name}`,
        '#0EA5E9',
        radarHighlight.nearestBus.walkMin,
        'top',
        12,
      );
    }
  }, [radarSig]);

  // Markers for Studio 3D Cultural Medallions, Active Route Pins, Nearby Stops & City Services
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    for (const m of markersRef.current) m.remove();
    markersRef.current = [];

    const addMarker = (lng: number, lat: number, el: HTMLElement, popupHtml?: string) => {
      const m = new maplibregl.Marker({ element: el }).setLngLat([lng, lat]);
      if (popupHtml) m.setPopup(new maplibregl.Popup({ offset: 14 }).setHTML(popupHtml));
      m.addTo(map);
      markersRef.current.push(m);
    };

    // Studio 3D Miniature Cultural Heritage Medallions (Apple Maps 3D craft, zero GPU cost!)
    if (layers.culture && !activeItinerary) {
      const showCompact = zoomBucket === 'far';
      const WIDE_ZOOM_FEATURED = new Set([
        'erciyes-dagi',
        'kayseri-kalesi',
        'hunat-hatun',
        'doner-kumbet',
        'talas-konaklari',
        'kultepe-kanis',
        'agirnas-sinan',
      ]);
      for (const lm of culturalLandmarks) {
        // Keep wide city view balanced across Kayseri; reveal all 14 monuments when zoomed in!
        if (showCompact && !WIDE_ZOOM_FEATURED.has(lm.id)) {
          continue;
        }
        const artSrc = getLandmark3DAsset(lm.id);
        const el = document.createElement('button');
        el.type = 'button';
        el.title = `${lm.name} (${lm.era})`;
        el.style.cssText = `display:inline-flex;flex-direction:column;align-items:center;gap:2px;background:transparent;border:none;padding:0;cursor:pointer;`;
        el.innerHTML = `
          <div style="width:${showCompact ? 40 : 48}px;height:${showCompact ? 40 : 48}px;border-radius:14px;background:${isDark ? 'rgba(18,22,32,0.88)' : 'rgba(255,255,255,0.94)'};border:1.5px solid rgba(255,179,0,0.72);box-shadow:0 8px 20px rgba(0,0,0,${isDark ? '0.52' : '0.2'});display:flex;align-items:center;justify-content:center;padding:3px;backdrop-filter:blur(10px);transition:transform 160ms ease;">
            <img src="${artSrc}" alt="${lm.shortName}" style="width:100%;height:100%;object-fit:contain;filter:drop-shadow(0 3px 5px rgba(0,0,0,0.35));pointer-events:none;" />
          </div>
          <span style="padding:2px 7px;border-radius:999px;background:${isDark ? 'rgba(13,16,24,0.92)' : 'rgba(255,255,255,0.96)'};color:${isDark ? '#F5F7FB' : '#0D1016'};border:1px solid ${isDark ? 'rgba(255,255,255,0.14)' : 'rgba(13,16,22,0.12)'};box-shadow:0 3px 10px rgba(0,0,0,0.22);font-family:'Plus Jakarta Sans',sans-serif;font-size:10px;font-weight:800;white-space:nowrap;">${lm.shortName}</span>
        `;
        el.onclick = () => {
          const pop = new maplibregl.Popup({ offset: 18 })
            .setLngLat([lm.lng, lm.lat])
            .setHTML(
              `<div style="font-size:12px;max-width:248px">
                <div style="display:flex;align-items:center;gap:10px;margin-bottom:6px">
                  <img src="${artSrc}" alt="${lm.name}" style="width:54px;height:54px;object-fit:contain;flex-shrink:0;filter:drop-shadow(0 6px 12px rgba(0,0,0,0.35))" />
                  <div style="min-width:0">
                    <div style="font-size:9.5px;font-weight:800;text-transform:uppercase;letter-spacing:.06em;color:#D97706">${lm.era}</div>
                    <div style="font-weight:800;font-size:13px;line-height:1.25;margin-top:2px">${lm.name}</div>
                  </div>
                </div>
                <div style="opacity:.84;font-size:11px;line-height:1.45">${lm.story}</div>
                <div style="font-size:10.5px;opacity:.7;margin-top:5px">Durak: ${lm.nearestStop}</div>
                <button id="rota-culture-go" style="margin-top:8px;background:#FFB300;color:#0B0D12;border:none;border-radius:10px;padding:7px 10px;font-size:11px;font-weight:800;cursor:pointer;width:100%">Toplu Taşımayla Git →</button>
              </div>`,
            )
            .addTo(map);
          setTimeout(() => {
            pop.getElement()?.querySelector('#rota-culture-go')?.addEventListener('click', () => {
              onRouteToPoint?.({ lat: lm.lat, lng: lm.lng, name: lm.name });
              pop.remove();
            });
          }, 20);
        };
        addMarker(lm.lng, lm.lat, el);
      }
    }

    // Active Route Start / Transfer Boarding / Destination Markers
    if (activeItinerary) {
      activeItinerary.legs.forEach((leg, i) => {
        if (i === 0) {
          const startEl = document.createElement('div');
          startEl.innerHTML = `<div style="width:16px;height:16px;border-radius:999px;background:#FFB300;border:3px solid #fff;box-shadow:0 4px 12px rgba(0,0,0,.4);"></div>`;
          addMarker(leg.from.lng, leg.from.lat, startEl, `<div style="font-size:12px;font-weight:800">Başlangıç · ${leg.from.name}</div>`);
        }
        if (leg.mode !== 'WALK') {
          const color = getLineColor(leg.lineCode, leg.mode);
          const boardEl = document.createElement('div');
          boardEl.innerHTML = `<div style="background:${color};color:#fff;font-family:'JetBrains Mono',monospace;font-size:11px;font-weight:800;padding:3px 9px;border-radius:999px;border:2px solid #fff;box-shadow:0 5px 16px ${color}66;">${leg.lineCode}</div>`;
          addMarker(
            leg.from.lng,
            leg.from.lat,
            boardEl,
            `<div style="font-size:12px"><b>${leg.lineCode} Biniş</b><br/>${leg.from.name} · ${leg.startTime}</div>`,
          );
        }
        if (i === activeItinerary.legs.length - 1) {
          const endEl = document.createElement('div');
          endEl.innerHTML = `<div style="position:relative;width:20px;height:20px;display:flex;align-items:center;justify-content:center;">
            <span class="live-radar-ring" style="position:absolute;inset:0;border-radius:999px;background:#FF3B4D;"></span>
            <span style="position:relative;width:15px;height:15px;border-radius:999px;background:#FF3B4D;border:3px solid #fff;box-shadow:0 4px 14px rgba(255,59,77,.55);"></span>
          </div>`;
          addMarker(leg.to.lng, leg.to.lat, endEl, `<div style="font-size:12px;font-weight:800">Varış · ${leg.to.name} (${leg.endTime})</div>`);
        }
      });
    }

    if (!activeItinerary) {
      const radarCodes = new Set([
        radarHighlight?.nearestTram?.stop.code ?? '',
        radarHighlight?.nearestBus?.stop.code ?? '',
      ]);
      for (const st of nearbyStops.slice(0, 14)) {
        if (radarCodes.has(st.code)) continue;
        const isTram = st.type === 'TRAMVAY';
        const el = document.createElement('button');
        el.type = 'button';
        el.title = st.name;
        el.style.cssText = `width:${isTram ? 14 : 11}px;height:${isTram ? 14 : 11}px;border-radius:999px;background:${isTram ? '#D92027' : '#0EA5E9'};border:2.5px solid #fff;box-shadow:0 2px 8px rgba(0,0,0,.35);cursor:pointer;`;
        el.onclick = () => onSelectStop?.(st);
        addMarker(st.lng, st.lat, el);
      }
    }

    const createServicePin = (
      pt: { lat: number; lng: number; name: string; sub?: string },
      badge: string,
      bg: string,
    ) => {
      const el = document.createElement('button');
      el.type = 'button';
      el.style.cssText = `background:${bg};color:#fff;font-family:'JetBrains Mono',monospace;font-size:10px;font-weight:800;padding:3px 7px;border-radius:999px;border:1.5px solid #fff;box-shadow:0 4px 12px rgba(0,0,0,.28);cursor:pointer;`;
      el.textContent = badge;
      el.onclick = () => {
        if (!onRouteToPoint) return;
        const pop = new maplibregl.Popup({ offset: 14 })
          .setLngLat([pt.lng, pt.lat])
          .setHTML(
            `<div style="font-size:12px;max-width:220px">
              <div style="font-weight:800;margin-bottom:3px">${pt.name}</div>
              ${pt.sub ? `<div style="opacity:.75;font-size:11px;margin-bottom:8px">${pt.sub}</div>` : ''}
              <button id="rota-go-btn" style="background:#FFB300;color:#0B0D12;border:none;border-radius:10px;padding:6px 10px;font-size:11px;font-weight:800;cursor:pointer;width:100%">Toplu Taşımayla Git →</button>
            </div>`,
          )
          .addTo(map);
        setTimeout(() => {
          pop.getElement()?.querySelector('#rota-go-btn')?.addEventListener('click', () => {
            onRouteToPoint({ lat: pt.lat, lng: pt.lng, name: pt.name });
            pop.remove();
          });
        }, 20);
      };
      addMarker(pt.lng, pt.lat, el);
    };

    if (layers.parking) {
      for (const p of parkingPoints.slice(0, 60)) {
        createServicePin(
          { lat: p.lat, lng: p.lng, name: p.name, sub: `${p.primaryInfo} ${p.secondaryInfo}`.trim() },
          p.available !== null ? `P ${p.available}` : 'P',
          '#1F6FB2',
        );
      }
    }
    if (layers.pharmacy) {
      for (const p of pharmacyPoints.slice(0, 50)) {
        createServicePin({ lat: p.lat, lng: p.lng, name: p.name, sub: p.address || p.phone }, 'E', '#FF3B4D');
      }
    }
    if (layers.ticket) {
      for (const p of ticketPoints.slice(0, 50)) {
        createServicePin({ lat: p.lat, lng: p.lng, name: p.name, sub: p.address }, 'GİŞE', '#0E7490');
      }
    }
    if (layers.kart38) {
      const prioritized = [...kart38Points].sort((a, b) => Number(b.isKiosk) - Number(a.isKiosk)).slice(0, 90);
      for (const k of prioritized) {
        createServicePin(
          { lat: k.lat, lng: k.lng, name: k.name, sub: k.address || (k.isKiosk ? 'Kart38 Kiosk' : 'Yetkili Bayi') },
          k.isKiosk ? 'K38' : 'B',
          k.isKiosk ? '#FFB300' : '#4E5660',
        );
      }
    }
  }, [
    activeItinerary,
    nearbyStops,
    layers,
    kart38Points,
    parkingPoints,
    pharmacyPoints,
    ticketPoints,
    culturalLandmarks,
    radarSig,
    zoomBucket,
    isDark,
    onSelectStop,
    onRouteToPoint,
  ]);

  const jumpCamera = (preset: (typeof CAMERA_PRESETS)[number]) => {
    mapRef.current?.flyTo({
      center: preset.center,
      zoom: preset.zoom,
      pitch: viewMode === '3d' ? preset.pitch : 0,
      bearing: viewMode === '3d' ? preset.bearing : 0,
      duration: 950,
    });
  };

  return (
    <div className="relative w-full h-full">
      <div ref={containerRef} className="w-full h-full" />

      {/* Clean Kayseri Quick Camera Presets */}
      <motion.div
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        className="hidden md:flex items-center gap-1.5 absolute bottom-5 right-14 z-10 p-1.5 rounded-full liquid-glass"
      >
        {CAMERA_PRESETS.map((p) => {
          const Icon = p.icon;
          return (
            <motion.button
              key={p.id}
              type="button"
              whileHover={{ y: -1 }}
              whileTap={{ scale: 0.94 }}
              onClick={() => jumpCamera(p)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-[11px] font-extrabold text-[var(--ink-primary)] hover:bg-[var(--bg-subtle)] transition-colors"
            >
              <Icon className="w-3.5 h-3.5 text-[var(--amber-ink)]" />
              <span>{p.label}</span>
            </motion.button>
          );
        })}
      </motion.div>
    </div>
  );
}
