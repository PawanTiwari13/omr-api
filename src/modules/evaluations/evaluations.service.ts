import { Injectable, NotFoundException, BadRequestException, Logger } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';
import { OMRProcessingService } from '../omr-processing/omr-processing.service';
import { StorageService } from '../storage/storage.service';
import { OverrideResponseDto } from './dto/override-response.dto';
import * as path from 'path';
import * as fs from 'fs';

@Injectable()
export class EvaluationsService {
  private readonly logger = new Logger(EvaluationsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly omrProcessing: OMRProcessingService,
    private readonly storage: StorageService,
  ) {}

  /**
   * Complete evaluation pipeline for a single submission:
   * 1. Python OMR engine recognizes sheet & marked answers
   * 2. Saves ExtractedResponse records
   * 3. NestJS compares with AnswerKey and calculates marks & subject breakdown
   */
  async processAndEvaluateSubmission(submissionId: string, instructorId?: string) {
    const submission = await this.prisma.submission.findUnique({
      where: { id: submissionId },
      include: {
        exam: {
          include: {
            omrTemplates: true,
            answerKeys: {
              include: { items: true },
            },
          },
        },
        student: true,
      },
    });

    if (!submission) {
      throw new NotFoundException('Submission not found');
    }

    // Set status to PROCESSING
    await this.prisma.submission.update({
      where: { id: submissionId },
      data: { status: 'PROCESSING' },
    });

    const job = await this.prisma.processingJob.create({
      data: {
        submissionId,
        status: 'PROCESSING',
        startedAt: new Date(),
      },
    });

    let materializedCleanup: (() => void) | null = null;
    try {
      const startTime = Date.now();
      // Materialize Vercel Blob URL (or local file) to a readable local file path for Python OpenCV
      const materialized = await this.storage.materializeToLocalFile(
        submission.originalFilePath,
        (submission.fileType || 'png').toLowerCase(),
      );
      materializedCleanup = materialized.cleanup;

      // Execute Python OMR engine
      const omrResult = await this.omrProcessing.processOMRSheet(materialized.localPath);
      const durationMs = Date.now() - startTime;

      // Persist annotated visual overlay image to Vercel Blob when enabled
      if (omrResult.annotatedImagePath && fs.existsSync(omrResult.annotatedImagePath)) {
        const overlayName = path.basename(omrResult.annotatedImagePath);
        omrResult.annotatedImagePath = await this.storage.uploadLocalFile(
          omrResult.annotatedImagePath,
          `extracted/${overlayName}`,
          'image/png',
          `storage/extracted/${overlayName}`,
          this.storage.isBlobEnabled(),
        );
      }

      // Extract set code (from QR or fallback to A)
      const detectedSet = omrResult.sheetMetadata?.setCode || 'A';
      const detectedSheet = omrResult.sheetMetadata?.sheetCode || null;

      // Save raw job data
      await this.prisma.processingJob.update({
        where: { id: job.id },
        data: {
          status: 'COMPLETED',
          completedAt: new Date(),
          durationMs,
          rawExtractedData: JSON.stringify(omrResult),
        },
      });

      // Clear existing responses if any
      await this.prisma.extractedResponse.deleteMany({
        where: { submissionId },
      });

      // Insert extracted responses
      let hasAmbiguous = false;
      const responsesToCreate = omrResult.responses.map((r) => {
        if (r.status === 'AMBIGUOUS') {
          hasAmbiguous = true;
        }
        return {
          submissionId,
          questionNumber: r.questionNumber,
          detectedAnswer: r.detectedAnswer,
          confidence: r.confidence,
          fillPercentages: JSON.stringify(r.fillPercentages),
          status: r.status,
          originalAnswer: r.detectedAnswer,
          finalAnswer: r.detectedAnswer,
          reviewNotes: r.warning || null,
        };
      });

      await this.prisma.extractedResponse.createMany({
        data: responsesToCreate,
      });

      // Determine appropriate Answer Key (match setCode, default to first active)
      let answerKey = submission.exam.answerKeys.find(
        (k) => k.setCode.toUpperCase() === detectedSet.toUpperCase() && k.isActive,
      );
      if (!answerKey && submission.exam.answerKeys.length > 0) {
        answerKey = submission.exam.answerKeys[0];
      }

      if (!answerKey) {
        throw new BadRequestException(
          `No active Answer Key found for Examination ${submission.exam.code} (Set ${detectedSet})`,
        );
      }

      // Calculate Marks using NestJS Evaluation Logic
      const evalResult = await this.calculateMarks(submissionId, answerKey.id);

      // Determine Submission Status
      const finalStatus = hasAmbiguous ? 'REVIEW_REQUIRED' : 'EVALUATED';

      await this.prisma.submission.update({
        where: { id: submissionId },
        data: {
          status: finalStatus,
          detectedSetCode: detectedSet,
          detectedSheetCode: detectedSheet,
          evaluatedAt: new Date(),
        },
      });

      if (instructorId) {
        await this.prisma.auditLog.create({
          data: {
            userId: instructorId,
            action: 'SUBMISSION_EVALUATED',
            entity: 'Submission',
            entityId: submission.id,
            details: JSON.stringify({
              totalScore: evalResult.totalScore,
              status: finalStatus,
              ambiguousCount: omrResult.summary.ambiguousCount,
            }),
          },
        });
      }

      return {
        success: true,
        submissionId,
        status: finalStatus,
        omrSummary: omrResult.summary,
        evaluation: evalResult,
        annotatedImagePath: omrResult.annotatedImagePath,
      };
    } catch (err) {
      this.logger.error(`OMR Processing failed for submission ${submissionId}: ${err.message}`);
      await this.prisma.processingJob.update({
        where: { id: job.id },
        data: {
          status: 'FAILED',
          completedAt: new Date(),
          logOutput: err.message,
        },
      });

      await this.prisma.submission.update({
        where: { id: submissionId },
        data: {
          status: 'FAILED',
          failureReason: err.message,
        },
      });

      throw err;
    } finally {
      if (materializedCleanup) {
        materializedCleanup();
      }
    }
  }

