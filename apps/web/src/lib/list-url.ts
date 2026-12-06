import { uuidParamSchema } from '@qhse/shared';

/**
 * Initial filters of a list read from its address (lot P2-14: the dashboard links to the
 * lists it summarises). Anything unexpected is ignored: the address is typed by anyone.
 */
export function flagParam(params: URLSearchParams, name: string): boolean {
  return params.get(name) === 'true';
}

export function enumParam<T extends string>(
  params: URLSearchParams,
  name: string,
  values: readonly T[],
): T | '' {
  const value = params.get(name);
  return values.find((item) => item === value) ?? '';
}

export function uuidParam(params: URLSearchParams, name: string): string {
  const value = params.get(name) ?? '';
  return uuidParamSchema.safeParse(value).success ? value : '';
}
