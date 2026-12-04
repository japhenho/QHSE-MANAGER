import { HttpStatus } from '@nestjs/common';
import { ERROR_CODES, type PermissionKey } from '@qhse/shared';
import type { AuditEntry } from '../audit/index.js';
import { AppException } from '../common/errors/app.exception.js';

/** Stable reasons of a refused transition, in `details.reason`. */
export type TransitionRefusal =
  'transition_not_allowed' | 'transition_forbidden' | 'reason_required';

/** One line of a transition table. */
export interface TransitionRule<S extends string, A extends string, C> {
  readonly from: S;
  readonly action: A;
  readonly to: S;
  /**
   * Held on the record's place (site...), as the caller's scope says. `null`: no
   * permission, the condition alone decides who may (the lead of an investigation...);
   * such a rule must have a condition.
   */
  readonly permission: PermissionKey | null;
  /** A non-empty reason must be given. */
  readonly requiresReason: boolean;
  /** Extra condition on the record and the caller (author only...); false refuses. */
  readonly condition?: (context: C) => boolean;
  /** Reason of the 403 when the condition fails (default: `transition_forbidden`). */
  readonly refusal?: string;
  /** Audit event, recorded as `<domain>.<event>`. */
  readonly event: string;
}

export interface TransitionRequest<S extends string, A extends string, C> {
  from: S;
  action: A;
  reason?: string | undefined;
  context: C;
  /** Whether the caller holds a permission on the record's place. */
  holds: (permission: PermissionKey) => boolean;
}

const EVENT_PATTERN = /^[a-z][a-z0-9_]*$/;

function refused(
  reason: TransitionRefusal,
  message: string,
  detail: string = reason,
): AppException {
  const [code, status] =
    reason === 'transition_not_allowed'
      ? [ERROR_CODES.CONFLICT, HttpStatus.CONFLICT]
      : reason === 'transition_forbidden'
        ? [ERROR_CODES.FORBIDDEN, HttpStatus.FORBIDDEN]
        : [ERROR_CODES.BAD_REQUEST, HttpStatus.BAD_REQUEST];
  return new AppException(code, message, { status, details: { reason: detail } });
}

/**
 * A server-side state machine, declared by its transition table (lot P2-02). Anything
 * the table does not list is refused: a workflow never changes a status any other way.
 *
 * Order of the checks: an action not listed from the current state is a conflict (409);
 * a listed one without its permission, or whose condition fails, is forbidden (403); a
 * required reason that is missing is a bad request (400).
 */
export class StateMachine<S extends string, A extends string, C> {
  private readonly byKey = new Map<string, TransitionRule<S, A, C>>();

  constructor(
    /** Audit domain, e.g. `incident`. */
    readonly domain: string,
    readonly states: readonly S[],
    readonly actions: readonly A[],
    readonly rules: readonly TransitionRule<S, A, C>[],
  ) {
    for (const rule of rules) {
      if (!states.includes(rule.from) || !states.includes(rule.to)) {
        throw new Error(`${domain}: unknown state in ${rule.from} -${rule.action}-> ${rule.to}`);
      }
      if (!actions.includes(rule.action))
        throw new Error(`${domain}: unknown action ${rule.action}`);
      if (!EVENT_PATTERN.test(rule.event)) throw new Error(`${domain}: bad event ${rule.event}`);
      if (rule.permission === null && !rule.condition) {
        throw new Error(
          `${domain}: ${rule.from}:${rule.action} has neither permission nor condition`,
        );
      }
      const key = `${rule.from}:${rule.action}`;
      if (this.byKey.has(key)) throw new Error(`${domain}: two rules for ${key}`);
      this.byKey.set(key, rule);
    }
  }

  /** The rule of an action from a state, if the table lists one. */
  rule(from: S, action: A): TransitionRule<S, A, C> | undefined {
    return this.byKey.get(`${from}:${action}`);
  }

  /** Whether the table leads from one state to the other by any action. */
  leads(from: S, to: S): boolean {
    return this.rules.some((rule) => rule.from === from && rule.to === to);
  }

  /** The rule to apply, or the refusal. Changes nothing. */
  authorize(request: TransitionRequest<S, A, C>): TransitionRule<S, A, C> {
    const rule = this.rule(request.from, request.action);
    if (!rule) {
      throw refused(
        'transition_not_allowed',
        `Action "${request.action}" is not possible from status ${request.from}`,
      );
    }
    if (rule.permission !== null && !request.holds(rule.permission)) {
      throw refused('transition_forbidden', `Action "${request.action}" is not allowed to you`);
    }
    if (rule.condition && !rule.condition(request.context)) {
      throw refused(
        'transition_forbidden',
        `Action "${request.action}" is not allowed to you here`,
        rule.refusal,
      );
    }
    if (rule.requiresReason && !request.reason?.trim()) {
      throw refused('reason_required', `Action "${request.action}" requires a reason`);
    }
    return rule;
  }

  /** Actions the caller may take now from a state (for the screens; never a check). */
  available(from: S, context: C, holds: (permission: PermissionKey) => boolean): A[] {
    return this.rules
      .filter(
        (rule) =>
          rule.from === from &&
          (rule.permission === null || holds(rule.permission)) &&
          (!rule.condition || rule.condition(context)),
      )
      .map((rule) => rule.action);
  }

  /** The audit entry of an applied transition, recorded in the same unit of work. */
  auditEntry(
    rule: TransitionRule<S, A, C>,
    resource: { type: string; id: string },
    reason?: string,
    metadata: Record<string, string | number | boolean | null> = {},
  ): AuditEntry {
    return {
      action: `${this.domain}.${rule.event}`,
      resource,
      transition: {
        from: rule.from,
        to: rule.to,
        ...(reason?.trim() ? { reason: reason.trim() } : {}),
      },
      metadata: { action: rule.action, ...metadata },
    };
  }
}
