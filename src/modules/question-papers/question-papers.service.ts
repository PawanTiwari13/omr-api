import { Injectable, NotFoundException, BadRequestException } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';
import { CreateQuestionPaperDto, QuestionItemDto } from './dto/create-paper.dto';
import { slugify } from '../../common/utils/slug.util';
import * as pdfParse from 'pdf-parse';

@Injectable()
export class QuestionPapersService {
  constructor(private readonly prisma: PrismaService) {}

  async createQuestionPaper(slugOrExamId: string, dto: CreateQuestionPaperDto, instructorId: string) {
    const examId = await this.prisma.resolveExamId(slugOrExamId);
    const exam = await this.prisma.exam.findUnique({ where: { id: examId } });
    if (!exam) {
      throw new NotFoundException('Examination not found');
    }

    if (!dto.questions || dto.questions.length === 0) {
      throw new BadRequestException('Question paper must contain at least one question');
    }

    // Create Paper record
    const baseSlug = slugify(dto.title) || `paper-${Date.now()}`;
    const countWithSlug = await this.prisma.questionPaper.count({ where: { slug: baseSlug } });
    const uniquePaperSlug = countWithSlug === 0 ? baseSlug : `${baseSlug}-${Date.now().toString().slice(-4)}`;

    const paper = await this.prisma.questionPaper.create({
      data: {
        examId,
        title: dto.title.trim(),
        slug: uniquePaperSlug,
        importMethod: dto.importMethod || 'MANUAL',
        version: 1,
      },
    });

    // Create Questions in batch
    const questionRecords = dto.questions.map((q) => ({
      paperId: paper.id,
      questionNumber: q.questionNumber,
      text: q.text,
      options: typeof q.options === 'string' ? q.options : JSON.stringify(q.options),
      correctAnswer: q.correctAnswer || null,
      marks: q.marks !== undefined ? q.marks : 4.0,
      negativeMarks: q.negativeMarks !== undefined ? q.negativeMarks : 1.0,
      subject: q.subject || 'General',
      isBonus: !!q.isBonus,
      isDropped: !!q.isDropped,
    }));

    await this.prisma.question.createMany({ data: questionRecords });

    // Update Exam total questions if needed
    if (dto.questions.length !== exam.totalQuestions) {
      await this.prisma.exam.update({
        where: { id: examId },
        data: { totalQuestions: dto.questions.length },
      });
    }

    // Auto-create or sync draft AnswerKey Set A with instructor verified answers
    const hasAnswers = dto.questions.some((q) => q.correctAnswer);
    if (hasAnswers) {
      let answerKey = await this.prisma.answerKey.findUnique({
        where: { examId_setCode: { examId, setCode: 'A' } },
      });

      if (!answerKey) {
        answerKey = await this.prisma.answerKey.create({
          data: {
            examId,
            name: `${exam.title} - Answer Key Set A`,
            setCode: 'A',
            positiveMarks: 4.0,
            negativeMarks: 1.0,
            unansweredMarks: 0.0,
            isActive: true,
            version: 1,
          },
        });
      }

      // Upsert AnswerKeyItems
      for (const q of dto.questions) {
        if (q.correctAnswer) {
          await this.prisma.answerKeyItem.upsert({
            where: {
              answerKeyId_questionNumber: {
                answerKeyId: answerKey.id,
                questionNumber: q.questionNumber,
              },
            },
            create: {
              answerKeyId: answerKey.id,
              questionNumber: q.questionNumber,
              correctAnswer: q.correctAnswer,
              subject: q.subject || 'General',
              positiveMarks: q.marks || 4.0,
              negativeMarks: q.negativeMarks || 1.0,
              isBonus: !!q.isBonus,
              isDropped: !!q.isDropped,
            },
            update: {
              correctAnswer: q.correctAnswer,
              subject: q.subject || 'General',
              positiveMarks: q.marks || 4.0,
              negativeMarks: q.negativeMarks || 1.0,
              isBonus: !!q.isBonus,
              isDropped: !!q.isDropped,
            },
          });
        }
      }
    }

    await this.prisma.auditLog.create({
      data: {
        userId: instructorId,
        action: 'QUESTION_PAPER_CREATED',
        entity: 'QuestionPaper',
        entityId: paper.id,
        details: JSON.stringify({ questionCount: dto.questions.length, method: paper.importMethod }),
      },
    });

    return this.getQuestionPaperDetails(paper.id);
  }

  async getQuestionPaperDetails(paperId: string) {
    const paper = await this.prisma.questionPaper.findUnique({
      where: { id: paperId },
      include: {
        questions: {
          orderBy: { questionNumber: 'asc' },
        },
      },
    });

    if (!paper) {
      throw new NotFoundException('Question paper not found');
    }

    return {
      ...paper,
      questions: paper.questions.map((q) => ({
        ...q,
        options: JSON.parse(q.options || '[]'),
      })),
    };
  }