  /**
   * Pure Evaluation logic: compares ExtractedResponses with AnswerKey
   */
  async calculateMarks(submissionId: string, answerKeyId: string) {
    const submission = await this.prisma.submission.findUnique({
      where: { id: submissionId },
      include: {
        responses: true,
        exam: true,
      },
    });

    const answerKey = await this.prisma.answerKey.findUnique({
      where: { id: answerKeyId },
      include: {
        items: true,
      },
    });

    if (!submission || !answerKey) {
      throw new NotFoundException('Submission or AnswerKey not found');
    }

    const keyMap = new Map(answerKey.items.map((i) => [i.questionNumber, i]));
    const subjectMap: Record<
      string,
      { totalQuestions: number; correct: number; incorrect: number; unanswered: number; score: number; maxScore: number }
    > = {};

    let totalScore = 0;
    let maxScore = 0;
    let correctCount = 0;
    let incorrectCount = 0;
    let unansweredCount = 0;
    let multipleCount = 0;

    for (const resp of submission.responses) {
      const keyItem = keyMap.get(resp.questionNumber);
      if (!keyItem) continue;

      const subject = keyItem.subject || 'General';
      if (!subjectMap[subject]) {
        subjectMap[subject] = {
          totalQuestions: 0,
          correct: 0,
          incorrect: 0,
          unanswered: 0,
          score: 0,
          maxScore: 0,
        };
      }

      subjectMap[subject].totalQuestions++;
      const posMarks = keyItem.positiveMarks || answerKey.positiveMarks || 4.0;
      const negMarks = keyItem.negativeMarks || answerKey.negativeMarks || 1.0;
      const unansMarks = answerKey.unansweredMarks || 0.0;

      subjectMap[subject].maxScore += posMarks;
      maxScore += posMarks;

      const studentAns = (resp.finalAnswer || resp.detectedAnswer || '').trim().toUpperCase();

      // Rule: Dropped question
      if (keyItem.isDropped) {
        // Full credit awarded to everyone
        totalScore += posMarks;
        subjectMap[subject].score += posMarks;
        correctCount++;
        subjectMap[subject].correct++;
        continue;
      }

      // Rule: Bonus question
      if (keyItem.isBonus) {
        totalScore += posMarks;
        subjectMap[subject].score += posMarks;
        correctCount++;
        subjectMap[subject].correct++;
        continue;
      }

      // Rule: Unanswered
      if (!studentAns || studentAns === 'EMPTY') {
        unansweredCount++;
        subjectMap[subject].unanswered++;
        totalScore += unansMarks;
        subjectMap[subject].score += unansMarks;
        continue;
      }

      // Rule: Multiple bubbles filled
      if (studentAns === 'MULTI') {
        multipleCount++;
        incorrectCount++;
        subjectMap[subject].incorrect++;
        totalScore -= negMarks;
        subjectMap[subject].score -= negMarks;
        continue;
      }

      // Standard Comparison
      const validAnswers = keyItem.correctAnswer.split(',').map((s) => s.trim().toUpperCase());
      if (validAnswers.includes(studentAns)) {
        correctCount++;
        subjectMap[subject].correct++;
        totalScore += posMarks;
        subjectMap[subject].score += posMarks;
      } else {
        incorrectCount++;
        subjectMap[subject].incorrect++;
        totalScore -= negMarks;
        subjectMap[subject].score -= negMarks;
      }
    }

    const percentage = maxScore > 0 ? (Math.max(0, totalScore) / maxScore) * 100 : 0;

    // Check existing evaluation
    const existingEval = await this.prisma.evaluation.findFirst({
      where: { submissionId },
      orderBy: { version: 'desc' },
    });

    const version = existingEval ? existingEval.version + 1 : 1;

    const evaluation = await this.prisma.evaluation.create({
      data: {
        submissionId,
        examId: submission.examId,
        answerKeyId,
        totalScore: Math.round(totalScore * 100) / 100,
        maxScore: Math.round(maxScore * 100) / 100,
        percentage: Math.round(percentage * 100) / 100,
        correctCount,
        incorrectCount,
        unansweredCount,
        multipleCount,
        subjectScores: JSON.stringify(subjectMap),
        status: 'DRAFT',
        version,
      },
    });

    return evaluation;
  }

