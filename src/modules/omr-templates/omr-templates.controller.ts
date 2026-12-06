import { Controller, Post, Get, Param, Query, Res, UseGuards } from '@nestjs/common';
import { Response } from 'express';
import { OMRTemplatesService } from './omr-templates.service';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import * as path from 'path';
import * as fs from 'fs';

@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('api/omr-templates')
export class OMRTemplatesController {
  constructor(private readonly templatesService: OMRTemplatesService) {}

  @Roles('INSTRUCTOR')
  @Post('exam/:examId/generate')
  generate(
    @Param('examId') examId: string,
    @Query('setCode') setCode: string,
    @CurrentUser('sub') instructorId: string,
  ) {
    return this.templatesService.generateTemplate(examId, setCode || 'A', instructorId);
  }

  @Get('exam/:examId')
  getTemplates(@Param('examId') examId: string) {
    return this.templatesService.getTemplatesForExam(examId);
  }

  @Get('download/:filename')
  downloadFile(@Param('filename') filename: string, @Res() res: Response) {
    // Prevent directory traversal
    const safeName = path.basename(filename);
    const possiblePaths = [
      path.resolve(process.cwd(), 'storage', 'templates', safeName),
      path.resolve(process.cwd(), 'backend', 'storage', 'templates', safeName),
    ];

    let foundPath = possiblePaths[0];
    for (const p of possiblePaths) {
      if (fs.existsSync(p)) {
        foundPath = p;
        break;
      }
    }

    if (!fs.existsSync(foundPath)) {
      return res.status(404).send('Template file not found');
    }

    return res.sendFile(foundPath);
  }
}

