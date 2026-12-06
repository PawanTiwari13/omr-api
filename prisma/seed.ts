import { PrismaClient } from '@prisma/client';
import * as bcrypt from 'bcryptjs';

const prisma = new PrismaClient();

async function main() {
  console.log('--- Starting Safe Idempotent Smart OMR Database Seed (Add If Not Exists) ---');

  const salt = await bcrypt.genSalt(10);
  const passwordHash = await bcrypt.hash('password123', salt);

  // 1. Upsert Instructor (add if not exists)
  const instructor = await prisma.user.upsert({
    where: { email: 'instructor@omr.edu' },
    update: {},
    create: {
      email: 'instructor@omr.edu',
      passwordHash,
      name: 'Dr. Vikramaditya Sen (Head of Assessment)',
      role: 'INSTRUCTOR',
    },
  });
  console.log('Ensured Instructor:', instructor.email);

  // 2. Upsert Students (add if not exists)
  const student1 = await prisma.user.upsert({
    where: { email: 'student1@omr.edu' },
    update: {},
    create: {
      email: 'student1@omr.edu',
      passwordHash,
      name: 'Aarav Sharma',
      role: 'STUDENT',
      rollNumber: '2026001',
    },
  });

  const student2 = await prisma.user.upsert({
    where: { email: 'student2@omr.edu' },
    update: {},
    create: {
      email: 'student2@omr.edu',
      passwordHash,
      name: 'Diya Patel',
      role: 'STUDENT',
      rollNumber: '2026002',
    },
  });

  const student3 = await prisma.user.upsert({
    where: { email: 'student3@omr.edu' },
    update: {},
    create: {
      email: 'student3@omr.edu',
      passwordHash,
      name: 'Rohan Gupta',
      role: 'STUDENT',
      rollNumber: '2026003',
    },
  });
  console.log('Ensured Students: Aarav, Diya, Rohan');

  // 3. Upsert Exams (add if not exists)
  const jeeExam = await prisma.exam.upsert({
    where: { code: 'JEE-2026-01' },
    update: {},
    create: {
      title: 'JEE Main 2026 — Physics & Chemistry Full Mock #1',
      code: 'JEE-2026-01',
      slug: 'jee-main-2026-mock-1',
      type: 'JEE',
      description: 'Standard 50-MCQ physical examination. 25 questions Physics, 25 Chemistry. +4 correct, -1 incorrect.',
      durationMinutes: 180,
      totalQuestions: 50,
      maxMarks: 200,
      passingMarks: 80,
      status: 'PUBLISHED',
      startDate: new Date('2026-11-01'),
      submissionDeadline: new Date('2026-11-30'),
      creatorId: instructor.id,
    },
  });

  const neetExam = await prisma.exam.upsert({
    where: { code: 'NEET-2026-01' },
    update: {},
    create: {
      title: 'NEET 2026 — Comprehensive Biology Diagnostic',
      code: 'NEET-2026-01',
      slug: 'neet-2026-biology-diagnostic',
      type: 'NEET',
      description: 'Botany and Zoology 50-MCQ paper with standard NEET negative marking.',
      durationMinutes: 120,
      totalQuestions: 50,
      maxMarks: 200,
      passingMarks: 90,
      status: 'DRAFT',
      creatorId: instructor.id,
    },
  });
  console.log('Ensured Exams with Slugs:', jeeExam.slug, neetExam.slug);

  // 4. Assign students to JEE Exam (skip duplicates)
  await prisma.examAssignment.createMany({
    data: [
      { examId: jeeExam.id, studentId: student1.id, status: 'PENDING' },
      { examId: jeeExam.id, studentId: student2.id, status: 'PENDING' },
      { examId: jeeExam.id, studentId: student3.id, status: 'PENDING' },
    ],
    skipDuplicates: true,
  });

  // 5. Ensure Question Paper for JEE
  let questionPaper = await prisma.questionPaper.findUnique({
    where: { slug: 'jee-2026-mock-1-paper-a' },
  });
  if (!questionPaper) {
    questionPaper = await prisma.questionPaper.create({
      data: {
        examId: jeeExam.id,
        title: 'Official JEE Paper 2026 Set A',
        slug: 'jee-2026-mock-1-paper-a',
        importMethod: 'MANUAL',
        version: 1,
      },
    });
  }

  // Ensure 50 questions (skip duplicates)
  const optionsCycle = ['A', 'B', 'C', 'D'];
  const questionsData = [];
  const answerKeyItems = [];

  for (let q = 1; q <= 50; q++) {
    const isPhysics = q <= 25;
    const subject = isPhysics ? 'Physics' : 'Chemistry';
    const correctAns = optionsCycle[(q - 1) % 4];

    questionsData.push({
      paperId: questionPaper.id,
      questionNumber: q,
      text: `${subject} Question ${q}: A body moves in a circle under constant speed... What is the magnitude of centripetal acceleration?`,
      options: JSON.stringify([
        { key: 'A', text: 'v^2 / R' },
        { key: 'B', text: 'v / R^2' },
        { key: 'C', text: 'omega * R^2' },
        { key: 'D', text: 'Zero' },
      ]),
      correctAnswer: correctAns,
      marks: 4.0,
      negativeMarks: 1.0,
      subject,
    });

    answerKeyItems.push({
      questionNumber: q,
      correctAnswer: correctAns,
      subject,
      positiveMarks: 4.0,
      negativeMarks: 1.0,
      isBonus: false,
      isDropped: false,
    });
  }

  await prisma.question.createMany({
    data: questionsData,
    skipDuplicates: true,
  });
  console.log('Ensured 50 Questions for QuestionPaper');

  // 6. Ensure Answer Key Set A
  let answerKeyA = await prisma.answerKey.findUnique({
    where: { examId_setCode: { examId: jeeExam.id, setCode: 'A' } },
  });
  if (!answerKeyA) {
    answerKeyA = await prisma.answerKey.create({
      data: {
        examId: jeeExam.id,
        name: 'Official Master Answer Key - Set A',
        setCode: 'A',
        positiveMarks: 4.0,
        negativeMarks: 1.0,
        unansweredMarks: 0.0,
        isActive: true,
        version: 1,
        items: {
          create: answerKeyItems,
        },
      },
    });

    await prisma.answerKeyVersion.create({
      data: {
        answerKeyId: answerKeyA.id,
        versionNumber: 1,
        changedBy: instructor.name,
        changeSummary: 'Initial verified publication of Master Answer Key for Set A',
        snapshot: JSON.stringify(answerKeyItems),
      },
    });
    console.log('Created Answer Key Set A with 50 items and version record');
  } else {
    console.log('Answer Key Set A already exists — skipped');
  }

  // 7. Ensure OMR Template metadata
  const existingTemplate = await prisma.oMRTemplate.findFirst({
    where: { examId: jeeExam.id },
  });
  if (!existingTemplate) {
    await prisma.oMRTemplate.create({
      data: {
        examId: jeeExam.id,
        name: 'Standard 50-Q 2-Column Template A4',
        questionCount: 50,
        columns: 2,
        bubbleRadius: 14.0,
        rowSpacing: 18.0,
        cornerMarkers: JSON.stringify({
          TL: [94.5, 94.5],
          TR: [1559.5, 94.5],
          BL: [94.5, 2244.5],
          BR: [1559.5, 2244.5],
        }),
        layoutConfig: JSON.stringify({ canonicalWidth: 1654, canonicalHeight: 2339 }),
        pdfPath: 'backend/storage/templates/JEE-2026-01_A_OMR-2026-A-001.pdf',
        previewImagePath: 'backend/storage/templates/JEE-2026-01_A_OMR-2026-A-001.png',
      },
    });
    console.log('Created OMR Template metadata');
  } else {
    console.log('OMR Template metadata already exists — skipped');
  }

  // 8. Ensure initial Audit Log
  const existingAudit = await prisma.auditLog.findFirst({
    where: { entity: 'Exam', entityId: jeeExam.id, action: 'EXAM_CREATED' },
  });
  if (!existingAudit) {
    await prisma.auditLog.create({
      data: {
        userId: instructor.id,
        action: 'EXAM_CREATED',
        entity: 'Exam',
        entityId: jeeExam.id,
        details: JSON.stringify({ title: jeeExam.title, code: jeeExam.code }),
      },
    });
  }

  console.log('--- Safe Database Seed Complete! ---');
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
