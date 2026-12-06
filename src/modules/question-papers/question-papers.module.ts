import { Module } from '@nestjs/common';
import { QuestionPapersService } from './question-papers.service';
import { QuestionPapersController } from './question-papers.controller';
import { PrismaService } from '../../database/prisma.service';
import { AuthModule } from '../auth/auth.module';
import { ConfigModule } from '@nestjs/config';

@Module({
  imports: [AuthModule, ConfigModule],
  controllers: [QuestionPapersController],
  providers: [QuestionPapersService, PrismaService],
  exports: [QuestionPapersService],
})
export class QuestionPapersModule {}

