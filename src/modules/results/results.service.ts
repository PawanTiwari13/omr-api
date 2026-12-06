import { Injectable, NotFoundException, ForbiddenException, BadRequestException } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';

@Injectable()
export class ResultsService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Instructor publishes results for an examination.
   * Computes ranks and percentiles across all approved evaluations.
   */
  async publishExamResults(slugOrExamId: string, instructorId: string) {
    const examId = await this.prisma.resolveExamId(slugOrExamId);
    const exam = await this.prisma.exam.findUnique({
      where: { id: examId },
      include: {
        submissions: {
          include: {
            evaluations: {
              orderBy: { version: 'desc' },
              take: 1,
            },
          },
        },
      },
    });

    if (!exam) {
      throw new NotFoundException('Examination not found');
    }

    // Filter submissions that have an evaluation
    const validEvaluations = exam.submissions
      .filter((s) => s.evaluations && s.evaluations.length > 0)
      .map((s) => ({
        submissionId: s.id,
        studentId: s.studentId,
        evaluation: s.evaluations[0],
      }));

    if (validEvaluations.length === 0) {
      throw new BadRequestException('No evaluated submissions found to publish results');
    }

    // Sort by totalScore descending for ranking
    validEvaluations.sort((a, b) => b.evaluation.totalScore - a.evaluation.totalScore);

    const totalStudents = validEvaluations.length;
    const publishedAt = new Date();

    // Use Prisma transaction for result publication
    await this.prisma.$transaction(async (tx) => {
      let currentRank = 1;
      for (let i = 0; i < totalStudents; i++) {
        const item = validEvaluations[i];
        if (i > 0 && item.evaluation.totalScore < validEvaluations[i - 1].evaluation.totalScore) {
          currentRank = i + 1;
        }

        // Percentile: (% of students scored strictly below this student)
        const belowCount = validEvaluations.filter((v) => v.evaluation.totalScore < item.evaluation.totalScore).length;
        const percentile = totalStudents > 1 ? (belowCount / (totalStudents - 1)) * 100 : 100.0;

        await tx.result.upsert({
          where: {
            examId_studentId: {
              examId,
              studentId: item.studentId,
            },
          },
          create: {
            examId,
            studentId: item.studentId,
            evaluationId: item.evaluation.id,
            totalScore: item.evaluation.totalScore,
            maxScore: item.evaluation.maxScore,
            percentage: item.evaluation.percentage,
            rank: currentRank,
            percentile: Math.round(percentile * 100) / 100,
            subjectBreakdown: item.evaluation.subjectScores,
            isPublished: true,
            publishedAt,
          },
          update: {
            evaluationId: item.evaluation.id,
            totalScore: item.evaluation.totalScore,
            maxScore: item.evaluation.maxScore,
            percentage: item.evaluation.percentage,
            rank: currentRank,
            percentile: Math.round(percentile * 100) / 100,
            subjectBreakdown: item.evaluation.subjectScores,
            isPublished: true,
            publishedAt,
          },
        });

        // Mark evaluation as PUBLISHED
        await tx.evaluation.update({
          where: { id: item.evaluation.id },
          data: { status: 'PUBLISHED' },
        });

        // Mark assignment as EVALUATED
        await tx.examAssignment.update({
          where: {
            examId_studentId: {
              examId,
              studentId: item.studentId,
            },
          },
          data: { status: 'EVALUATED' },
        });
      }

      // Record Audit Log
      await tx.auditLog.create({
        data: {
          userId: instructorId,
          action: 'RESULTS_PUBLISHED',
          entity: 'Exam',
          entityId: examId,
          details: JSON.stringify({ publishedCount: totalStudents, examTitle: exam.title }),
        },
      });
    });

    return {
      message: `Successfully published results for ${totalStudents} students`,
      publishedCount: totalStudents,
      publishedAt,
    };
  }

  /**
   * Student views their published result.
   * STRICT ACCESS CONTROL: verifies requesting student owns the result and result is published.
   */
  async getStudentResult(slugOrExamId: string, studentId: string) {
    const examId = await this.prisma.resolveExamId(slugOrExamId);
    const result = await this.prisma.result.findUnique({
      where: {
        examId_studentId: {
          examId,
          studentId,
        },
      },
      include: {
        exam: {
          select: {
            id: true,
            title: true,
            code: true,
            type: true,
            totalQuestions: true,
            maxMarks: true,
            passingMarks: true,
          },
        },
        evaluation: {
          include: {
            answerKey: {
              include: {
                items: {
                  orderBy: { questionNumber: 'asc' },
                },
              },
            },
            submission: {
              include: {
                responses: {
                  orderBy: { questionNumber: 'asc' },
                },
              },
            },
          },
        },
      },
    });

    if (!result || !result.isPublished) {
      throw new ForbiddenException('Results for this examination have not been published yet');
    }

    // Build question-wise response comparison
    const keyItemsMap = new Map(result.evaluation.answerKey.items.map((i) => [i.questionNumber, i]));
    const questionAnalysis = result.evaluation.submission.responses.map((resp) => {
      const keyItem = keyItemsMap.get(resp.questionNumber);
      const studentAns = resp.finalAnswer || resp.detectedAnswer || 'EMPTY';
      const correctAns = keyItem?.correctAnswer || '-';
      const isCorrect = studentAns === correctAns;
      const isBonus = keyItem?.isBonus || false;
      const isDropped = keyItem?.isDropped || false;

      let marksAwarded = 0;
      if (isBonus || isDropped || isCorrect) {
        marksAwarded = keyItem?.positiveMarks || 4.0;
      } else if (studentAns === 'EMPTY') {
        marksAwarded = 0;
      } else {
        marksAwarded = -(keyItem?.negativeMarks || 1.0);
      }

      return {
        questionNumber: resp.questionNumber,
        subject: keyItem?.subject || 'General',
        studentAnswer: studentAns,
        correctAnswer: correctAns,
        isCorrect,
        isBonus,
        isDropped,
        marksAwarded,
        confidence: resp.confidence,
        fillPercentages: JSON.parse(resp.fillPercentages || '{}'),
      };
    });

    return {
      resultId: result.id,
      exam: result.exam,
      summary: {
        totalScore: result.totalScore,
        maxScore: result.maxScore,
        percentage: result.percentage,
        rank: result.rank,
        percentile: result.percentile,
        correctCount: result.evaluation.correctCount,
        incorrectCount: result.evaluation.incorrectCount,
        unansweredCount: result.evaluation.unansweredCount,
        multipleCount: result.evaluation.multipleCount,
        publishedAt: result.publishedAt,
      },
      subjectBreakdown: JSON.parse(result.subjectBreakdown || '{}'),
      questionAnalysis,
    };
  }

  /**
   * Instructor views all results & analytics for an exam
   */
  async getExamResultsForInstructor(slugOrExamId: string) {
    const examId = await this.prisma.resolveExamId(slugOrExamId);
    const results = await this.prisma.result.findMany({
      where: { examId },
      include: {
        student: {
          select: { id: true, name: true, rollNumber: true, email: true },
        },
        evaluation: {
          select: {
            correctCount: true,
            incorrectCount: true,
            unansweredCount: true,
            multipleCount: true,
          },
        },
      },
      orderBy: { rank: 'asc' },
    });

    // Analytics calculations
    if (results.length === 0) {
      return { results: [], analytics: null };
    }

    const scores = results.map((r) => r.totalScore);
    const highestScore = Math.max(...scores);
    const lowestScore = Math.min(...scores);
    const avgScore = scores.reduce((a, b) => a + b, 0) / scores.length;

    // Passing count
    const exam = await this.prisma.exam.findUnique({ where: { id: examId } });
    const passingMarks = exam?.passingMarks || (exam?.maxMarks || 200) * 0.4;
    const passedCount = scores.filter((s) => s >= passingMarks).length;

    return {
      results: results.map((r) => ({
        id: r.id,
        studentId: r.student.id,
        studentName: r.student.name,
        rollNumber: r.student.rollNumber,
        email: r.student.email,
        totalScore: r.totalScore,
        maxScore: r.maxScore,
        percentage: r.percentage,
        rank: r.rank,
        percentile: r.percentile,
        correctCount: r.evaluation.correctCount,
        incorrectCount: r.evaluation.incorrectCount,
        unansweredCount: r.evaluation.unansweredCount,
        subjectBreakdown: JSON.parse(r.subjectBreakdown || '{}'),
        isPublished: r.isPublished,
        publishedAt: r.publishedAt,
      })),
      analytics: {
        totalEvaluated: results.length,
        highestScore: Math.round(highestScore * 100) / 100,
        lowestScore: Math.round(lowestScore * 100) / 100,
        averageScore: Math.round(avgScore * 100) / 100,
        passingMarks,
        passedCount,
        passPercentage: Math.round((passedCount / results.length) * 100 * 100) / 100,
      },
    };
  }
}

