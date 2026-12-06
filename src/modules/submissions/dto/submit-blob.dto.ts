import { IsIn, IsNotEmpty, IsNumber, IsOptional, IsString, Max, Min } from 'class-validator';

export class SubmitBlobDto {
  @IsNotEmpty()
  @IsString()
  blobPath: string;

  @IsNotEmpty()
  @IsString()
  @IsIn(['PDF', 'JPG', 'JPEG', 'PNG'])
  fileType: string;

  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(20 * 1024 * 1024)
  fileSize?: number;

  @IsOptional()
  @IsNumber()
  rotationDegrees?: number;
}

