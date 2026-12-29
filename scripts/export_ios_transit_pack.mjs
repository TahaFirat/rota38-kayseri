#!/usr/bin/env node
/**
 * Exports the full real synced Kayseri SQLite transit database + official cultural/fare/faculty data
 * into a compact gzipped bundle (client/public/data/kayseri-pack.json.gz) for 100% self-contained
 * on-device iOS routing & offline operation (zero external server required!).
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import {
  ERCIYES_FACULTIES,
  KAYSERI_CULTURAL_LANDMARKS,
  KAYSERI_QUICK_GUIDES,
  OFFICIAL_FARES,
  TRAM_LINE_COLORS,
  TRAM_LINE_NAMES,
} from '../server/dist/server/src/data/officialData.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const DB_PATH = path.join(ROOT, 'server', 'data', 'kayseri.db');
const OUT_DIR = path.join(ROOT, 'client', 'public', 'data');
const OUT_GZ = path.join(OUT_DIR, 'kayseri-pack.json.gz');

function parseHHMM(str) {
  const m = String(str || '').trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return null;
  const h = Number(m[1]);
  const mm = Number(m[2]);
  if (h < 0 || h > 23 || mm < 0 || mm > 59) return null;
  return h * 60 + mm;
}

function round5(n) {
  return Math.round(n * 1e5) / 1e5;
}

/** Ramer-Douglas-Peucker simplification for crisp yet ultra-compact map polylines */
function simplifyCoords(coords, tol = 0.00014) {
  if (!Array.isArray(coords) || coords.length <= 2) return coords || [];
  const tolSq = tol * tol;
  const keep = new Uint8Array(coords.length);
  keep[0] = 1;
  keep[coords.length - 1] = 1;
  const stack = [[0, coords.length - 1]];
  while (stack.length > 0) {
    const [a, b] = stack.pop();
    const ax = coords[a].lng;
    const ay = coords[a].lat;
    const bx = coords[b].lng;
    const by = coords[b].lat;
    const dx = bx - ax;
    const dy = by - ay;
    const lenSq = dx * dx + dy * dy;
    let maxD = 0;
    let maxIdx = -1;
    for (let i = a + 1; i < b; i++) {
      const px = coords[i].lng;
      const py = coords[i].lat;
      let dSq;
      if (lenSq === 0) {
        dSq = (px - ax) ** 2 + (py - ay) ** 2;
      } else {
        const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq));
        const cx = ax + t * dx;
        const cy = ay + t * dy;
        dSq = (px - cx) ** 2 + (py - cy) ** 2;
      }
      if (dSq > maxD) {
        maxD = dSq;
        maxIdx = i;
      }
    }
    if (maxD > tolSq && maxIdx !== -1) {
      keep[maxIdx] = 1;
      stack.push([a, maxIdx], [maxIdx, b]);
    }
  }
  const out = [];
  for (let i = 0; i < coords.length; i++) {
    if (keep[i]) out.push(round5(coords[i].lat), round5(coords[i].lng));
  }
  return out;
}

const db = new DatabaseSync(DB_PATH, { readOnly: true });

// 1. Stops
const stopRows = db.prepare('SELECT key, code, type, name, lat, lng FROM stops ORDER BY key').all();
const stopKeyToIdx = new Map();
const stops = [];
for (const s of stopRows) {
  const idx = stops.length;
  stopKeyToIdx.set(s.key, idx);
  stops.push([s.code, s.type === 'TRAMVAY' ? 1 : 0, s.name, round5(s.lat), round5(s.lng)]);
}

// 2. Lines
const lineRows = db
  .prepare('SELECT code, type, name, dir1_label, dir2_label, stop_count_1, stop_count_2 FROM lines ORDER BY type DESC, code')
  .all();
const lines = lineRows.map((l) => [
  l.code,
  l.type === 'TRAMVAY' ? 1 : 0,
  l.name,
  l.dir1_label || '',
  l.dir2_label || '',
  l.stop_count_1 || 0,
  l.stop_count_2 || 0,
]);

// 3. Schedules map
const schedRows = db
  .prepare('SELECT line_code, direction, weekday_json, saturday_json, sunday_json FROM line_schedules')
  .all();
const schedMap = new Map();
const toSortedMins = (jsonStr) => {
  try {
    const arr = JSON.parse(jsonStr || '[]');
    const set = new Set();
    for (const t of arr) {
      const m = parseHHMM(t);
      if (m !== null) set.add(m);
    }
    return [...set].sort((a, b) => a - b);
  } catch {
    return [];
  }
};
for (const r of schedRows) {
  schedMap.set(`${r.line_code}:${r.direction}`, [
    toSortedMins(r.weekday_json),
    toSortedMins(r.saturday_json),
    toSortedMins(r.sunday_json),
  ]);
}

