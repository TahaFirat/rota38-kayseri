import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import type {
  Announcement,
  GeoPoint,
  Kart38Point,
  LineStopEntry,
  LineSummary,
  SchedulePlan,
  Stop,
  StopLineSummary,
  StopType,
} from '../../../shared/types.js';
import { haversineMeters, makeStopKey } from '../utils/geo.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
function resolveServerRoot(): string {
  let cur = __dirname;
  for (let i = 0; i < 6; i++) {
    if (fs.existsSync(path.join(cur, 'package.json'))) return cur;
    cur = path.dirname(cur);
  }
  return path.resolve(__dirname, '../..');
}
const DATA_DIR = path.join(resolveServerRoot(), 'data');
const DB_PATH = path.join(DATA_DIR, 'kayseri.db');

export interface GraphLinePattern {
  lineCode: string;
  lineName: string;
  type: StopType;
  direction: 1 | 2;
  directionLabel: string;
  stops: Array<{
    seq: number;
    stopKey: string;
    code: string;
    type: StopType;
    name: string;
    lat: number;
    lng: number;
    cumDistM: number;
    estOffsetSec: number;
  }>;
  departuresWeekdayMin: number[];
  departuresSaturdayMin: number[];
  departuresSundayMin: number[];
}

export interface TransitGraphSnapshot {
  version: number;
  stopsByKey: Map<string, Stop>;
  stopsList: Stop[];
  patternsById: Map<string, GraphLinePattern>;
  patternsByStopKey: Map<string, Array<{ patternId: string; seq: number }>>;
  footpathsByStopKey: Map<string, Array<{ toKey: string; distanceM: number }>>;
  linesByCode: Map<string, LineSummary>;
}

export class TransitDatabase {
  private db: DatabaseSync;
  private graphVersion = 0;
  private cachedGraph: TransitGraphSnapshot | null = null;

  constructor(dbPath: string = DB_PATH) {
    if (dbPath !== ':memory:') {
      fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    }
    this.db = new DatabaseSync(dbPath);
    this.initSchema();
    this.applyV2Migrations();
  }

