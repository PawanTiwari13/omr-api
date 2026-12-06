import { Injectable, Logger, InternalServerErrorException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { spawn } from 'child_process';
import * as path from 'path';
import * as fs from 'fs';

export interface OMRProcessResult {
  success: boolean;
  action: string;
  sheetMetadata: {
    examId?: string;
    setCode: string;
    sheetCode?: string;
    qrFound: boolean;
    totalQuestions: number;
  };
  alignment: {
    aligned: boolean;
    method: string;
    detectedSkewDegrees: number;
  };
  summary: {
    totalQuestions: number;
    evaluatedCount: number;
    ambiguousCount: number;
    unansweredCount: number;
  };
  responses: Array<{
    questionNumber: number;
    detectedAnswer: string;
    confidence: number;
    fillPercentages: Record<string, number>;
    status: 'CLEAR' | 'AMBIGUOUS';
    warning?: string | null;
  }>;
  annotatedImagePath: string;
  error?: string;
}

@Injectable()
export class OMRProcessingService {
  private readonly logger = new Logger(OMRProcessingService.name);
  private readonly pythonExecutable: string;
  private readonly engineMainScript: string;

  constructor(private readonly configService: ConfigService) {
    // Resolve python path (supports both Windows local venv and Linux Render/Docker environments)
    const configuredPython = this.configService.get<string>('PYTHON_PATH', 'venv/Scripts/python.exe');
    const possiblePaths = [
      configuredPython.startsWith('/') ? configuredPython : path.resolve(process.cwd(), configuredPython),
      path.resolve(process.cwd(), '.venv/bin/python'),
      path.resolve(process.cwd(), 'venv/bin/python'),
      path.resolve(process.cwd(), 'backend', configuredPython),
      path.resolve(process.cwd(), 'backend/venv/Scripts/python.exe'),
      path.resolve(process.cwd(), 'venv/Scripts/python.exe'),
      '/usr/bin/python3',
    ];

    let foundPython = process.platform === 'win32' ? 'python' : 'python3';
    for (const p of possiblePaths) {
      if (fs.existsSync(p)) {
        foundPython = p;
        break;
      }
    }
    this.pythonExecutable = foundPython;

    const possibleScripts = [
      path.resolve(process.cwd(), 'omr-engine/main.py'),
      path.resolve(process.cwd(), 'backend/omr-engine/main.py'),
      path.resolve(__dirname, '../../../omr-engine/main.py'),
    ];

    let foundScript = possibleScripts[0];
    for (const s of possibleScripts) {
      if (fs.existsSync(s)) {
        foundScript = s;
        break;
      }
    }
    this.engineMainScript = foundScript;
    this.logger.log(`Initialized OMR Engine using Python: ${this.pythonExecutable}, Script: ${this.engineMainScript}`);
  }

  /**
   * Generates a printable OMR PDF sheet and layout coordinates JSON
   */
  async generateTemplate(params: {
    examId: string;
    examTitle: string;
    instituteName?: string;
    setCode?: string;
    sheetCode?: string;
    totalQuestions?: number;
    studentRoll?: string;
    outputDir?: string;
  }): Promise<{
    pdfPath: string;
    previewImagePath: string;
    layoutJsonPath: string;
    sheetCode: string;
    setCode: string;
  }> {
    const args = [
      this.engineMainScript,
      'generate',
      '--exam-id',
      params.examId,
      '--exam-title',
      params.examTitle,
      '--institute-name',
      params.instituteName || 'NATIONAL ASSESSMENT COUNCIL',
      '--set-code',
      params.setCode || 'A',
      '--sheet-code',
      params.sheetCode || `OMR-${params.setCode || 'A'}-001`,
      '--total-questions',
      String(params.totalQuestions || 50),
    ];

    if (params.studentRoll) {
      args.push('--student-roll', params.studentRoll);
    }
    if (params.outputDir) {
      args.push('--output-dir', params.outputDir);
    }

    const output = await this.executePython(args, 30000);
    return output as any;
  }

  /**
   * Processes an uploaded OMR sheet document (PDF/Image)
   */
  async processOMRSheet(filePath: string, layoutFile?: string): Promise<OMRProcessResult> {
    const args = [this.engineMainScript, 'process', '--input', path.resolve(filePath)];

    if (layoutFile && fs.existsSync(layoutFile)) {
      args.push('--layout-file', path.resolve(layoutFile));
    }

    const output = await this.executePython(args, 60000);
    return output as OMRProcessResult;
  }

  /**
   * Simulates a filled student sheet for automated testing
   */
  async simulateSheet(templateImage: string, layoutFile: string, pattern: string = 'clean', rotate: number = 0) {
    const args = [
      this.engineMainScript,
      'simulate',
      '--template-image',
      path.resolve(templateImage),
      '--layout-file',
      path.resolve(layoutFile),
      '--pattern',
      pattern,
      '--rotate',
      String(rotate),
    ];

    return this.executePython(args, 30000);
  }

  /**
   * Internal child_process execution helper with safety timeouts and JSON parser
   */
  private executePython(args: string[], timeoutMs: number = 40000): Promise<any> {
    return new Promise((resolve, reject) => {
      this.logger.debug(`Spawning Python process: ${this.pythonExecutable} ${args.join(' ')}`);
      const child = spawn(this.pythonExecutable, args, {
        cwd: path.dirname(this.engineMainScript),
        windowsHide: true,
      });

      let stdoutData = '';
      let stderrData = '';
      let timer: NodeJS.Timeout | null = setTimeout(() => {
        child.kill('SIGKILL');
        reject(new InternalServerErrorException(`OMR Python process timed out after ${timeoutMs}ms`));
      }, timeoutMs);

      child.stdout.on('data', (chunk) => {
        stdoutData += chunk.toString();
      });

      child.stderr.on('data', (chunk) => {
        stderrData += chunk.toString();
      });

      child.on('close', (code) => {
        if (timer) clearTimeout(timer);

        if (code !== 0) {
          this.logger.error(`Python process exited with code ${code}. Stderr: ${stderrData}`);
          return reject(
            new InternalServerErrorException(
              `Python OMR Engine failed (code ${code}): ${stderrData || stdoutData || 'Unknown error'}`,
            ),
          );
        }

        try {
          // Extract the JSON object from stdout (ignoring any library deprecation warnings printed before it)
          const jsonMatch = stdoutData.match(/\{[\s\S]*\}/);
          if (!jsonMatch) {
            throw new Error(`No JSON output found in stdout: ${stdoutData}`);
          }
          const parsed = JSON.parse(jsonMatch[0]);
          if (parsed.success === false) {
            return reject(new InternalServerErrorException(parsed.error || 'OMR processing failed in Python'));
          }
          resolve(parsed);
        } catch (parseErr) {
          this.logger.error(`Failed to parse Python JSON output: ${parseErr.message}`);
          reject(new InternalServerErrorException(`Invalid output from OMR engine: ${stdoutData}`));
        }
      });

      child.on('error', (err) => {
        if (timer) clearTimeout(timer);
        this.logger.error(`Failed to spawn Python process: ${err.message}`);
        reject(new InternalServerErrorException(`Cannot execute Python OMR Engine: ${err.message}`));
      });
    });
  }
}

