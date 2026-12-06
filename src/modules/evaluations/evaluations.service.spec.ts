import { Test, TestingModule } from '@nestjs/testing';
import { EvaluationsService } from './evaluations.service';
import { PrismaService } from '../../database/prisma.service';
import { OMRProcessingService } from '../omr-processing/omr-processing.service';

describe('EvaluationsService - Marks Calculation', () => {
  let service: EvaluationsService;
  let prisma: PrismaService;

  const mockPrismaService = {
    submission: {
      findUnique: jest.fn(),
      update: jest.fn(),
    },
    answerKey: {
      findUnique: jest.fn(),
    },
    evaluation: {
      findFirst: jest.fn(),
      create: jest.fn((args) => Promise.resolve({ id: 'eval-1', ...args.data })),
    },
    extractedResponse: {
      createMany: jest.fn(),
      deleteMany: jest.fn(),
    },
    processingJob: {
      create: jest.fn(() => ({ id: 'job-1' })),
      update: jest.fn(),
    },
  };

  const mockOMRProcessingService = {
    processOMRSheet: jest.fn(),
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        EvaluationsService,
        { provide: PrismaService, useValue: mockPrismaService },
        { provide: OMRProcessingService, useValue: mockOMRProcessingService },
      ],
    }).compile();

    service = module.get<EvaluationsService>(EvaluationsService);
    prisma = module.get<PrismaService>(PrismaService);
  });

  it('should calculate JEE marks accurately: +4 correct, -1 incorrect, 0 unanswered', async () => {
    mockPrismaService.submission.findUnique.mockResolvedValue({
      id: 'sub-1',
      examId: 'exam-1',
      responses: [
        { questionNumber: 1, finalAnswer: 'A', detectedAnswer: 'A' }, // Correct
        { questionNumber: 2, finalAnswer: 'B', detectedAnswer: 'B' }, // Incorrect
        { questionNumber: 3, finalAnswer: 'EMPTY', detectedAnswer: 'EMPTY' }, // Unanswered
        { questionNumber: 4, finalAnswer: 'MULTI', detectedAnswer: 'MULTI' }, // Multiple -> Incorrect
        { questionNumber: 5, finalAnswer: 'C', detectedAnswer: 'C' }, // Bonus
      ],
    });

    mockPrismaService.answerKey.findUnique.mockResolvedValue({
      id: 'key-1',
      positiveMarks: 4.0,
      negativeMarks: 1.0,
      unansweredMarks: 0.0,
      items: [
        { questionNumber: 1, correctAnswer: 'A', subject: 'Physics', positiveMarks: 4.0, negativeMarks: 1.0 },
        { questionNumber: 2, correctAnswer: 'C', subject: 'Physics', positiveMarks: 4.0, negativeMarks: 1.0 },
        { questionNumber: 3, correctAnswer: 'D', subject: 'Physics', positiveMarks: 4.0, negativeMarks: 1.0 },
        { questionNumber: 4, correctAnswer: 'B', subject: 'Chemistry', positiveMarks: 4.0, negativeMarks: 1.0 },
        { questionNumber: 5, correctAnswer: 'A', subject: 'Chemistry', positiveMarks: 4.0, negativeMarks: 1.0, isBonus: true },
      ],
    });

    mockPrismaService.evaluation.findFirst.mockResolvedValue(null);

    const result = await service.calculateMarks('sub-1', 'key-1');

    // Expected:
    // Q1: +4
    // Q2: -1
    // Q3: 0
    // Q4: -1 (multi)
    // Q5: +4 (bonus full marks)
    // Total = 4 - 1 + 0 - 1 + 4 = 6
    // MaxScore = 5 * 4 = 20
    expect(result.totalScore).toBe(6);
    expect(result.maxScore).toBe(20);
    expect(result.percentage).toBe(30);
    expect(result.correctCount).toBe(2);
    expect(result.incorrectCount).toBe(2);
    expect(result.unansweredCount).toBe(1);
    expect(result.multipleCount).toBe(1);

    const subjectScores = JSON.parse(result.subjectScores);
    expect(subjectScores['Physics'].correct).toBe(1);
    expect(subjectScores['Chemistry'].correct).toBe(1);
  });
});

