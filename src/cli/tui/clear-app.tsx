import React, { useState } from 'react';
import { Box, Text, useApp, useInput } from 'ink';
import {
  PRESERVED_NOTE,
  type ClearCategoryId,
  type ClearCategoryStatus,
} from '@/server/storage/clear';
import { formatBytesCompact } from './theme';

export function ClearMultiSelectApp({
  categories,
  onConfirm,
}: {
  categories: ClearCategoryStatus[];
  onConfirm: (selected: ClearCategoryId[]) => void;
}) {
  const { exit } = useApp();
  const noColor = Boolean(process.env.NO_COLOR);

  const [cursor, setCursor] = useState(0);
  const [selected, setSelected] = useState<Set<ClearCategoryId>>(
    () => new Set(categories.filter((c) => c.defaultSelected).map((c) => c.id)),
  );
  const [cancelled, setCancelled] = useState(false);

  useInput((input, key) => {
    if (key.upArrow) {
      setCursor((c) => (c - 1 + categories.length) % categories.length);
    } else if (key.downArrow) {
      setCursor((c) => (c + 1) % categories.length);
    } else if (input === ' ') {
      const target = categories[cursor];
      if (!target) return;
      setSelected((prev) => {
        const next = new Set(prev);
        if (next.has(target.id)) next.delete(target.id);
        else next.add(target.id);
        return next;
      });
    } else if (input === 'a' || input === 'A') {
      setSelected((prev) =>
        prev.size === categories.length ? new Set() : new Set(categories.map((c) => c.id)),
      );
    } else if (key.return) {
      onConfirm(Array.from(selected));
      exit();
    } else if (input === 'q' || key.escape || (key.ctrl && input === 'c')) {
      setCancelled(true);
      onConfirm([]);
      exit();
    }
  });

  if (cancelled) {
    return <Text color={noColor ? undefined : 'yellow'}>Cancelled — nothing was cleared.</Text>;
  }

  return (
    <Box flexDirection="column" borderStyle="round" borderColor={noColor ? undefined : 'cyan'} paddingX={2} paddingY={1}>
      <Text bold color={noColor ? undefined : 'cyan'}>
        HostQubix Connect — Clear Logs &amp; Received Data
      </Text>
      <Text color={noColor ? undefined : 'gray'}>
        {PRESERVED_NOTE}
      </Text>
      <Box flexDirection="column" marginY={1}>
        {categories.map((cat, idx) => {
          const isCursor = idx === cursor;
          const isChecked = selected.has(cat.id);
          const countLabel = `${cat.itemCount} item${cat.itemCount === 1 ? '' : 's'}${cat.sizeBytes > 0 ? ` · ${formatBytesCompact(cat.sizeBytes)}` : ''}`;
          return (
            <Box key={cat.id} flexDirection="row">
              <Text
                wrap="truncate-end"
                bold={isCursor}
                color={noColor ? undefined : isCursor ? 'cyanBright' : undefined}
              >
                {`${isCursor ? '›' : ' '} ${isChecked ? '[x]' : '[ ]'} ${cat.label.padEnd(29)}`}
              </Text>
              <Text wrap="truncate-end" color={noColor ? undefined : 'gray'}>
                {` ${countLabel.padEnd(20)}`}
              </Text>
            </Box>
          );
        })}
      </Box>
      <Text color={noColor ? undefined : 'gray'}>
        ↑/↓ move  Space toggle  a all/none  Enter clear selected ({selected.size})  q/Esc cancel
      </Text>
    </Box>
  );
}
