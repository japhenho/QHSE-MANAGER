import { beforeEach, describe, expect, it } from 'vitest';
import { LOCAL_FILE_MISSING, SyncEngine, SyncError } from './engine';
import { MemoryFileSource, MemorySyncStore } from './memory-store';
import type { SyncHeaders, SyncRequest, SyncTransport, TransportOutcome } from './types';

const ok = (body: unknown = { ok: true }, replayed = false): TransportOutcome => ({
  kind: 'response',
  status: 200,
  replayed,
  body,
  retryAfterSeconds: null,
});
const error = (
  status: number,
  code: string,
  reason?: string,
  retryAfterSeconds: number | null = null,
): TransportOutcome => ({
  kind: 'response',
  status,
  replayed: false,
  body: { code, message: 'refused', ...(reason ? { details: { reason } } : {}) },
  retryAfterSeconds,
});
const unreachable: TransportOutcome = { kind: 'unreachable', detail: 'offline' };

/** A transport answering from a script, keyed by path; it records every call. */
class ScriptedTransport implements SyncTransport {
  readonly calls: { request: SyncRequest; headers: SyncHeaders; content?: Uint8Array }[] = [];
  private readonly answers = new Map<string, TransportOutcome[]>();

  answer(path: string, ...outcomes: TransportOutcome[]): void {
    this.answers.set(path, [...(this.answers.get(path) ?? []), ...outcomes]);
  }

  send(
    request: SyncRequest,
    headers: SyncHeaders,
    content?: Uint8Array,
  ): Promise<TransportOutcome> {
    this.calls.push({ request, headers, content });
    const queue = this.answers.get(request.path) ?? [];
    return Promise.resolve(queue.shift() ?? ok());
  }

  paths(): string[] {
    return this.calls.map((call) => call.request.path);
  }
}

const post = (path: string, body: unknown = {}): SyncRequest => ({ method: 'POST', path, body });

