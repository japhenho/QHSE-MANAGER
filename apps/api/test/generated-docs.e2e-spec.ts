import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildOpenApiDocument } from '../src/app.setup.js';
import { createTestApp, type TestApp } from './create-test-app.js';
import { createOwnerClient } from './support/db.js';
import {
  generatedSection,
  renderDatabaseSchema,
  UPDATE_GENERATED_DOCS,
} from './support/generated-docs.js';

const DOCS = join(import.meta.dirname, '../../../docs');
const OPENAPI_FILE = join(DOCS, 'api/openapi.json');
const SCHEMA_FILE = join(DOCS, 'SCHEMA-BDD.md');

// To refresh both files: `pnpm --filter @qhse/api docs:generate`.
describe('Generated documentation is up to date (e2e)', () => {
  let app: TestApp;

  beforeAll(async () => {
    app = await createTestApp();
  });

  afterAll(async () => {
    await app.close();
  });

  it('docs/api/openapi.json is the OpenAPI description served by the API', () => {
    const generated = `${JSON.stringify(buildOpenApiDocument(app), null, 2)}\n`;
    if (UPDATE_GENERATED_DOCS) {
      writeFileSync(OPENAPI_FILE, generated);
      return;
    }
    expect(readFileSync(OPENAPI_FILE, 'utf8')).toBe(generated);
  });

  it('docs/SCHEMA-BDD.md describes the tables the migrations build', async () => {
    const owner = createOwnerClient();
    await owner.connect();
    try {
      const generated = await renderDatabaseSchema(owner);
      const section = generatedSection(SCHEMA_FILE, 'schema');
      if (UPDATE_GENERATED_DOCS) {
        section.write(generated);
        return;
      }
      expect(section.read()).toBe(generated);
    } finally {
      await owner.end();
    }
  });
});
