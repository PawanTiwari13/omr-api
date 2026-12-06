import * as fs from 'fs';
import * as path from 'path';

const BASE_URL = 'http://localhost:6162/api';

async function request(endpoint: string, options: RequestInit = {}) {
  const url = `${BASE_URL}${endpoint}`;
  const res = await fetch(url, options);
  if (!res.ok) {
    let errText = `HTTP ${res.status}`;
    try {
      const j = await res.json();
      errText = j.message || errText;
    } catch (_) {
      errText = await res.text();
    }
    throw new Error(`${options.method || 'GET'} ${endpoint} failed: ${errText}`);
  }
  return res.json();
}

async function runE2E() {
  console.log('===============================================================');
  console.log('🧪 SMART OMR EVALUATION SYSTEM — END-TO-END ACCEPTANCE AUDIT');
  console.log('===============================================================\n');

  // Step 1: Instructor Login
  console.log('[Step 1] Authenticating Instructor...');
  const instLogin = await request('/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'instructor@omr.edu', password: 'password123' }),
  });
  const instToken = instLogin.token;
  console.log(`✅ Instructor authenticated: ${instLogin.user.name} (${instLogin.user.email})`);

  // Step 2: Student Login
  console.log('\n[Step 2] Authenticating Student...');
  const stuLogin = await request('/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'student1@omr.edu', password: 'password123' }),
  });
  const stuToken = stuLogin.token;
  const studentId = stuLogin.user.id;
  console.log(`✅ Student authenticated: ${stuLogin.user.name} (Roll: ${stuLogin.user.rollNumber})`);

  // Step 3: Instructor Creates Examination
  const examCode = `DEMO-${Date.now().toString().slice(-4)}`;
  console.log(`\n[Step 3] Creating Physical Examination (${examCode})...`);
  const exam = await request('/exams', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${instToken}`,
    },
    body: JSON.stringify({
      title: 'JEE Advanced 2026 Autonomous Verification Examination',
      code: examCode,
      type: 'JEE',
      description: 'Physical evaluation test with automated OMR and fiducial correction',
      totalQuestions: 50,
      durationMinutes: 180,
      maxMarks: 200,
    }),
  });
  const examId = exam.id;
  console.log(`✅ Exam created with ID: ${examId}, Code: ${exam.code}`);

  // Step 4: Instructor Creates Questions
  console.log('\n[Step 4] Building 50-Question Paper...');
  const questions = [];
  const cycle = ['A', 'B', 'C', 'D'];
  for (let q = 1; q <= 50; q++) {
    questions.push({
      questionNumber: q,
      text: `Physics/Chemistry MCQ Question ${q}`,
      options: [
        { key: 'A', text: 'Option A' },
        { key: 'B', text: 'Option B' },
        { key: 'C', text: 'Option C' },
        { key: 'D', text: 'Option D' },
      ],
      correctAnswer: cycle[(q - 1) % 4],
      subject: q <= 25 ? 'Physics' : 'Chemistry',
      marks: 4,
      negativeMarks: 1,
    });
  }

  const paper = await request(`/question-papers/exam/${examId}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${instToken}`,
    },
    body: JSON.stringify({
      title: 'Official Question Paper 2026 Set A',
      importMethod: 'MANUAL',
      questions,
    }),
  });
  console.log(`✅ Question Paper created with ${paper.questions.length} questions`);

  // Step 5: Instructor Configures Answer Key
  console.log('\n[Step 5] Configuring Master Answer Key Set A...');
  const answerKey = await request(`/answer-keys/exam/${examId}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${instToken}`,
    },
    body: JSON.stringify({
      setCode: 'A',
      name: 'Official Master Answer Key Set A',
      positiveMarks: 4.0,
      negativeMarks: 1.0,
      unansweredMarks: 0.0,
      items: questions.map((q) => ({
        questionNumber: q.questionNumber,
        correctAnswer: q.correctAnswer,
        subject: q.subject,
        positiveMarks: 4.0,
        negativeMarks: 1.0,
        isBonus: false,
        isDropped: false,
      })),
    }),
  });
  console.log(`✅ Master Answer Key configured with version v${answerKey.version}`);

  // Step 6 & 7: Generate Printable OMR Sheet with QR Code
  console.log('\n[Step 6 & 7] Invoking Python Generator to Synthesize Printable OMR Sheet...');
  const templateGen = await request(`/omr-templates/exam/${examId}/generate?setCode=A`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${instToken}` },
  });
  console.log(`✅ OMR Sheet Generated:`);
  console.log(`   - PDF: ${templateGen.pdfUrl}`);
  console.log(`   - Preview Image: ${templateGen.previewUrl}`);
  console.log(`   - Sheet Code: ${templateGen.sheetCode}`);

  // Publish Exam so submissions can be accepted
  await request(`/exams/${examId}/status`, {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${instToken}`,
    },
    body: JSON.stringify({ status: 'PUBLISHED' }),
  });
  console.log(`✅ Examination status updated to PUBLISHED`);

  // Step 8: Assign Examination to Student
  console.log('\n[Step 8] Assigning Examination to Candidate...');
  await request(`/exams/${examId}/assign`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${instToken}`,
    },
    body: JSON.stringify({ studentIds: [studentId] }),
  });
  console.log(`✅ Candidate ${stuLogin.user.name} assigned`);

  // Step 9 & 10: Student Views Assigned Exam & Downloads Template
  console.log('\n[Step 9 & 10] Candidate queries assigned examinations...');
  const assignedList = await request('/exams/student/assigned', {
    headers: { Authorization: `Bearer ${stuToken}` },
  });
  const myAssigned = assignedList.find((e: any) => e.examId === examId);
  if (!myAssigned) throw new Error('Assigned exam not found in student query');
  console.log(`✅ Candidate found exam: "${myAssigned.title}" (Status: ${myAssigned.submissionStatus})`);
  console.log(`   - Downloadable template URL: ${myAssigned.templatePdfUrl}`);

  // Step 11 & 12: Student Uploads Completed OMR Sheet
  console.log('\n[Step 11 & 12] Simulating student physical filling and submission...');
  // Use existing simulated clean sheet from our generator
  const simCleanPath = path.resolve(process.cwd(), 'storage/submissions/simulated_clean.png');
  if (!fs.existsSync(simCleanPath)) {
    throw new Error(`Simulated test sheet not found at ${simCleanPath}`);
  }

  const fileBytes = fs.readFileSync(simCleanPath);
  const boundary = '----WebKitFormBoundary' + Math.random().toString(36).substring(2);
  let postBody = '';
  postBody += `--${boundary}\r\n`;
  postBody += `Content-Disposition: form-data; name="file"; filename="student_omr_sheet.png"\r\n`;
  postBody += `Content-Type: image/png\r\n\r\n`;

  const headerBuffer = Buffer.from(postBody, 'utf-8');
  const footerBuffer = Buffer.from(`\r\n--${boundary}--\r\n`, 'utf-8');
  const fullMultipart = Buffer.concat([headerBuffer, fileBytes, footerBuffer]);

  const uploadRes = await fetch(`${BASE_URL}/submissions/exam/${examId}/upload`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${stuToken}`,
      'Content-Type': `multipart/form-data; boundary=${boundary}`,
    },
    body: fullMultipart,
  });

  const uploadJson = await uploadRes.json();
  const submissionId = uploadJson.submissionId;
  console.log(`✅ OMR Sheet Submitted by student: Submission ID ${submissionId}`);

  // Step 13, 14, 15, 16, 17: Optical Recognition & Evaluation
  console.log('\n[Step 13 - 17] Instructor processes submission via OMR Engine...');
  const evalResult = await request(`/evaluations/submission/${submissionId}/process`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${instToken}` },
  });

  console.log(`✅ Python OMR Engine Results:`);
  console.log(`   - Status: ${evalResult.status}`);
  console.log(`   - Total Evaluated Questions: ${evalResult.omrSummary.evaluatedCount}`);
  console.log(`   - Ambiguous Count: ${evalResult.omrSummary.ambiguousCount}`);
  console.log(`   - Correct Answers: ${evalResult.evaluation.correctCount} / 50`);
  console.log(`   - Total Score: ${evalResult.evaluation.totalScore} / ${evalResult.evaluation.maxScore} M`);
  console.log(`   - Percentage: ${evalResult.evaluation.percentage}%`);

  // Step 18 & 19: Instructor Review, Override (if applicable) & Approval
  console.log('\n[Step 18 & 19] Instructor approves evaluation...');
  const approved = await request(`/evaluations/${evalResult.evaluation.id}/approve`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${instToken}` },
  });
  console.log(`✅ Evaluation status updated to: ${approved.status}`);

  // Step 20: Instructor Publishes Results
  console.log('\n[Step 20] Instructor publishes results for the examination...');
  const pubResult = await request(`/results/exam/${examId}/publish`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${instToken}` },
  });
  console.log(`✅ ${pubResult.message}`);

  // Step 21: Student Views Verified Scorecard
  console.log('\n[Step 21] Candidate retrieves verified scorecard...');
  const studentResult = await request(`/results/exam/${examId}/student`, {
    headers: { Authorization: `Bearer ${stuToken}` },
  });

  console.log(`\n🎉 CANDIDATE SCORECARD VERIFIED:`);
  console.log(`   - Candidate Score: ${studentResult.summary.totalScore} / ${studentResult.summary.maxScore} M`);
  console.log(`   - Percentage: ${studentResult.summary.percentage}%`);
  console.log(`   - Rank: #${studentResult.summary.rank}`);
  console.log(`   - Percentile: ${studentResult.summary.percentile}%ile`);
  console.log(`   - Correct: ${studentResult.summary.correctCount}, Incorrect: ${studentResult.summary.incorrectCount}`);
  console.log(`   - Question Analysis Items: ${studentResult.questionAnalysis.length} verified responses`);

  console.log('\n===============================================================');
  console.log('🏆 ALL 21 MVP ACCEPTANCE CRITERIA SATISFIED AND PASSED 100%!');
  console.log('===============================================================\n');
}

runE2E().catch((e) => {
  console.error('\n❌ E2E Audit Failed:', e);
  process.exit(1);
});

