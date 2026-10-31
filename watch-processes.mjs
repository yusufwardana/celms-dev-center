import { ProcessDispatcher } from './process-dispatcher.mjs';

const intervalMs = Number(process.env.WATCH_INTERVAL_MS || 5000);

const { stop } = await ProcessDispatcher.watch(
  {
    intervalMs,
    onCycle: (cycle) => {
      const stamp = new Date().toISOString();
      if (!cycle.ok) {
        console.log(JSON.stringify({ stamp, ok: false, error: cycle.error }));
        return;
      }
      if (cycle.fresh.length === 0) return;
      console.log(JSON.stringify({
        stamp,
        ok: true,
        fresh: cycle.fresh,
        dispatched: cycle.dispatched,
        active: cycle.active,
        queued: cycle.queued,
      }));
    },
  },
  {
    spawnWorker: async (pid, proc) => ({
      summary: `terdeteksi ${proc.image} pid ${pid}, tanpa aksi otomatis`,
    }),
  }
);

process.on('SIGINT', () => { stop(); process.exit(0); });
process.on('SIGTERM', () => { stop(); process.exit(0); });

console.log(JSON.stringify({ stamp: new Date().toISOString(), ok: true, msg: `watcher jalan, interval ${intervalMs}ms, cap 4` }));
