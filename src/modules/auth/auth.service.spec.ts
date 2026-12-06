import { Test, TestingModule } from '@nestjs/testing';
import { AuthService } from './auth.service';
import { PrismaService } from '../../database/prisma.service';
import { JwtService } from '@nestjs/jwt';
import { UnauthorizedException } from '@nestjs/common';
import * as bcrypt from 'bcryptjs';

describe('AuthService - Authentication & Tokens', () => {
  let service: AuthService;

  const mockUser = {
    id: 'user-1',
    email: 'test@omr.edu',
    name: 'Prof. Test',
    role: 'INSTRUCTOR',
    passwordHash: '',
  };

  const mockPrisma = {
    user: {
      findUnique: jest.fn(),
      create: jest.fn(),
    },
  };

  const mockJwt = {
    sign: jest.fn(() => 'jwt-test-token'),
  };

  beforeAll(async () => {
    mockUser.passwordHash = await bcrypt.hash('secret123', 10);
  });

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AuthService,
        { provide: PrismaService, useValue: mockPrisma },
        { provide: JwtService, useValue: mockJwt },
      ],
    }).compile();

    service = module.get<AuthService>(AuthService);
  });

  it('should authenticate user with valid credentials', async () => {
    mockPrisma.user.findUnique.mockResolvedValue(mockUser);

    const result = await service.login({ email: 'test@omr.edu', password: 'secret123' });
    expect(result.token).toBe('jwt-test-token');
    expect(result.user.email).toBe('test@omr.edu');
    expect(result.user.role).toBe('INSTRUCTOR');
  });

  it('should throw UnauthorizedException on invalid password', async () => {
    mockPrisma.user.findUnique.mockResolvedValue(mockUser);

    await expect(
      service.login({ email: 'test@omr.edu', password: 'wrongpassword' }),
    ).rejects.toThrow(UnauthorizedException);
  });
});

