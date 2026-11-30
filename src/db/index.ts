import {drizzle} from 'drizzle-orm/node-postgres';
import {Pool} from 'pg';
import * as schema from './schema.ts';

declare global {
  var _postgresPool: Pool | undefined;
}

export const createPool = () => {
  if (!global._postgresPool) {
    const connectionString = process.env.SQL_CONNECTION_STRING?.trim();
    global._postgresPool = new Pool(
      connectionString
        ? {connectionString, max: 5, connectionTimeoutMillis: 10000}
        : {
            host: process.env.SQL_HOST,
            user: process.env.SQL_USER,
            password: process.env.SQL_PASSWORD,
            database: process.env.SQL_DB_NAME,
            max: 5,
            connectionTimeoutMillis: 10000,
          },
    );

    global._postgresPool.on('error', (err) => {
      console.error('Unexpected error on idle PostgreSQL pool client:', err);
    });
  }
  return global._postgresPool;
};

type Database = ReturnType<typeof drizzle<typeof schema>>;
let database: Database | undefined;

function getDatabase(): Database {
  database ??= drizzle(createPool(), {schema});
  return database;
}

export const db = new Proxy({} as Database, {
  get(_target, property) {
    const instance = getDatabase();
    const value = Reflect.get(instance, property, instance);
    return typeof value === 'function' ? value.bind(instance) : value;
  },
});
