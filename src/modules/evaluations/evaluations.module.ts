import { Module } from '@nestjs/common';
import { EvaluationsService } from './evaluations.service';
import { EvaluationsController } from './evaluations.controller';
import { PrismaService } from '../../database/prisma.service';
import { OMRProcessingModule } from '../omr-processing/omr-processing.module';
import { AuthModule } from '../auth/auth.module';
import { ConfigModule } from '@nestjs/config';

@Module({
  imports: [OMRProcessingModule, AuthModule, ConfigModule],
  controllers: [EvaluationsController],
  providers: [EvaluationsService, PrismaService],
  exports: [EvaluationsService],
})
export class EvaluationsModule {}

