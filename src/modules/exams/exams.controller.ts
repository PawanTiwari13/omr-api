import { Controller, Post, Get, Patch, Body, Param, UseGuards } from '@nestjs/common';
import { ExamsService } from './exams.service';
import { CreateExamDto, UpdateExamStatusDto } from './dto/create-exam.dto';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';

@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('api/exams')
export class ExamsController {
  constructor(private readonly examsService: ExamsService) {}

  @Roles('INSTRUCTOR')
  @Post()
  createExam(@CurrentUser('sub') instructorId: string, @Body() dto: CreateExamDto) {
    return this.examsService.createExam(instructorId, dto);
  }

  @Roles('INSTRUCTOR')
  @Get('instructor/all')
  getAllExamsForInstructor() {
    return this.examsService.getAllExamsForInstructor();
  }

  @Roles('STUDENT')
  @Get('student/assigned')
  getAssignedExamsForStudent(@CurrentUser('sub') studentId: string) {
    return this.examsService.getAssignedExamsForStudent(studentId);
  }

  @Get('slug/:slug')
  getExamBySlug(@Param('slug') slug: string) {
    return this.examsService.getExamBySlug(slug);
  }

  @Get(':id')
  getExamDetails(@Param('id') examIdOrSlug: string) {
    return this.examsService.getExamDetails(examIdOrSlug);
  }

  @Roles('INSTRUCTOR')
  @Patch(':id/status')
  updateExamStatus(
    @Param('id') examId: string,
    @CurrentUser('sub') instructorId: string,
    @Body() dto: UpdateExamStatusDto,
  ) {
    return this.examsService.updateExamStatus(examId, instructorId, dto);
  }

  @Roles('INSTRUCTOR')
  @Post(':id/assign')
  assignStudents(@Param('id') examId: string, @Body('studentIds') studentIds: string[]) {
    return this.examsService.assignStudents(examId, studentIds || []);
  }
}

