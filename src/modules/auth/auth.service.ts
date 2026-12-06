import {
  Injectable,
  UnauthorizedException,
  ConflictException,
  BadRequestException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { PrismaService } from '../../database/prisma.service';
import { LoginDto } from './dto/login.dto';
import { RegisterDto } from './dto/register.dto';
import { UpdateProfileDto } from './dto/update-profile.dto';
import { ChangePasswordDto } from './dto/change-password.dto';
import * as bcrypt from 'bcryptjs';

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwtService: JwtService,
  ) {}

  async register(dto: RegisterDto) {
    const existing = await this.prisma.user.findUnique({
      where: { email: dto.email.toLowerCase().trim() },
    });
    if (existing) {
      throw new ConflictException('A user with this email address already exists');
    }

    if (dto.rollNumber) {
      const existingRoll = await this.prisma.user.findUnique({
        where: { rollNumber: dto.rollNumber.trim() },
      });
      if (existingRoll) {
        throw new ConflictException('A student with this roll number already exists');
      }
    }

    const salt = await bcrypt.genSalt(10);
    const passwordHash = await bcrypt.hash(dto.password, salt);

    const user = await this.prisma.user.create({
      data: {
        email: dto.email.toLowerCase().trim(),
        passwordHash,
        name: dto.name.trim(),
        role: 'STUDENT',
        rollNumber: dto.rollNumber ? dto.rollNumber.trim() : null,
      },
    });

    const token = this.generateToken(user);
    return {
      message: 'Registration successful',
      token,
      user: {
        id: user.id,
        email: user.email,
        name: user.name,
        role: user.role,
        rollNumber: user.rollNumber,
      },
    };
  }

  async login(dto: LoginDto) {
    const user = await this.prisma.user.findUnique({
      where: { email: dto.email.toLowerCase().trim() },
    });

    if (!user) {
      throw new UnauthorizedException('Invalid email or password');
    }

    const isValid = await bcrypt.compare(dto.password, user.passwordHash);
    if (!isValid) {
      throw new UnauthorizedException('Invalid email or password');
    }

    const token = this.generateToken(user);
    return {
      message: 'Login successful',
      token,
      user: {
        id: user.id,
        email: user.email,
        name: user.name,
        role: user.role,
        rollNumber: user.rollNumber,
      },
    };
  }

  async getMe(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        email: true,
        name: true,
        role: true,
        rollNumber: true,
        createdAt: true,
        updatedAt: true,
        _count: {
          select: {
            createdExams: true,
            assignments: true,
            submissions: true,
            results: true,
            auditLogs: true,
          },
        },
      },
    });
    if (!user) {
      throw new UnauthorizedException('User not found');
    }
    return user;
  }

  async updateProfile(userId: string, dto: UpdateProfileDto) {
    const current = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!current) {
      throw new UnauthorizedException('User not found');
    }

    const trimmedName = dto.name.trim();
    if (trimmedName.length < 2) {
      throw new BadRequestException('Name must be at least 2 characters');
    }

    let nextRollNumber = current.rollNumber;
    if (current.role === 'STUDENT' && dto.rollNumber !== undefined) {
      const cleaned = dto.rollNumber.trim();
      nextRollNumber = cleaned.length > 0 ? cleaned : null;

      if (nextRollNumber && nextRollNumber !== current.rollNumber) {
        const conflict = await this.prisma.user.findUnique({
          where: { rollNumber: nextRollNumber },
        });
        if (conflict && conflict.id !== userId) {
          throw new ConflictException('This roll number is already assigned to another student');
        }
      }
    }

    const updated = await this.prisma.user.update({
      where: { id: userId },
      data: {
        name: trimmedName,
        rollNumber: nextRollNumber,
      },
    });

    const token = this.generateToken(updated);
    return {
      message: 'Profile updated successfully',
      token,
      user: {
        id: updated.id,
        email: updated.email,
        name: updated.name,
        role: updated.role,
        rollNumber: updated.rollNumber,
      },
    };
  }

  async changePassword(userId: string, dto: ChangePasswordDto) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) {
      throw new UnauthorizedException('User not found');
    }

    const matches = await bcrypt.compare(dto.currentPassword, user.passwordHash);
    if (!matches) {
      throw new BadRequestException('Current password is incorrect');
    }

    if (dto.currentPassword === dto.newPassword) {
      throw new BadRequestException('New password must be different from your current password');
    }

    const salt = await bcrypt.genSalt(10);
    const passwordHash = await bcrypt.hash(dto.newPassword, salt);

    await this.prisma.user.update({
      where: { id: userId },
      data: { passwordHash },
    });

    return { message: 'Password updated successfully' };
  }

  private generateToken(user: { id: string; email: string; role: string; name: string }) {
    const payload = {
      sub: user.id,
      email: user.email,
      role: user.role,
      name: user.name,
    };
    return this.jwtService.sign(payload);
  }
}
