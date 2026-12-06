import { Injectable, NotFoundException, BadRequestException } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';
import { SaveAnswerKeyDto } from './dto/update-answer-key.dto';

@Injectable()
export class AnswerKeysService {
  constructor(private readonly prisma: PrismaService) {}

  async getAnswerKeysForExam(slugOrExamId: string) {
    const examId = await this.prisma.resolveExamId(slugOrExamId);
    const keys = await this.prisma.answerKey.findMany({
      where: { examId },
      include: {
        items: {
          orderBy: { questionNumber: 'asc' },
        },
        versions: {
          orderBy: { versionNumber: 'desc' },
          take: 5,
        },
      },
      orderBy: { setCode: 'asc' },
    });

    return keys;
  }

  async getAnswerKeyBySet(slugOrExamId: string, setCode: string) {
    const examId = await this.prisma.resolveExamId(slugOrExamId);
    const key = await this.prisma.answerKey.findUnique({
      where: {
        examId_setCode: {
          examId,
          setCode: setCode.toUpperCase(),
        },
      },
      include: {
        items: {
          orderBy: { questionNumber: 'asc' },
        },
        versions: {
          orderBy: { versionNumber: 'desc' },
        },
      },
    });

    if (!key) {
      throw new NotFoundException(`Answer key for Set ${setCode} not found`);
    }

    return key;
  }

  async saveAnswerKey(slugOrExamId: string, dto: SaveAnswerKeyDto, instructorId: string, instructorName: string) {
    const examId = await this.prisma.resolveExamId(slugOrExamId);
    const exam = await this.prisma.exam.findUnique({ where: { id: examId } });
    if (!exam) {
      throw new NotFoundException('Examination not found');
    }

    const setCode = dto.setCode.trim().toUpperCase();

    // Find or create answer key
    let answerKey = await this.prisma.answerKey.findUnique({
      where: {
        examId_setCode: { examId, setCode },
      },
    });

    const newVersionNum = answerKey ? answerKey.version + 1 : 1;

    if (!answerKey) {
      answerKey = await this.prisma.answerKey.create({
        data: {
          examId,
          setCode,
          name: dto.name || `Answer Key - Set ${setCode}`,
          positiveMarks: dto.positiveMarks !== undefined ? dto.positiveMarks : 4.0,
          negativeMarks: dto.negativeMarks !== undefined ? dto.negativeMarks : 1.0,
          unansweredMarks: dto.unansweredMarks !== undefined ? dto.unansweredMarks : 0.0,
          isActive: true,
          version: newVersionNum,
        },
      });
    } else {
      answerKey = await this.prisma.answerKey.update({
        where: { id: answerKey.id },
        data: {
          name: dto.name || answerKey.name,
          positiveMarks: dto.positiveMarks !== undefined ? dto.positiveMarks : answerKey.positiveMarks,
          negativeMarks: dto.negativeMarks !== undefined ? dto.negativeMarks : answerKey.negativeMarks,
          unansweredMarks: dto.unansweredMarks !== undefined ? dto.unansweredMarks : answerKey.unansweredMarks,
          version: newVersionNum,
        },
      });
    }

    // Delete existing items and insert fresh
    await this.prisma.answerKeyItem.deleteMany({
      where: { answerKeyId: answerKey.id },
    });

    const itemsToCreate = dto.items.map((item) => ({
      answerKeyId: answerKey.id,
      questionNumber: item.questionNumber,
      correctAnswer: item.correctAnswer.trim().toUpperCase(),
      subject: item.subject || 'General',
      positiveMarks: item.positiveMarks !== undefined ? item.positiveMarks : answerKey.positiveMarks,
      negativeMarks: item.negativeMarks !== undefined ? item.negativeMarks : answerKey.negativeMarks,
      isBonus: !!item.isBonus,
      isDropped: !!item.isDropped,
    }));

    await this.prisma.answerKeyItem.createMany({
      data: itemsToCreate,
    });

    // Create version record
    await this.prisma.answerKeyVersion.create({
      data: {
        answerKeyId: answerKey.id,
        versionNumber: newVersionNum,
        changedBy: instructorName,
        changeSummary: dto.changeSummary || `Updated Answer Key Set ${setCode} (Version ${newVersionNum})`,
        snapshot: JSON.stringify(itemsToCreate),
      },
    });

    // Audit log
    await this.prisma.auditLog.create({
      data: {
        userId: instructorId,
        action: 'ANSWER_KEY_SAVED',
        entity: 'AnswerKey',
        entityId: answerKey.id,
        details: JSON.stringify({ setCode, version: newVersionNum, itemCount: itemsToCreate.length }),
      },
    });

    return this.getAnswerKeyBySet(examId, setCode);
  }
}

