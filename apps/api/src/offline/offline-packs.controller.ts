import { createHash } from 'node:crypto';
import { Controller, Get, Headers, HttpStatus, Param, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { type OfflinePack, type OfflineSiteList, uuidParamSchema } from '@qhse/shared';
import type { Response } from 'express';
import { type Actor, AuthenticatedOnly, CurrentActor } from '../auth/access.decorators.js';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe.js';
import { OfflinePacksService } from './offline-packs.service.js';

/** Strong fingerprint of a pack: the same content gives the same tag, for any reader. */
export function packTag(pack: OfflinePack): string {
  return `"${createHash('sha256').update(JSON.stringify(pack)).digest('base64url')}"`;
}

/** Whether `If-None-Match` names this tag (a list, or `*`; weak tags compare by value). */
export function matchesTag(header: string | undefined, tag: string): boolean {
  if (!header) return false;
  return header
    .split(',')
    .map((part) => part.trim().replace(/^W\//, ''))
    .some((candidate) => candidate === '*' || candidate === tag);
}

@ApiTags('offline')
@ApiBearerAuth()
@Controller('offline')
export class OfflinePacksController {
  constructor(private readonly packs: OfflinePacksService) {}

  @Get('sites')
  // The sites where at least one section of the pack is held: filtered by the service.
  @AuthenticatedOnly()
  @ApiOperation({ summary: 'Sites whose offline pack the caller can take' })
  sites(@CurrentActor() actor: Actor): Promise<OfflineSiteList> {
    return this.packs.sites(actor);
  }

  @Get('sites/:siteId/pack')
  // Each section has its own permission on the site: the service decides (404 without any).
  @AuthenticatedOnly()
  @ApiOperation({ summary: 'Offline pack of a site, for a field device (ETag, 304)' })
  async pack(
    @CurrentActor() actor: Actor,
    @Param('siteId', new ZodValidationPipe(uuidParamSchema)) siteId: string,
    @Headers('if-none-match') ifNoneMatch: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ): Promise<OfflinePack | undefined> {
    const pack = await this.packs.pack(actor, siteId);
    const tag = packTag(pack);
    response.setHeader('ETag', tag);
    // Per user and permissions: never kept by a shared cache, always revalidated.
    response.setHeader('Cache-Control', 'private, no-cache');
    if (matchesTag(ifNoneMatch, tag)) {
      response.status(HttpStatus.NOT_MODIFIED);
      return undefined;
    }
    return pack;
  }
}
