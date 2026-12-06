import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { OMRProcessingService } from './omr-processing.service';

@Module({
  imports: [ConfigModule],
  providers: [OMRProcessingService],
  exports: [OMRProcessingService],
})
export class OMRProcessingModule {}

