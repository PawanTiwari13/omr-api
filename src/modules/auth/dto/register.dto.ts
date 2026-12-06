import { IsEmail, IsNotEmpty, IsOptional, IsString, MinLength } from 'class-validator';

export class RegisterDto {
  @IsEmail()
  email: string;

  @IsNotEmpty()
  @MinLength(6)
  password: string;

  @IsNotEmpty()
  name: string;

  @IsOptional()
  @IsString()
  role?: string; // "INSTRUCTOR" | "STUDENT"

  @IsOptional()
  @IsString()
  rollNumber?: string;
}

