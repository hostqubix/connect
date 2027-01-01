import { defineConfig } from 'drizzle-kit';

export default defineConfig({
  schema: './src/server/database/schema/index.ts',
  out: './drizzle',
  dialect: 'sqlite',
  dbCredentials: {
    url: process.env.HOSTQUBIX_DB_PATH ?? './.local-dev.sqlite',
  },
});
