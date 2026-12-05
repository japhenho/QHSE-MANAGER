import { describe, expect, it } from '@jest/globals';
import { EXPORT_MAX_ROWS } from '@qhse/shared';
import { AppException } from '../common/errors/app.exception.js';
import { assertExportable, exportAuditEntry, exportContext } from './exports.js';

describe('exports', () => {
  it('accepts up to the maximum, and refuses beyond it rather than cutting the file', () => {
    expect(() => {
      assertExportable(EXPORT_MAX_ROWS);
    }).not.toThrow();
    let refusal: unknown;
    try {
      assertExportable(EXPORT_MAX_ROWS + 1);
    } catch (error) {
      refusal = error;
    }
    expect(refusal).toBeInstanceOf(AppException);
    const exception = refusal as AppException;
    expect(exception.getStatus()).toBe(422);
    expect(exception.code).toBe('BAD_REQUEST');
    expect(exception.details).toEqual({
      reason: 'export_too_large',
      count: EXPORT_MAX_ROWS + 1,
      max: EXPORT_MAX_ROWS,
    });
  });

  it('audits the filters as sent, without paging, with format, language and row count', () => {
    expect(
      exportAuditEntry(
        'risks',
        { format: 'xlsx', locale: 'en' },
        { page: 2, pageSize: 20, siteId: 'S', status: 'ACTIVE', unassessed: true, nested: {} },
        12,
      ),
    ).toEqual({
      action: 'risk.exported',
      metadata: {
        format: 'xlsx',
        locale: 'en',
        filters: { siteId: 'S', status: 'ACTIVE', unassessed: true },
        rows: 12,
      },
    });
  });

  it('writes an instant with its zone, a day without one, yes and no in the language', () => {
    const fr = exportContext('fr');
    expect(fr.instant('2026-11-13T23:30:00Z', 'Africa/Brazzaville')).toBe('14/11/2026 00:30 UTC+1');
    expect(fr.instant(null, 'Africa/Brazzaville')).toBeNull();
    expect(fr.day('2026-11-14')).toBe('14/11/2026');
    expect([fr.yesNo(true), exportContext('en').yesNo(false)]).toEqual(['Oui', 'No']);
  });
});
