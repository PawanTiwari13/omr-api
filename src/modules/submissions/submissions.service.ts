import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ConflictException,
} from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';
import { OMRProcessingService } from '../omr-processing/omr-processing.service';
import { StorageService } from '../storage/storage.service';
import { SubmitBlobDto } from './dto/submit-blob.dto';
import * as path from 'path';

@Injectable()
export class SubmissionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly omrProcessing: OMRProcessingService,
    private readonly storage: StorageService,
  ) {}

  async submitOMRSheet(
    slugOrExamId: string,
    studentId: string,
    file: Express.Multer.File,
    rotationDegrees: number = 0,
  ) {
    const examId = await this.prisma.resolveExamId(slugOrExamId);
    const exam = await this.prisma.exam.findUnique({
      where: { id: examId },
      include: { omrTemplates: true },
    });

    if (!exam) {
      throw new NotFoundException('Examination not found');
    }

    if (exam.status !== 'PUBLISHED') {
      throw new BadRequestException('Submissions are only accepted for PUBLISHED examinations');
    }

    // Verify student is assigned
    const assignment = await this.prisma.examAssignment.findUnique({
      where: { examId_studentId: { examId, studentId } },
    });
    if (!assignment) {
      throw new BadRequestException('You are not assigned to this examination');
    }

    // Check for duplicate submission
    const existing = await this.prisma.submission.findUnique({
      where: { examId_studentId: { examId, studentId } },
    });
    if (existing && existing.status === 'EVALUATED') {
      throw new ConflictException('You have already submitted and your sheet has been evaluated');
    }

    // Validate file size and type
    const ext = path.extname(file.originalname).toLowerCase().replace('.', '');
    const allowed = ['pdf', 'jpg', 'jpeg', 'png'];
    if (!allowed.includes(ext)) {
      throw new BadRequestException(`Unsupported file format .${ext}. Allowed: PDF, JPG, JPEG, PNG`);
    }

    const mimeMap: Record<string, string> = {
      pdf: 'application/pdf',
      jpg: 'image/jpeg',
      jpeg: 'image/jpeg',
      png: 'image/png',
    };
    const contentType = file.mimetype || mimeMap[ext] || 'application/octet-stream';
    const safeFilename = `${exam.code}_${studentId}_${Date.now()}.${ext}`;
    const storedFilePath = await this.storage.uploadBuffer(
      file.buffer,
      `submissions/${safeFilename}`,
      contentType,
      `uploads/submissions/${safeFilename}`,
    );

    // Create or update Submission record in DB
    let submission;
    if (existing) {
      submission = await this.prisma.submission.update({
        where: { id: existing.id },
        data: {
          originalFilePath: storedFilePath,
          fileType: ext.toUpperCase(),
          fileSize: file.size,
          rotationDegrees: rotationDegrees || 0,
          status: 'PENDING',
          failureReason: null,
          submittedAt: new Date(),
        },
      });
    } else {
      submission = await this.prisma.submission.create({
        data: {
          examId,
          studentId,
          originalFilePath: storedFilePath,
          fileType: ext.toUpperCase(),
          fileSize: file.size,
          rotationDegrees: rotationDegrees || 0,
          status: 'PENDING',
        },
      });
    }

    // Update assignment status
    await this.prisma.examAssignment.update({
      where: { examId_studentId: { examId, studentId } },
      data: { status: 'SUBMITTED' },
    });

    // Create Processing Job
    const job = await this.prisma.processingJob.create({
      data: {
        submissionId: submission.id,
        status: 'QUEUED',
      },
    });

    return {
      message: 'Sheet submitted successfully',
      submissionId: submission.id,
      jobId: job.id,
      status: submission.status,
    };
  }

  async submitCameraCapture(
    examId: string,
    studentId: string,
    base64Data: string,
    rotationDegrees: number = 0,
  ) {
    if (!base64Data || !base64Data.includes(',')) {
      throw new BadRequestException('Invalid camera image payload');
    }

    const base64Content = base64Data.split(',')[1];
    const buffer = Buffer.from(base64Content, 'base64');

    const fakeFile: Express.Multer.File = {
      buffer,
      originalname: `camera_capture_${Date.now()}.png`,
      mimetype: 'image/png',
      size: buffer.length,
      fieldname: 'file',
      encoding: '7bit',
      destination: '',
      filename: '',
      path: '',
      stream: null as any,
    };

    return this.submitOMRSheet(examId, studentId, fakeFile, rotationDegrees);
  }

  async submitFromBlob(slugOrExamId: string, studentId: string, dto: SubmitBlobDto) {
    const examId = await this.prisma.resolveExamId(slugOrExamId);
    const exam = await this.prisma.exam.findUnique({
      where: { id: examId },
      include: { omrTemplates: true },
    });

    if (!exam) {
      throw new NotFoundException('Examination not found');
    }

    if (exam.status !== 'PUBLISHED') {
      throw new BadRequestException('Submissions are only accepted for PUBLISHED examinations');
    }

    const assignment = await this.prisma.examAssignment.findUnique({
      where: { examId_studentId: { examId, studentId } },
    });
    if (!assignment) {
      throw new BadRequestException('You are not assigned to this examination');
    }

    const existing = await this.prisma.submission.findUnique({
      where: { examId_studentId: { examId, studentId } },
    });
    if (existing && existing.status === 'EVALUATED') {
      throw new ConflictException('You have already submitted and your sheet has been evaluated');
    }

    const cleanPath = (dto.blobPath || '').replace(/\\/g, '/').trim();
    const isSafePrivateProxy =
      /^storage\/blob\/submissions\/[a-zA-Z0-9._-]+$/i.test(cleanPath) &&
      !cleanPath.includes('..');
    const isSafeBlobUrl =
      /^https:\/\/[a-z0-9-]+\.(?:public|private)\.blob\.vercel-storage\.com\/submissions\/[a-zA-Z0-9._-]+$/i.test(
        cleanPath,
      );

    if (!isSafePrivateProxy && !isSafeBlobUrl) {
      throw new BadRequestException('Invalid Vercel Blob submission path');
    }

    const normalizedType = dto.fileType.trim().toUpperCase();
    const fileSize = typeof dto.fileSize === 'number' ? dto.fileSize : 0;
    const rotationDegrees = typeof dto.rotationDegrees === 'number' ? dto.rotationDegrees : 0;

    let submission;
    if (existing) {
      submission = await this.prisma.submission.update({
        where: { id: existing.id },
        data: {
          originalFilePath: cleanPath,
          fileType: normalizedType,
          fileSize,
          rotationDegrees,
          status: 'PENDING',
          failureReason: null,
          submittedAt: new Date(),
        },
      });
    } else {
      submission = await this.prisma.submission.create({
        data: {
          examId,
          studentId,
          originalFilePath: cleanPath,
          fileType: normalizedType,
          fileSize,
          rotationDegrees,
          status: 'PENDING',
        },
      });
    }

    await this.prisma.examAssignment.update({
      where: { examId_studentId: { examId, studentId } },
      data: { status: 'SUBMITTED' },
    });

    const job = await this.prisma.processingJob.create({
      data: {
        submissionId: submission.id,
        status: 'QUEUED',
      },
    });

    return {
      message: 'Sheet submitted successfully via Vercel Blob',
      submissionId: submission.id,
      jobId: job.id,
      status: submission.status,
    };
  }

  async getSubmissionsForExam(slugOrExamId: string) {
    const examId = await this.prisma.resolveExamId(slugOrExamId);
    const submissions = await this.prisma.submission.findMany({
      where: { examId },
      include: {
        student: {
          select: { id: true, name: true, email: true, rollNumber: true },
        },
        responses: {
          orderBy: { questionNumber: 'asc' },
        },
        evaluations: {
          orderBy: { version: 'desc' },
          take: 1,
        },
      },
      orderBy: { submittedAt: 'desc' },
    });

    return submissions;
  }

  async getStudentSubmissions(studentId: string) {
    const submissions = await this.prisma.submission.findMany({
      where: { studentId },
      include: {
        exam: {
          select: { id: true, title: true, code: true, status: true, totalQuestions: true, maxMarks: true },
        },
        evaluations: {
          take: 1,
          select: { totalScore: true, maxScore: true, percentage: true, status: true },
        },
      },
      orderBy: { submittedAt: 'desc' },
    });

    return submissions;
  }

  async getSubmissionDetails(submissionId: string) {
    const sub = await this.prisma.submission.findUnique({
      where: { id: submissionId },
      include: {
        exam: true,
        student: {
          select: { id: true, name: true, email: true, rollNumber: true },
        },
        responses: {
          orderBy: { questionNumber: 'asc' },
        },
        evaluations: {
          include: {
            answerKey: true,
          },
        },
        processingJobs: {
          orderBy: { startedAt: 'desc' },
          take: 5,
        },
      },
    });

    if (!sub) {
      throw new NotFoundException('Submission not found');
    }

    return sub;
  }
}
