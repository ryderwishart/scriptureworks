export function createEngineWorker(): Worker | null {
  return new Worker(new URL('./engine.worker.ts', import.meta.url), { type: 'module' });
}
