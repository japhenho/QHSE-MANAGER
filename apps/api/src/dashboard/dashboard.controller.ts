import { Controller, Get, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { type DashboardQuery, dashboardQuerySchema, type DashboardView } from '@qhse/shared';
import { type Actor, AuthenticatedOnly, CurrentActor } from '../auth/access.decorators.js';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe.js';
import { DashboardService } from './dashboard.service.js';

@ApiTags('dashboard')
@ApiBearerAuth()
@Controller('dashboard')
export class DashboardController {
  constructor(private readonly dashboard: DashboardService) {}

  /**
   * Any signed-in user: the answer holds only the widgets whose permission the caller
   * holds somewhere, each on that permission's scope.
   */
  @Get()
  @AuthenticatedOnly()
  @ApiOperation({ summary: 'The signed-in user’s dashboard, on their scope' })
  view(
    @CurrentActor() actor: Actor,
    @Query(new ZodValidationPipe(dashboardQuerySchema)) query: DashboardQuery,
  ): Promise<DashboardView> {
    return this.dashboard.view(actor, query);
  }
}
