import React from 'react';
import { Box, Text } from 'ink';
import { formatBytesCompact, renderBar } from '../theme';
import type { DiagnosticCheckRow, RuntimeSnapshot } from '../types';

export function OverviewPanel({
  snap,
  noColor,
}: {
  snap: RuntimeSnapshot | null;
  noColor: boolean;
}) {
  if (!snap) {
    return <Text color={noColor ? undefined : 'gray'}>Collecting runtime snapshot…</Text>;
  }

  return (
    <Box flexDirection="column" gap={1}>
      <Box flexDirection="row" gap={4}>
        <Box flexDirection="column">
          <Text bold>Runtime</Text>
          <Text>{`Version    ${snap.version} (Node ${snap.nodeVersion})`}</Text>
          <Text>{`OS         ${snap.osLabel} (${snap.arch})`}</Text>
          <Text>{`Mode       ${snap.mode === 'dev' ? 'Development' : 'Attach Viewer'}`}</Text>
          <Text color={noColor ? undefined : snap.supervisorRunning ? 'green' : 'yellow'}>
            {`Supervisor ${snap.supervisorRunning ? `Running (PID ${snap.supervisorPid}, up ${snap.supervisorUptime ?? 'n/a'})` : 'Not running (offline view)'}`}
          </Text>
        </Box>
        <Box flexDirection="column">
          <Text bold>Endpoints &amp; Totals</Text>
          <Text>{`Dashboard  ${snap.dashboardUrl}`}</Text>
          <Text>{`Gateway    ${snap.gatewayUrl}`}</Text>
          <Text>{`SMTP Mail  ${snap.mailEndpoint} (${snap.mailListening ? 'listening' : 'stopped'})`}</Text>
          <Text>{`Resources  ${snap.activeProjects} projects · ${snap.activeTunnels} tunnels · ${snap.mailTotalMessages} emails`}</Text>
        </Box>
      </Box>

      <Box flexDirection="column">
        <Text bold>
          {`${'SERVICE'.padEnd(12)} ${'STATUS'.padEnd(10)} ${'PID'.padEnd(8)} ${'CPU'.padEnd(7)} ${'MEMORY'.padEnd(10)} ${'UPTIME'.padEnd(9)} ADDRESS`}
        </Text>
        <Text color={noColor ? undefined : 'gray'}>{'─'.repeat(78)}</Text>
        {snap.processes.map((p) => {
          const ok = p.status === 'running';
          return (
            <Text key={p.key} color={noColor ? undefined : ok ? 'green' : 'yellow'}>
              {`${p.service.padEnd(12)} ${p.status.padEnd(10)} ${String(p.pid ?? '—').padEnd(8)} ${(p.cpuPercent !== null ? `${p.cpuPercent}%` : 'n/a').padEnd(7)} ${(p.memoryMb !== null ? `${p.memoryMb} MB` : 'n/a').padEnd(10)} ${(p.uptime ?? '—').padEnd(9)} ${p.address}`}
            </Text>
          );
        })}
      </Box>
      <Text color={noColor ? undefined : 'gray'}>{`Data dir: ${snap.dataDir}`}</Text>
    </Box>
  );
}

export function MailStatsHeader({ snap, noColor }: { snap: RuntimeSnapshot | null; noColor: boolean }) {
  if (!snap) return null;
  return (
    <Box flexDirection="column" marginBottom={1}>
      <Text color={noColor ? undefined : snap.mailListening ? 'green' : 'yellow'}>
        {`SMTP ${snap.mailEndpoint} (${snap.mailListening ? 'LISTENING' : 'STOPPED'})  auth=${snap.mailAuthMode}  tls=${snap.mailTlsMode}  policy=${snap.mailPolicy}`}
      </Text>
      <Text color={noColor ? undefined : 'gray'}>
        {`Messages: ${snap.mailTotalMessages} (${snap.mailUnreadMessages} unread, ${snap.mailReceivedToday} today)  Storage: ${formatBytesCompact(snap.mailStorageBytes)}  Errors today: ${snap.mailErrorCount}`}
      </Text>
      {snap.mailboxes.length > 0 && (
        <Box flexDirection="column" marginTop={1}>
          <Text bold>MAILBOX                         MESSAGES   UNREAD   STATUS</Text>
          {snap.mailboxes.slice(0, 5).map((m) => (
            <Text key={m.id}>
              {`${m.address.padEnd(31)} ${String(m.totalMessages).padEnd(10)} ${String(m.unreadCount).padEnd(8)} ${m.status}`}
            </Text>
          ))}
        </Box>
      )}
    </Box>
  );
}