describe('SyncEngine', () => {
  let store: MemorySyncStore;
  let transport: ScriptedTransport;
  let clock: Date;
  let engine: SyncEngine;
  let counter: number;
  let files: MemoryFileSource;

  beforeEach(() => {
    store = new MemorySyncStore();
    files = new MemoryFileSource();
    transport = new ScriptedTransport();
    clock = new Date('2026-12-20T08:00:00Z');
    counter = 0;
    engine = new SyncEngine({
      store,
      transport,
      files,
      now: () => clock,
      newId: () => `event-${String((counter += 1)).padStart(4, '0')}`,
      retry: { baseMs: 1_000, maxMs: 8_000 },
    });
  });
  const advance = (ms: number) => {
    clock = new Date(clock.getTime() + ms);
  };

  it('sends in the order of entry, one at a time, with the event id as Idempotency-Key', async () => {
    const a = await engine.add({ kind: 'incident.create', request: post('/a') });
    const b = await engine.add({ kind: 'incident.create', request: post('/b') });
    expect([a.sequence, b.sequence]).toEqual([1, 2]);
    expect(a).toMatchObject({ status: 'PENDING', recordedAt: '2026-12-20T08:00:00.000Z' });

    const report = await engine.run();
    expect(report).toMatchObject({ sent: 2, synced: [a.id, b.id], stopped: 'idle' });
    expect(transport.paths()).toEqual(['/a', '/b']);
    expect(transport.calls[0]?.headers).toEqual({
      'Idempotency-Key': a.id,
      'X-Client-Recorded-At': '2026-12-20T08:00:00.000Z',
    });
    const synced = await engine.event(a.id);
    expect(synced).toMatchObject({ status: 'SYNCED', attempts: 1 });
    expect(synced.result).toMatchObject({ httpStatus: 200, body: { ok: true }, replayed: false });
  });

  it('a lost answer is resent as is, with the same key, after a growing delay', async () => {
    const a = await engine.add({ kind: 'k', request: post('/a', { id: 'r1' }) });
    await engine.add({ kind: 'k', request: post('/b') });
    transport.answer('/a', unreachable, unreachable, ok({ id: 'r1' }, true));

    const first = await engine.run();
    // The run stops: nothing overtakes the event without an answer.
    expect(first).toMatchObject({ sent: 1, stopped: 'retry_later' });
    expect(first.retryAt).toBe('2026-12-20T08:00:01.000Z');
    expect(await engine.run()).toMatchObject({ sent: 0, stopped: 'waiting' });

    advance(1_000);
    expect((await engine.run()).retryAt).toBe('2026-12-20T08:00:03.000Z');
    advance(2_000);
    expect(await engine.run()).toMatchObject({ sent: 2, stopped: 'idle' });

    expect(transport.paths()).toEqual(['/a', '/a', '/a', '/b']);
    expect(
      new Set(transport.calls.slice(0, 3).map((call) => call.headers['Idempotency-Key'])),
    ).toEqual(new Set([a.id]));
    expect(transport.calls.slice(0, 3).map((call) => call.request.body)).toEqual([
      { id: 'r1' },
      { id: 'r1' },
      { id: 'r1' },
    ]);
    expect(await engine.event(a.id)).toMatchObject({
      status: 'SYNCED',
      attempts: 3,
      nextAttemptAt: null,
      result: { replayed: true },
    });
  });

  it('a thrown transport error counts as no answer', async () => {
    const a = await engine.add({ kind: 'k', request: post('/a') });
    const failing = new SyncEngine({
      store,
      transport: { send: () => Promise.reject(new Error('socket hang up')) },
      now: () => clock,
      newId: () => 'unused',
    });
    expect(await failing.run()).toMatchObject({ sent: 1, stopped: 'retry_later' });
    expect(await engine.event(a.id)).toMatchObject({ status: 'PENDING', attempts: 1 });
  });

  it('the delay grows to its cap; ignoreDelay sends at once; Retry-After lengthens it', async () => {
    await engine.add({ kind: 'k', request: post('/a') });
    transport.answer(
      '/a',
      error(503, 'INTERNAL'),
      error(500, 'INTERNAL'),
      unreachable,
      unreachable,
    );
    const delays: number[] = [];
    for (let n = 0; n < 4; n += 1) {
      const report = await engine.run({ ignoreDelay: true });
      delays.push(Date.parse(report.retryAt ?? '') - clock.getTime());
    }
    expect(delays).toEqual([1_000, 2_000, 4_000, 8_000]);

    transport.answer('/a', error(429, 'RATE_LIMITED', undefined, 6));
    const throttled = await engine.run({ ignoreDelay: true });
    expect(Date.parse(throttled.retryAt ?? '') - clock.getTime()).toBe(8_000);
  });

  it('a 409 is a conflict, never sent again automatically', async () => {
    const a = await engine.add({ kind: 'incident.submit', request: post('/a') });
    transport.answer('/a', error(409, 'CONFLICT', 'stale_version'));
    expect(await engine.run()).toMatchObject({ sent: 1, conflicts: [a.id], stopped: 'idle' });
    advance(3_600_000);
    expect(await engine.run({ ignoreDelay: true })).toMatchObject({ sent: 0 });
    expect(transport.calls).toHaveLength(1);
    expect(await engine.event(a.id)).toMatchObject({
      status: 'CONFLICT',
      result: { httpStatus: 409, code: 'CONFLICT', reason: 'stale_version', body: null },
    });
  });

  it('a client id taken with another content, or a key reused, is rejected, not a conflict', async () => {
    const a = await engine.add({ kind: 'k', request: post('/a') });
    const b = await engine.add({ kind: 'k', request: post('/b') });
    transport.answer('/a', error(409, 'CONFLICT', 'id_taken'));
    transport.answer('/b', error(409, 'CONFLICT', 'idempotency_key_reused'));
    expect(await engine.run()).toMatchObject({ rejected: [a.id, b.id], conflicts: [] });
  });

  it('a rejection puts its dependants, from one to the next, in NEEDS_ATTENTION without sending them', async () => {
    const create = await engine.add({ kind: 'incident.create', request: post('/create') });
    const photo = await engine.add({
      kind: 'incident.photo',
      request: post('/photo'),
      dependsOn: [create.id],
    });
    const submit = await engine.add({
      kind: 'incident.submit',
      request: post('/submit'),
      dependsOn: [photo.id],
    });
    const other = await engine.add({ kind: 'check.record', request: post('/other') });
    transport.answer('/create', error(403, 'FORBIDDEN'));

    const report = await engine.run();
    expect(report).toMatchObject({ rejected: [create.id], synced: [other.id], stopped: 'idle' });
    expect(transport.paths()).toEqual(['/create', '/other']);
    expect((await engine.event(photo.id)).status).toBe('NEEDS_ATTENTION');
    expect((await engine.event(submit.id)).status).toBe('NEEDS_ATTENTION');
    expect(await engine.summary()).toEqual({
      LOCAL: 0,
      PENDING: 0,
      SYNCED: 1,
      CONFLICT: 0,
      REJECTED: 1,
      NEEDS_ATTENTION: 2,
      discarded: 0,
    });
  });

  it('a conflict puts its dependants in NEEDS_ATTENTION; an entry added on top of one does too', async () => {
    const create = await engine.add({ kind: 'k', request: post('/create') });
    transport.answer('/create', error(409, 'CONFLICT', 'stale_version'));
    await engine.run();
    const late = await engine.add({ kind: 'k', request: post('/late'), dependsOn: [create.id] });
    expect(late.status).toBe('NEEDS_ATTENTION');
    await engine.run();
    expect(transport.paths()).toEqual(['/create']);
  });

  it('401 pauses the queue without changing any status; device_revoked is told apart', async () => {
    const a = await engine.add({ kind: 'k', request: post('/a') });
    transport.answer(
      '/a',
      error(401, 'UNAUTHENTICATED'),
      error(401, 'UNAUTHENTICATED', 'device_revoked'),
    );
    expect(await engine.run()).toMatchObject({ sent: 1, stopped: 'unauthenticated' });
    expect(await engine.event(a.id)).toMatchObject({ status: 'PENDING', nextAttemptAt: null });
    expect(await engine.run()).toMatchObject({ stopped: 'device_revoked' });
    expect(await engine.run()).toMatchObject({ synced: [a.id] });
  });

  it('other 4xx answers are rejections with their stable code', async () => {
    const statuses = [400, 403, 404, 413, 422];
    const ids: string[] = [];
    for (const status of statuses) {
      const event = await engine.add({ kind: 'k', request: post(`/s${String(status)}`) });
      transport.answer(`/s${String(status)}`, error(status, 'SOME_CODE', 'some_reason'));
      ids.push(event.id);
    }
    expect((await engine.run()).rejected).toEqual(ids);
    expect((await engine.event(ids[1] ?? '')).result).toMatchObject({
      httpStatus: 403,
      code: 'SOME_CODE',
      reason: 'some_reason',
    });
  });

  it('a draft stays local, can change, and leaves once released', async () => {
    const draft = await engine.add({ kind: 'k', request: post('/draft', { v: 1 }), draft: true });
    const after = await engine.add({ kind: 'k', request: post('/after'), dependsOn: [draft.id] });
    expect(draft.status).toBe('LOCAL');
    expect(await engine.run()).toMatchObject({ sent: 0, stopped: 'idle' });

    await engine.edit(draft.id, post('/draft', { v: 2 }));
    await engine.release(draft.id);
    await expect(engine.edit(draft.id, post('/draft'))).rejects.toMatchObject({
      code: 'not_editable',
    });
    expect((await engine.run()).synced).toEqual([draft.id, after.id]);
    expect(transport.calls[0]?.request.body).toEqual({ v: 2 });
    await expect(engine.release(draft.id)).rejects.toBeInstanceOf(SyncError);
  });

  it('abandoning is explicit and reasoned, counted apart, and its dependants need attention', async () => {
    const a = await engine.add({ kind: 'k', request: post('/a') });
    const b = await engine.add({ kind: 'k', request: post('/b'), dependsOn: [a.id] });
    await expect(engine.discard(a.id, '  ')).rejects.toMatchObject({ code: 'not_discardable' });
    const discarded = await engine.discard(a.id, 'Saisie en double');
    expect(discarded.discarded).toEqual({
      at: '2026-12-20T08:00:00.000Z',
      reason: 'Saisie en double',
      supersededBy: null,
    });
    expect((await engine.event(b.id)).status).toBe('NEEDS_ATTENTION');
    expect(await engine.run()).toMatchObject({ sent: 0 });
    expect((await engine.summary()).discarded).toBe(1);

    const c = await engine.add({ kind: 'k', request: post('/c') });
    await engine.run();
    await expect(engine.discard(c.id, 'trop tard')).rejects.toMatchObject({
      code: 'not_discardable',
    });
  });

  it('a person enters a conflicting event again: its dependants follow the new one', async () => {
    const submit = await engine.add({
      kind: 'incident.submit',
      request: post('/submit', { version: 1 }),
    });
    const photo = await engine.add({
      kind: 'incident.photo',
      request: post('/photo'),
      dependsOn: [submit.id],
    });
    transport.answer('/submit', error(409, 'CONFLICT', 'stale_version'));
    await engine.run();
    expect((await engine.event(photo.id)).status).toBe('NEEDS_ATTENTION');

    const again = await engine.supersede(submit.id, {
      kind: 'incident.submit',
      request: post('/submit', { version: 2 }),
    });
    expect(again).toMatchObject({ status: 'PENDING', sequence: 3 });
    expect(again.id).not.toBe(submit.id);
    expect((await engine.event(submit.id)).discarded).toMatchObject({
      reason: 'superseded',
      supersededBy: again.id,
    });
    expect(await engine.event(photo.id)).toMatchObject({
      status: 'PENDING',
      dependsOn: [again.id],
    });

    expect((await engine.run()).synced).toEqual([again.id, photo.id]);
    expect(transport.calls.map((call) => call.headers['Idempotency-Key'])).toEqual([
      submit.id,
      again.id,
      photo.id,
    ]);
    await expect(
      engine.supersede(again.id, { kind: 'k', request: post('/no') }),
    ).rejects.toMatchObject({ code: 'not_supersedable' });
  });

  it('a draft that needs attention comes back to a draft when its dependency is entered again', async () => {
    const create = await engine.add({ kind: 'k', request: post('/create') });
    const draft = await engine.add({
      kind: 'k',
      request: post('/draft'),
      dependsOn: [create.id],
      draft: true,
    });
    transport.answer('/create', error(422, 'VALIDATION_FAILED'));
    await engine.run();
    expect((await engine.event(draft.id)).status).toBe('NEEDS_ATTENTION');
    await engine.supersede(create.id, { kind: 'k', request: post('/create', { fixed: true }) });
    expect((await engine.event(draft.id)).status).toBe('LOCAL');
  });

  it('refuses an unknown dependency and an unknown event', async () => {
    await expect(
      engine.add({ kind: 'k', request: post('/a'), dependsOn: ['nope'] }),
    ).rejects.toMatchObject({ code: 'unknown_dependency' });
    await expect(engine.event('nope')).rejects.toMatchObject({ code: 'unknown_event' });
  });

  it('a run already going is joined, never doubled', async () => {
    await engine.add({ kind: 'k', request: post('/a') });
    const [one, two] = await Promise.all([engine.run(), engine.run()]);
    expect(one).toBe(two);
    expect(transport.calls).toHaveLength(1);
  });

  it('an attempt is counted before the request leaves (an app killed meanwhile resends)', async () => {
    const a = await engine.add({ kind: 'k', request: post('/a') });
    let seen = -1;
    const probing = new SyncEngine({
      store,
      transport: {
        send: async () => {
          seen = (await store.load()).find((event) => event.id === a.id)?.attempts ?? -1;
          return ok();
        },
      },
      now: () => clock,
      newId: () => 'unused',
    });
    await probing.run();
    expect(seen).toBe(1);
  });

  describe('files (ADR 0012, § 4)', () => {
    const SHA = 'a'.repeat(64);
    const photo = (fileRef = 'photo-1', sha256 = SHA): SyncRequest => ({
      method: 'POST',
      path: '/incidents/r1/attachments',
      upload: {
        fileRef,
        fileName: 'IMG_0001.jpg',
        mediaType: 'image/jpeg',
        sha256,
        fields: { id: 'attachment-1' },
      },
    });

    it('a photo waits for its record, leaves with its content and its fingerprint', async () => {
      files.put('photo-1', Uint8Array.from([1, 2, 3]));
      const record = await engine.add({ kind: 'incident.create', request: post('/incidents') });
      const attachment = await engine.add({
        kind: 'incident.attachment',
        request: photo(),
        dependsOn: [record.id],
      });
      transport.answer('/incidents', unreachable);
      await engine.run();
      expect(transport.paths()).toEqual(['/incidents']);

      advance(60_000);
      expect(await engine.run()).toMatchObject({ synced: [record.id, attachment.id] });
      const sent = transport.calls[2];
      expect(sent?.headers).toEqual({
        'Idempotency-Key': attachment.id,
        'X-Client-Recorded-At': attachment.recordedAt,
        'X-Content-SHA256': SHA,
      });
      expect(Array.from(sent?.content ?? [])).toEqual([1, 2, 3]);
      // Only the reference is queued, never the content.
      expect(JSON.stringify(await engine.event(attachment.id))).not.toContain('"content"');
    });

    it('a file gone from the device is rejected without sending; its dependants need attention', async () => {
      const attachment = await engine.add({ kind: 'incident.attachment', request: photo('gone') });
      const after = await engine.add({
        kind: 'incident.attachment.caption',
        request: post('/x'),
        dependsOn: [attachment.id],
      });
      const report = await engine.run();
      expect(report).toMatchObject({ sent: 0, rejected: [attachment.id], stopped: 'idle' });
      expect(await engine.event(attachment.id)).toMatchObject({
        status: 'REJECTED',
        attempts: 0,
        result: { httpStatus: 0, reason: LOCAL_FILE_MISSING },
      });
      expect((await engine.event(after.id)).status).toBe('NEEDS_ATTENTION');
      expect(transport.calls).toHaveLength(0);
    });

    it('storage that cannot answer now keeps the photo pending, tried again later', async () => {
      const failing = new SyncEngine({
        store,
        transport,
        files: { read: () => Promise.reject(new Error('busy')) },
        now: () => clock,
        newId: () => 'event-busy',
        retry: { baseMs: 1_000, maxMs: 8_000 },
      });
      await failing.add({ kind: 'incident.attachment', request: photo() });
      expect(await failing.run()).toMatchObject({ sent: 0, stopped: 'retry_later' });
      expect((await failing.event('event-busy')).status).toBe('PENDING');
      expect(transport.calls).toHaveLength(0);
    });

    it('refuses a file with a body, an unreadable fingerprint, or no file source', async () => {
      const both: SyncRequest = { ...photo(), body: {} };
      await expect(engine.add({ kind: 'x', request: both })).rejects.toMatchObject({
        code: 'invalid_request',
      });
      await expect(engine.add({ kind: 'x', request: photo('p', 'abc') })).rejects.toBeInstanceOf(
        SyncError,
      );
      const draft = await engine.add({ kind: 'x', request: post('/d'), draft: true });
      await expect(engine.edit(draft.id, photo('p', 'xyz'))).rejects.toMatchObject({
        code: 'invalid_request',
      });
      const blind = new SyncEngine({ store, transport, newId: () => 'event-blind' });
      await expect(blind.add({ kind: 'x', request: photo() })).rejects.toMatchObject({
        code: 'invalid_request',
      });
    });
  });
});
