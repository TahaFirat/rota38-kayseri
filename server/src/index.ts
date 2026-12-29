import compression from 'compression';
import cors from 'cors';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { TransitDatabase } from './db/database.js';
import { createApiRouter } from './routes/api.js';
import { isTitanBridgeAvailable } from './routing/titanBridge.js';
import { SyncService } from './sync/syncService.js';

const PORT = Number(process.env.PORT ?? 3801);
const __dirname = path.dirname(fileURLToPath(import.meta.url));

const db = new TransitDatabase();
const sync = new SyncService(db, isTitanBridgeAvailable);

const app = express();
app.use(cors());
app.use(compression());
app.use(express.json({ limit: '1mb' }));

app.use('/api', createApiRouter(db, sync));

// Serve built client in production mode if present
function resolveClientDist(): string | null {
  let cur = __dirname;
  for (let i = 0; i < 6; i++) {
    const cand = path.join(cur, 'client', 'dist');
    if (fs.existsSync(path.join(cand, 'index.html'))) return cand;
    cur = path.dirname(cur);
  }
  return null;
}
const clientDist = resolveClientDist();
if (clientDist) {
  app.use(
    express.static(clientDist, {
      setHeaders: (res, filePath) => {
        if (filePath.endsWith('index.html') || filePath.endsWith('sw.js') || filePath.endsWith('registerSW.js')) {
          res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
        }
      },
    }),
  );
  app.get('/{*splat}', (req, res, next) => {
    if (req.path.startsWith('/api')) return next();
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    res.sendFile(path.join(clientDist, 'index.html'));
  });
}

app.listen(PORT, '127.0.0.1', () => {
  console.log(`[Rota38 Server] http://127.0.0.1:${PORT} | TITAN bridge: ${isTitanBridgeAvailable() ? 'READY' : 'TS-FALLBACK'}`);
  // Kick off non-blocking two-phase official Kayseri transit sync
  void sync.startSync(false);
});
