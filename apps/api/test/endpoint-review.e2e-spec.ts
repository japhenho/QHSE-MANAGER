import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { RequestMethod } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants.js';
import { DiscoveryService, MetadataScanner, ModulesContainer } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import {
  AUTHENTICATED_ONLY_KEY,
  type PermissionRequirement,
  REQUIRED_PERMISSION_KEY,
} from '../src/auth/access.decorators.js';
import { IS_PUBLIC_KEY } from '../src/auth/public.decorator.js';
import { createTestApp, type TestApp } from './create-test-app.js';
import { type Access, ENDPOINT_REVIEW, renderReviewTable } from './support/endpoint-review.js';

const TEST_DIR = import.meta.dirname;
const REVIEW_DOC = join(TEST_DIR, '../../../docs/REVUE-ISOLATION.md');
const BEGIN = '<!-- review:begin -->';
const END = '<!-- review:end -->';

/** `POST /api/v1/sites/{id}` → access declared on its handler. */
function declaredAccess(app: TestApp): Map<string, Access> {
  const modules = app.get(ModulesContainer);
  const discovery = new DiscoveryService(modules);
  const scanner = new MetadataScanner();
  const declared = new Map<string, Access>();
  for (const wrapper of discovery.getControllers()) {
    const { instance, metatype } = wrapper;
    if (!instance || !metatype) continue;
    const prototype = Object.getPrototypeOf(instance) as object;
    const base = String(Reflect.getMetadata(PATH_METADATA, metatype) ?? '');
    for (const name of scanner.getAllMethodNames(prototype)) {
      const handler = (prototype as Record<string, unknown>)[name];
      if (typeof handler !== 'function') continue;
      const method = Reflect.getMetadata(METHOD_METADATA, handler) as RequestMethod | undefined;
      if (method === undefined) continue;
      const path = String(Reflect.getMetadata(PATH_METADATA, handler) ?? '');
      const url = ['/api/v1', base, path]
        .join('/')
        .replace(/\/+/g, '/')
        .replace(/\/$/, '')
        .replace(/:(\w+)/g, '{$1}');
      const read = <T>(key: string) =>
        (Reflect.getMetadata(key, handler) ?? Reflect.getMetadata(key, metatype)) as T | undefined;
      const requirement = read<PermissionRequirement>(REQUIRED_PERMISSION_KEY);
      const access: Access | undefined = read<boolean>(IS_PUBLIC_KEY)
        ? { kind: 'public' }
        : read<boolean>(AUTHENTICATED_ONLY_KEY)
          ? { kind: 'session' }
          : requirement
            ? { kind: 'permission', ...requirement }
            : undefined;
      if (access) declared.set(`${RequestMethod[method]} ${url}`, access);
    }
  }
  return declared;
}

describe('Isolation review: every endpoint, its access rule and its tests (e2e)', () => {
  let app: TestApp;

  beforeAll(async () => {
    app = await createTestApp();
  });

  afterAll(async () => {
    await app.close();
  });

  it('lists exactly the registered routes', () => {
    const document = SwaggerModule.createDocument(app, new DocumentBuilder().build());
    const routes = Object.entries(document.paths).flatMap(([path, methods]) =>
      Object.keys(methods).map((method) => `${method.toUpperCase()} ${path}`),
    );
    expect(Object.keys(ENDPOINT_REVIEW).sort()).toEqual(routes.sort());
  });

  it('states for each route the access rule its handler declares', () => {
    const declared = declaredAccess(app);
    const mismatches = Object.entries(ENDPOINT_REVIEW)
      .filter(
        ([route, review]) => JSON.stringify(declared.get(route)) !== JSON.stringify(review.access),
      )
      .map(([route, review]) => ({
        route,
        reviewed: review.access,
        declared: declared.get(route),
      }));
    expect(mismatches).toEqual([]);
  });

  it('gives each route at least one permission test, and an isolation test or a reason for none', () => {
    const incomplete = Object.entries(ENDPOINT_REVIEW)
      .filter(
        ([, review]) =>
          review.permission.length === 0 ||
          ('none' in review.isolation
            ? review.isolation.none.trim() === ''
            : review.isolation.length === 0),
      )
      .map(([route]) => route);
    expect(incomplete).toEqual([]);
  });

  it('refers only to tests that exist, by their exact title', () => {
    const sources = new Map<string, string>();
    const missing: string[] = [];
    for (const review of Object.values(ENDPOINT_REVIEW)) {
      const refs = [...review.permission, ...('none' in review.isolation ? [] : review.isolation)];
      for (const { file, test } of refs) {
        if (!sources.has(file)) sources.set(file, readFileSync(join(TEST_DIR, file), 'utf8'));
        const source = sources.get(file) ?? '';
        const quoted = [`'${test.replace(/'/g, "\\'")}'`, `"${test}"`, `\`${test}\``];
        const declaredAsTest = quoted.some((title) =>
          new RegExp(`\\bit\\(\\s*${title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`).test(source),
        );
        if (!declaredAsTest) missing.push(`${file} › ${test}`);
      }
    }
    expect([...new Set(missing)]).toEqual([]);
  });

  it('is published as is in docs/REVUE-ISOLATION.md', () => {
    const doc = readFileSync(REVIEW_DOC, 'utf8');
    const start = doc.indexOf(BEGIN);
    const end = doc.indexOf(END);
    expect(start).toBeGreaterThanOrEqual(0);
    expect(end).toBeGreaterThan(start);
    // To refresh it: `pnpm --filter @qhse/api review:isolation` (rewrites the table only).
    if (process.env['UPDATE_ISOLATION_REVIEW'] === '1') {
      const table = `${BEGIN}\n\n${renderReviewTable()}\n\n${END}`;
      writeFileSync(REVIEW_DOC, doc.slice(0, start) + table + doc.slice(end + END.length));
      return;
    }
    expect(doc.slice(start + BEGIN.length, end).trim()).toBe(renderReviewTable());
  });
});
