import { type CanActivate, type ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import {
  type Actor,
  AUTHENTICATED_ONLY_KEY,
  type PermissionRequirement,
  REQUIRED_PERMISSION_KEY,
} from './access.decorators.js';
import { AccessTokenService } from './access-token.service.js';
import { forbidden, unauthenticated } from './auth.errors.js';
import { AuthService } from './auth.service.js';
import { type DeviceAwareRequest, deviceRequestOf, SyncReceiptsService } from '../sync/index.js';
import { IS_PUBLIC_KEY } from './public.decorator.js';

export type AuthenticatedRequest = Request & { auth?: Actor };
type GuardedRequest = AuthenticatedRequest & DeviceAwareRequest;

const BEARER = /^Bearer ([A-Za-z0-9._-]+)$/;

/**
 * Global access guard — authentication, then authorisation, deny by default:
 *  1. a route marked `@Public()` is open;
 *  2. any other route needs a valid access token of a live session (401 otherwise);
 *  3. it must then declare `@RequirePermission(...)`, held by the caller through their
 *     roles — for the whole tenant, or on some scope when the route filters by scope —
 *     or `@AuthenticatedOnly()`. A route that declares nothing is refused (403).
 * Session and permissions are read from the database on every request: a logout, a
 * disabled account or a removed role takes effect immediately.
 * The identity attached to the request is the only source of the tenant afterwards.
 * A request that names a field device (`X-Device-Id`) must come from that device's
 * session (`401` `device_revoked` otherwise); a device write refused here leaves its
 * receipt in the sync log (lot P5-02).
 */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly accessTokens: AccessTokenService,
    private readonly auth: AuthService,
    private readonly receipts: SyncReceiptsService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (context.getType() !== 'http') return false;
    const targets = [context.getHandler(), context.getClass()];
    if (this.reflector.getAllAndOverride<boolean | undefined>(IS_PUBLIC_KEY, targets)) return true;

    const request = context.switchToHttp().getRequest<GuardedRequest>();
    const token = BEARER.exec(request.headers.authorization ?? '')?.[1];
    if (!token) throw unauthenticated();

    const claims = await this.accessTokens.verify(token);
    if (!claims) throw unauthenticated();
    const session = await this.auth.loadSessionGrants(claims);
    if (session === null) throw unauthenticated();
    // A field device names itself (ADR 0012, § 2): it must be the session's device.
    const device = deviceRequestOf(request, session.deviceId);
    const { grants } = session;
    const permissions = grants.tenantWide();

    const required = this.reflector.getAllAndOverride<PermissionRequirement | undefined>(
      REQUIRED_PERMISSION_KEY,
      targets,
    );
    const authenticatedOnly = this.reflector.getAllAndOverride<boolean | undefined>(
      AUTHENTICATED_ONLY_KEY,
      targets,
    );
    let allowed = authenticatedOnly === true;
    if (required !== undefined) {
      allowed = required.scoped
        ? !grants.scopeOf(required.permission).isEmpty
        : permissions.has(required.permission);
    }
    if (!allowed) {
      const refusal = forbidden();
      // Interceptors never see this refusal: a device write records its receipt here.
      if (device?.write) {
        await this.receipts.recordFailure(
          { tenantId: claims.tenantId, userId: claims.userId },
          device,
          refusal,
        );
      }
      throw refusal;
    }
    if (device) request.deviceRequest = device;

    request.auth = {
      ...claims,
      permissions,
      scopeOf: (permission) => grants.scopeOf(permission),
    };
    return true;
  }
}
