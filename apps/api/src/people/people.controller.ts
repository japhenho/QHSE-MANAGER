import { Body, Controller, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  type CreatePersonRequest,
  createPersonSchema,
  type Paginated,
  PERMISSIONS,
  type PersonFormOptions,
  type PersonListQuery,
  personListQuerySchema,
  type PersonView,
  type UpdatePersonRequest,
  updatePersonSchema,
  uuidParamSchema,
} from '@qhse/shared';
import { type Actor, CurrentActor, RequirePermission } from '../auth/access.decorators.js';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe.js';
import { PeopleService } from './people.service.js';

const uuid = new ZodValidationPipe(uuidParamSchema);
const READ = PERMISSIONS.PEOPLE_READ;
const MANAGE = PERMISSIONS.PEOPLE_MANAGE;

// Every route is scoped: the service filters on the person's site (404 outside the
// scope). No DELETE route: a person is archived and restored.
@ApiTags('people')
@ApiBearerAuth()
@Controller('people')
export class PeopleController {
  constructor(private readonly people: PeopleService) {}

  @Get()
  @RequirePermission(READ, { scoped: true })
  @ApiOperation({ summary: 'People assigned to the sites of the caller’s scope' })
  list(
    @CurrentActor() actor: Actor,
    @Query(new ZodValidationPipe(personListQuerySchema)) query: PersonListQuery,
  ): Promise<Paginated<PersonView>> {
    return this.people.list(actor, query);
  }

  @Get('options')
  @RequirePermission(MANAGE, { scoped: true })
  @ApiOperation({ summary: 'Sites and employers the caller may register people with' })
  options(@CurrentActor() actor: Actor): Promise<PersonFormOptions> {
    return this.people.options(actor);
  }

  @Post()
  @RequirePermission(MANAGE, { scoped: true })
  @ApiOperation({ summary: 'Register a person on a site (number given by the server)' })
  create(
    @CurrentActor() actor: Actor,
    @Body(new ZodValidationPipe(createPersonSchema)) body: CreatePersonRequest,
  ): Promise<PersonView> {
    return this.people.create(actor, body);
  }

  @Get(':id')
  @RequirePermission(READ, { scoped: true })
  get(@CurrentActor() actor: Actor, @Param('id', uuid) id: string): Promise<PersonView> {
    return this.people.get(actor, id);
  }

  @Patch(':id')
  @RequirePermission(MANAGE, { scoped: true })
  @ApiOperation({ summary: 'Change a person, with the version that was read' })
  update(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(updatePersonSchema)) body: UpdatePersonRequest,
  ): Promise<PersonView> {
    return this.people.update(actor, id, body);
  }

  @Post(':id/archive')
  @HttpCode(200)
  @RequirePermission(MANAGE, { scoped: true })
  archive(@CurrentActor() actor: Actor, @Param('id', uuid) id: string): Promise<PersonView> {
    return this.people.archive(actor, id);
  }

  @Post(':id/restore')
  @HttpCode(200)
  @RequirePermission(MANAGE, { scoped: true })
  restore(@CurrentActor() actor: Actor, @Param('id', uuid) id: string): Promise<PersonView> {
    return this.people.restore(actor, id);
  }
}
