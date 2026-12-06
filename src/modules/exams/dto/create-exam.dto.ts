import { IsNotEmpty, IsString, IsOptional, IsInt, IsNumber, Min } from 'class-validator';

export class CreateExamDto {
  @IsNotEmpty()
  @IsString()
  title: string;

  @IsNotEmpty()
  @IsString()
  code: string;

  @IsOptional()
  @IsString()
  slug?: string;

  @IsOptional()
  @IsString()
  type?: string; // JEE, NEET, CUSTOM

  @IsOptional()
  @IsString()
  description?: string;

  @IsOptional()
  @IsInt()
  @Min(10)
  durationMinutes?: number;

  @IsOptional()
  @IsInt()
  @Min(5)
  totalQuestions?: number;

  @IsOptional()
  @IsNumber()
  maxMarks?: number;

  @IsOptional()
  @IsNumber()
  passingMarks?: number;

  @IsOptional()
  startDate?: string;

  @IsOptional()
  submissionDeadline?: string;
}

export class UpdateExamStatusDto {
  @IsNotEmpty()
  @IsString()
  status: string; // DRAFT, PUBLISHED, CLOSED
}

