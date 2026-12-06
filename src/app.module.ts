import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { PrismaService } from './database/prisma.service';
import { AuthModule } from './modules/auth/auth.module';
import { ExamsModule } from './modules/exams/exams.module';
import { QuestionPapersModule } from './modules/question-papers/question-papers.module';
import { AnswerKeysModule } from './modules/answer-keys/answer-keys.module';
import { OMRProcessingModule } from './modules/omr-processing/omr-processing.module';
import { OMRTemplatesModule } from './modules/omr-templates/omr-templates.module';
import { SubmissionsModule } from './modules/submissions/submissions.module';
import { EvaluationsModule } from './modules/evaluations/evaluations.module';
import { ResultsModule } from './modules/results/results.module';
import { UsersModule } from './modules/users/users.module';
import { StorageModule } from './modules/storage/storage.module';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    StorageModule,
    AuthModule,
    ExamsModule,
    QuestionPapersModule,
    AnswerKeysModule,
    OMRProcessingModule,
    OMRTemplatesModule,
    SubmissionsModule,
    EvaluationsModule,
    ResultsModule,
    UsersModule,
  ],
  providers: [PrismaService],
})
export class AppModule {}

