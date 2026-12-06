import { IsNotEmpty, IsString, IsArray, IsOptional, IsNumber, IsBoolean } from 'class-validator';

export class AnswerKeyItemUpdateDto {
  @IsNotEmpty()
  @IsNumber()
  questionNumber: number;

  @IsNotEmpty()
  @IsString()
  correctAnswer: string;

  @IsOptional()
  @IsString()
  subject?: string;

  @IsOptional()
  @IsNumber()
  positiveMarks?: number;

  @IsOptional()
  @IsNumber()
  negativeMarks?: number;

  @IsOptional()
  @IsBoolean()
  isBonus?: boolean;

  @IsOptional()
  @IsBoolean()
  isDropped?: boolean;
}

export class SaveAnswerKeyDto {
  @IsNotEmpty()
  @IsString()
  setCode: string; // "A", "B", "C", "D"

  @IsOptional()
  @IsString()
  name?: string;

  @IsOptional()
  @IsNumber()
  positiveMarks?: number;

  @IsOptional()
  @IsNumber()
  negativeMarks?: number;

  @IsOptional()
  @IsNumber()
  unansweredMarks?: number;

  @IsOptional()
  @IsString()
  changeSummary?: string;

  @IsNotEmpty()
  @IsArray()
  items: AnswerKeyItemUpdateDto[];
}

