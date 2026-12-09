import { Module } from '@nestjs/common';
import { ContractorsModule } from '../contractors/contractors.module.js';
import { NumberingModule } from '../numbering/numbering.module.js';
import { PeopleController } from './people.controller.js';
import { PeopleService } from './people.service.js';

/** Register of people working on the sites (lot P3-01). */
@Module({
  imports: [NumberingModule, ContractorsModule],
  controllers: [PeopleController],
  providers: [PeopleService],
  exports: [PeopleService],
})
export class PeopleModule {}
