const fs = require('fs');
const path = require('path');
const { PrismaClient } = require('@prisma/client');
const prisma = new PrismaClient();

function parseDbInfo() {
  try {
    const envText = fs.readFileSync(path.resolve(__dirname, '..', '.env'), 'utf8');
    const m = envText.match(/DATABASE_URL="([^"]+)"/);
    if (!m) return { host: 'unknown', db: 'unknown', schema: 'public' };
    const u = new URL(m[1]);
    return {
      host: u.hostname,
      db: u.pathname.replace(/^\//, ''),
      schema: u.searchParams.get('schema') || 'public',
    };
  } catch {
    return { host: 'unknown', db: 'unknown', schema: 'public' };
  }
}

async function inspect() {
  const info = parseDbInfo();
  try {
    const users = await prisma.user.findMany({
      select: { id: true, email: true, name: true, role: true, rollNumber: true },
    });
    const exams = await prisma.exam.findMany({
      select: { id: true, code: true, slug: true, title: true, status: true, totalQuestions: true, maxMarks: true },
    });
    const questionsCount = await prisma.question.count();
    const answerKeysCount = await prisma.answerKey.count();
    const answerKeyItemsCount = await prisma.answerKeyItem.count();
    const assignmentsCount = await prisma.examAssignment.count();
    const templatesCount = await prisma.oMRTemplate.count();

    console.log('\n======================================================');
    console.log('✅ POSTGRESQL DATABASE LIVE AUDIT');
    console.log('======================================================');
    console.log('Database Host:  ', info.host);
    console.log('Database Name:  ', info.db);
    console.log('Active Schema:  ', info.schema, '\n');

    console.log('1. USERS TABLE (' + users.length + ' records):');
    console.table(users);

    console.log('\n2. EXAMINATIONS TABLE (' + exams.length + ' records):');
    console.table(exams);

    console.log('\n3. ACADEMIC & OMR DATA:');
    console.log('• Total Questions Seeded:     ', questionsCount);
    console.log('• Master Answer Keys:         ', answerKeysCount);
    console.log('• Answer Key Items (50 Qs):   ', answerKeyItemsCount);
    console.log('• Student Exam Assignments:   ', assignmentsCount);
    console.log('• Generated OMR Templates:    ', templatesCount);
    console.log('======================================================\n');
  } catch (err) {
    console.error('Failed to query database:', err);
    process.exitCode = 1;
  } finally {
    await prisma.$disconnect();
  }
}

inspect();