  private initSchema(): void {
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = NORMAL;

      CREATE TABLE IF NOT EXISTS stops (
        key TEXT PRIMARY KEY,
        code TEXT NOT NULL,
        type TEXT NOT NULL,
        name TEXT NOT NULL,
        lat REAL NOT NULL,
        lng REAL NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_stops_geo ON stops(lat, lng);
      CREATE INDEX IF NOT EXISTS idx_stops_name ON stops(name);

      CREATE TABLE IF NOT EXISTS lines (
        code TEXT PRIMARY KEY,
        type TEXT NOT NULL,
        name TEXT NOT NULL,
        dir1_label TEXT NOT NULL DEFAULT '',
        dir2_label TEXT NOT NULL DEFAULT '',
        stop_count_1 INTEGER NOT NULL DEFAULT 0,
        stop_count_2 INTEGER NOT NULL DEFAULT 0,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS line_stops (
        line_code TEXT NOT NULL,
        direction INTEGER NOT NULL,
        seq INTEGER NOT NULL,
        stop_key TEXT NOT NULL,
        stop_code TEXT NOT NULL,
        stop_type TEXT NOT NULL,
        stop_name TEXT NOT NULL,
        lat REAL NOT NULL,
        lng REAL NOT NULL,
        cum_dist_m REAL NOT NULL,
        est_offset_sec INTEGER NOT NULL,
        PRIMARY KEY (line_code, direction, seq)
      );
      CREATE INDEX IF NOT EXISTS idx_line_stops_stop_key ON line_stops(stop_key);

      CREATE TABLE IF NOT EXISTS line_shapes (
        line_code TEXT NOT NULL,
        direction INTEGER NOT NULL,
        coords_json TEXT NOT NULL,
        PRIMARY KEY (line_code, direction)
      );

      CREATE TABLE IF NOT EXISTS line_schedules (
        line_code TEXT NOT NULL,
        direction INTEGER NOT NULL,
        weekday_json TEXT NOT NULL,
        saturday_json TEXT NOT NULL,
        sunday_json TEXT NOT NULL,
        PRIMARY KEY (line_code, direction)
      );

      CREATE TABLE IF NOT EXISTS transfer_footpaths (
        from_key TEXT NOT NULL,
        to_key TEXT NOT NULL,
        distance_m REAL NOT NULL,
        PRIMARY KEY (from_key, to_key)
      );
      CREATE INDEX IF NOT EXISTS idx_footpaths_from ON transfer_footpaths(from_key);

      CREATE TABLE IF NOT EXISTS kart38_points (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        address TEXT NOT NULL,
        lat REAL NOT NULL,
        lng REAL NOT NULL,
        is_kiosk INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS announcements (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        date TEXT NOT NULL,
        url TEXT NOT NULL,
        category TEXT NOT NULL,
        affected_lines_json TEXT NOT NULL,
        summary TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS sync_meta (
        k TEXT PRIMARY KEY,
        v TEXT NOT NULL
      );
    `);
  }

  private applyV2Migrations(): void {
    // 1. Recalibrate BUS stop offsets once using live KBB telemetry (23-28 km/h commercial speed)
    if (this.getMeta('offsets_v2_calibrated') !== '1') {
      const busRowCount = (
        this.db
          .prepare(`SELECT COUNT(*) AS c FROM line_stops WHERE stop_type = 'BUS'`)
          .get() as { c: number }
      ).c;
      if (busRowCount > 0) {
        this.db.exec(`
          UPDATE line_stops
          SET est_offset_sec = CASE
            WHEN seq = 0 THEN 0
            ELSE CAST(ROUND(cum_dist_m / 7.2 + seq * 6.5) AS INTEGER)
          END
          WHERE line_code IN (SELECT code FROM lines WHERE type = 'BUS')
        `);
        this.setMeta('offsets_v2_calibrated', '1');
        this.invalidateGraph();
      }
    }

    // 2. Ensure Erciyes Campus mega-hub footpaths connect #926 Tip Fakultesi Son Durak, #916 Tip Fakultesi,
    //    T2 Hastaneler/Erciyes Uni., and nearby faculty stops smoothly up to 620m
    if (this.getMeta('campus_hub_footpaths_v2') !== '1') {
      const campusStops = this.db
        .prepare(`
          SELECT key, lat, lng FROM stops
          WHERE lat BETWEEN 38.699 AND 38.715 AND lng BETWEEN 35.518 AND 35.546
        `)
        .all() as Array<{ key: string; lat: number; lng: number }>;
      if (campusStops.length > 0) {
        const ins = this.db.prepare(
          'INSERT OR IGNORE INTO transfer_footpaths (from_key, to_key, distance_m) VALUES (?, ?, ?)',
        );
        this.db.exec('BEGIN');
        try {
          for (let i = 0; i < campusStops.length; i++) {
            for (let j = 0; j < campusStops.length; j++) {
              if (i === j) continue;
              const a = campusStops[i];
              const b = campusStops[j];
              const d = haversineMeters(a.lat, a.lng, b.lat, b.lng);
              if (d <= 620) {
                ins.run(a.key, b.key, Math.round(d));
              }
            }
          }
          this.db.exec('COMMIT');
        } catch (err) {
          this.db.exec('ROLLBACK');
          throw err;
        }
        this.setMeta('campus_hub_footpaths_v2', '1');
        this.invalidateGraph();
      }
    }

    // 3. Complete bidirectional Tram <-> Bus multimodal interchange footpaths (up to 480m)
    //    Guarantees ALL 151 Kayseray tram stations link cleanly to EVERY nearby bus stop (e.g. Yazı Bağları <-> Girne Şehitler!)
    if (this.getMeta('tram_bus_interchange_v3') !== '1') {
      const tramStops = this.db
        .prepare(`SELECT key, lat, lng FROM stops WHERE type = 'TRAMVAY'`)
        .all() as Array<{ key: string; lat: number; lng: number }>;
      const busStops = this.db
        .prepare(`SELECT key, lat, lng FROM stops WHERE type = 'BUS'`)
        .all() as Array<{ key: string; lat: number; lng: number }>;

      if (tramStops.length > 0 && busStops.length > 0) {
        const ins = this.db.prepare(
          'INSERT OR IGNORE INTO transfer_footpaths (from_key, to_key, distance_m) VALUES (?, ?, ?)',
        );
        this.db.exec('BEGIN');
        try {
          for (const ts of tramStops) {
            const nearBuses: Array<{ key: string; dist: number }> = [];
            for (const bs of busStops) {
              if (Math.abs(ts.lat - bs.lat) > 0.0055 || Math.abs(ts.lng - bs.lng) > 0.0065) continue;
              const d = haversineMeters(ts.lat, ts.lng, bs.lat, bs.lng);
              if (d <= 480) nearBuses.push({ key: bs.key, dist: Math.round(d) });
            }
            nearBuses.sort((a, b) => a.dist - b.dist);
            for (const nb of nearBuses.slice(0, 24)) {
              ins.run(ts.key, nb.key, nb.dist);
              ins.run(nb.key, ts.key, nb.dist);
            }
            // Also guarantee all sibling/crossing tram platforms within 260m link bidirectionally
            for (const other of tramStops) {
              if (other.key === ts.key) continue;
              const d = haversineMeters(ts.lat, ts.lng, other.lat, other.lng);
              if (d <= 260) {
                ins.run(ts.key, other.key, Math.round(d));
              }
            }
          }
          this.db.exec('COMMIT');
        } catch (err) {
          this.db.exec('ROLLBACK');
          throw err;
        }
        this.setMeta('tram_bus_interchange_v3', '1');
        this.invalidateGraph();
      }
    }
  }

  public invalidateGraph(): void {
    this.graphVersion++;
    this.cachedGraph = null;
  }

  public getMeta(key: string): string | null {
    const row = this.db.prepare('SELECT v FROM sync_meta WHERE k = ?').get(key) as
      | { v: string }
      | undefined;
    return row ? row.v : null;
  }

  public setMeta(key: string, value: string): void {
    this.db
      .prepare('INSERT INTO sync_meta (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v')
      .run(key, value);
  }

  public upsertStops(stops: Stop[]): void {
    if (stops.length === 0) return;
    const now = new Date().toISOString();
    const stmt = this.db.prepare(`
      INSERT INTO stops (key, code, type, name, lat, lng, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(key) DO UPDATE SET
        name = excluded.name,
        lat = excluded.lat,
        lng = excluded.lng,
        updated_at = excluded.updated_at
    `);
    this.db.exec('BEGIN');
    try {
      for (const s of stops) {
        const key = makeStopKey(s.type, s.code);
        stmt.run(key, s.code.trim(), s.type, s.name.trim(), s.lat, s.lng, now);
      }
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
    this.invalidateGraph();
  }

  public upsertLineDirection(params: {
    code: string;
    type: StopType;
    name: string;
    direction: 1 | 2;
    directionLabel: string;
    stops: LineStopEntry[];
    coordinates: GeoPoint[];
    schedulePlan: SchedulePlan;
  }): void {
    const now = new Date().toISOString();
    const existing = this.db
      .prepare('SELECT code, type, name, dir1_label, dir2_label, stop_count_1, stop_count_2 FROM lines WHERE code = ?')
      .get(params.code) as
      | {
          code: string;
          type: string;
          name: string;
          dir1_label: string;
          dir2_label: string;
          stop_count_1: number;
          stop_count_2: number;
        }
      | undefined;

    const dir1Label = params.direction === 1 ? params.directionLabel : existing?.dir1_label ?? '';
    const dir2Label = params.direction === 2 ? params.directionLabel : existing?.dir2_label ?? '';
    const stopCount1 = params.direction === 1 ? params.stops.length : existing?.stop_count_1 ?? 0;
    const stopCount2 = params.direction === 2 ? params.stops.length : existing?.stop_count_2 ?? 0;
    const finalName = params.name || existing?.name || params.code;

    this.db.exec('BEGIN');
    try {
      this.db
        .prepare(`
          INSERT INTO lines (code, type, name, dir1_label, dir2_label, stop_count_1, stop_count_2, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(code) DO UPDATE SET
            type = excluded.type,
            name = excluded.name,
            dir1_label = excluded.dir1_label,
            dir2_label = excluded.dir2_label,
            stop_count_1 = excluded.stop_count_1,
            stop_count_2 = excluded.stop_count_2,
            updated_at = excluded.updated_at
        `)
        .run(params.code, params.type, finalName, dir1Label, dir2Label, stopCount1, stopCount2, now);

      this.db
        .prepare('DELETE FROM line_stops WHERE line_code = ? AND direction = ?')
        .run(params.code, params.direction);

      const insStop = this.db.prepare(`
        INSERT INTO line_stops (line_code, direction, seq, stop_key, stop_code, stop_type, stop_name, lat, lng, cum_dist_m, est_offset_sec)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      const insStopCatalog = this.db.prepare(`
        INSERT INTO stops (key, code, type, name, lat, lng, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(key) DO UPDATE SET
          name = excluded.name,
          lat = excluded.lat,
          lng = excluded.lng,
          updated_at = excluded.updated_at
      `);

      for (const st of params.stops) {
        const key = makeStopKey(st.type, st.code);
        insStop.run(
          params.code,
          params.direction,
          st.seq,
          key,
          st.code,
          st.type,
          st.name,
          st.lat,
          st.lng,
          st.cumDistM,
          st.estOffsetSec,
        );
        insStopCatalog.run(key, st.code, st.type, st.name, st.lat, st.lng, now);
      }

      this.db
        .prepare(`
          INSERT INTO line_shapes (line_code, direction, coords_json)
          VALUES (?, ?, ?)
          ON CONFLICT(line_code, direction) DO UPDATE SET coords_json = excluded.coords_json
        `)
        .run(params.code, params.direction, JSON.stringify(params.coordinates));

      this.db
        .prepare(`
          INSERT INTO line_schedules (line_code, direction, weekday_json, saturday_json, sunday_json)
          VALUES (?, ?, ?, ?, ?)
          ON CONFLICT(line_code, direction) DO UPDATE SET
            weekday_json = excluded.weekday_json,
            saturday_json = excluded.saturday_json,
            sunday_json = excluded.sunday_json
        `)
        .run(
          params.code,
          params.direction,
          JSON.stringify(params.schedulePlan.weekday),
          JSON.stringify(params.schedulePlan.saturday),
          JSON.stringify(params.schedulePlan.sunday),
        );

      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }

    this.invalidateGraph();
  }

  public rebuildFootpaths(maxDistanceMeters: number = 420): number {
    const stops = this.db
      .prepare('SELECT key, lat, lng FROM stops')
      .all() as Array<{ key: string; lat: number; lng: number }>;

    // Spatial bucket grid (~0.0045 deg ~ 500m) for O(N) neighbor computation
    const cellSize = 0.0045;
    const grid = new Map<string, Array<{ key: string; lat: number; lng: number }>>();
    for (const s of stops) {
      const gx = Math.floor(s.lat / cellSize);
      const gy = Math.floor(s.lng / cellSize);
      const gk = `${gx}:${gy}`;
      let list = grid.get(gk);
      if (!list) {
        list = [];
        grid.set(gk, list);
      }
      list.push(s);
    }

    this.db.exec('BEGIN');
    let count = 0;
    try {
      this.db.exec('DELETE FROM transfer_footpaths');
      const ins = this.db.prepare(
        'INSERT OR IGNORE INTO transfer_footpaths (from_key, to_key, distance_m) VALUES (?, ?, ?)',
      );

      for (const s of stops) {
        const gx = Math.floor(s.lat / cellSize);
        const gy = Math.floor(s.lng / cellSize);
        const neighbors: Array<{ key: string; dist: number }> = [];

        for (let dx = -1; dx <= 1; dx++) {
          for (let dy = -1; dy <= 1; dy++) {
            const bucket = grid.get(`${gx + dx}:${gy + dy}`);
            if (!bucket) continue;
            for (const other of bucket) {
              if (other.key === s.key) continue;
              const d = haversineMeters(s.lat, s.lng, other.lat, other.lng);
              if (d <= maxDistanceMeters) {
                neighbors.push({ key: other.key, dist: Math.round(d) });
              }
            }
          }
        }

        neighbors.sort((a, b) => a.dist - b.dist);
        const capped = neighbors.slice(0, 14);
        for (const n of capped) {
          ins.run(s.key, n.key, n.dist);
          count++;
        }
      }
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }

    this.invalidateGraph();
    return count;
  }

  public replaceKart38Points(points: Kart38Point[]): void {
    this.db.exec('BEGIN');
    try {
      this.db.exec('DELETE FROM kart38_points');
      const ins = this.db.prepare(
        'INSERT INTO kart38_points (id, name, address, lat, lng, is_kiosk) VALUES (?, ?, ?, ?, ?, ?)',
      );
      for (const p of points) {
        ins.run(p.id, p.name, p.address, p.lat, p.lng, p.isKiosk ? 1 : 0);
      }
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  public getKart38Points(): Kart38Point[] {
    const rows = this.db
      .prepare('SELECT id, name, address, lat, lng, is_kiosk FROM kart38_points ORDER BY name ASC')
      .all() as Array<{
      id: string;
      name: string;
      address: string;
      lat: number;
      lng: number;
      is_kiosk: number;
    }>;
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      address: r.address,
      lat: r.lat,
      lng: r.lng,
      isKiosk: r.is_kiosk === 1,
    }));
  }

  public replaceAnnouncements(items: Announcement[]): void {
    this.db.exec('BEGIN');
    try {
      this.db.exec('DELETE FROM announcements');
      const ins = this.db.prepare(
        'INSERT INTO announcements (id, title, date, url, category, affected_lines_json, summary) VALUES (?, ?, ?, ?, ?, ?, ?)',
      );
      for (const a of items) {
        ins.run(a.id, a.title, a.date, a.url, a.category, JSON.stringify(a.affectedLines), a.summary);
      }
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  public getAnnouncements(lineCode?: string): Announcement[] {
    const rows = this.db
      .prepare('SELECT id, title, date, url, category, affected_lines_json, summary FROM announcements')
      .all() as Array<{
      id: string;
      title: string;
      date: string;
      url: string;
      category: 'duyuru' | 'haber';
      affected_lines_json: string;
      summary: string;
    }>;
    const all = rows.map((r) => ({
      id: r.id,
      title: r.title,
      date: r.date,
      url: r.url,
      category: r.category,
      affectedLines: JSON.parse(r.affected_lines_json) as string[],
      summary: r.summary,
    }));
    if (!lineCode) return all;
    const upper = lineCode.toUpperCase();
    return all.filter((a) => a.affectedLines.includes(upper));
  }

  public getCounts(): {
    stopsCount: number;
    tramLinesCount: number;
    busLinesCount: number;
    kart38Count: number;
    announcementsCount: number;
    footpathsCount: number;
  } {
    const q = (sql: string) => (this.db.prepare(sql).get() as { c: number }).c;
    return {
      stopsCount: q('SELECT COUNT(*) AS c FROM stops'),
      tramLinesCount: q("SELECT COUNT(*) AS c FROM lines WHERE type = 'TRAMVAY'"),
      busLinesCount: q("SELECT COUNT(*) AS c FROM lines WHERE type = 'BUS'"),
      kart38Count: q('SELECT COUNT(*) AS c FROM kart38_points'),
      announcementsCount: q('SELECT COUNT(*) AS c FROM announcements'),
      footpathsCount: q('SELECT COUNT(*) AS c FROM transfer_footpaths'),
    };
  }

  public getAllLines(): LineSummary[] {
    const announcements = this.getAnnouncements();
    const countByLine = new Map<string, number>();
    for (const a of announcements) {
      for (const code of a.affectedLines) {
        countByLine.set(code, (countByLine.get(code) ?? 0) + 1);
      }
    }

    const rows = this.db
      .prepare(`
        SELECT code, type, name, dir1_label, dir2_label, stop_count_1, stop_count_2
        FROM lines
        ORDER BY CASE WHEN type = 'TRAMVAY' THEN 0 ELSE 1 END, CAST(code AS INTEGER), code
      `)
      .all() as Array<{
      code: string;
      type: StopType;
      name: string;
      dir1_label: string;
      dir2_label: string;
      stop_count_1: number;
      stop_count_2: number;
    }>;

    return rows.map((r) => ({
      code: r.code,
      type: r.type,
      name: r.name,
      dir1Label: r.dir1_label,
      dir2Label: r.dir2_label,
      stopCountDir1: r.stop_count_1,
      stopCountDir2: r.stop_count_2,
      announcementCount: countByLine.get(r.code.toUpperCase()) ?? 0,
    }));
  }

  public getLineStoredDetail(
    lineCode: string,
    direction: 1 | 2,
  ): {
    line: LineSummary;
    stops: LineStopEntry[];
    coordinates: GeoPoint[];
    schedulePlan: SchedulePlan;
  } | null {
    const lineRow = this.db
      .prepare('SELECT code, type, name, dir1_label, dir2_label, stop_count_1, stop_count_2 FROM lines WHERE code = ?')
      .get(lineCode) as
      | {
          code: string;
          type: StopType;
          name: string;
          dir1_label: string;
          dir2_label: string;
          stop_count_1: number;
          stop_count_2: number;
        }
      | undefined;

    if (!lineRow) return null;

    const stopRows = this.db
      .prepare(`
        SELECT seq, stop_code, stop_type, stop_name, lat, lng, cum_dist_m, est_offset_sec
        FROM line_stops
        WHERE line_code = ? AND direction = ?
        ORDER BY seq ASC
      `)
      .all(lineCode, direction) as Array<{
      seq: number;
      stop_code: string;
      stop_type: StopType;
      stop_name: string;
      lat: number;
      lng: number;
      cum_dist_m: number;
      est_offset_sec: number;
    }>;

    const shapeRow = this.db
      .prepare('SELECT coords_json FROM line_shapes WHERE line_code = ? AND direction = ?')
      .get(lineCode, direction) as { coords_json: string } | undefined;

    const schedRow = this.db
      .prepare('SELECT weekday_json, saturday_json, sunday_json FROM line_schedules WHERE line_code = ? AND direction = ?')
      .get(lineCode, direction) as
      | { weekday_json: string; saturday_json: string; sunday_json: string }
      | undefined;

    const annCount = this.getAnnouncements(lineCode).length;

    return {
      line: {
        code: lineRow.code,
        type: lineRow.type,
        name: lineRow.name,
        dir1Label: lineRow.dir1_label,
        dir2Label: lineRow.dir2_label,
        stopCountDir1: lineRow.stop_count_1,
        stopCountDir2: lineRow.stop_count_2,
        announcementCount: annCount,
      },
      stops: stopRows.map((r) => ({
        seq: r.seq,
        code: r.stop_code,
        type: r.stop_type,
        name: r.stop_name,
        lat: r.lat,
        lng: r.lng,
        cumDistM: r.cum_dist_m,
        estOffsetSec: r.est_offset_sec,
      })),
      coordinates: shapeRow ? (JSON.parse(shapeRow.coords_json) as GeoPoint[]) : [],
      schedulePlan: schedRow
        ? {
            weekday: JSON.parse(schedRow.weekday_json) as string[],
            saturday: JSON.parse(schedRow.saturday_json) as string[],
            sunday: JSON.parse(schedRow.sunday_json) as string[],
          }
        : { weekday: [], saturday: [], sunday: [] },
    };
  }

  public getLineShape(lineCode: string, direction: 1 | 2): GeoPoint[] {
    const row = this.db
      .prepare('SELECT coords_json FROM line_shapes WHERE line_code = ? AND direction = ?')
      .get(lineCode, direction) as { coords_json: string } | undefined;
    return row ? (JSON.parse(row.coords_json) as GeoPoint[]) : [];
  }

  public getStopsNearby(lat: number, lng: number, radiusM: number = 900, limit: number = 15): Stop[] {
    const dLat = radiusM / 111000 + 0.003;
    const dLng = radiusM / 86000 + 0.003;
    const rows = this.db
      .prepare('SELECT code, type, name, lat, lng FROM stops WHERE lat BETWEEN ? AND ? AND lng BETWEEN ? AND ?')
      .all(lat - dLat, lat + dLat, lng - dLng, lng + dLng) as Array<{
      code: string;
      type: StopType;
      name: string;
      lat: number;
      lng: number;
    }>;

    const withDist: Stop[] = [];
    for (const r of rows) {
      const dist = haversineMeters(lat, lng, r.lat, r.lng);
      if (dist <= radiusM) {
        withDist.push({
          code: r.code,
          type: r.type,
          name: r.name,
          lat: r.lat,
          lng: r.lng,
          distanceM: Math.round(dist),
        });
      }
    }
    withDist.sort((a, b) => (a.distanceM ?? 0) - (b.distanceM ?? 0));
    return withDist.slice(0, limit);
  }

  public getLinesForStopFromDb(stopType: StopType, stopCode: string): StopLineSummary[] {
    const key = makeStopKey(stopType, stopCode);
    const rows = this.db
      .prepare(`
        SELECT DISTINCT ls.line_code, ls.direction, l.name, l.type
        FROM line_stops ls
        JOIN lines l ON l.code = ls.line_code
        WHERE ls.stop_key = ?
        ORDER BY CASE WHEN l.type = 'TRAMVAY' THEN 0 ELSE 1 END, CAST(ls.line_code AS INTEGER), ls.line_code
      `)
      .all(key) as Array<{ line_code: string; direction: number; name: string; type: StopType }>;
    return rows.map((r) => ({
      code: r.line_code,
      name: r.name,
      type: r.type,
      direction: r.direction,
    }));
  }

  public searchLocalStopsAndLines(query: string): { stops: Stop[]; lines: StopLineSummary[] } {
    const q = query.trim();
    if (!q) return { stops: [], lines: [] };
    const like = `%${q}%`;

    const stopRows = this.db
      .prepare('SELECT code, type, name, lat, lng FROM stops WHERE name LIKE ? OR code LIKE ? LIMIT 14')
      .all(like, like) as Array<{ code: string; type: StopType; name: string; lat: number; lng: number }>;

    const lineRows = this.db
      .prepare(`
        SELECT code, name, type FROM lines
        WHERE code LIKE ? OR name LIKE ? OR dir1_label LIKE ? OR dir2_label LIKE ?
        ORDER BY CASE WHEN type = 'TRAMVAY' THEN 0 ELSE 1 END, CAST(code AS INTEGER), code
        LIMIT 14
      `)
      .all(like, like, like, like) as Array<{ code: string; name: string; type: StopType }>;

    return {
      stops: stopRows,
      lines: lineRows,
    };
  }

  public getGraphSnapshot(): TransitGraphSnapshot {
    if (this.cachedGraph && this.cachedGraph.version === this.graphVersion) {
      return this.cachedGraph;
    }

    const stopsByKey = new Map<string, Stop>();
    const stopsList: Stop[] = [];
    const stopRows = this.db
      .prepare('SELECT key, code, type, name, lat, lng FROM stops')
      .all() as Array<{ key: string; code: string; type: StopType; name: string; lat: number; lng: number }>;
    for (const r of stopRows) {
      const s: Stop = { code: r.code, type: r.type, name: r.name, lat: r.lat, lng: r.lng };
      stopsByKey.set(r.key, s);
      stopsList.push(s);
    }

    const linesByCode = new Map<string, LineSummary>();
    for (const l of this.getAllLines()) {
      linesByCode.set(l.code, l);
    }

    const schedMap = new Map<string, { w: number[]; sat: number[]; sun: number[] }>();
    const parseMins = (arrJson: string): number[] => {
      const arr = JSON.parse(arrJson) as string[];
      const out: number[] = [];
      for (const s of arr) {
        const m = s.trim().match(/^(\d{1,2}):(\d{2})$/);
        if (!m) continue;
        const mins = Number(m[1]) * 60 + Number(m[2]);
        if (!Number.isNaN(mins)) out.push(mins);
      }
      out.sort((a, b) => a - b);
      return out;
    };

    const schedRows = this.db
      .prepare('SELECT line_code, direction, weekday_json, saturday_json, sunday_json FROM line_schedules')
      .all() as Array<{
      line_code: string;
      direction: number;
      weekday_json: string;
      saturday_json: string;
      sunday_json: string;
    }>;
    for (const r of schedRows) {
      schedMap.set(`${r.line_code}:${r.direction}`, {
        w: parseMins(r.weekday_json),
        sat: parseMins(r.saturday_json),
        sun: parseMins(r.sunday_json),
      });
    }

    const patternsById = new Map<string, GraphLinePattern>();
    const patternsByStopKey = new Map<string, Array<{ patternId: string; seq: number }>>();

    const lsRows = this.db
      .prepare(`
        SELECT line_code, direction, seq, stop_key, stop_code, stop_type, stop_name, lat, lng, cum_dist_m, est_offset_sec
        FROM line_stops
        ORDER BY line_code, direction, seq ASC
      `)
      .all() as Array<{
      line_code: string;
      direction: 1 | 2;
      seq: number;
      stop_key: string;
      stop_code: string;
      stop_type: StopType;
      stop_name: string;
      lat: number;
      lng: number;
      cum_dist_m: number;
      est_offset_sec: number;
    }>;

    for (const r of lsRows) {
      const patternId = `${r.line_code}:${r.direction}`;
      let pat = patternsById.get(patternId);
      if (!pat) {
        const lineMeta = linesByCode.get(r.line_code);
        const sched = schedMap.get(patternId) ?? { w: [], sat: [], sun: [] };
        pat = {
          lineCode: r.line_code,
          lineName: lineMeta?.name ?? r.line_code,
          type: lineMeta?.type ?? r.stop_type,
          direction: r.direction,
          directionLabel:
            r.direction === 1 ? lineMeta?.dir1Label ?? '' : lineMeta?.dir2Label ?? '',
          stops: [],
          departuresWeekdayMin: sched.w,
          departuresSaturdayMin: sched.sat,
          departuresSundayMin: sched.sun,
        };
        patternsById.set(patternId, pat);
      }
      const seqIdx = pat.stops.length;
      pat.stops.push({
        seq: seqIdx,
        stopKey: r.stop_key,
        code: r.stop_code,
        type: r.stop_type,
        name: r.stop_name,
        lat: r.lat,
        lng: r.lng,
        cumDistM: r.cum_dist_m,
        estOffsetSec: r.est_offset_sec,
      });

      let pList = patternsByStopKey.get(r.stop_key);
      if (!pList) {
        pList = [];
        patternsByStopKey.set(r.stop_key, pList);
      }
      pList.push({ patternId, seq: seqIdx });
    }

    const footpathsByStopKey = new Map<string, Array<{ toKey: string; distanceM: number }>>();
    const fpRows = this.db
      .prepare('SELECT from_key, to_key, distance_m FROM transfer_footpaths')
      .all() as Array<{ from_key: string; to_key: string; distance_m: number }>;
    for (const r of fpRows) {
      let list = footpathsByStopKey.get(r.from_key);
      if (!list) {
        list = [];
        footpathsByStopKey.set(r.from_key, list);
      }
      list.push({ toKey: r.to_key, distanceM: r.distance_m });
    }

    this.cachedGraph = {
      version: this.graphVersion,
      stopsByKey,
      stopsList,
      patternsById,
      patternsByStopKey,
      footpathsByStopKey,
      linesByCode,
    };
    return this.cachedGraph;
  }
}
