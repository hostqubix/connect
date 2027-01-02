export interface CliOptionDef {
  flag: string;
  description: string;
  defaultValue?: string;
}

export interface CliCommandDef {
  name: string;
  group: string;
  description: string;
  syntax: string;
  arguments?: Array<{ name: string; description: string; required?: boolean }>;
  options?: CliOptionDef[];
  platforms: Array<'windows' | 'macos' | 'linux'>;
  permissions: 'user' | 'optional-admin' | 'maintainer';
  jsonSupport: boolean;
  maintainerOnly?: boolean;
  docsPath: string;
  examples: string[];
  related?: string[];
  exitCodes?: Array<{ code: number; meaning: string }>;
}

const ALL_PLATFORMS: Array<'windows' | 'macos' | 'linux'> = ['windows', 'macos', 'linux'];

export const GLOBAL_OPTIONS: CliOptionDef[] = [
  { flag: '--help, -h', description: 'Display help for command' },
  { flag: '--version, -v', description: 'Display installed version' },
  { flag: '--json', description: 'Output machine-readable JSON' },
  { flag: '--verbose', description: 'Enable verbose diagnostic output' },
  { flag: '--quiet, -q', description: 'Suppress non-essential output' },
  { flag: '--no-color', description: 'Disable ANSI color formatting' },
  { flag: '--yes, -y', description: 'Skip interactive confirmation prompts' },
  { flag: '--timeout <ms>', description: 'Operation timeout in milliseconds', defaultValue: '15000' },
  { flag: '--config <path>', description: 'Override data/config directory path' },
  { flag: '--dry-run', description: 'Preview changes without mutating state' },
];

export const EXIT_CODES = [
  { code: 0, meaning: 'Success' },
  { code: 1, meaning: 'General runtime or command error' },
  { code: 2, meaning: 'Invalid arguments or usage error' },
  { code: 3, meaning: 'Validation or doctor check failure' },
  { code: 4, meaning: 'Permission or authentication required' },
  { code: 5, meaning: 'External dependency unavailable (e.g., gh, docker, cloudflared)' },
  { code: 130, meaning: 'Interrupted by signal (SIGINT)' },
] as const;

