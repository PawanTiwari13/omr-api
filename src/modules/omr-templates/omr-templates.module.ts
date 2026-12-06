import { Module } from '@nestjs/common';
import { OMRTemplatesService } from './omr-templates.service';
import { OMRTemplatesController } from './omr-templates.controller';
import { PrismaService } from '../../database/prisma.service';
import { OMRProcessingModule } from '../omr-processing/omr-processing.module';
import { AuthModule } from '../auth/auth.module';
import { ConfigModule } from '@nestjs/config';

@Module({
  imports: [OMRProcessingModule, AuthModule, ConfigModule],
  controllers: [OMRTemplatesController],
  providers: [OMRTemplatesService, PrismaService],
  exports: [OMRTemplatesService],
})
export class OMRTemplatesModule {}