export function DatabasePanel({ snap, noColor }: { snap: RuntimeSnapshot | null; noColor: boolean }) {
  if (!snap) return <Text color={noColor ? undefined : 'gray'}>Loading database status…</Text>;
  return (
    <Box flexDirection="column" gap={1}>
      <Text color={noColor ? undefined : snap.dbIntegrity === 'ok' ? 'green' : 'yellow'}>
        {`SQLite Integrity: ${snap.dbIntegrity}`}
      </Text>
      <Text>{`Database Size:    ${formatBytesCompact(snap.dbSizeBytes)}`}</Text>
      <Text>{`WAL File Size:    ${formatBytesCompact(snap.walSizeBytes)}`}</Text>
      <Text>{`Email Storage:    ${formatBytesCompact(snap.mailStorageBytes)}`}</Text>
      <Text>{`Log Storage:      ${formatBytesCompact(snap.logStorageBytes)}`}</Text>
      <Text>{`Queue State:      pending=${snap.queuePending} running=${snap.queueRunning} failed=${snap.queueFailed} paused=${snap.queuePaused}`}</Text>
    </Box>
  );
}

export function SystemPanel({ snap, noColor }: { snap: RuntimeSnapshot | null; noColor: boolean }) {
  if (!snap) return <Text color={noColor ? undefined : 'gray'}>Sampling system metrics…</Text>;
  const usedMem = Math.max(0, snap.totalMemoryMb - snap.freeMemoryMb);
  const memPct = snap.totalMemoryMb > 0 ? Math.round((usedMem / snap.totalMemoryMb) * 100) : 0;
  const unicode = process.env.TERM !== 'dumb';

  return (
    <Box flexDirection="column" gap={1}>
      <Text>{`OS / Arch:       ${snap.osLabel} (${snap.arch}) · Node ${snap.nodeVersion}`}</Text>
      <Text>{`System Uptime:   ${Math.floor(snap.systemUptimeSec / 3600)}h ${Math.floor((snap.systemUptimeSec % 3600) / 60)}m`}</Text>
      <Text>{`Memory:          ${renderBar(memPct, 22, unicode)}  (${usedMem} / ${snap.totalMemoryMb} MB)`}</Text>
      <Text>{`Log Storage:     ${formatBytesCompact(snap.logStorageBytes)}`}</Text>
      <Text>{`Email Storage:   ${formatBytesCompact(snap.mailStorageBytes)}`}</Text>
      <Text>{`Database Size:   ${formatBytesCompact(snap.dbSizeBytes)}`}</Text>
    </Box>
  );
}

export function DiagnosticsPanel({ checks, noColor }: { checks: DiagnosticCheckRow[]; noColor: boolean }) {
  if (checks.length === 0) {
    return <Text color={noColor ? undefined : 'gray'}>Press r to run diagnostic checks…</Text>;
  }
  return (
    <Box flexDirection="column">
      {checks.map((c) => {
        const col = noColor ? undefined : c.status === 'PASS' ? 'green' : c.status === 'WARNING' ? 'yellow' : 'red';
        return (
          <Text key={c.check}>
            <Text bold color={col}>{c.status.padEnd(7)}</Text>
            {` ${c.check.padEnd(20)} ${c.message}`}
          </Text>
        );
      })}
    </Box>
  );
}
