import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Box, Text, useApp, useInput, useStdout } from 'ink';
import TextInput from 'ink-text-input';
import { LogBuffer } from './services/log-buffer';
import { CrossPlatformLogTailer } from './services/log-reader';
import { resolveLogFilePaths, TUI_SCREENS } from './services/log-registry';
import { collectRuntimeSnapshot, runQuickDiagnostics } from './services/runtime-client';
import { DatabasePanel, DiagnosticsPanel, MailStatsHeader, OverviewPanel, SystemPanel } from './components/overview-panel';
import { LogViewer } from './components/log-viewer';
import type { DiagnosticCheckRow, LogEntry, LogLevel, RuntimeSnapshot, TuiMode, TuiScreenId } from './types';

const FILTER_MODES: Array<{ label: string; levels?: LogLevel[] }> = [
  { label: 'all' },
  { label: 'warn+err', levels: ['warn', 'error', 'fatal'] },
  { label: 'errors', levels: ['error', 'fatal'] },
];

export interface ConnectTuiProps {
  mode: TuiMode;
  initialScreen?: TuiScreenId;
  customDataDir?: string;
  onExit?: () => void;
}

export function ConnectTuiApp({ mode, initialScreen = 'overview', customDataDir, onExit }: ConnectTuiProps) {
  const { exit } = useApp();
  const { stdout } = useStdout();
  const noColor = Boolean(process.env.NO_COLOR);

  const [cols, setCols] = useState(stdout.columns || 100);
  const [rows, setRows] = useState(stdout.rows || 28);
  const [activeId, setActiveId] = useState<TuiScreenId>(initialScreen);
  const [paused, setPaused] = useState(false);
  const [autoFollow, setAutoFollow] = useState(true);
  const [wrapLines, setWrapLines] = useState(true);
  const [showTimestamps, setShowTimestamps] = useState(true);
  const [scrollOffset, setScrollOffset] = useState(0);
  const [searchMode, setSearchMode] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [filterIdx, setFilterIdx] = useState(0);
  const [showHelp, setShowHelp] = useState(false);
  const [snapshot, setSnapshot] = useState<RuntimeSnapshot | null>(null);
  const [diagnostics, setDiagnostics] = useState<DiagnosticCheckRow[]>([]);
  const [logsByScreen, setLogsByScreen] = useState<Record<string, LogEntry[]>>({});
  const [errorCount, setErrorCount] = useState(0);

  const buffersRef = useRef<Map<string, LogBuffer>>(new Map());
  const pausedRef = useRef(paused);
  useEffect(() => {
    pausedRef.current = paused;
  }, [paused]);

  const getBuffer = (id: string) => {
    let b = buffersRef.current.get(id);
    if (!b) {
      b = new LogBuffer(1000);
      buffersRef.current.set(id, b);
    }
    return b;
  };

  // Handle terminal resizing cleanly
  useEffect(() => {
    const onResize = () => {
      setCols(stdout.columns || 100);
      setRows(stdout.rows || 28);
    };
    stdout.on('resize', onResize);
    return () => {
      stdout.off('resize', onResize);
    };
  }, [stdout]);

  // Attach cross-platform log tailers for all file-backed screens
  useEffect(() => {
    const tailers: CrossPlatformLogTailer[] = [];
    for (const scr of TUI_SCREENS) {
      const files = resolveLogFilePaths(scr.id, customDataDir);
      for (const filePath of files) {
        const tailer = new CrossPlatformLogTailer({
          filePath,
          sourceId: scr.id,
          tailBytes: 64 * 1024,
          pollIntervalMs: 500,
          onEntries: (entries) => {
            if (pausedRef.current) return;
            const scrBuf = getBuffer(scr.id);
            scrBuf.pushMany(entries);
            const errs = entries.filter((e) => e.level === 'error' || e.level === 'fatal' || e.level === 'warn');
            const errBuf = getBuffer('errors');
            if (errs.length > 0) errBuf.pushMany(errs);
            setLogsByScreen((prev) => ({
              ...prev,
              [scr.id]: [...scrBuf.getAll()],
              ...(errs.length > 0 ? { errors: [...errBuf.getAll()] } : {}),
            }));
            setErrorCount(errBuf.countErrors());
          },
        });
        tailer.start();
        tailers.push(tailer);
      }
    }
    return () => {
      for (const t of tailers) t.stop();
    };
  }, [customDataDir]);

  // Periodic runtime snapshot refresh (throttled to 4s)
  const refreshRuntime = async () => {
    const next = await collectRuntimeSnapshot(mode, customDataDir);
    setSnapshot(next);
    const diag = await runQuickDiagnostics(next);
    setDiagnostics(diag);
  };

  useEffect(() => {
    let active = true;
    const load = async () => {
      const next = await collectRuntimeSnapshot(mode, customDataDir);
      if (!active) return;
      setSnapshot(next);
      const diag = await runQuickDiagnostics(next);
      if (!active) return;
      setDiagnostics(diag);
    };
    void load();
    const timer = setInterval(() => void load(), 4000);
    timer.unref();
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [mode, customDataDir]);

  const activeDef = TUI_SCREENS.find((s) => s.id === activeId) ?? TUI_SCREENS[0]!;
  const activeFilter = FILTER_MODES[filterIdx]!;

  const visibleEntries = useMemo<LogEntry[]>(() => {
    const list = logsByScreen[activeId] ?? [];
    const query = searchQuery.trim().toLowerCase();
    const levelSet = activeFilter.levels && activeFilter.levels.length > 0 ? new Set(activeFilter.levels) : null;
    return list.filter((entry) => {
      if (levelSet && !levelSet.has(entry.level)) return false;
      if (!query) return true;
      return `${entry.message} ${entry.event ?? ''} ${entry.sourceId}`.toLowerCase().includes(query);
    });
  }, [activeId, logsByScreen, searchQuery, activeFilter.levels]);

  useInput((input, key) => {
    if (searchMode) {
      if (key.escape || key.return) setSearchMode(false);
      return;
    }

    if (showHelp) {
      if (key.escape || input === '?' || input === 'q') setShowHelp(false);
      return;
    }

    if (input === 'q' || (key.ctrl && input === 'c')) {
      onExit?.();
      exit();
      return;
    }

    if (key.tab) {
      const idx = TUI_SCREENS.findIndex((s) => s.id === activeId);
      const next = key.shift
        ? (idx - 1 + TUI_SCREENS.length) % TUI_SCREENS.length
        : (idx + 1) % TUI_SCREENS.length;
      setActiveId(TUI_SCREENS[next]!.id);
      setScrollOffset(0);
      return;
    }

    const numMatch = TUI_SCREENS.find((s) => s.key === input);
    if (numMatch) {
      setActiveId(numMatch.id);
      setScrollOffset(0);
      return;
    }

    if (key.upArrow) {
      setAutoFollow(false);
      setScrollOffset((o) => o + 1);
    } else if (key.downArrow) {
      setScrollOffset((o) => Math.max(0, o - 1));
    } else if (key.pageUp) {
      setAutoFollow(false);
      setScrollOffset((o) => o + 10);
    } else if (key.pageDown) {
      setScrollOffset((o) => Math.max(0, o - 10));
    } else if (input === '/') {
      setSearchMode(true);
    } else if (input === 'p') {
      setPaused((v) => !v);
    } else if (input === 's') {
      setAutoFollow((v) => !v);
      setScrollOffset(0);
    } else if (input === 'f') {
      setFilterIdx((i) => (i + 1) % FILTER_MODES.length);
      setScrollOffset(0);
    } else if (input === 'w') {
      setWrapLines((v) => !v);
    } else if (input === 't') {
      setShowTimestamps((v) => !v);
    } else if (input === 'c') {
      getBuffer(activeId).clear();
      setLogsByScreen((prev) => ({ ...prev, [activeId]: [] }));
      if (activeId === 'errors') setErrorCount(0);
      setScrollOffset(0);
    } else if (input === 'r') {
      void refreshRuntime();
    } else if (input === 'e') {
      setActiveId('errors');
      setScrollOffset(0);
    } else if (input === '?') {
      setShowHelp(true);
    } else if (key.escape) {
      setSearchQuery('');
      setFilterIdx(0);
    }
  });

  const isNarrow = cols < 78;
  const sidebarWidth = isNarrow ? 0 : 22;
  const mainWidth = Math.max(30, cols - sidebarWidth - (isNarrow ? 2 : 4));
  const bodyHeight = Math.max(6, rows - (isNarrow ? 9 : 7));

  return (
    <Box flexDirection="column" width={cols} height={rows}>
      {/* Compact Top Bar */}
      <Box justifyContent="space-between" paddingX={1}>
        <Text>
          <Text bold color={noColor ? undefined : 'cyan'}>connect {mode}</Text>
          <Text color={noColor ? undefined : 'gray'}> · HostQubix {snapshot?.version ?? ''}</Text>
        </Text>
        <Text color={noColor ? undefined : 'gray'}>
          {snapshot?.cwd ? snapshot.cwd.replace(process.env.HOME || '', '~') : ''}
        </Text>
      </Box>

      {/* Main Layout */}
      <Box flexDirection="row" flexGrow={1} gap={1} paddingX={0}>
        {!isNarrow && (
          <Box
            flexDirection="column"
            width={sidebarWidth}
            borderStyle="round"
            borderColor={noColor ? undefined : 'gray'}
            paddingX={1}
          >
            {TUI_SCREENS.map((scr) => {
              const selected = scr.id === activeId;
              const badge = scr.id === 'errors' && errorCount > 0 ? ` (${errorCount})` : '';
              return (
                <Text
                  key={scr.id}
                  inverse={selected}
                  bold={selected}
                  color={noColor ? undefined : selected ? 'blueBright' : scr.color}
                >
                  {` ${scr.key} ${scr.label}${badge}`.padEnd(sidebarWidth - 4)}
                </Text>
              );
            })}
          </Box>
        )}

        {/* Right Main Panel */}
        <Box
          flexDirection="column"
          flexGrow={1}
          borderStyle="round"
          borderColor={noColor ? undefined : 'blue'}
          paddingX={1}
        >
          {/* Panel Header */}
          <Box justifyContent="space-between" borderStyle="single" borderTop={false} borderLeft={false} borderRight={false} borderColor={noColor ? undefined : 'gray'}>
            <Text color={noColor ? undefined : 'gray'}>
              {`${activeDef.label} — ${activeDef.subtitle}`}
            </Text>
            <Text color={noColor ? undefined : paused ? 'yellow' : 'green'}>
              {paused ? 'PAUSED' : autoFollow ? 'LIVE' : 'SCROLL'}
            </Text>
          </Box>

          {showHelp ? (
            <Box flexDirection="column" paddingY={1}>
              <Text bold>Keyboard Shortcuts</Text>
              <Text>Tab / Shift+Tab   Next / previous service screen</Text>
              <Text>0–9               Jump directly to screen</Text>
              <Text>↑ / ↓ / PgUp/PgDn Scroll logs</Text>
              <Text>/                 Search current logs (Esc to clear)</Text>
              <Text>f                 Cycle severity filter (all / warn+err / errors)</Text>
              <Text>p                 Pause / resume live streaming</Text>
              <Text>s                 Toggle auto-follow</Text>
              <Text>c                 Clear visible buffer (never deletes files)</Text>
              <Text>w / t             Toggle line wrap / timestamps</Text>
              <Text>r                 Refresh runtime &amp; diagnostics</Text>
              <Text>e                 Jump to Errors screen</Text>
              <Text>q / Ctrl+C        {mode === 'dev' ? 'Stop dev session & exit' : 'Detach viewer (keeps Connect running)'}</Text>
            </Box>
          ) : activeId === 'overview' ? (
            <Box paddingTop={1}>
              <OverviewPanel snap={snapshot} noColor={noColor} />
            </Box>
          ) : activeId === 'database' ? (
            <Box paddingTop={1}>
              <DatabasePanel snap={snapshot} noColor={noColor} />
            </Box>
          ) : activeId === 'system' ? (
            <Box flexDirection="column" paddingTop={1}>
              <SystemPanel snap={snapshot} noColor={noColor} />
              <Box marginTop={1} flexDirection="column">
                <Text bold>Supervisor Logs</Text>
                <LogViewer
                  entries={visibleEntries}
                  height={Math.max(3, bodyHeight - 8)}
                  scrollOffset={scrollOffset}
                  showTimestamps={showTimestamps}
                  wrapLines={wrapLines}
                  noColor={noColor}
                  searchQuery={searchQuery}
                  emptyMessage="No supervisor log entries yet."
                  maxWidth={mainWidth}
                />
              </Box>
            </Box>
          ) : activeId === 'diagnostics' ? (
            <Box paddingTop={1}>
              <DiagnosticsPanel checks={diagnostics} noColor={noColor} />
            </Box>
          ) : activeId === 'mail' ? (
            <Box flexDirection="column" paddingTop={1}>
              <MailStatsHeader snap={snapshot} noColor={noColor} />
              <LogViewer
                entries={visibleEntries}
                height={Math.max(4, bodyHeight - 9)}
                scrollOffset={scrollOffset}
                showTimestamps={showTimestamps}
                wrapLines={wrapLines}
                noColor={noColor}
                searchQuery={searchQuery}
                emptyMessage="Waiting for SMTP / mail logs…"
                maxWidth={mainWidth}
              />
            </Box>
          ) : (
            <Box flexDirection="column" paddingTop={1}>
              <LogViewer
                entries={visibleEntries}
                height={bodyHeight}
                scrollOffset={scrollOffset}
                showTimestamps={showTimestamps}
                wrapLines={wrapLines}
                noColor={noColor}
                searchQuery={searchQuery}
                emptyMessage={activeId === 'errors' ? 'No warnings or errors captured.' : `Waiting for ${activeDef.label} logs…`}
                maxWidth={mainWidth}
              />
            </Box>
          )}
        </Box>
      </Box>

      {/* Bottom Status / Search Bar */}
      <Box justifyContent="space-between" paddingX={1}>
        {searchMode ? (
          <Box>
            <Text bold color={noColor ? undefined : 'cyan'}>Search: </Text>
            <TextInput value={searchQuery} onChange={setSearchQuery} placeholder="type to filter logs…" />
          </Box>
        ) : (
          <Text color={noColor ? undefined : 'gray'}>
            ↑/↓ scroll  tab tabs  c clear  / search  f {activeFilter.label}  p {paused ? 'resume' : 'pause'}  ? help  q quit
          </Text>
        )}
        <Text color={noColor ? undefined : 'gray'}>
          {searchQuery ? `"${searchQuery}" · ` : ''}{visibleEntries.length} lines
        </Text>
      </Box>
    </Box>
  );
}
