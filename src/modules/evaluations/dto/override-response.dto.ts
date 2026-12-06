import { IsNotEmpty, IsNumber, IsString, IsOptional } from 'class-validator';

export class OverrideResponseDto {
  @IsNotEmpty()
  @IsNumber()
  questionNumber: number;

  @IsNotEmpty()
  @IsString()
  finalAnswer: string; // "A", "B", "C", "D", "EMPTY", "MULTI"

  @IsOptional()
  @IsString()
  reviewNotes?: string;
}

