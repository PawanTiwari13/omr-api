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
import { QuestionPapersService } from './question-papers.service';
import { CreateQuestionPaperDto } from './dto/create-paper.dto';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';

@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('api/question-papers')
export class QuestionPapersController {
  constructor(private readonly papersService: QuestionPapersService) {}

  @Roles('INSTRUCTOR')
  @Post('exam/:examId')
  createPaper(
    @Param('examId') examId: string,
    @Body() dto: CreateQuestionPaperDto,
    @CurrentUser('sub') instructorId: string,
  ) {
    return this.papersService.createQuestionPaper(examId, dto, instructorId);
  }

  @Roles('INSTRUCTOR')
  @Post('exam/:examId/import-json')
  importJson(
    @Param('examId') examId: string,
    @Body() body: any,
    @CurrentUser('sub') instructorId: string,
  ) {
    return this.papersService.importFromJSON(examId, body, instructorId);
  }

  @Roles('INSTRUCTOR')
  @Post('parse-document')
  @UseInterceptors(FileInterceptor('file'))
  parseDocument(@UploadedFile() file: Express.Multer.File) {
    return this.papersService.parseDocumentForVerification(file.buffer, file.originalname);
  }

  @Get('exam/:examId')
  getExamPapers(@Param('examId') examId: string) {
    return this.papersService.getQuestionPapersForExam(examId);
  }

  @Get(':id')
  getPaperDetails(@Param('id') paperId: string) {
    return this.papersService.getQuestionPaperDetails(paperId);
  }
}

