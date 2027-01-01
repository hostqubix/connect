# Installation

Install HostQubix Connect globally via npm (once published) or run from the source repository.

<InstallCommand command="npm install -g @hostqubix/connect" />

## By Operating System

<PlatformTabs>
  <template #windows>

1. Install **Node.js 24 LTS or newer** from [nodejs.org](https://nodejs.org/) or `winget install OpenJS.NodeJS.LTS`.
2. Open PowerShell or Windows Terminal and run:
   ```powershell
   npm install -g @hostqubix/connect
   connect --version
   connect doctor
   ```
3. Optional user-level autostart:
   ```powershell
   connect service install --user --enable --start
   ```

  </template>
  <template #macos>

1. Install **Node.js 24 LTS or newer** via Homebrew (`brew install node`) or [nodejs.org](https://nodejs.org/).
2. Install Connect globally:
   ```bash
   npm install -g @hostqubix/connect
   connect --version
   connect doctor
   ```
3. Optional user-level LaunchAgent:
   ```bash
   connect service install --user --enable --start
   ```

  </template>
  <template #linux>

1. Install **Node.js 24 LTS or newer** using your distribution package manager, nvm, or [nodejs.org](https://nodejs.org/).
2. Install Connect globally:
   ```bash
   npm install -g @hostqubix/connect
   connect --version
   connect doctor
   ```
3. Optional user-level systemd service:
   ```bash
   connect service install --user --enable --start
   ```

  </template>
</PlatformTabs>

## Source Checkout Installation

```bash
git clone https://github.com/hostqubix/connect.git
cd connect
npm install
npm run build
node dist/cli/index.js doctor
```

## Notes

- Global npm installation does **not** automatically register system services, install TLS certificates, expose local apps publicly, or request administrator privileges.
- All user data is stored outside the npm package directory. See [Data Directories](../configuration/data-directories.md).
