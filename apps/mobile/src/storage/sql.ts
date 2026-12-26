/**
 * The part of SQLite the application uses. The device gives `expo-sqlite` (SQLCipher
 * build); the tests give Node's own SQLite, so every query really runs under test.
 */
export type SqlValue = string | number | null;

export interface SqlConnection {
  /** Runs one or several statements without parameters (schema, pragmas). */
  exec(sql: string): Promise<void>;
  run(sql: string, params?: readonly SqlValue[]): Promise<void>;
  first<T>(sql: string, params?: readonly SqlValue[]): Promise<T | null>;
  all<T>(sql: string, params?: readonly SqlValue[]): Promise<T[]>;
  close(): Promise<void>;
}

export interface SqlDriver {
  /** Opens (and creates when absent) the database file of this name. */
  open(name: string): Promise<SqlConnection>;
}
