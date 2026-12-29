import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
function resolveWorkerScript(): string {
  const local = path.join(__dirname, 'titan_worker.py');
  if (fs.existsSync(local)) return local;
  let cur = __dirname;
  for (let i = 0; i < 6; i++) {
    const cand = path.join(cur, 'src', 'routing', 'titan_worker.py');
    if (fs.existsSync(cand)) return cand;
    cur = path.dirname(cur);
  }
  return local;
}
const WORKER_SCRIPT = resolveWorkerScript();
const DEFAULT_PNP_ROOT = process.env.TITAN_PNP_ROOT ?? 'C:\\Users\\Taha\\Desktop\\pnp';
const DEFAULT_PYTHON = path.join(DEFAULT_PNP_ROOT, '.venv', 'Scripts', 'python.exe');

let cachedAvailable: boolean | null = null;

export function isTitanBridgeAvailable(): boolean {
  if (cachedAvailable !== null) return cachedAvailable;
  try {
    const hasPy = fs.existsSync(DEFAULT_PYTHON);
    const hasMaxPb = fs.existsSync(path.join(DEFAULT_PNP_ROOT, 'pnp_lab', 'maxpb_optimizer.py'));
    const hasWorker = fs.existsSync(WORKER_SCRIPT);
    cachedAvailable = hasPy && hasMaxPb && hasWorker;
  } catch {
    cachedAvailable = false;
  }
  return cachedAvailable;
}

function invokeWorker<T>(payload: Record<string, unknown>, timeoutMs: number = 2800): Promise<T | null> {
  if (!isTitanBridgeAvailable()) return Promise.resolve(null);

  return new Promise((resolve) => {
    const child = execFile(
      DEFAULT_PYTHON,
      [WORKER_SCRIPT],
      {
        timeout: timeoutMs,
        maxBuffer: 1024 * 1024,
        windowsHide: true,
      },
      (err, stdout) => {
        if (err || !stdout) {
          resolve(null);
          return;
        }
        try {
          const parsed = JSON.parse(stdout.trim()) as T & { ok?: boolean };
          if (parsed && parsed.ok) resolve(parsed);
          else resolve(null);
        } catch {
          resolve(null);
        }
      },
    );
    child.stdin?.end(JSON.stringify({ ...payload, pnp_root: DEFAULT_PNP_ROOT }));
  });
}

export async function runMusAnalysis(
  labels: string[],
  failedSubsets: number[][],
): Promise<{ engine: 'titan_mus' | 'ts_mus'; musLabels: string[] }> {
  const titan = await invokeWorker<{ engine: 'titan_mus'; mus_labels: string[] }>({
    mode: 'mus',
    labels,
    failed_subsets: failedSubsets,
  });

  if (titan && Array.isArray(titan.mus_labels) && titan.mus_labels.length > 0) {
    return { engine: 'titan_mus', musLabels: titan.mus_labels };
  }

  // Exact TypeScript minimal unsatisfiable subset deletion fallback
  const isFailing = (activeSet: Set<number>): boolean =>
    failedSubsets.some((sub) => sub.every((idx) => activeSet.has(idx)));

  const active = new Set(labels.map((_, i) => i));
  if (!isFailing(active)) {
    return { engine: 'ts_mus', musLabels: labels };
  }
  for (let i = 0; i < labels.length; i++) {
    active.delete(i);
    if (!isFailing(active)) {
      active.add(i);
    }
  }
  return {
    engine: 'ts_mus',
    musLabels: Array.from(active).map((i) => labels[i]),
  };
}

export async function optimizeMultiStopOrderWithTitan(params: {
  n: number;
  matrix: number[][];
  returnToStart: boolean;
  posPenalty: number[][];
}): Promise<{ engine: 'titan_maxpb' | 'ts_exact'; order: number[] }> {
  const { n, matrix, returnToStart, posPenalty } = params;
  if (n <= 1) {
    return { engine: 'ts_exact', order: n === 1 ? [0] : [] };
  }

  // Try TITAN MaxPB bridge for N <= 6
  if (n <= 6) {
    const titan = await invokeWorker<{ engine: 'titan_maxpb'; order: number[] }>(
      {
        mode: 'maxpb-order',
        n,
        matrix,
        return_to_start: returnToStart,
        pos_penalty: posPenalty,
      },
      3200,
    );
    if (titan && Array.isArray(titan.order) && titan.order.length === n) {
      return { engine: 'titan_maxpb', order: titan.order };
    }
  }

  // Exact deterministic TypeScript branch-and-bound fallback (N <= 6 => <= 720 perms, <1ms)
  let bestCost = Infinity;
  let bestOrder: number[] = Array.from({ length: n }, (_, i) => i);
  const used = new Array<boolean>(n).fill(false);
  const current: number[] = [];

  function dfs(pos: number, prevNode: number, accCost: number): void {
    if (accCost >= bestCost) return;
    if (pos === n) {
      const total = accCost + (returnToStart ? matrix[prevNode][0] : 0);
      if (total < bestCost) {
        bestCost = total;
        bestOrder = [...current];
      }
      return;
    }
    for (let i = 0; i < n; i++) {
      if (used[i]) continue;
      used[i] = true;
      current.push(i);
      const stepCost = matrix[prevNode][i + 1] + (posPenalty[i]?.[pos] ?? 0);
      dfs(pos + 1, i + 1, accCost + stepCost);
      current.pop();
      used[i] = false;
    }
  }

  dfs(0, 0, 0);
  return { engine: 'ts_exact', order: bestOrder };
}
