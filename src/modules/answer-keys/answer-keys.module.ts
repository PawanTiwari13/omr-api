import { Module } from '@nestjs/common';
import { AnswerKeysService } from './answer-keys.service';
import { AnswerKeysController } from './answer-keys.controller';
import { PrismaService } from '../../database/prisma.service';
import { AuthModule } from '../auth/auth.module';
import { ConfigModule } from '@nestjs/config';

@Module({
  imports: [AuthModule, ConfigModule],
  controllers: [AnswerKeysController],
  providers: [AnswerKeysService, PrismaService],
  exports: [AnswerKeysService],
})
export class AnswerKeysModule {}

