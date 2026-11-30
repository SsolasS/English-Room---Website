import {defineConfig} from 'drizzle-kit';

export default defineConfig({
  schema: './src/db/schema.ts',
  out: './migrations/postgres',
  dialect: 'postgresql',
  schemaFilter: ['public'],
  verbose: true,
});
