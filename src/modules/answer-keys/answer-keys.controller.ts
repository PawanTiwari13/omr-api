import { Controller, Post, Get, Param, Body, UseGuards } from '@nestjs/common';
import { AnswerKeysService } from './answer-keys.service';
import { SaveAnswerKeyDto } from './dto/update-answer-key.dto';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';

@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('api/answer-keys')
export class AnswerKeysController {
  constructor(private readonly answerKeysService: AnswerKeysService) {}

  @Roles('INSTRUCTOR')
  @Get('exam/:examId')
  getExamAnswerKeys(@Param('examId') examId: string) {
    return this.answerKeysService.getAnswerKeysForExam(examId);
  }

  @Roles('INSTRUCTOR')
  @Get('exam/:examId/set/:setCode')
  getAnswerKeyBySet(@Param('examId') examId: string, @Param('setCode') setCode: string) {
    return this.answerKeysService.getAnswerKeyBySet(examId, setCode);
  }

  @Roles('INSTRUCTOR')
  @Post('exam/:examId')
  saveAnswerKey(
    @Param('examId') examId: string,
    @Body() dto: SaveAnswerKeyDto,
    @CurrentUser('sub') instructorId: string,
    @CurrentUser('name') instructorName: string,
  ) {
    return this.answerKeysService.saveAnswerKey(examId, dto, instructorId, instructorName);
  }
}

