import { Injectable, NotFoundException, ConflictException } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';
import { CreateExamDto, UpdateExamStatusDto } from './dto/create-exam.dto';
import { slugify, generateUniqueSlug } from '../../common/utils/slug.util';
import { toWebStoragePath } from '../../common/utils/storage-path.util';

@Injectable()
export class ExamsService {
  constructor(private readonly prisma: PrismaService) {}

  async createExam(instructorId: string, dto: CreateExamDto) {
    const existing = await this.prisma.exam.findUnique({
      where: { code: dto.code.trim().toUpperCase() },
    });
    if (existing) {
      throw new ConflictException(`An examination with code "${dto.code}" already exists`);
    }

    const totalQ = dto.totalQuestions || 50;
    const maxM = dto.maxMarks || totalQ * 4;

    const baseSlug = dto.slug ? slugify(dto.slug) : slugify(dto.title);
    const uniqueSlug = await generateUniqueSlug(baseSlug || dto.code.toLowerCase(), async (candidate) => {
      const count = await this.prisma.exam.count({ where: { slug: candidate } });
      return count === 0;
    });

    const exam = await this.prisma.exam.create({
      data: {
        title: dto.title.trim(),
        code: dto.code.trim().toUpperCase(),
        slug: uniqueSlug,
        type: dto.type || 'CUSTOM',
        description: dto.description || '',
        durationMinutes: dto.durationMinutes || 180,
        totalQuestions: totalQ,
        maxMarks: maxM,
        passingMarks: dto.passingMarks || maxM * 0.4,
        status: 'DRAFT',
        startDate: dto.startDate ? new Date(dto.startDate) : null,
        submissionDeadline: dto.submissionDeadline ? new Date(dto.submissionDeadline) : null,
        creatorId: instructorId,
      },
    });

    // Create Audit Log
    await this.prisma.auditLog.create({
      data: {
        userId: instructorId,
        action: 'EXAM_CREATED',
        entity: 'Exam',
        entityId: exam.id,
        details: JSON.stringify({ code: exam.code, title: exam.title, slug: exam.slug }),
      },
    });

    return exam;
  }

  async getAllExamsForInstructor() {
    const exams = await this.prisma.exam.findMany({
      orderBy: { createdAt: 'desc' },
      include: {
        _count: {
          select: {
            assignments: true,
            submissions: true,
            evaluations: true,
            questionPapers: true,
            answerKeys: true,
            omrTemplates: true,
            results: true,
          },
        },
        answerKeys: {
          select: { id: true, setCode: true, name: true, isActive: true },
        },
        omrTemplates: {
          select: { id: true, name: true, pdfPath: true, previewImagePath: true },
        },
      },
    });

    return exams.map((exam) => ({
      ...exam,
      omrTemplates: exam.omrTemplates.map((t) => ({
        ...t,
        pdfPath: toWebStoragePath(t.pdfPath, 'storage/templates') || t.pdfPath,
        previewImagePath:
          toWebStoragePath(t.previewImagePath, 'storage/templates') || t.previewImagePath,
      })),
      assignedStudentsCount: exam._count.assignments,
      submissionsCount: exam._count.submissions,
      evaluationsCount: exam._count.evaluations,
      questionPapersCount: exam._count.questionPapers,
      answerKeysCount: exam._count.answerKeys,
      templatesCount: exam._count.omrTemplates,
      resultsCount: exam._count.results,
    }));
  }

  async getExamDetails(slugOrId: string) {
    const examId = await this.prisma.resolveExamId(slugOrId);
    const exam = await this.prisma.exam.findUnique({
      where: { id: examId },
      include: {
        assignments: {
          include: {
            student: {
              select: { id: true, name: true, email: true, rollNumber: true },
            },
          },
        },
        questionPapers: {
          include: {
            _count: { select: { questions: true } },
          },
        },
        answerKeys: {
          include: {
            _count: { select: { items: true } },
          },
        },
        omrTemplates: true,
        submissions: {
          include: {
            student: { select: { name: true, rollNumber: true } },
          },
        },
        _count: {
          select: {
            assignments: true,
            submissions: true,
            evaluations: true,
          },
        },
      },
    });

    if (!exam) {
      throw new NotFoundException('Examination not found');
    }

    return exam;
  }

  async getExamBySlug(slug: string) {
    return this.getExamDetails(slug);
  }

  async updateExamStatus(slugOrId: string, instructorId: string, dto: UpdateExamStatusDto) {
    const examId = await this.prisma.resolveExamId(slugOrId);
    const exam = await this.prisma.exam.findUnique({ where: { id: examId } });
    if (!exam) {
      throw new NotFoundException('Examination not found');
    }

    const updated = await this.prisma.exam.update({
      where: { id: examId },
      data: { status: dto.status },
    });

    await this.prisma.auditLog.create({
      data: {
        userId: instructorId,
        action: 'EXAM_STATUS_UPDATED',
        entity: 'Exam',
        entityId: exam.id,
        details: JSON.stringify({ oldStatus: exam.status, newStatus: dto.status }),
      },
    });

    return updated;
  }

  async assignStudents(slugOrId: string, studentIds: string[]) {
    const examId = await this.prisma.resolveExamId(slugOrId);
    const exam = await this.prisma.exam.findUnique({ where: { id: examId } });
    if (!exam) {
      throw new NotFoundException('Examination not found');
    }

    let assignedCount = 0;
    for (const sId of studentIds) {
      const existing = await this.prisma.examAssignment.findUnique({
        where: { examId_studentId: { examId, studentId: sId } },
      });
      if (!existing) {
        await this.prisma.examAssignment.create({
          data: {
            examId,
            studentId: sId,
            status: 'PENDING',
          },
        });
        assignedCount++;
      }
    }

    return { message: `Successfully assigned ${assignedCount} students`, assignedCount };
  }

  async getAssignedExamsForStudent(studentId: string) {
    const assignments = await this.prisma.examAssignment.findMany({
      where: { studentId },
      include: {
        exam: {
          include: {
            omrTemplates: {
              select: { id: true, pdfPath: true, previewImagePath: true },
            },
            results: {
              where: { studentId, isPublished: true },
              select: { id: true, isPublished: true, totalScore: true, maxScore: true },
            },
          },
        },
      },
      orderBy: { assignedAt: 'desc' },
    });

    // Also check if student has submitted
    const submissions = await this.prisma.submission.findMany({
      where: { studentId },
      select: { examId: true, status: true, submittedAt: true, id: true },
    });
    const subMap = new Map(submissions.map((s) => [s.examId, s]));

    return assignments.map((a) => {
      const sub = subMap.get(a.examId);
      const res = a.exam.results && a.exam.results.length > 0 ? a.exam.results[0] : null;
      return {
        assignmentId: a.id,
        examId: a.exam.id,
        title: a.exam.title,
        code: a.exam.code,
        slug: a.exam.slug,
        type: a.exam.type,
        totalQuestions: a.exam.totalQuestions,
        maxMarks: a.exam.maxMarks,
        durationMinutes: a.exam.durationMinutes,
        status: a.exam.status,
        submissionDeadline: a.exam.submissionDeadline,
        assignedAt: a.assignedAt,
        submissionStatus: sub ? sub.status : 'NOT_SUBMITTED',
        submissionId: sub ? sub.id : null,
        submittedAt: sub ? sub.submittedAt : null,
        hasPublishedResult: !!res,
        resultId: res ? res.id : null,
        templatePdfUrl: toWebStoragePath(a.exam.omrTemplates[0]?.pdfPath, 'storage/templates'),
      };
    });
  }
}

