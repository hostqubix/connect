import { isRuntimeRunning } from '@/server/runtime/supervisor';

const { running, meta } = isRuntimeRunning();
if (!running || !meta) {
  console.log('HostQubix Connect runtime is stopped.');
} else {
  console.log(`HostQubix Connect v${meta.version} — ${meta.status} (Supervisor PID ${meta.supervisorPid})`);
  console.log(`  Dashboard: http://${meta.host}:${meta.webPort}`);
  console.log(`  Gateway:   http://${meta.host}:${meta.gatewayPort}`);
  for (const comp of Object.values(meta.components)) {
    console.log(`  ${comp.name.padEnd(8)}: ${comp.status}${comp.pid ? ` (PID ${comp.pid})` : ''}`);
  }
}
