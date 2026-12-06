import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';
import { OMRProcessingService } from '../omr-processing/omr-processing.service';
import { StorageService } from '../storage/storage.service';
import { toWebStoragePath } from '../../common/utils/storage-path.util';
import * as path from 'path';
import * as os from 'os';
import * as fs from 'fs';

@Injectable()
export class OMRTemplatesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly omrProcessing: OMRProcessingService,
    private readonly storage: StorageService,
  ) { }

  async generateTemplate(slugOrExamId: string, setCode: string = 'A', instructorId: string) {
    const examId = await this.prisma.resolveExamId(slugOrExamId);
    const exam = await this.prisma.exam.findUnique({ where: { id: examId } });
    if (!exam) {
      throw new NotFoundException('Examination not found');
    }

    const totalQuestions = exam.totalQuestions || 50;
    const sheetCode = `OMR-${exam.code}-${setCode}-001`;

    // Use OS tmpdir when uploading directly to Vercel Blob; local storage/templates otherwise
    const useBlob = this.storage.isBlobEnabled();
    const outputDir = useBlob
      ? path.join(os.tmpdir(), 'smart-omr-templates')
      : path.resolve(process.cwd(), 'storage', 'templates');

    if (!fs.existsSync(outputDir)) {
      fs.mkdirSync(outputDir, { recursive: true });
    }

    const genResult = await this.omrProcessing.generateTemplate({
      examId: exam.id,
      examTitle: exam.title,
      instituteName: 'NATIONAL ASSESSMENT COUNCIL',
      setCode,
      sheetCode,
      totalQuestions,
      outputDir,
    });

    const pdfFilename = path.basename(genResult.pdfPath);
    const previewFilename = path.basename(genResult.previewImagePath);
    const layoutFilename = path.basename(genResult.layoutJsonPath);

    // Upload generated PDF, PNG preview, and layout JSON to Vercel Blob (or keep local relative path)
    const storedPdfPath = await this.storage.uploadLocalFile(
      genResult.pdfPath,
      `templates/${pdfFilename}`,
      'application/pdf',
      `storage/templates/${pdfFilename}`,
      useBlob,
    );

    const storedPreviewPath = await this.storage.uploadLocalFile(
      genResult.previewImagePath,
      `templates/${previewFilename}`,
      'image/png',
      `storage/templates/${previewFilename}`,
      useBlob,
    );

    const storedLayoutPath = await this.storage.uploadLocalFile(
      genResult.layoutJsonPath,
      `templates/${layoutFilename}`,
      'application/json',
      `storage/templates/${layoutFilename}`,
      useBlob,
    );

    // Check if template record already exists
    let template = await this.prisma.oMRTemplate.findFirst({
      where: { examId },
    });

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
            layoutJsonPath: storedLayoutPath,
          }),
          pdfPath: storedPdfPath,
          previewImagePath: storedPreviewPath,
        },
      });
    } else {
      template = await this.prisma.oMRTemplate.update({
        where: { id: template.id },
        data: {
          pdfPath: storedPdfPath,
          previewImagePath: storedPreviewPath,
          questionCount: totalQuestions,
          layoutConfig: JSON.stringify({
            canonicalWidth: 1654,
            canonicalHeight: 2339,
            layoutJsonPath: storedLayoutPath,
          }),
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
        details: JSON.stringify({ setCode, sheetCode, totalQuestions, pdfPath: storedPdfPath }),
      },
    });

    return {
      template,
      sheetCode,
      setCode,
      pdfUrl: storedPdfPath,
      previewUrl: storedPreviewPath,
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
