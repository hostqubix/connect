# Installation

HostQubix Connect is published on npm as [`@hostqubix/connect`](https://www.npmjs.com/package/@hostqubix/connect) and is designed to be installed globally so the `connect` command works from any directory without cloning the repository or running a manual build.

> **Note about npmjs.com:** The install box on npmjs.com displays `npm i @hostqubix/connect` without `-g`. Include `-g` so npm registers the global `connect` CLI executable on your `PATH`.

## Global npm Installation (Recommended)

<InstallCommand command="npm install -g @hostqubix/connect" />

### Requirements

- **Node.js `>= 24.0.0`** (LTS recommended) and bundled `npm`
- **Optional external tools:** `cloudflared` (Cloudflare Tunnels), `docker` (container view), `openssl` (local HTTPS certificates), `gh` (GitHub maintainer workflows)

No manual build step, Redis, Docker, Mailpit binary, or external database is required.

### By Operating System

<PlatformTabs>
  <template #windows>

1. Install **Node.js 24 LTS or newer** from [nodejs.org](https://nodejs.org/) or with `winget`:
   ```powershell
   winget install OpenJS.NodeJS.LTS
   ```
2. Open a new **PowerShell** or **Windows Terminal** session and verify Node.js:
   ```powershell
   node --version
   npm --version
   ```
3. Install Connect globally:
   ```powershell
   npm install -g @hostqubix/connect
   ```
4. Verify the global CLI and run diagnostics:
   ```powershell
   connect --version
   connect doctor
   ```
5. Start Connect:
   ```powershell
   connect start
   ```
   Open `http://127.0.0.1:3080` in your browser.
6. *(Optional)* Enable user-level autostart via Task Scheduler:
   ```powershell
   connect service install --user --enable --start
   ```

  </template>
  <template #macos>

1. Install **Node.js 24 LTS or newer** via Homebrew (`brew install node`), nvm/fnm/Volta, ServBay, or [nodejs.org](https://nodejs.org/).
2. Verify Node.js in **Terminal**:
   ```bash
   node --version
   npm --version
   ```
3. Install Connect globally:
   ```bash
   npm install -g @hostqubix/connect
   ```
4. Verify the global CLI and run diagnostics:
   ```bash
   connect --version
   connect doctor
   ```
5. Start Connect:
   ```bash
   connect start
   ```
   Open `http://127.0.0.1:3080` in your browser.
6. *(Optional)* Enable user-level autostart via LaunchAgent:
   ```bash
   connect service install --user --enable --start
   ```

  </template>
  <template #linux>

1. Install **Node.js 24 LTS or newer** via your distribution package manager, nvm/fnm/Volta, or [nodejs.org](https://nodejs.org/).
2. Verify Node.js in your shell:
   ```bash
   node --version
   npm --version
   ```
3. Install Connect globally:
   ```bash
   npm install -g @hostqubix/connect
   ```
4. Verify the global CLI and run diagnostics:
   ```bash
   connect --version
   connect doctor
   ```
5. Start Connect:
   ```bash
   connect start
   ```
   Open `http://127.0.0.1:3080` in your browser.
6. *(Optional)* Enable user-level autostart via `systemd --user`:
   ```bash
   connect service install --user --enable --start
   ```

  </template>
</PlatformTabs>

## Verify Your Installation

Run from any directory outside a project checkout:

```bash
connect --version
connect --help
connect doctor
```

Expected default endpoints after `connect start`:

- **Dashboard & API:** `http://127.0.0.1:3080`
- **Reverse Proxy Gateway:** `http://127.0.0.1:9080`
- **Connect Mail SMTP Capture:** `127.0.0.1:1025`

## Troubleshooting Global `PATH`

If your shell reports `command not found: connect` (or PowerShell cannot recognize `connect`), confirm where npm installs global executables:

### macOS & Linux

```bash
npm prefix -g
npm bin -g 2>/dev/null || echo "$(npm prefix -g)/bin"
which connect
```

If `$(npm prefix -g)/bin` is missing from your `PATH`, add it to your shell profile (`~/.zshrc`, `~/.bashrc`, or `~/.profile`):

```bash
export PATH="$(npm prefix -g)/bin:$PATH"
```

Then restart your terminal. If you use **nvm**, **fnm**, **Volta**, **Homebrew**, or **ServBay**, make sure the same Node.js version manager is active in new shells (multiple global installs can shadow each other — check with `which -a connect`).

To avoid permission errors on Linux without using `sudo`, configure a user-owned global prefix:

```bash
mkdir -p ~/.npm-global
npm config set prefix ~/.npm-global
export PATH="$HOME/.npm-global/bin:$PATH"
npm install -g @hostqubix/connect
```

### Windows PowerShell

```powershell
npm prefix -g
where.exe connect
```

Ensure the directory printed by `npm prefix -g` (typically `%APPDATA%\npm`) is listed in your user **Path** environment variable, then open a new PowerShell window.

## Update, Reinstall, and Uninstall

### Update

```bash
npm update -g @hostqubix/connect
```

Or use Connect's built-in updater (creates a backup and verifies the updated CLI version):

```bash
connect update --check
connect update
```

### Reinstall

Your projects, mailboxes, captured emails, SQLite database, credentials, and settings live outside `node_modules` and are preserved across reinstalls:

```bash
npm uninstall -g @hostqubix/connect
npm install -g @hostqubix/connect
connect --version
connect doctor
```

### Uninstall

```bash
connect uninstall                # Stops runtime & removes services (keeps user data)
npm uninstall -g @hostqubix/connect
```

See [Uninstall HostQubix Connect](./uninstallation.md) for manual cleanup steps and `--purge-data`.

## Source Installation (For Contributors)

Use a source checkout only if you are contributing to HostQubix Connect, modifying the dashboard, or running the full test suite:

```bash
git clone https://github.com/hostqubix/connect.git
cd connect
npm install
npm run build
```

### Running the CLI in Dev Mode (`./connect`)

On macOS and Linux, the repository includes an executable `./connect` wrapper so you can invoke CLI commands directly against your local checkout without installing globally:

```bash
./connect --version
./connect doctor
./connect start
./connect logs
./connect mail --help
./connect clear --dry-run
```

- Works from any working directory (for example, `/path/to/connect/connect --version`) and through symlinks.
- Automatically runs `npm run build:cli` if `dist/cli/index.js` has not been built yet. After editing TypeScript CLI files, run `npm run build:cli` to rebuild `dist/cli/index.js` and `dist/cli/tui.mjs`.
- Excluded from the published npm package (global users run `connect` directly).
- On Windows (or if you prefer calling Node directly), use `node dist/cli/index.js <command>`.

For local development with the live dashboard, gateway, worker, SMTP server, VitePress docs, and interactive terminal UI:

```bash
npm run dev
```

Contributors can run `npm run test:package` to pack a tarball and verify global installation in an isolated temporary prefix.

## Notes

- Global npm installation does **not** automatically register system services, install TLS certificates, expose local apps publicly, or request administrator privileges.
- All persistent user data is stored outside the npm package directory. See [Data Directories](../configuration/data-directories.md).
- Local npm installation (`npm install @hostqubix/connect`) remains supported for contributors and tooling integrations, though global installation is recommended for everyday CLI usage.
