import { Controller, Post, Get, Param, Body, UseGuards } from '@nestjs/common';
import { EvaluationsService } from './evaluations.service';
import { OverrideResponseDto } from './dto/override-response.dto';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';

@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('api/evaluations')
export class EvaluationsController {
  constructor(private readonly evalService: EvaluationsService) {}

  @Roles('INSTRUCTOR')
  @Post('submission/:submissionId/process')
  processSubmission(
    @Param('submissionId') submissionId: string,
    @CurrentUser('sub') instructorId: string,
  ) {
    return this.evalService.processAndEvaluateSubmission(submissionId, instructorId);
  }

  @Roles('INSTRUCTOR')
  @Post('exam/:examId/process-all')
  processAllSubmissions(
    @Param('examId') examId: string,
    @CurrentUser('sub') instructorId: string,
  ) {
    return this.evalService.processAllSubmissionsForExam(examId, instructorId);
  }

  @Roles('INSTRUCTOR')
  @Post('submission/:submissionId/override')
  overrideResponse(
    @Param('submissionId') submissionId: string,
    @Body() dto: OverrideResponseDto,
    @CurrentUser('sub') instructorId: string,
  ) {
    return this.evalService.overrideResponse(submissionId, dto, instructorId);
  }

  @Roles('INSTRUCTOR')
  @Post(':evaluationId/approve')
  approveEvaluation(
    @Param('evaluationId') evaluationId: string,
    @CurrentUser('sub') instructorId: string,
  ) {
    return this.evalService.approveEvaluation(evaluationId, instructorId);
  }

  @Roles('INSTRUCTOR')
  @Get('exam/:examId/center-stats')
  getEvaluationCenterStats(@Param('examId') examId: string) {
    return this.evalService.getExamEvaluationCenterStats(examId);
  }
}

