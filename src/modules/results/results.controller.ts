import { Controller, Post, Get, Param, UseGuards } from '@nestjs/common';
import { ResultsService } from './results.service';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';

@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('api/results')
export class ResultsController {
  constructor(private readonly resultsService: ResultsService) {}

  @Roles('INSTRUCTOR')
  @Post('exam/:examId/publish')
  publishExamResults(
    @Param('examId') examId: string,
    @CurrentUser('sub') instructorId: string,
  ) {
    return this.resultsService.publishExamResults(examId, instructorId);
  }

  @Roles('STUDENT')
  @Get('exam/:examId/student')
  getStudentResult(
    @Param('examId') examId: string,
    @CurrentUser('sub') studentId: string,
  ) {
    return this.resultsService.getStudentResult(examId, studentId);
  }

  @Roles('INSTRUCTOR')
  @Get('exam/:examId/all')
  getExamResultsForInstructor(@Param('examId') examId: string) {
    return this.resultsService.getExamResultsForInstructor(examId);
  }
}

