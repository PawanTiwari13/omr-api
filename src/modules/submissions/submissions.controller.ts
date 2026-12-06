import {
  Controller,
  Post,
  Get,
  Param,
  Body,
  UseGuards,
  UseInterceptors,
  UploadedFile,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { SubmissionsService } from './submissions.service';
import { SubmitBlobDto } from './dto/submit-blob.dto';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';

@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('api/submissions')
export class SubmissionsController {
  constructor(private readonly submissionsService: SubmissionsService) {}

  @Roles('STUDENT')
  @Post('exam/:examId/upload')
  @UseInterceptors(FileInterceptor('file'))
  uploadSheet(
    @Param('examId') examId: string,
    @CurrentUser('sub') studentId: string,
    @UploadedFile() file: Express.Multer.File,
    @Body('rotationDegrees') rotationDegrees?: string,
  ) {
    const rot = rotationDegrees ? parseInt(rotationDegrees, 10) : 0;
    return this.submissionsService.submitOMRSheet(examId, studentId, file, rot);
  }

  @Roles('STUDENT')
  @Post('exam/:examId/camera')
  cameraCapture(
    @Param('examId') examId: string,
    @CurrentUser('sub') studentId: string,
    @Body('image') image: string,
    @Body('rotationDegrees') rotationDegrees?: number,
  ) {
    return this.submissionsService.submitCameraCapture(examId, studentId, image, rotationDegrees || 0);
  }

  @Roles('STUDENT')
  @Post('exam/:examId/blob')
  submitFromBlob(
    @Param('examId') examId: string,
    @CurrentUser('sub') studentId: string,
    @Body() dto: SubmitBlobDto,
  ) {
    return this.submissionsService.submitFromBlob(examId, studentId, dto);
  }

  @Roles('INSTRUCTOR')
  @Get('exam/:examId')
  getExamSubmissions(@Param('examId') examId: string) {
    return this.submissionsService.getSubmissionsForExam(examId);
  }

  @Roles('STUDENT')
  @Get('student/my')
  getMySubmissions(@CurrentUser('sub') studentId: string) {
    return this.submissionsService.getStudentSubmissions(studentId);
  }

  @Get(':id')
  getSubmissionDetails(@Param('id') id: string) {
    return this.submissionsService.getSubmissionDetails(id);
  }
}

