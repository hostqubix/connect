const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

function getDefaultDataDir() {
  if (process.env.CONNECT_DATA_DIR) {
    return path.resolve(process.env.CONNECT_DATA_DIR);
  }
  if (process.env.HOSTQUBIX_DATA_DIR) {
    return path.resolve(process.env.HOSTQUBIX_DATA_DIR);
  }

  let primary;
  let legacy;
  switch (process.platform) {
    case 'win32': {
      const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
      primary = path.join(localAppData, 'Connect');
      legacy = path.join(localAppData, 'HostQubix', 'Connect');
      break;
    }
    case 'darwin':
      primary = path.join(os.homedir(), 'Library', 'Application Support', 'Connect');
      legacy = path.join(os.homedir(), 'Library', 'Application Support', 'HostQubix', 'Connect');
      break;
    default: {
      const xdg = process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share');
      primary = path.join(xdg, 'connect');
      legacy = path.join(xdg, 'hostqubix-connect');
      break;
    }
  }

  if (
    !fs.existsSync(path.join(primary, 'database', 'connect.sqlite')) &&
    fs.existsSync(path.join(legacy, 'database', 'connect.sqlite'))
  ) {
    return legacy;
  }
  return primary;
}

const dataDir = getDefaultDataDir();
const logsDir = path.join(dataDir, 'logs');
const webPort = process.env.HOSTQUBIX_WEB_PORT || '3080';
const gatewayPort = process.env.HOSTQUBIX_GATEWAY_PORT || '9080';
const mailPort = process.env.CONNECT_MAIL_PORT || '1025';
const host = process.env.HOSTQUBIX_HOST || '127.0.0.1';

module.exports = {
  apps: [
    {
      name: 'connect-web',
      script: 'node_modules/next/dist/bin/next',
      args: ['start', '-H', host, '-p', webPort],
      cwd: __dirname,
      instances: 1,
      exec_mode: 'fork',
      autorestart: true,
      max_restarts: 10,
      min_uptime: '10s',
      restart_delay: 2000,
      exp_backoff_restart_delay: 500,
      max_memory_restart: '768M',
      kill_timeout: 8000,
      listen_timeout: 15000,
      out_file: path.join(logsDir, 'web-out.log'),
      error_file: path.join(logsDir, 'web-err.log'),
      merge_logs: true,
      env: {
        NODE_ENV: 'production',
        CONNECT_DATA_DIR: dataDir,
        HOSTQUBIX_DATA_DIR: dataDir,
        HOSTQUBIX_HOST: host,
        HOSTQUBIX_WEB_PORT: webPort,
        HOSTQUBIX_GATEWAY_PORT: gatewayPort,
      },
    },
    {
      name: 'connect-worker',
      script: path.join(__dirname, 'dist', 'processes', 'worker.js'),
      cwd: __dirname,
      instances: 1,
      exec_mode: 'fork',
      autorestart: true,
      max_restarts: 15,
      min_uptime: '5s',
      restart_delay: 2000,
      exp_backoff_restart_delay: 500,
      max_memory_restart: '512M',
      kill_timeout: 10000,
      out_file: path.join(logsDir, 'worker-out.log'),
      error_file: path.join(logsDir, 'worker-err.log'),
      merge_logs: true,
      env: {
        NODE_ENV: 'production',
        CONNECT_DATA_DIR: dataDir,
        HOSTQUBIX_DATA_DIR: dataDir,
        HOSTQUBIX_HOST: host,
        HOSTQUBIX_WEB_PORT: webPort,
        HOSTQUBIX_GATEWAY_PORT: gatewayPort,
      },
    },
    {
      name: 'connect-gateway',
      script: path.join(__dirname, 'dist', 'processes', 'gateway.js'),
      cwd: __dirname,
      instances: 1,
      exec_mode: 'fork',
      autorestart: true,
      max_restarts: 15,
      min_uptime: '5s',
      restart_delay: 1000,
      exp_backoff_restart_delay: 300,
      max_memory_restart: '512M',
      kill_timeout: 10000,
      out_file: path.join(logsDir, 'gateway-out.log'),
      error_file: path.join(logsDir, 'gateway-err.log'),
      merge_logs: true,
      env: {
        NODE_ENV: 'production',
        CONNECT_DATA_DIR: dataDir,
        HOSTQUBIX_DATA_DIR: dataDir,
        HOSTQUBIX_HOST: host,
        HOSTQUBIX_WEB_PORT: webPort,
        HOSTQUBIX_GATEWAY_PORT: gatewayPort,
      },
    },
    {
      name: 'connect-mail',
      script: path.join(__dirname, 'dist', 'processes', 'mail.js'),
      cwd: __dirname,
      instances: 1,
      exec_mode: 'fork',
      autorestart: true,
      max_restarts: 15,
      min_uptime: '5s',
      restart_delay: 1500,
      exp_backoff_restart_delay: 400,
      max_memory_restart: '512M',
      kill_timeout: 10000,
      out_file: path.join(logsDir, 'mail-out.log'),
      error_file: path.join(logsDir, 'mail-err.log'),
      merge_logs: true,
      env: {
        NODE_ENV: 'production',
        CONNECT_DATA_DIR: dataDir,
        HOSTQUBIX_DATA_DIR: dataDir,
        HOSTQUBIX_HOST: host,
        HOSTQUBIX_WEB_PORT: webPort,
        HOSTQUBIX_GATEWAY_PORT: gatewayPort,
        CONNECT_MAIL_PORT: mailPort,
      },
    },
  ],
};
