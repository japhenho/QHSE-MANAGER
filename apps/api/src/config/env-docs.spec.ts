import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { envSchema } from './env.schema.js';

const ROOT = join(import.meta.dirname, '../../../..');
const read = (file: string) => readFileSync(join(ROOT, file), 'utf8');

/** Names written `NAME=` or `# NAME=` at the start of a line of .env.example. */
function exampleVariables(): string[] {
  return [...read('.env.example').matchAll(/^#?\s*([A-Z][A-Z0-9_]+)=/gm)].map(
    (match) => match[1] ?? '',
  );
}

describe('docs/VARIABLES-ENVIRONNEMENT.md', () => {
  const documented = new Set(
    [...read('docs/VARIABLES-ENVIRONNEMENT.md').matchAll(/`([A-Z][A-Z0-9_]+)`/g)].map(
      (match) => match[1],
    ),
  );

  it('documents every variable the API validates', () => {
    const missing = Object.keys(envSchema.shape).filter((name) => !documented.has(name));
    expect(missing).toEqual([]);
  });

  it('documents every variable of .env.example', () => {
    const missing = exampleVariables().filter((name) => !documented.has(name));
    expect(missing).toEqual([]);
  });

  it('documents every variable docker-compose.yml reads', () => {
    const compose = [...read('docker-compose.yml').matchAll(/\$\{([A-Z][A-Z0-9_]+)/g)].map(
      (match) => match[1] ?? '',
    );
    expect(compose.length).toBeGreaterThan(0);
    expect(compose.filter((name) => !documented.has(name))).toEqual([]);
  });

  it('.env.example lists every variable the API validates', () => {
    const example = new Set(exampleVariables());
    const missing = Object.keys(envSchema.shape).filter((name) => !example.has(name));
    expect(missing).toEqual([]);
  });
});