export const CLI_COMMANDS: CliCommandDef[] = [
  // Core lifecycle
  {
    name: 'init',
    group: 'lifecycle',
    description: 'Initialize Connect data directories, configuration, encryption key, and SQLite database.',
    syntax: 'connect init',
    platforms: ALL_PLATFORMS,
    permissions: 'user',
    jsonSupport: true,
    docsPath: 'cli/lifecycle.html#init',
    examples: ['connect init', 'connect init --json'],
    related: ['doctor', 'start'],
  },
  {
    name: 'start',
    group: 'lifecycle',
    description: 'Start the Connect runtime (Web dashboard, Worker, and Gateway).',
    syntax: 'connect start [--foreground | --background] [--no-browser] [--port <port>]',
    options: [
      { flag: '--foreground', description: 'Run supervisor attached to the current terminal' },
      { flag: '--background', description: 'Start supervisor detached in the background' },
      { flag: '--no-browser', description: 'Do not automatically open the dashboard URL' },
      { flag: '--port <port>', description: 'Override web dashboard port', defaultValue: '3080' },
    ],
    platforms: ALL_PLATFORMS,
    permissions: 'user',
    jsonSupport: true,
    docsPath: 'cli/lifecycle.html#start',
    examples: ['connect start', 'connect start --background --no-browser', 'connect start --port 3090'],
    related: ['stop', 'restart', 'status', 'service install'],
  },
  {
    name: 'stop',
    group: 'lifecycle',
    description: 'Gracefully stop the running Connect runtime supervisor and managed components.',
    syntax: 'connect stop [--timeout <seconds>] [--force]',
    options: [
      { flag: '--timeout <seconds>', description: 'Graceful shutdown timeout', defaultValue: '15' },
      { flag: '--force', description: 'Force terminate if graceful drain times out' },
    ],
    platforms: ALL_PLATFORMS,
    permissions: 'user',
    jsonSupport: true,
    docsPath: 'cli/lifecycle.html#stop',
    examples: ['connect stop', 'connect stop --timeout 30', 'connect stop --force'],
    related: ['start', 'restart', 'status'],
  },
  {
    name: 'restart',
    group: 'lifecycle',
    description: 'Restart the Connect runtime or native background service.',
    syntax: 'connect restart',
    platforms: ALL_PLATFORMS,
    permissions: 'user',
    jsonSupport: true,
    docsPath: 'cli/lifecycle.html#restart',
    examples: ['connect restart'],
    related: ['start', 'stop', 'status'],
  },
  {
    name: 'status',
    group: 'lifecycle',
    description: 'Display runtime, service, component, database, queue, and resource status.',
    syntax: 'connect status [--json]',
    platforms: ALL_PLATFORMS,
    permissions: 'user',
    jsonSupport: true,
    docsPath: 'cli/lifecycle.html#status',
    examples: ['connect status', 'connect status --json'],
    related: ['doctor', 'info', 'logs'],
  },
  {
    name: 'doctor',
    group: 'lifecycle',
    description: 'Run environment, runtime, database, service, port, and integration health checks.',
    syntax: 'connect doctor [--json] [--fix]',
    options: [{ flag: '--fix', description: 'Attempt safe automatic repairs (e.g., initialize missing dirs/migrations)' }],
    platforms: ALL_PLATFORMS,
    permissions: 'user',
    jsonSupport: true,
    docsPath: 'cli/lifecycle.html#doctor',
    examples: ['connect doctor', 'connect doctor --fix', 'connect doctor --json'],
    related: ['status', 'service doctor', 'diagnostics network'],
  },
  {
    name: 'open',
    group: 'lifecycle',
    description: 'Open the local Connect web dashboard URL in the default browser.',
    syntax: 'connect open',
    platforms: ALL_PLATFORMS,
    permissions: 'user',
    jsonSupport: false,
    docsPath: 'cli/lifecycle.html#open',
    examples: ['connect open'],
    related: ['start', 'status'],
  },
  {
    name: 'info',
    group: 'lifecycle',
    description: 'Display installed version, paths, platform capabilities, and ports.',
    syntax: 'connect info [--json]',
    platforms: ALL_PLATFORMS,
    permissions: 'user',
    jsonSupport: true,
    docsPath: 'cli/lifecycle.html#info',
    examples: ['connect info', 'connect info --json'],
    related: ['status', 'config'],
  },
  {
    name: 'logs',
    group: 'lifecycle',
    description: 'Inspect structured Connect component logs.',
    syntax: 'connect logs [--component <name>] [--level <level>] [--lines <n>] [--follow]',
    options: [
      { flag: '--component <name>', description: 'Filter component (web, worker, gateway, service, runtime)' },
      { flag: '--level <level>', description: 'Filter severity level' },
      { flag: '--lines <n>', description: 'Number of trailing lines', defaultValue: '100' },
      { flag: '--follow, -f', description: 'Stream log output' },
    ],
    platforms: ALL_PLATFORMS,
    permissions: 'user',
    jsonSupport: false,
    docsPath: 'cli/logs.html',
    examples: ['connect logs', 'connect logs --component worker --lines 50', 'connect logs --follow'],
    related: ['status', 'diagnostics export'],
  },
  {
    name: 'menu',
    group: 'lifecycle',
    description: 'Open the interactive Connect terminal management console.',
    syntax: 'connect menu',
    platforms: ALL_PLATFORMS,
    permissions: 'user',
    jsonSupport: false,
    docsPath: 'cli/index.html',
    examples: ['connect menu', 'connect manage'],
    related: ['status', 'start', 'doctor'],
  },
  {
    name: 'manage',
    group: 'lifecycle',
    description: 'Alias for `connect menu` interactive terminal management console.',
    syntax: 'connect manage',
    platforms: ALL_PLATFORMS,
    permissions: 'user',
    jsonSupport: false,
    docsPath: 'cli/index.html',
    examples: ['connect manage'],
    related: ['menu', 'status'],
  },
  {
    name: 'repair',
    group: 'lifecycle',
    description: 'Safely repair directories, database migrations, integrity, and installed service paths.',
    syntax: 'connect repair [--json]',
    platforms: ALL_PLATFORMS,
    permissions: 'user',
    jsonSupport: true,
    docsPath: 'cli/lifecycle.html#doctor',
    examples: ['connect repair', 'connect repair --json'],
    related: ['doctor', 'service repair'],
  },
  {
    name: 'config',
    group: 'configuration',
    description: 'Inspect, validate, or update Connect paths, ports, and update configuration.',
    syntax: 'connect config [show | list | path | validate | get <key> | set <key> <value> | reset]',
    platforms: ALL_PLATFORMS,
    permissions: 'user',
    jsonSupport: true,
    docsPath: 'cli/configuration.html',
    examples: ['connect config', 'connect config list', 'connect config path', 'connect config validate', 'connect config set updates.channel stable'],
    related: ['info', 'init'],
  },
  {
    name: 'clear',
    group: 'lifecycle',
    description: 'Interactively select and clear logs and received runtime data. Never deletes credentials, accounts, projects, or mailbox definitions.',
    syntax: 'connect clear [--all] [--only <csv>] [--dry-run] [--yes] [--json]',
    options: [
      { flag: '--all', description: 'Select all safe clearable categories (non-interactive)' },
      { flag: '--only <csv>', description: 'Comma-separated categories (logs,app_logs,audit_logs,cloudflare_logs,traffic,mail,webhooks,monitoring,jobs,cache)' },
      { flag: '--dry-run', description: 'Preview what would be cleared without deleting anything' },
      { flag: '--yes, -y', description: 'Skip confirmation prompt when using --all or --only' },
    ],
    platforms: ALL_PLATFORMS,
    permissions: 'user',
    jsonSupport: true,
    docsPath: 'cli/clear.html',
    examples: ['connect clear', 'connect clear --dry-run', 'connect clear --only logs,mail,traffic --yes'],
    related: ['reset', 'logs', 'backup create'],
  },
  {
    name: 'reset',
    group: 'lifecycle',
    description: 'Reset local Connect state (requires confirmation; never deletes project source code).',
    syntax: 'connect reset [--configuration | --database | --all] [--dry-run] [--yes]',
    options: [
      { flag: '--configuration', description: 'Reset update/configuration settings only' },
      { flag: '--database', description: 'Re-create local SQLite database only' },
      { flag: '--all', description: 'Factory reset all local Connect data (default)' },
      { flag: '--dry-run', description: 'Preview what would be reset without mutating files' },
    ],
    platforms: ALL_PLATFORMS,
    permissions: 'user',
    jsonSupport: true,
    docsPath: 'cli/lifecycle.html#reset',
    examples: ['connect reset --dry-run', 'connect reset --configuration'],
    related: ['uninstall', 'backup create'],
  },
  {
    name: 'uninstall',
    group: 'lifecycle',
    description: 'Stop services, remove service registration, and remove the global npm package. Preserves user data by default.',
    syntax: 'connect uninstall [--keep-data | --purge-data] [--dry-run] [--yes]',
    options: [
      { flag: '--keep-data', description: 'Keep local Connect data directory (default)' },
      { flag: '--purge-data', description: 'Delete local Connect data directory after confirmation' },
      { flag: '--dry-run', description: 'Show exact removal and preservation plan without deleting anything' },
    ],
    platforms: ALL_PLATFORMS,
    permissions: 'user',
    jsonSupport: true,
    docsPath: 'getting-started/uninstallation.html',
    examples: ['connect uninstall --dry-run', 'connect uninstall', 'connect uninstall --purge-data'],
    related: ['service uninstall', 'reset'],
  },
  {
    name: 'completion',
    group: 'lifecycle',
    description: 'Generate shell completion scripts (bash, zsh, fish, powershell).',
    syntax: 'connect completion <bash|zsh|fish|powershell>',
    arguments: [{ name: 'shell', description: 'Target shell', required: true }],
    platforms: ALL_PLATFORMS,
    permissions: 'user',
    jsonSupport: false,
    docsPath: 'cli/lifecycle.html#completion',
    examples: ['connect completion zsh', 'connect completion bash'],
    related: ['help'],
  },
  {
    name: 'help',
    group: 'lifecycle',
    description: 'Show help for Connect or a specific command.',
    syntax: 'connect help [command]',
    platforms: ALL_PLATFORMS,
    permissions: 'user',
    jsonSupport: false,
    docsPath: 'cli/index.html',
    examples: ['connect help', 'connect help start'],
    related: ['docs command'],
  },
  {
    name: 'runtime run',
    group: 'lifecycle',
    description: 'Internal unified process supervisor managing Web, Worker, and Gateway.',
    syntax: 'connect runtime run [--port <port>]',
    platforms: ALL_PLATFORMS,
    permissions: 'user',
    jsonSupport: false,
    docsPath: 'architecture/runtime-supervisor.html',
    examples: ['connect runtime run'],
    related: ['start', 'service install'],
  },

  // Native services & autostart
  ...(['install', 'uninstall', 'start', 'stop', 'restart', 'status', 'enable', 'disable', 'logs', 'doctor', 'repair'] as const).map(
    (sub): CliCommandDef => ({
      name: `service ${sub}`,
      group: 'services',
      description: `Manage native OS background service (${sub}).`,
      syntax:
        sub === 'install'
          ? 'connect service install [--user | --system] [--enable] [--start]'
          : `connect service ${sub} [--user | --system]`,
      options:
        sub === 'install'
          ? [
              { flag: '--user', description: 'Install user-level service (default)' },
              { flag: '--system', description: 'Install system-boot service (requires elevation)' },
              { flag: '--enable', description: 'Enable automatic startup' },
              { flag: '--start', description: 'Start service immediately' },
            ]
          : [
              { flag: '--user', description: 'Target user-level service (default)' },
              { flag: '--system', description: 'Target system-level service' },
            ],
      platforms: ALL_PLATFORMS,
      permissions: 'optional-admin',
      jsonSupport: true,
      docsPath: `cli/services.html#${sub}`,
      examples:
        sub === 'install'
          ? ['connect service install --user --enable --start', 'connect service install --system --enable --start']
          : [`connect service ${sub}`],
      related: ['autostart status', 'status'],
    }),
  ),
  ...(['enable', 'disable', 'status'] as const).map(
    (sub): CliCommandDef => ({
      name: `autostart ${sub}`,
      group: 'autostart',
      description: `${sub === 'status' ? 'Inspect' : sub === 'enable' ? 'Enable' : 'Disable'} automatic startup via the native service manager.`,
      syntax: `connect autostart ${sub} [--user | --system]`,
      platforms: ALL_PLATFORMS,
      permissions: 'optional-admin',
      jsonSupport: true,
      docsPath: `cli/autostart.html#${sub}`,
      examples: [`connect autostart ${sub}`],
      related: ['service status', 'service install'],
    }),
  ),

  // Updates
  {
    name: 'update',
    group: 'updates',
    description: 'Check or install HostQubix Connect updates using Node.js.',
    syntax: 'connect update [--check] [--channel <stable|beta|alpha|rc>] [--version <ver>] [--dry-run]',
    options: [
      { flag: '--check', description: 'Check for updates without installing' },
      { flag: '--channel <channel>', description: 'Release channel (stable, beta, alpha, rc)' },
      { flag: '--version <ver>', description: 'Install explicit version' },
      { flag: '--dry-run', description: 'Preview update plan' },
    ],
    platforms: ALL_PLATFORMS,
    permissions: 'user',
    jsonSupport: true,
    docsPath: 'cli/updates.html',
    examples: ['connect update --check', 'connect update --channel beta --dry-run', 'connect update'],
    related: ['update status', 'update doctor'],
  },
  ...(['settings', 'enable', 'disable', 'status', 'resume', 'retry', 'cancel', 'rollback', 'history', 'logs', 'doctor'] as const).map(
    (sub): CliCommandDef => ({
      name: `update ${sub}`,
      group: 'updates',
      description: `Manage Connect application update ${sub}.`,
      syntax: `connect update ${sub}`,
      platforms: ALL_PLATFORMS,
      permissions: 'user',
      jsonSupport: true,
      docsPath: `cli/updates.html#${sub}`,
      examples: [`connect update ${sub}`],
      related: ['update'],
    }),
  ),
  {
    name: 'check-update',
    group: 'updates',
    description: 'Alias for `connect update --check`.',
    syntax: 'connect check-update',
    platforms: ALL_PLATFORMS,
    permissions: 'user',
    jsonSupport: true,
    docsPath: 'cli/updates.html',
    examples: ['connect check-update'],
    related: ['update'],
  },
  {
    name: 'updates',
    group: 'updates',
    description: 'Display update status and available update management commands.',
    syntax: 'connect updates',
    platforms: ALL_PLATFORMS,
    permissions: 'user',
    jsonSupport: true,
    docsPath: 'cli/updates.html',
    examples: ['connect updates'],
    related: ['update', 'update status'],
  },

  // Queue
  ...(['status', 'list', 'failed', 'retry', 'cancel', 'pause', 'resume', 'purge'] as const).map(
    (sub): CliCommandDef => ({
      name: `queue ${sub}`,
      group: 'queue',
      description: `SQLite persistent background queue: ${sub}.`,
      syntax:
        sub === 'retry' || sub === 'cancel'
          ? `connect queue ${sub} <jobId>`
          : `connect queue ${sub}`,
      platforms: ALL_PLATFORMS,
      permissions: 'user',
      jsonSupport: true,
      docsPath: `cli/queue.html#${sub}`,
      examples: [sub === 'retry' || sub === 'cancel' ? `connect queue ${sub} <job-id>` : `connect queue ${sub}`],
      related: ['queue status', 'status'],
    }),
  ),

  // Projects
  ...(['list', 'add', 'import', 'info', 'start', 'stop', 'restart', 'logs', 'remove'] as const).map(
    (sub): CliCommandDef => ({
      name: `projects ${sub}`,
      group: 'projects',
      description: `Local development project management: ${sub}.`,
      syntax: `connect projects ${sub} [target]`,
      platforms: ALL_PLATFORMS,
      permissions: 'user',
      jsonSupport: true,
      docsPath: `cli/projects.html#${sub}`,
      examples: [sub === 'import' || sub === 'add' ? 'connect projects import ./my-app' : `connect projects ${sub}`],
      related: ['ports list', 'tunnel list'],
    }),
  ),

  // Tunnels & Cloudflare
  ...(['list', 'create', 'quick', 'start', 'stop', 'restart', 'status', 'logs', 'delete'] as const).map(
    (sub): CliCommandDef => ({
      name: `tunnel ${sub}`,
      group: 'tunnels',
      description: `Cloudflare Tunnel lifecycle: ${sub}.`,
      syntax: `connect tunnel ${sub} [target]`,
      platforms: ALL_PLATFORMS,
      permissions: 'user',
      jsonSupport: true,
      docsPath: `cli/tunnels.html#${sub}`,
      examples: [sub === 'quick' ? 'connect tunnel quick http://127.0.0.1:3000' : `connect tunnel ${sub}`],
      related: ['cloudflare status', 'dns list'],
    }),
  ),
  ...(['accounts', 'login', 'logout', 'status', 'sync', 'zones', 'doctor'] as const).map(
    (sub): CliCommandDef => ({
      name: `cloudflare ${sub}`,
      group: 'cloudflare',
      description: `Cloudflare account and API management: ${sub}.`,
      syntax: `connect cloudflare ${sub}`,
      platforms: ALL_PLATFORMS,
      permissions: 'user',
      jsonSupport: true,
      docsPath: `cli/cloudflare.html#${sub}`,
      examples: [`connect cloudflare ${sub}`],
      related: ['tunnel list', 'dns list'],
    }),
  ),

  // Network: DNS, Ports, Domains, Certificates
  ...(['list', 'add', 'update', 'delete', 'lookup'] as const).map(
    (sub): CliCommandDef => ({
      name: `dns ${sub}`,
      group: 'dns',
      description: `DNS record management and lookup: ${sub}.`,
      syntax: `connect dns ${sub} [args]`,
      platforms: ALL_PLATFORMS,
      permissions: 'user',
      jsonSupport: true,
      docsPath: `cli/dns.html#${sub}`,
      examples: [sub === 'lookup' ? 'connect dns lookup example.com' : `connect dns ${sub}`],
      related: ['cloudflare zones', 'diagnostics dns'],
    }),
  ),
  ...(['list', 'check', 'find', 'inspect'] as const).map(
    (sub): CliCommandDef => ({
      name: `ports ${sub}`,
      group: 'ports',
      description: `Local listening port discovery and inspection: ${sub}.`,
      syntax: sub === 'list' || sub === 'find' ? `connect ports ${sub}` : `connect ports ${sub} <port>`,
      platforms: ALL_PLATFORMS,
      permissions: 'user',
      jsonSupport: true,
      docsPath: `cli/ports.html#${sub}`,
      examples: [sub === 'check' ? 'connect ports check 3000' : `connect ports ${sub}`],
      related: ['projects list', 'diagnostics tcp'],
    }),
  ),
  ...(['list', 'add', 'remove', 'status', 'doctor'] as const).map(
    (sub): CliCommandDef => ({
      name: `domains ${sub}`,
      group: 'domains',
      description: `Local domain mapping (.test): ${sub}.`,
      syntax: `connect domains ${sub} [domain] [targetUrl]`,
      platforms: ALL_PLATFORMS,
      permissions: 'optional-admin',
      jsonSupport: true,
      docsPath: `cli/domains.html#${sub}`,
      examples: [sub === 'add' ? 'connect domains add app.test http://127.0.0.1:3000' : `connect domains ${sub}`],
      related: ['certificates list', 'gateway routes'],
    }),
  ),
  ...(['list', 'create', 'renew', 'trust', 'untrust', 'remove'] as const).map(
    (sub): CliCommandDef => ({
      name: `certificates ${sub}`,
      group: 'certificates',
      description: `Local HTTPS certificate management: ${sub}.`,
      syntax: `connect certificates ${sub} [domain]`,
      platforms: ALL_PLATFORMS,
      permissions: 'optional-admin',
      jsonSupport: true,
      docsPath: `cli/certificates.html#${sub}`,
      examples: [sub === 'create' ? 'connect certificates create app.test' : `connect certificates ${sub}`],
      related: ['domains list', 'diagnostics tls'],
    }),
  ),

  // Gateway & traffic
  ...(['status', 'routes', 'reload', 'logs'] as const).map(
    (sub): CliCommandDef => ({
      name: `gateway ${sub}`,
      group: 'gateway',
      description: `Reverse proxy gateway control: ${sub}.`,
      syntax: `connect gateway ${sub}`,
      platforms: ALL_PLATFORMS,
      permissions: 'user',
      jsonSupport: true,
      docsPath: `cli/gateway.html#${sub}`,
      examples: [`connect gateway ${sub}`],
      related: ['traffic list', 'status'],
    }),
  ),
  ...(['list', 'inspect', 'replay', 'export', 'clear', 'pause', 'resume'] as const).map(
    (sub): CliCommandDef => ({
      name: `traffic ${sub}`,
      group: 'traffic',
      description: `HTTP traffic inspection: ${sub}.`,
      syntax: `connect traffic ${sub} [id]`,
      platforms: ALL_PLATFORMS,
      permissions: 'user',
      jsonSupport: true,
      docsPath: `cli/traffic.html#${sub}`,
      examples: [`connect traffic ${sub}`],
      related: ['gateway status', 'api request'],
    }),
  ),

  // API & Webhooks
  ...(['request', 'collections', 'import', 'export', 'history'] as const).map(
    (sub): CliCommandDef => ({
      name: `api ${sub}`,
      group: 'api-client',
      description: `Built-in API testing client: ${sub}.`,
      syntax: sub === 'request' ? 'connect api request <method> <url>' : `connect api ${sub}`,
      platforms: ALL_PLATFORMS,
      permissions: 'user',
      jsonSupport: true,
      docsPath: `cli/api-client.html#${sub}`,
      examples: [sub === 'request' ? 'connect api request GET http://127.0.0.1:3080/api/health' : `connect api ${sub}`],
      related: ['traffic list', 'webhooks list'],
    }),
  ),
  ...(['list', 'create', 'inspect', 'replay', 'delete'] as const).map(
    (sub): CliCommandDef => ({
      name: `webhooks ${sub}`,
      group: 'webhooks',
      description: `Local webhook endpoints and replay: ${sub}.`,
      syntax: `connect webhooks ${sub} [args]`,
      platforms: ALL_PLATFORMS,
      permissions: 'user',
      jsonSupport: true,
      docsPath: `cli/webhooks.html#${sub}`,
      examples: [`connect webhooks ${sub}`],
      related: ['gateway routes', 'traffic list'],
    }),
  ),
  ...(['status', 'start', 'stop', 'restart', 'inbox', 'list', 'show', 'delete', 'clear', 'stats', 'test', 'config', 'logs', 'doctor', 'domain', 'mailbox', 'alias', 'messages'] as const).map(
    (sub): CliCommandDef => ({
      name: `mail ${sub}`,
      group: 'mail',
      description: `Native local multi-mailbox SMTP testing: ${sub}.`,
      syntax:
        sub === 'domain'
          ? 'connect mail domain <list|create|delete> [name]'
          : sub === 'mailbox'
            ? 'connect mail mailbox <list|create|show|clear|delete> [address]'
            : sub === 'alias'
              ? 'connect mail alias <list|create|delete> [alias] [target]'
              : sub === 'messages'
                ? 'connect mail messages <list|show|delete> [id]'
                : sub === 'show' || sub === 'delete'
                  ? `connect mail ${sub} <id>`
                  : sub === 'test'
                    ? 'connect mail test [--kind <text|html|attachment|multipart>] [--to <email>]'
                    : `connect mail ${sub}`,
      platforms: ALL_PLATFORMS,
      permissions: 'user',
      jsonSupport: true,
      docsPath: `cli/mail.html#${sub}`,
      examples: [`connect mail ${sub}`],
      related: ['mail status', 'mail mailbox list', 'mail domain list'],
    }),
  ),

  // Monitoring & Docker
  ...(['list', 'add', 'remove', 'status', 'check', 'pause', 'resume'] as const).map(
    (sub): CliCommandDef => ({
      name: `monitor ${sub}`,
      group: 'monitoring',
      description: `Health check monitoring: ${sub}.`,
      syntax: `connect monitor ${sub} [args]`,
      platforms: ALL_PLATFORMS,
      permissions: 'user',
      jsonSupport: true,
      docsPath: `cli/monitoring.html#${sub}`,
      examples: [`connect monitor ${sub}`],
      related: ['diagnostics network', 'status'],
    }),
  ),
  ...(['status', 'containers', 'images', 'volumes', 'networks', 'start', 'stop', 'restart', 'logs', 'compose'] as const).map(
    (sub): CliCommandDef => ({
      name: `docker ${sub}`,
      group: 'docker',
      description: `Optional Docker management: ${sub}.`,
      syntax: `connect docker ${sub} [target]`,
      platforms: ALL_PLATFORMS,
      permissions: 'user',
      jsonSupport: true,
      docsPath: `cli/docker.html#${sub}`,
      examples: [`connect docker ${sub}`],
      related: ['projects list', 'ports list'],
    }),
  ),

  // Database, Backup, Diagnostics
  ...(['status', 'check', 'migrate', 'optimize'] as const).map(
    (sub): CliCommandDef => ({
      name: `database ${sub}`,
      group: 'database',
      description: `SQLite database maintenance: ${sub}.`,
      syntax: `connect database ${sub}`,
      platforms: ALL_PLATFORMS,
      permissions: 'user',
      jsonSupport: true,
      docsPath: `cli/database.html#${sub}`,
      examples: [`connect database ${sub}`],
      related: ['backup create', 'doctor'],
    }),
  ),
  ...(['create', 'list', 'verify', 'restore', 'export', 'delete'] as const).map(
    (sub): CliCommandDef => ({
      name: `backup ${sub}`,
      group: 'backup',
      description: `Consistent SQLite backup management: ${sub}.`,
      syntax:
        sub === 'create' || sub === 'list'
          ? `connect backup ${sub}`
          : sub === 'export'
            ? 'connect backup export <id> <destinationPath>'
            : `connect backup ${sub} <id>`,
      platforms: ALL_PLATFORMS,
      permissions: 'user',
      jsonSupport: true,
      docsPath: `cli/backup.html#${sub}`,
      examples: [sub === 'create' ? 'connect backup create' : `connect backup ${sub}`],
      related: ['database check', 'reset'],
    }),
  ),
  ...(['network', 'dns', 'http', 'tcp', 'tls', 'export'] as const).map(
    (sub): CliCommandDef => ({
      name: `diagnostics ${sub}`,
      group: 'diagnostics',
      description: `Network and system diagnostics: ${sub}.`,
      syntax: `connect diagnostics ${sub} [target]`,
      platforms: ALL_PLATFORMS,
      permissions: 'user',
      jsonSupport: true,
      docsPath: `cli/diagnostics.html#${sub}`,
      examples: [`connect diagnostics ${sub}`],
      related: ['doctor', 'dns lookup'],
    }),
  ),

  // GitHub
  ...(['status', 'auth', 'info', 'sync', 'pull', 'push', 'branches', 'tags', 'releases', 'workflows', 'doctor'] as const).map(
    (sub): CliCommandDef => ({
      name: `github ${sub}`,
      group: 'github',
      description: `GitHub repository management: ${sub}.`,
      syntax: `connect github ${sub}`,
      platforms: ALL_PLATFORMS,
      permissions: 'maintainer',
      maintainerOnly: true,
      jsonSupport: true,
      docsPath: `cli/github.html#${sub}`,
      examples: [`connect github ${sub}`],
      related: ['release check', 'docs deployment'],
    }),
  ),

  // Release
  {
    name: 'release',
    group: 'release',
    description: 'Run automated decimal-rollover release workflow (use --dry-run to preview).',
    syntax: 'connect release [--dry-run] [--patch|--minor|--major|--version <ver>] [--stable|--alpha|--beta|--rc]',
    options: [
      { flag: '--dry-run', description: 'Preview release plan without mutating files' },
      { flag: '--patch / --minor / --major', description: 'Explicit decimal rollover bump' },
      { flag: '--version <ver>', description: 'Explicit release version' },
      { flag: '--stable / --alpha / --beta / --rc', description: 'Release channel' },
    ],
    platforms: ALL_PLATFORMS,
    permissions: 'maintainer',
    maintainerOnly: true,
    jsonSupport: true,
    docsPath: 'cli/release.html',
    examples: ['connect release --dry-run', 'connect release --alpha --dry-run'],
    related: ['release check', 'release next', 'github status'],
  },
  ...(['check', 'current', 'next', 'status', 'history', 'notes', 'resume', 'doctor'] as const).map(
    (sub): CliCommandDef => ({
      name: `release ${sub}`,
      group: 'release',
      description: `Release management: ${sub}.`,
      syntax: `connect release ${sub}`,
      platforms: ALL_PLATFORMS,
      permissions: 'maintainer',
      maintainerOnly: true,
      jsonSupport: true,
      docsPath: `cli/release.html#${sub}`,
      examples: [`connect release ${sub}`],
      related: ['release', 'github status'],
    }),
  ),

  // Documentation (end-user + maintainer)
  {
    name: 'docs',
    group: 'documentation',
    description: 'Open or display the HostQubix Connect documentation website URL.',
    syntax: 'connect docs',
    platforms: ALL_PLATFORMS,
    permissions: 'user',
    jsonSupport: true,
    docsPath: 'cli/documentation.html',
    examples: ['connect docs', 'connect docs open installation'],
    related: ['docs search', 'docs command'],
  },
  ...(['open', 'search', 'command', 'version', 'offline'] as const).map(
    (sub): CliCommandDef => ({
      name: `docs ${sub}`,
      group: 'documentation',
      description: `End-user documentation helper: ${sub}.`,
      syntax:
        sub === 'search'
          ? 'connect docs search "<query>"'
          : sub === 'command'
            ? 'connect docs command <name>'
            : sub === 'open'
              ? 'connect docs open [page]'
              : `connect docs ${sub}`,
      platforms: ALL_PLATFORMS,
      permissions: 'user',
      jsonSupport: true,
      docsPath: `cli/documentation.html#${sub}`,
      examples: [
        sub === 'search'
          ? 'connect docs search "cloudflare tunnel"'
          : sub === 'command'
            ? 'connect docs command start'
            : `connect docs ${sub}`,
      ],
      related: ['docs', 'help'],
    }),
  ),
  ...(['status', 'init', 'generate', 'screenshots', 'validate', 'build', 'serve', 'preview', 'clean', 'sync', 'deploy', 'deployment', 'doctor', 'export'] as const).map(
    (sub): CliCommandDef => ({
      name: `docs ${sub}`,
      group: 'documentation',
      description: `Maintainer documentation pipeline: ${sub}.`,
      syntax: `connect docs ${sub}`,
      platforms: ALL_PLATFORMS,
      permissions: 'maintainer',
      maintainerOnly: true,
      jsonSupport: true,
      docsPath: `cli/documentation.html#${sub}`,
      examples: [`connect docs ${sub}`],
      related: ['docs status', 'release check'],
    }),
  ),
];

export function findCommandDef(name: string): CliCommandDef | undefined {
  const normalized = name.trim().replace(/\s+/g, ' ').toLowerCase();
  return CLI_COMMANDS.find((c) => c.name.toLowerCase() === normalized);
}

export function searchCommandDefs(query: string): CliCommandDef[] {
  const q = query.trim().toLowerCase();
  if (!q) return CLI_COMMANDS;
  return CLI_COMMANDS.filter(
    (c) =>
      c.name.toLowerCase().includes(q) ||
      c.description.toLowerCase().includes(q) ||
      c.group.toLowerCase().includes(q) ||
      c.examples.some((e) => e.toLowerCase().includes(q)),
  );
}