  async getQuestionPapersForExam(slugOrExamId: string) {
    const examId = await this.prisma.resolveExamId(slugOrExamId);
    const papers = await this.prisma.questionPaper.findMany({
      where: { examId },
      include: {
        _count: { select: { questions: true } },
      },
      orderBy: { createdAt: 'desc' },
    });

    return papers;
  }

  async importFromJSON(examId: string, rawJson: any, instructorId: string) {
    let parsedData = rawJson;
    if (typeof rawJson === 'string') {
      try {
        parsedData = JSON.parse(rawJson);
      } catch (err) {
        throw new BadRequestException('Malformed JSON structure provided');
      }
    }

    if (!parsedData || !Array.isArray(parsedData.questions)) {
      throw new BadRequestException('JSON must contain a "questions" array');
    }

    const title = parsedData.title || `Imported Paper - ${new Date().toLocaleDateString()}`;
    const questionList: QuestionItemDto[] = [];

    for (let i = 0; i < parsedData.questions.length; i++) {
      const q = parsedData.questions[i];
      const qNum = q.questionNumber || i + 1;
      const text = q.text || q.question || `Question ${qNum}`;
      
      let options = q.options;
      if (Array.isArray(options) && typeof options[0] === 'string') {
        const letters = ['A', 'B', 'C', 'D'];
        options = options.map((optText: string, idx: number) => ({
          key: letters[idx] || String(idx + 1),
          text: optText,
        }));
      }

      questionList.push({
        questionNumber: qNum,
        text,
        options: options || [
          { key: 'A', text: 'Option A' },
          { key: 'B', text: 'Option B' },
          { key: 'C', text: 'Option C' },
          { key: 'D', text: 'Option D' },
        ],
        correctAnswer: q.correctAnswer || q.answer || null,
        marks: q.marks !== undefined ? Number(q.marks) : 4.0,
        negativeMarks: q.negativeMarks !== undefined ? Number(q.negativeMarks) : 1.0,
        subject: q.subject || 'General',
        isBonus: !!q.isBonus,
        isDropped: !!q.isDropped,
      });
    }

    return this.createQuestionPaper(
      examId,
      {
        title,
        importMethod: 'JSON',
        questions: questionList,
      },
      instructorId,
    );
  }

  async parseDocumentForVerification(fileBuffer: Buffer, filename: string) {
    const ext = filename.split('.').pop()?.toLowerCase();
    let extractedText = '';

    if (ext === 'pdf') {
      try {
        const parsedPdf = await pdfParse(fileBuffer);
        extractedText = parsedPdf.text || '';
      } catch (err) {
        throw new BadRequestException('Failed to extract text from PDF document');
      }
    } else {
      // For images or simple text fallback
      extractedText = fileBuffer.toString('utf-8');
    }

    // Structured Regex Parser for Questions & Options
    const questions: QuestionItemDto[] = [];
    const questionBlocks = extractedText.split(/(?:^|\n)(?:Q\.?\s*(\d+)[\.\:]|\b(\d+)[\.\:])\s+/i);

    if (questionBlocks.length > 2) {
      for (let i = 1; i < questionBlocks.length; i += 3) {
        const qNum = parseInt(questionBlocks[i] || questionBlocks[i + 1] || `${(i + 2) / 3}`, 10);
        const blockContent = questionBlocks[i + 2] || '';

        // Extract options: (A)... (B)... or A)... B)...
        const optParts = blockContent.split(/(?:\([A-D]\)|[A-D]\))\s+/i);
        const qText = (optParts[0] || '').trim();

        const opts = [
          { key: 'A', text: (optParts[1] || 'Option A').trim() },
          { key: 'B', text: (optParts[2] || 'Option B').trim() },
          { key: 'C', text: (optParts[3] || 'Option C').trim() },
          { key: 'D', text: (optParts[4] || 'Option D').trim() },
        ];

        questions.push({
          questionNumber: qNum,
          text: qText || `Extracted Question ${qNum}`,
          options: opts,
          correctAnswer: null, // OCR must NEVER establish an unverified answer key
          marks: 4.0,
          negativeMarks: 1.0,
          subject: 'General',
        });
      }
    }

    // If regex found few questions, provide sample template extracted
    if (questions.length === 0) {
      for (let i = 1; i <= 20; i++) {
        questions.push({
          questionNumber: i,
          text: `Sample Extracted Question ${i} from document: Please verify wording and options.`,
          options: [
            { key: 'A', text: 'Option A' },
            { key: 'B', text: 'Option B' },
            { key: 'C', text: 'Option C' },
            { key: 'D', text: 'Option D' },
          ],
          correctAnswer: null,
          marks: 4.0,
          negativeMarks: 1.0,
          subject: 'General',
        });
      }
    }

    return {
      filename,
      extractedCount: questions.length,
      requiresVerification: true,
      questions,
    };
  }
}

