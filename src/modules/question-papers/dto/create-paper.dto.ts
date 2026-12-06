import { IsNotEmpty, IsString, IsArray, IsOptional, IsNumber, IsBoolean } from 'class-validator';

export class QuestionItemDto {
  @IsNotEmpty()
  @IsNumber()
  questionNumber: number;

  @IsNotEmpty()
  @IsString()
  text: string;

  @IsNotEmpty()
  @IsArray()
  options: { key: string; text: string }[];

  @IsOptional()
  @IsString()
  correctAnswer?: string;

  @IsOptional()
  @IsNumber()
  marks?: number;

  @IsOptional()
  @IsNumber()
  negativeMarks?: number;

  @IsOptional()
  @IsString()
  subject?: string;

  @IsOptional()
  @IsBoolean()
  isBonus?: boolean;

  @IsOptional()
  @IsBoolean()
  isDropped?: boolean;
}

export class CreateQuestionPaperDto {
  @IsNotEmpty()
  @IsString()
  title: string;

  @IsOptional()
  @IsString()
  importMethod?: string; // MANUAL, PDF, IMAGE, JSON, SCANNER

  @IsNotEmpty()
  @IsArray()
  questions: QuestionItemDto[];
}

