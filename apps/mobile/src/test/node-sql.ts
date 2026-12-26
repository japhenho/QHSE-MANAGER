import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import type { SqlConnection, SqlDriver, SqlValue } from '../storage/sql';

/**
 * A `SqlDriver` on Node's own SQLite, for tests: every query really runs. Node's SQLite
 * has no SQLCipher; `cipher: true` makes it answer `PRAGMA cipher_version` and remember
 * the key of each file, so that a different key fails as SQLCipher would.
 */
export interface NodeSqlDriver extends SqlDriver {
  /** Every statement given to `exec`, in order, per file name. */
  readonly log: Map<string, string[]>;
  readonly openCount: () => number;
}

export function nodeSqlDriver(options: { cipher: boolean }): NodeSqlDriver {
  const files = new Map<string, DatabaseSync>();
  const keys = new Map<string, string>();
  const log = new Map<string, string[]>();
  let opened = 0;
  const bind = (values: readonly SqlValue[] | undefined): SQLInputValue[] => [...(values ?? [])];

  return {
    log,
    openCount: () => opened,
    async open(name: string): Promise<SqlConnection> {
      opened += 1;
      const database =
        name === ':memory:'
          ? new DatabaseSync(':memory:')
          : (files.get(name) ?? new DatabaseSync(':memory:'));
      if (name !== ':memory:') files.set(name, database);
      const statements = log.get(name) ?? [];
      log.set(name, statements);
      let key: string | null = null;
      let closed = false;
      const guard = () => {
        if (closed) throw new Error('Connection closed');
        const expected = keys.get(name);
        if (options.cipher && expected !== undefined && key !== expected) {
          throw new Error('file is not a database');
        }
      };
      return {
        async exec(sql) {
          if (closed) throw new Error('Connection closed');
          statements.push(sql);
          const match = /^PRAGMA key = "(.*)";$/.exec(sql.trim());
          if (match && options.cipher) {
            key = match[1] ?? null;
            if (!keys.has(name) && key !== null) keys.set(name, key);
            return;
          }
          guard();
          database.exec(sql);
        },
        async run(sql, values) {
          guard();
          database.prepare(sql).run(...bind(values));
        },
        async first<T>(sql: string, values?: readonly SqlValue[]) {
          if (sql.trim() === 'PRAGMA cipher_version') {
            return (options.cipher ? { cipher_version: '4.6.1 community' } : null) as T | null;
          }
          guard();
          return (database.prepare(sql).get(...bind(values)) ?? null) as T | null;
        },
        async all<T>(sql: string, values?: readonly SqlValue[]) {
          guard();
          return database.prepare(sql).all(...bind(values)) as T[];
        },
        async close() {
          closed = true;
        },
      };
    },
  };
}

/** An in-memory secure store, with what was written. */
export function memorySecrets(initial: Record<string, string> = {}) {
  const values = new Map(Object.entries(initial));
  return {
    values,
    get: async (key: string) => values.get(key) ?? null,
    set: async (key: string, value: string) => {
      values.set(key, value);
    },
    remove: async (key: string) => {
      values.delete(key);
    },
  };
}

let counter = 0;
/** Distinct, predictable bytes: tests never need real randomness. */
export function fakeRandomBytes(count: number): Uint8Array {
  counter += 1;
  return Uint8Array.from({ length: count }, (_, index) => (index * 7 + counter) % 256);
}
