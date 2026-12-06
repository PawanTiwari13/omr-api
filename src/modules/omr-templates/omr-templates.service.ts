import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';
import { OMRProcessingService } from '../omr-processing/omr-processing.service';
import { toWebStoragePath } from '../../common/utils/storage-path.util';
import * as path from 'path';

@Injectable()
export class OMRTemplatesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly omrProcessing: OMRProcessingService,
  ) {}

  async generateTemplate(slugOrExamId: string, setCode: string = 'A', instructorId: string) {
    const examId = await this.prisma.resolveExamId(slugOrExamId);
    const exam = await this.prisma.exam.findUnique({ where: { id: examId } });
    if (!exam) {
      throw new NotFoundException('Examination not found');
    }

    const totalQuestions = exam.totalQuestions || 50;
    const sheetCode = `OMR-${exam.code}-${setCode}-001`;

    const storageTemplatesDir = path.resolve(process.cwd(), 'storage', 'templates');
    const genResult = await this.omrProcessing.generateTemplate({
      examId: exam.id,
      examTitle: exam.title,
      instituteName: 'NATIONAL ASSESSMENT COUNCIL',
      setCode,
      sheetCode,
      totalQuestions,
      outputDir: storageTemplatesDir,
    });

    // Check if template record already exists
    let template = await this.prisma.oMRTemplate.findFirst({
      where: { examId },
    });

    const relPdfPath =
      toWebStoragePath(genResult.pdfPath, 'storage/templates') ||
      `storage/templates/${path.basename(genResult.pdfPath)}`;
    const relPreviewPath =
      toWebStoragePath(genResult.previewImagePath, 'storage/templates') ||
      `storage/templates/${path.basename(genResult.previewImagePath)}`;

    if (!template) {
      template = await this.prisma.oMRTemplate.create({
        data: {
          examId,
          name: `${exam.title} - OMR Template (${totalQuestions}Q)`,
          questionCount: totalQuestions,
          columns: totalQuestions <= 50 ? 2 : 4,
          bubbleRadius: 14.0,
          rowSpacing: 18.0,
          cornerMarkers: JSON.stringify({
            TL: [94.5, 94.5],
            TR: [1559.5, 94.5],
            BL: [94.5, 2244.5],
            BR: [1559.5, 2244.5],
          }),
          layoutConfig: JSON.stringify({
            canonicalWidth: 1654,
            canonicalHeight: 2339,
            layoutJsonPath: genResult.layoutJsonPath,
          }),
          pdfPath: relPdfPath,
          previewImagePath: relPreviewPath,
        },
      });
    } else {
      template = await this.prisma.oMRTemplate.update({
        where: { id: template.id },
        data: {
          pdfPath: relPdfPath,
          previewImagePath: relPreviewPath,
          questionCount: totalQuestions,
        },
      });
    }

    // Create OMRSheet tracking record
    await this.prisma.oMRSheet.upsert({
      where: { sheetCode },
      create: {
        templateId: template.id,
        examId: exam.id,
        sheetCode,
        setCode,
        qrData: JSON.stringify({ examId: exam.id, setCode, sheetCode, totalQuestions }),
        isPrinted: true,
      },
      update: {
        isPrinted: true,
      },
    });

    // Audit log
    await this.prisma.auditLog.create({
      data: {
        userId: instructorId,
        action: 'OMR_TEMPLATE_GENERATED',
        entity: 'OMRTemplate',
        entityId: template.id,
        details: JSON.stringify({ setCode, sheetCode, totalQuestions, pdfPath: relPdfPath }),
      },
    });

    return {
      template,
      sheetCode,
      setCode,
      pdfUrl: relPdfPath,
      previewUrl: relPreviewPath,
    };
  }

  async getTemplatesForExam(slugOrExamId: string) {
    const examId = await this.prisma.resolveExamId(slugOrExamId);
    const templates = await this.prisma.oMRTemplate.findMany({
      where: { examId },
      include: {
        omrSheets: true,
      },
      orderBy: { createdAt: 'desc' },
    });
    return templates.map((t) => ({
      ...t,
      pdfPath: toWebStoragePath(t.pdfPath, 'storage/templates'),
      previewImagePath: toWebStoragePath(t.previewImagePath, 'storage/templates'),
    }));
  }
}

