import { Module } from '@nestjs/common';
import { NumberingModule } from '../numbering/numbering.module.js';
import { PeopleModule } from '../people/people.module.js';
import { PpeIssuesController } from './ppe-issues.controller.js';
import { PpeIssuesService } from './ppe-issues.service.js';
import { PpeItemsController } from './ppe-items.controller.js';
import { PpeItemsService } from './ppe-items.service.js';

/** Personal protective equipment: catalogue, issues, renewals (lot P3-11). */
@Module({
  imports: [PeopleModule, NumberingModule],
  controllers: [PpeItemsController, PpeIssuesController],
  providers: [PpeItemsService, PpeIssuesService],
})
export class PpeModule {}
