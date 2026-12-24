import { Body, Controller, Get, Post, Query, Req, UseGuards } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApiBearerAuth, ApiOperation, ApiProperty, ApiTags } from '@nestjs/swagger';
import { IsEmail, IsNotEmpty } from 'class-validator';
import { RedisCacheService } from '@unilms/building-blocks/cache';
import { DatabaseService } from '@unilms/building-blocks/database';
import {
  AuditLoggerService,
  JwtAuthGuard,
  JwtUserPayload,
  Role,
  Roles,
  ScopedRbacGuard,
} from '@unilms/building-blocks/security';
import { AssignmentService } from '@unilms/assignment/application';
import { CourseService } from '@unilms/course/application';
import { IamAuthService } from '@unilms/iam/application';
import { NotificationService } from '@unilms/notification/application';

export class SendTestEmailDto {
  @ApiProperty({ example: 'sv01@ictu.edu.vn' })
  @IsEmail({}, { message: 'Địa chỉ email nhận thử nghiệm không hợp lệ.' })
  @IsNotEmpty()
  toEmail!: string;
}

@ApiTags('Admin Dashboard & Security Audit')
@Controller('api/admin')
@UseGuards(JwtAuthGuard, ScopedRbacGuard)
@Roles(Role.ADMIN)
@ApiBearerAuth()
export class AdminDashboardController {
  constructor(
    private readonly iamService: IamAuthService,
    private readonly courseService: CourseService,
    private readonly assignmentService: AssignmentService,
    private readonly notificationService: NotificationService,
    private readonly cache: RedisCacheService,
    private readonly db: DatabaseService,
    private readonly auditLogger: AuditLoggerService,
    private readonly config: ConfigService,
  ) {}

  @Get('dashboard')
  @ApiOperation({
    summary: 'Thống kê tổng quan Admin (SV, lớp học phần, tỷ lệ nộp bài, trạng thái Cache/Queue)',
  })
  public async getDashboard() {
    const users = await this.iamService.listUsers();
    const studentCount = users.filter((u) => u.globalRole === Role.STUDENT).length;
    const instructorCount = users.filter((u) => u.globalRole === Role.INSTRUCTOR).length;
    const courseStats = this.courseService.getStats();
    const assignmentStats = this.assignmentService.getStats();
    const notifStats = this.notificationService.getStats();

    const submissionVerificationRate =
      assignmentStats.totalSubmissions === 0
        ? 0
        : Math.round(
            (assignmentStats.verifiedSubmissions / assignmentStats.totalSubmissions) * 100,
          );

    return {
      users: {
        total: users.length,
        students: studentCount,
        instructors: instructorCount,
      },
      academics: {
        semesters: courseStats.totalSemesters,
        courseOfferings: courseStats.totalCourseOfferings,
        assignments: assignmentStats.totalAssignments,
        submissions: assignmentStats.totalSubmissions,
        verifiedSubmissions: assignmentStats.verifiedSubmissions,
        submissionVerificationRatePercent: submissionVerificationRate,
      },
      notifications: notifStats,
      infrastructure: {
        postgresConnected: this.db.isAvailable(),
        redisCache: this.cache.getStatus(),
        eventBusDriver: this.config.get<string>('EVENT_BUS_DRIVER', 'memory').toLowerCase(),
      },
      generatedAt: new Date().toISOString(),
    };
  }

  @Get('audit-logs')
  @ApiOperation({
    summary: 'Xem SecurityAuditLogs bất biến (hỗ trợ lọc theo userId, status, endpoint, từ khóa q)',
  })
  public async getAuditLogs(
    @Query('userId') userId?: string,
    @Query('status') status?: string,
    @Query('endpoint') endpoint?: string,
    @Query('q') q?: string,
    @Query('limit') limit?: string,
  ) {
    const parsedLimit = limit ? Math.min(Number(limit) || 50, 200) : 50;
    let logs = [...(await this.auditLogger.getRecentLogs(200))];

    if (userId) {
      logs = logs.filter((l) => l.userId === userId);
    }
    if (status) {
      const code = Number(status);
      if (!Number.isNaN(code)) logs = logs.filter((l) => l.status === code);
    }
    if (endpoint) {
      logs = logs.filter((l) => l.endpoint.toLowerCase().includes(endpoint.toLowerCase()));
    }
    if (q) {
      const needle = q.toLowerCase();
      logs = logs.filter((l) => JSON.stringify(l).toLowerCase().includes(needle));
    }

    return {
      total: logs.length,
      items: logs.slice(0, parsedLimit),
    };
  }

  @Post('configs/test-email')
  @ApiOperation({
    summary: 'Gửi 1 email thử nghiệm qua SMTP / Mailpit Adapter (chỉ ADMIN)',
  })
  public async sendTestEmail(
    @Body() dto: SendTestEmailDto,
    @Req() req: { user: JwtUserPayload; ip?: string; headers?: Record<string, string> },
  ) {
    const result = await this.notificationService.sendTestEmail(dto.toEmail, req.user.email);
    const ip = req.headers?.['x-forwarded-for']?.split(',')[0]?.trim() ?? req.ip ?? '127.0.0.1';
    const userAgent = req.headers?.['user-agent'] ?? null;

    await this.auditLogger.record({
      ip,
      userId: req.user.sub,
      endpoint: '/api/admin/configs/test-email',
      method: 'POST',
      payload: {
        action: 'SEND_TEST_EMAIL',
        toEmail: dto.toEmail,
        sent: result.sent,
        skipped: result.skipped ?? false,
      },
      status: 200,
      userAgent,
    });

    return result;
  }
}
