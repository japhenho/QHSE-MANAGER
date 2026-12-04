import { Module } from '@nestjs/common';
import { IncidentsModule } from '../incidents/incidents.module.js';
import { NumberingModule } from '../numbering/numbering.module.js';
import { CapaController } from './capa.controller.js';
import { CapaService } from './capa.service.js';

@Module({
  imports: [NumberingModule, IncidentsModule],
  controllers: [CapaController],
  providers: [CapaService],
})
export class CapaModule {}
