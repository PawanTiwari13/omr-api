import { Controller, Get, UseGuards, Query } from '@nestjs/common';
import { UsersService } from './users.service';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';

@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('api/users')
export class UsersController {
  constructor(private readonly usersService: UsersService) {}

  @Roles('INSTRUCTOR')
  @Get('students')
  getAllStudents() {
    return this.usersService.getAllStudents();
  }

  @Roles('INSTRUCTOR')
  @Get('audit-logs')
  getAuditLogs(@Query('limit') limit?: string) {
    return this.usersService.getAuditLogs(limit ? parseInt(limit, 10) : 50);
  }
}