  /**
   * Process all pending or review-required submissions for an exam sequentially
   */
  async processAllSubmissionsForExam(slugOrExamId: string, instructorId: string) {
    const examId = await this.prisma.resolveExamId(slugOrExamId);
    const submissions = await this.prisma.submission.findMany({
      where: {
        examId,
        status: { in: ['PENDING', 'PROCESSING', 'REVIEW_REQUIRED', 'FAILED'] },
      },
    });

    const results = [];
    for (const sub of submissions) {
      try {
        const res = await this.processAndEvaluateSubmission(sub.id, instructorId);
        results.push({ submissionId: sub.id, success: true, status: res.status });
      } catch (err) {
        results.push({ submissionId: sub.id, success: false, error: err.message });
      }
    }

    return {
      total: submissions.length,
      processed: results.filter((r) => r.success).length,
      failed: results.filter((r) => !r.success).length,
      details: results,
    };
  }

  /**
   * Instructor manual override for an ambiguous answer
   */
  async overrideResponse(submissionId: string, dto: OverrideResponseDto, instructorId: string) {
    const resp = await this.prisma.extractedResponse.findUnique({
      where: {
        submissionId_questionNumber: {
          submissionId,
          questionNumber: dto.questionNumber,
        },
      },
    });

    if (!resp) {
      throw new NotFoundException(`Response for Q${dto.questionNumber} not found`);
    }

    await this.prisma.extractedResponse.update({
      where: {
        submissionId_questionNumber: {
          submissionId,
          questionNumber: dto.questionNumber,
        },
      },
      data: {
        finalAnswer: dto.finalAnswer.trim().toUpperCase(),
        status: 'OVERRIDDEN',
        reviewNotes: dto.reviewNotes || `Manually overridden by instructor to ${dto.finalAnswer}`,
      },
    });

    // Re-evaluate marks with latest answers
    const latestEval = await this.prisma.evaluation.findFirst({
      where: { submissionId },
      orderBy: { version: 'desc' },
    });

    if (latestEval) {
      await this.calculateMarks(submissionId, latestEval.answerKeyId);
    }

    // Check if any other ambiguous responses remain
    const remainingAmbiguous = await this.prisma.extractedResponse.count({
      where: {
        submissionId,
        status: 'AMBIGUOUS',
      },
    });

    if (remainingAmbiguous === 0) {
      await this.prisma.submission.update({
        where: { id: submissionId },
        data: { status: 'EVALUATED' },
      });
    }

    await this.prisma.auditLog.create({
      data: {
        userId: instructorId,
        action: 'RESPONSE_OVERRIDDEN',
        entity: 'ExtractedResponse',
        entityId: resp.id,
        details: JSON.stringify({
          questionNumber: dto.questionNumber,
          oldAnswer: resp.finalAnswer,
          newAnswer: dto.finalAnswer,
        }),
      },
    });

    return { message: `Question ${dto.questionNumber} answer updated successfully`, remainingAmbiguous };
  }

