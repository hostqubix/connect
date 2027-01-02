import React from 'react';
import { Box, Text } from 'ink';
import { formatShortTime } from '../services/log-parser';
import { getLevelBadge, getLevelColor } from '../theme';
import type { LogEntry } from '../types';

export function LogViewer({
  entries,
  height,
  scrollOffset,
  showTimestamps,
  wrapLines,
  noColor,
  searchQuery,
  emptyMessage,
  maxWidth,
}: {
  entries: LogEntry[];
  height: number;
  scrollOffset: number;
  showTimestamps: boolean;
  wrapLines: boolean;
  noColor: boolean;
  searchQuery: string;
  emptyMessage: string;
  maxWidth: number;
}) {
  if (entries.length === 0) {
    return (
      <Box flexDirection="column" paddingY={1}>
        <Text color={noColor ? undefined : 'gray'}>{emptyMessage}</Text>
      </Box>
    );
  }

  const visibleCount = Math.max(1, height);
  const maxOffset = Math.max(0, entries.length - visibleCount);
  const clampedOffset = Math.max(0, Math.min(scrollOffset, maxOffset));
  const startIdx = Math.max(0, entries.length - visibleCount - clampedOffset);
  const slice = entries.slice(startIdx, startIdx + visibleCount);

  return (
    <Box flexDirection="column" overflow="hidden">
      {slice.map((entry) => {
        const badgeColor = getLevelColor(entry.level, noColor);
        const badgeText = getLevelBadge(entry.level);
        const tsText = showTimestamps ? `${formatShortTime(entry.timestamp)} ` : '';
        const prefixLen = tsText.length + badgeText.length + 2;
        const msgBudget = Math.max(20, maxWidth - prefixLen - 2);
        const displayMsg = !wrapLines && entry.message.length > msgBudget
          ? `${entry.message.slice(0, msgBudget - 1)}…`
          : entry.message;
        const isMatch = Boolean(
          searchQuery.trim() && entry.message.toLowerCase().includes(searchQuery.trim().toLowerCase()),
        );

        return (
          <Box key={entry.id} flexDirection="row">
            {showTimestamps && (
              <Text color={noColor ? undefined : 'gray'}>{tsText}</Text>
            )}
            <Text
              bold
              color={noColor ? undefined : 'black'}
              backgroundColor={badgeColor}
            >
              {` ${badgeText.trim()} `}
            </Text>
            <Text
              wrap={wrapLines ? 'wrap' : 'truncate-end'}
              color={isMatch && !noColor ? 'yellowBright' : undefined}
              bold={isMatch}
            >
              {` ${displayMsg}`}
            </Text>
          </Box>
        );
      })}
    </Box>
  );
}
