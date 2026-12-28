import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import {
  JwtAuthGuard,
  JwtUserPayload,
  RequireCourseScope,
  Role,
  Roles,
  ScopedRbacGuard,
} from '@unilms/building-blocks/security';
import { IamAuthService, SystemConfigService } from '../application';
import {
  AssignScopedRoleDto,
  GoogleLoginDto,
  LoginDto,
  SsoMockLoginDto,
  ToggleMfaDto,
  VerifyMfaDto,
} from './auth.dto';

@ApiTags('IAM & Security')
@Controller('api/v1/iam')
export class IamController {
  constructor(
    private readonly authService: IamAuthService,
    private readonly systemConfigService: SystemConfigService,
  ) {}

  @Get('auth/public-config')
  @ApiOperation({
    summary: 'Cấu hình công khai không nhạy cảm cho màn hình Đăng nhập & Banner bảo trì',
  })
  public getPublicConfig() {
    return this.systemConfigService.getPublicConfig();
  }

  @Post('auth/login')
  @Throttle({ default: { limit: 100, ttl: 60000 } })
  @ApiOperation({ summary: 'Đăng nhập bằng email @ictu.edu.vn và mật khẩu (JWT + MFA)' })
  public login(@Body() dto: LoginDto) {
    return this.authService.login(dto.email, dto.password);
  }

  @Post('auth/sso-mock')
  @Throttle({ default: { limit: 100, ttl: 60000 } })
  @ApiOperation({ summary: 'Mô phỏng nút "Đăng nhập SSO Trường" (ICTU SSO)' })
  public ssoMock(@Body() dto: SsoMockLoginDto) {
    return this.authService.ssoMockLogin(dto.email);
  }

  @Post('auth/google')
  @Throttle({ default: { limit: 100, ttl: 60000 } })
  @ApiOperation({
    summary: 'Đăng nhập bằng Google OAuth 2.0 / OIDC (Adapter ACL + JIT Provisioning + MFA)',
  })
  public googleLogin(
    @Body() dto: GoogleLoginDto,
    @Req() req: { ip?: string; headers?: Record<string, string> },
  ) {
    const ip = req.headers?.['x-forwarded-for']?.split(',')[0]?.trim() ?? req.ip ?? '127.0.0.1';
    const userAgent = req.headers?.['user-agent'] ?? null;
    return this.authService.loginWithGoogle(
      { idToken: dto.idToken, accessToken: dto.accessToken },
      { ip, userAgent },
    );
  }

  @Post('auth/mfa/verify')
  @Throttle({ default: { limit: 100, ttl: 60000 } })
  @ApiOperation({ summary: 'Xác thực mã OTP 6 số cho Giảng viên/Admin bật MFA' })
  public verifyMfa(@Body() dto: VerifyMfaDto) {
    return this.authService.verifyMfaOtp(dto.mfaChallengeId, dto.otpCode);
  }

  @Patch('auth/mfa/toggle')
  @UseGuards(JwtAuthGuard, ScopedRbacGuard)
  @Roles(Role.ADMIN, Role.INSTRUCTOR)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Bật/Tắt MFA (OTP 6 số) cho Giảng viên và Admin' })
  public toggleMfa(
    @Req() req: { user: JwtUserPayload },
    @Body() dto: ToggleMfaDto,
  ) {
    return this.authService.toggleMfa(req.user.sub, dto.enabled);
  }

  @Get('me')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Lấy thông tin người dùng hiện tại & danh sách quyền theo lớp học phần' })
  public me(@Req() req: { user: JwtUserPayload }) {
    return this.authService.getProfile(req.user.sub);
  }

  @Get('users')
  @UseGuards(JwtAuthGuard, ScopedRbacGuard)
  @Roles(Role.ADMIN)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Danh sách người dùng (chỉ ADMIN)' })
  public listUsers() {
    return this.authService.listUsers();
  }

  @Post('rbac/assign')
  @UseGuards(JwtAuthGuard, ScopedRbacGuard)
  @Roles(Role.ADMIN)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Gán quyền RBAC theo courseOfferingId và semesterId (chỉ ADMIN)' })
  public assignScopedRole(@Body() dto: AssignScopedRoleDto) {
    return this.authService.assignScopedRole(
      dto.userId,
      dto.role,
      dto.semesterId,
      dto.courseOfferingId,
    );
  }

  @Get('rbac/check/:semesterId/:courseOfferingId')
  @UseGuards(JwtAuthGuard, ScopedRbacGuard)
  @Roles(Role.ADMIN, Role.INSTRUCTOR, Role.STUDENT)
  @RequireCourseScope()
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Kiểm tra quyền RBAC chặt chẽ theo semesterId & courseOfferingId' })
  public checkCourseScope(
    @Param('semesterId') semesterId: string,
    @Param('courseOfferingId') courseOfferingId: string,
    @Req() req: { user: JwtUserPayload },
  ) {
    return {
      allowed: true,
      userId: req.user.sub,
      globalRole: req.user.globalRole,
      semesterId,
      courseOfferingId,
    };
  }

  @Get('audit-logs')
  @UseGuards(JwtAuthGuard, ScopedRbacGuard)
  @Roles(Role.ADMIN)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Xem nhật ký bảo mật bất biến SecurityAuditLogs (chỉ ADMIN)' })
  public auditLogs(@Query('limit') limit?: string) {
    const parsedLimit = limit ? Math.min(Number(limit) || 50, 200) : 50;
    return this.authService.getRecentAuditLogs(parsedLimit);
  }
}
