import { TransitDatabase } from '../db/database.js';
import { isTitanBridgeAvailable } from '../routing/titanBridge.js';
import { SyncService } from './syncService.js';

const db = new TransitDatabase();
const sync = new SyncService(db, isTitanBridgeAvailable);

console.log('[Rota38 Sync Seed] Starting full official Kayseri transit sync...');
await sync.startSync(true);
console.log('[Rota38 Sync Seed] Completed:', JSON.stringify(sync.getStatus(), null, 2));
