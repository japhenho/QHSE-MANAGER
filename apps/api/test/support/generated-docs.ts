import { readFileSync, writeFileSync } from 'node:fs';
import type pg from 'pg';

/**
 * Documentation generated from the running application or the migrated database. A spec
 * compares each committed file with what is generated now; with UPDATE_GENERATED_DOCS=1
 * it writes the file instead (`pnpm --filter @qhse/api docs:generate`).
 */
export const UPDATE_GENERATED_DOCS = process.env['UPDATE_GENERATED_DOCS'] === '1';

/** A generated part of a hand-written Markdown page, between two markers. */
export interface GeneratedSection {
  read(): string;
  write(content: string): void;
}

export function generatedSection(file: string, name: string): GeneratedSection {
  const begin = `<!-- ${name}:begin -->`;
  const end = `<!-- ${name}:end -->`;
  const bounds = (doc: string) => {
    const start = doc.indexOf(begin);
    const stop = doc.indexOf(end);
    if (start < 0 || stop < start) throw new Error(`${file}: markers ${begin} … ${end} missing`);
    return { start: start + begin.length, stop };
  };
  return {
    read() {
      const doc = readFileSync(file, 'utf8');
      const { start, stop } = bounds(doc);
      return doc.slice(start, stop).trim();
    },
    write(content) {
      const doc = readFileSync(file, 'utf8');
      const { start, stop } = bounds(doc);
      writeFileSync(file, `${doc.slice(0, start)}\n\n${content}\n\n${doc.slice(stop)}`);
    },
  };
}

// ------------------------------------------------------------ database schema

interface ColumnRow {
  table: string;
  column: string;
  type: string;
  not_null: boolean;
  default_value: string | null;
}
interface ConstraintRow {
  table: string;
  name: string;
  kind: 'p' | 'u' | 'f' | 'c' | 'x';
  definition: string;
  target: string | null;
}
interface TableRow {
  table: string;
  rls: boolean;
  forced: boolean;
}
interface NamedRow {
  table: string;
  name: string;
  definition: string;
}

const MIGRATIONS_TABLE = '_prisma_migrations';

const escapeCell = (value: string) => value.replace(/\|/g, '\\|').replace(/\s+/g, ' ');

/**
 * Markdown description of every application table of the `public` schema: columns,
 * keys, unique indexes, triggers and row-level security, plus a relationship diagram.
 * Read from the catalogue of the migrated database, so it is what the migrations built.
 */
export async function renderDatabaseSchema(client: Pick<pg.ClientBase, 'query'>): Promise<string> {
  const tables = (
    await client.query<TableRow>(
      `SELECT c.relname AS table, c.relrowsecurity AS rls, c.relforcerowsecurity AS forced
         FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p') AND c.relname <> $1
        ORDER BY c.relname`,
      [MIGRATIONS_TABLE],
    )
  ).rows;
  const columns = (
    await client.query<ColumnRow>(
      `SELECT c.relname AS table, a.attname AS column,
              format_type(a.atttypid, a.atttypmod) AS type, a.attnotnull AS not_null,
              pg_get_expr(d.adbin, d.adrelid) AS default_value
         FROM pg_attribute a
         JOIN pg_class c ON c.oid = a.attrelid
         JOIN pg_namespace n ON n.oid = c.relnamespace
         LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
        WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p') AND a.attnum > 0
          AND NOT a.attisdropped
        ORDER BY c.relname, a.attnum`,
    )
  ).rows;
  const constraints = (
    await client.query<ConstraintRow>(
      `SELECT c.relname AS table, k.conname AS name, k.contype AS kind,
              pg_get_constraintdef(k.oid) AS definition, f.relname AS target
         FROM pg_constraint k
         JOIN pg_class c ON c.oid = k.conrelid
         JOIN pg_namespace n ON n.oid = c.relnamespace
         LEFT JOIN pg_class f ON f.oid = k.confrelid
        WHERE n.nspname = 'public' AND k.contype IN ('p', 'u', 'f', 'c', 'x')
        ORDER BY c.relname, k.contype, k.conname`,
    )
  ).rows;
  // Indexes that enforce something without being a constraint (e.g. partial unique).
  const uniqueIndexes = (
    await client.query<NamedRow>(
      `SELECT t.relname AS table, i.relname AS name, pg_get_indexdef(x.indexrelid) AS definition
         FROM pg_index x
         JOIN pg_class i ON i.oid = x.indexrelid
         JOIN pg_class t ON t.oid = x.indrelid
         JOIN pg_namespace n ON n.oid = t.relnamespace
        WHERE n.nspname = 'public' AND x.indisunique
          AND NOT EXISTS (SELECT 1 FROM pg_constraint k WHERE k.conindid = x.indexrelid)
        ORDER BY t.relname, i.relname`,
    )
  ).rows;
  const triggers = (
    await client.query<NamedRow>(
      `SELECT c.relname AS table, t.tgname AS name, p.proname AS definition
         FROM pg_trigger t
         JOIN pg_class c ON c.oid = t.tgrelid
         JOIN pg_namespace n ON n.oid = c.relnamespace
         JOIN pg_proc p ON p.oid = t.tgfoid
        WHERE n.nspname = 'public' AND NOT t.tgisinternal
        ORDER BY c.relname, t.tgname`,
    )
  ).rows;
  const policies = (
    await client.query<NamedRow>(
      `SELECT tablename AS table, policyname AS name, cmd AS definition
         FROM pg_policies WHERE schemaname = 'public' ORDER BY tablename, policyname`,
    )
  ).rows;

  const of = <T extends { table: string }>(rows: readonly T[], table: string) =>
    rows.filter((row) => row.table === table);

  const relations = constraints
    .filter((row) => row.kind === 'f' && row.target)
    .map((row) => `  ${row.target} ||--o{ ${row.table} : "${row.name}"`);
  const diagram = ['```mermaid', 'erDiagram', ...[...new Set(relations)], '```'].join('\n');

  const sections = tables.map(({ table, rls, forced }) => {
    const lines = [`### \`${table}\``, ''];
    lines.push(
      rls
        ? `Sécurité au niveau des lignes : activée${forced ? ' et forcée' : ''} — politiques : ${of(
            policies,
            table,
          )
            .map((row) => `\`${row.name}\` (${row.definition})`)
            .join(', ')}.`
        : 'Sécurité au niveau des lignes : non (table hors tenant).',
      '',
      '| Colonne | Type | Nul | Défaut |',
      '| --- | --- | --- | --- |',
      ...of(columns, table).map(
        (row) =>
          `| \`${row.column}\` | ${escapeCell(row.type)} | ${row.not_null ? 'non' : 'oui'} | ${
            row.default_value ? `\`${escapeCell(row.default_value)}\`` : ''
          } |`,
      ),
    );
    const rules = [
      ...of(constraints, table).map(
        (row) => `- \`${row.name}\` : \`${escapeCell(row.definition)}\``,
      ),
      ...of(uniqueIndexes, table).map(
        (row) => `- \`${row.name}\` : \`${escapeCell(row.definition)}\``,
      ),
      ...of(triggers, table).map(
        (row) => `- déclencheur \`${row.name}\` → \`${row.definition}()\``,
      ),
    ];
    if (rules.length > 0)
      lines.push('', 'Contraintes, index uniques et déclencheurs :', '', ...rules);
    return lines.join('\n');
  });

  return ['## Relations', '', diagram, '', '## Tables', '', sections.join('\n\n')].join('\n');
}
