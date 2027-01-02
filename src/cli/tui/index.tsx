import React from 'react';
import { render } from 'ink';
import type { ClearCategoryId, ClearCategoryStatus } from '@/server/storage/clear';
import { ConnectTuiApp } from './app';
import { ClearMultiSelectApp } from './clear-app';
import type { TuiMode, TuiScreenId } from './types';

export interface LaunchTuiOptions {
  mode: TuiMode;
  initialScreen?: TuiScreenId;
  customDataDir?: string;
  onExit?: () => void;
}

export async function launchConnectTui(options: LaunchTuiOptions): Promise<void> {
  // Enter alternate screen cleanly and always restore terminal state on exit
  if (process.stdout.isTTY) {
    process.stdout.write('\u001b[?1049h\u001b[H');
  }
  const instance = render(
    <ConnectTuiApp
      mode={options.mode}
      initialScreen={options.initialScreen}
      customDataDir={options.customDataDir}
      onExit={options.onExit}
    />,
    { exitOnCtrlC: false },
  );

  try {
    await instance.waitUntilExit();
  } finally {
    if (process.stdout.isTTY) {
      process.stdout.write('\u001b[?1049l');
    }
  }
}

export async function launchClearMultiSelect(
  categories: ClearCategoryStatus[],
): Promise<ClearCategoryId[]> {
  let chosen: ClearCategoryId[] = [];
  const instance = render(
    <ClearMultiSelectApp
      categories={categories}
      onConfirm={(selected) => {
        chosen = selected;
      }}
    />,
    { exitOnCtrlC: false },
  );
  await instance.waitUntilExit();
  return chosen;
}