  /**
   * Instructor approves evaluation
   */
  async approveEvaluation(evaluationId: string, instructorId: string) {
    const evalRecord = await this.prisma.evaluation.findUnique({
      where: { id: evaluationId },
      include: { submission: true },
    });

    if (!evalRecord) {
      throw new NotFoundException('Evaluation not found');
    }

    const updated = await this.prisma.evaluation.update({
      where: { id: evaluationId },
      data: { status: 'APPROVED' },
    });

    await this.prisma.submission.update({
      where: { id: evalRecord.submissionId },
      data: { status: 'EVALUATED' },
    });

    await this.prisma.auditLog.create({
      data: {
        userId: instructorId,
        action: 'EVALUATION_APPROVED',
        entity: 'Evaluation',
        entityId: evaluationId,
        details: JSON.stringify({ totalScore: evalRecord.totalScore }),
      },
    });

    return updated;
  }

  /**
   * Evaluation Center Summary Statistics
   */
  async getExamEvaluationCenterStats(slugOrExamId: string) {
    const examId = await this.prisma.resolveExamId(slugOrExamId);
    const exam = await this.prisma.exam.findUnique({
      where: { id: examId },
      include: {
        _count: {
          select: {
            assignments: true,
            submissions: true,
          },
        },
      },
    });

    if (!exam) {
      throw new NotFoundException('Examination not found');
    }

    const submissions = await this.prisma.submission.findMany({
      where: { examId },
      select: { status: true },
    });

    const statusCounts = {
      totalAssigned: exam._count.assignments,
      totalSubmissions: submissions.length,
      pending: submissions.filter((s) => s.status === 'PENDING').length,
      processing: submissions.filter((s) => s.status === 'PROCESSING').length,
      evaluated: submissions.filter((s) => s.status === 'EVALUATED').length,
      reviewRequired: submissions.filter((s) => s.status === 'REVIEW_REQUIRED').length,
      failed: submissions.filter((s) => s.status === 'FAILED').length,
    };

    const publishedResultsCount = await this.prisma.result.count({
      where: { examId, isPublished: true },
    });

    return {
      exam: {
        id: exam.id,
        title: exam.title,
        code: exam.code,
        status: exam.status,
        totalQuestions: exam.totalQuestions,
        maxMarks: exam.maxMarks,
      },
      stats: {
        ...statusCounts,
        publishedResults: publishedResultsCount,
      },
    };
  }
}

