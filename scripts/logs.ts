import fs from 'node:fs';
import path from 'node:path';
import { getAppPaths } from '@/server/storage/paths';

const paths = getAppPaths();
const component = process.argv[2] || 'worker';
const logFile = path.join(paths.logsDir, `${component}.log`);

if (!fs.existsSync(logFile)) {
  const available = fs.existsSync(paths.logsDir) ? fs.readdirSync(paths.logsDir) : [];
  console.log(`Log file not found: ${logFile}`);
  if (available.length > 0) console.log(`Available logs: ${available.join(', ')}`);
  process.exit(0);
}

const lines = fs.readFileSync(logFile, 'utf8').split(/\r?\n/);
console.log(lines.slice(-50).join('\n'));
