import { stopRunningSupervisor } from '@/server/runtime/supervisor';

async function main() {
  const res = await stopRunningSupervisor({ timeoutMs: 15_000 });
  console.log(res.message);
  if (!res.stopped) process.exit(1);
}

main().catch((err) => {
  console.error('Failed to stop Connect:', (err as Error).message);
  process.exit(1);
});
