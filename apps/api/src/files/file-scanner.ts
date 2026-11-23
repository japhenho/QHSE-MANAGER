/**
 * Extension point for an antivirus. None is shipped nor enabled: every stored file is
 * marked NOT_SCANNED and the interface says so. Plugging one in means providing another
 * implementation of this port (e.g. a clamd client) — no other change.
 */
export interface FileScanner {
  readonly enabled: boolean;
  /** "infected" makes the upload fail; nothing is stored. */
  scan(content: Uint8Array): Promise<'clean' | 'infected'>;
}

export const FILE_SCANNER = Symbol('FILE_SCANNER');

export class NoFileScanner implements FileScanner {
  readonly enabled = false;
  scan(): Promise<'clean' | 'infected'> {
    return Promise.reject(new Error('No antivirus is configured'));
  }
}