// 4. Patterns (line_stops grouped by line_code + direction)
const lsRows = db
  .prepare(
    'SELECT line_code, direction, seq, stop_key, cum_dist_m, est_offset_sec FROM line_stops ORDER BY line_code, direction, seq',
  )
  .all();
const patBuckets = new Map();
for (const r of lsRows) {
  const stopIdx = stopKeyToIdx.get(r.stop_key);
  if (stopIdx === undefined) continue;
  const pid = `${r.line_code}:${r.direction}`;
  let bucket = patBuckets.get(pid);
  if (!bucket) {
    bucket = { lineCode: r.line_code, dir: r.direction, stopIdxs: [], cumDists: [], offsets: [] };
    patBuckets.set(pid, bucket);
  }
  bucket.stopIdxs.push(stopIdx);
  bucket.cumDists.push(Math.round(r.cum_dist_m || 0));
  bucket.offsets.push(Math.round(r.est_offset_sec || 0));
}

const patterns = [];
for (const [pid, b] of patBuckets) {
  const sc = schedMap.get(pid) || [[], [], []];
  patterns.push([b.lineCode, b.dir, b.stopIdxs, b.cumDists, b.offsets, sc[0], sc[1], sc[2]]);
}

// 5. Simplified line shapes
const shapeRows = db.prepare('SELECT line_code, direction, coords_json FROM line_shapes').all();
const shapes = {};
for (const r of shapeRows) {
  try {
    const raw = JSON.parse(r.coords_json || '[]');
    const simplified = simplifyCoords(raw, r.line_code.startsWith('T') ? 0.00008 : 0.00018);
    if (simplified.length >= 4) {
      shapes[`${r.line_code}:${r.direction}`] = simplified;
    }
  } catch {
    // skip invalid shape
  }
}

// 6. Transfer footpaths (compact flat triples: [fromIdx, toIdx, distM])
const fpRows = db
  .prepare('SELECT from_key, to_key, distance_m FROM transfer_footpaths WHERE distance_m <= 485')
  .all();
const footpaths = [];
for (const r of fpRows) {
  const fi = stopKeyToIdx.get(r.from_key);
  const ti = stopKeyToIdx.get(r.to_key);
  if (fi !== undefined && ti !== undefined) {
    footpaths.push(fi, ti, Math.round(r.distance_m));
  }
}

// 7. Kart38 & Announcements
const kart38 = db
  .prepare('SELECT id, name, address, lat, lng, is_kiosk FROM kart38_points')
  .all()
  .map((k) => ({
    id: k.id,
    name: k.name,
    address: k.address,
    lat: round5(k.lat),
    lng: round5(k.lng),
    isKiosk: Boolean(k.is_kiosk),
  }));

const announcements = db
  .prepare('SELECT id, title, date, url, category, affected_lines_json, summary FROM announcements')
  .all()
  .map((a) => ({
    id: a.id,
    title: a.title,
    date: a.date,
    url: a.url,
    category: a.category,
    affectedLines: JSON.parse(a.affected_lines_json || '[]'),
    summary: a.summary,
  }));

const pack = {
  v: 1,
  exportedAt: new Date().toISOString(),
  stops,
  lines,
  patterns,
  shapes,
  footpaths,
  kart38,
  announcements,
  fares: OFFICIAL_FARES,
  guides: KAYSERI_QUICK_GUIDES,
  faculties: ERCIYES_FACULTIES,
  landmarks: KAYSERI_CULTURAL_LANDMARKS,
  tramColors: TRAM_LINE_COLORS,
  tramNames: TRAM_LINE_NAMES,
};

fs.mkdirSync(OUT_DIR, { recursive: true });
const rawJson = Buffer.from(JSON.stringify(pack), 'utf8');
const gz = zlib.gzipSync(rawJson, { level: 9 });
fs.writeFileSync(OUT_GZ, gz);

console.log(
  `[Rota38 iOS Pack] Exported ${stops.length} stops, ${lines.length} lines, ${patterns.length} patterns, ` +
    `${Object.keys(shapes).length} shapes, ${footpaths.length / 3} footpaths, ${kart38.length} Kart38 points.`,
);
console.log(
  `[Rota38 iOS Pack] Raw JSON: ${(rawJson.length / 1024 / 1024).toFixed(2)} MB -> Gzipped: ${(gz.length / 1024 / 1024).toFixed(2)} MB -> ${OUT_GZ}`,
);
