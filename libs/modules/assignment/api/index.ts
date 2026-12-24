import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Module,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiProperty, ApiTags } from '@nestjs/swagger';
import {
  IsArray,
  IsIn,
  IsInt,
  IsISO8601,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  Min,
} from 'class-validator';
import {
  JwtAuthGuard,
  JwtUserPayload,
  Role,
  Roles,
  ScopedRbacGuard,
} from '@unilms/building-blocks/security';
import { GradingMode, RubricCriterionDto } from '../contracts';
import { AssignmentService } from '../application';
import {
  ACADEMIC_PORTAL_ADAPTER_TOKEN,
  AcademicPortalAdapter,
  AssignmentRepository,
} from '../infrastructure';

export class CreateAssignmentDto {
  @ApiProperty({ example: 'SE301-HK1-2026' })
  @IsString()
  @IsNotEmpty()
  courseOfferingId!: string;

  @ApiProperty({ example: 'HK1-2026' })
  @IsString()
  @IsNotEmpty()
  semesterId!: string;

  @ApiProperty({ example: 'Bài tập 2: Event-Driven & Outbox Pattern' })
  @IsString()
  @IsNotEmpty()
  title!: string;

  @ApiProperty({ example: 'Nộp báo cáo PDF mô tả luồng RabbitMQ + DLQ.' })
  @IsString()
  instructions!: string;

  @ApiProperty({ example: '2026-12-20T23:59:00.000Z' })
  @IsISO8601({}, { message: 'Hạn nộp bài (softDeadline) phải đúng định dạng ISO-8601.' })
  softDeadline!: string;

  @ApiProperty({ example: '2026-12-22T23:59:00.000Z' })
  @IsISO8601({}, { message: 'Hạn đóng bài (hardDeadline) phải đúng định dạng ISO-8601.' })
  hardDeadline!: string;

  @ApiProperty({ example: ['.pdf', '.zip'] })
  @IsArray()
  allowedExtensions!: string[];

  @ApiProperty({ example: 20971520 })
  @IsInt()
  @Min(1024)
  maxFileSizeBytes!: number;

  @ApiProperty({ example: 30 })
  @IsNumber()
  @Min(0)
  @Max(100)
  weightPercent!: number;

  @ApiProperty({ enum: ['SCALE_10', 'RUBRIC'], example: 'RUBRIC' })
  @IsIn(['SCALE_10', 'RUBRIC'])
  gradingMode!: GradingMode;
}

export class UpdateAssignmentDto {
  @ApiProperty({ required: false, example: 'Bài tập 2: Event-Driven & Outbox Pattern (Cập nhật)' })
  @IsOptional()
  @IsString()
  @IsNotEmpty({ message: 'Tiêu đề bài tập không được để trống.' })
  title?: string;

  @ApiProperty({ required: false, example: 'Nộp báo cáo PDF mô tả luồng RabbitMQ + DLQ.' })
  @IsOptional()
  @IsString()
  description?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  instructions?: string;

  @ApiProperty({ required: false, example: '2026-12-20T23:59:00.000Z' })
  @IsOptional()
  @IsISO8601({}, { message: 'Hạn nộp bài (softDeadline) phải đúng định dạng ISO-8601.' })
  softDeadline?: string;

  @ApiProperty({ required: false, example: '2026-12-22T23:59:00.000Z' })
  @IsOptional()
  @IsISO8601({}, { message: 'Hạn đóng bài (hardDeadline) phải đúng định dạng ISO-8601.' })
  hardDeadline?: string;

  @ApiProperty({ required: false, enum: ['SCALE_10', 'RUBRIC'], example: 'RUBRIC' })
  @IsOptional()
  @IsIn(['SCALE_10', 'RUBRIC'])
  gradingMode?: GradingMode;

  @ApiProperty({ required: false, example: 30 })
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(100)
  weightPct?: number;

  @ApiProperty({ required: false, example: 30 })
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(100)
  weightPercent?: number;

  @ApiProperty({ required: false, example: ['.pdf', '.zip', '.docx'] })
  @IsOptional()
  @IsArray()
  allowedExtensions?: string[];

  @ApiProperty({ required: false, example: 20 })
  @IsOptional()
  @IsNumber()
  @Min(1)
  @Max(100)
  maxFileSizeMb?: number;

  @ApiProperty({ required: false, example: 20971520 })
  @IsOptional()
  @IsInt()
  @Min(1024)
  maxFileSizeBytes?: number;
}

export class RequestPresignedUrlDto {
  @ApiProperty({ example: 'baocao-c4.pdf' })
  @IsString()
  @IsNotEmpty()
  fileName!: string;

  @ApiProperty({ example: 'application/pdf' })
  @IsString()
  @IsNotEmpty()
  contentType!: string;

  @ApiProperty({ example: 1048576 })
  @IsInt()
  @Min(1)
  fileSizeBytes!: number;
}

export class ConfirmSubmissionDto {
  @ApiProperty({ example: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855' })
  @IsString()
  @IsNotEmpty()
  clientSha256!: string;
}

export class UpdateGradeDto {
  @ApiProperty({ required: false, enum: ['SCALE_10', 'RUBRIC'] })
  @IsOptional()
  @IsIn(['SCALE_10', 'RUBRIC'])
  gradingMode?: GradingMode;

  @ApiProperty({ required: false, example: 9.0 })
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(10)
  rawScore?: number;

  @ApiProperty({ required: false, type: [Object] })
  @IsOptional()
  @IsArray()
  rubricCriteria?: RubricCriterionDto[];

  @ApiProperty({ required: false, example: 'Bài làm tốt, trình bày rõ ràng.' })
  @IsOptional()
  @IsString()
  feedback?: string;
}

@ApiTags('Assignments, Submissions & Gradebook')
@Controller('api')
export class AssignmentController {
  constructor(private readonly service: AssignmentService) {}

  @Get('assignments')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Danh sách bài tập (lọc theo courseOfferingId)' })
  public listAssignments(@Query('courseOfferingId') courseOfferingId?: string) {
    return this.service.listAssignments(courseOfferingId);
  }

  @Get('assignments/course/:courseOfferingId/my-submissions')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Lấy danh sách bài nộp của sinh viên đang đăng nhập trong lớp học phần (giữ trạng thái sau reload)',
  })
  public getMySubmissionsByCourse(
    @Param('courseOfferingId') courseOfferingId: string,
    @Req() req: { user: JwtUserPayload },
  ) {
    return this.service.getMySubmissionsByCourse(req.user.sub, courseOfferingId);
  }

  @Get('assignments/course/:courseOfferingId/submissions')
  @UseGuards(JwtAuthGuard, ScopedRbacGuard)
  @Roles(Role.ADMIN, Role.INSTRUCTOR)
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Giảng viên (đúng lớp) / Admin xem toàn bộ bài nộp của sinh viên trong lớp học phần',
  })
  public listSubmissionsByCourse(
    @Param('courseOfferingId') courseOfferingId: string,
    @Req() req: { user: JwtUserPayload; ip?: string; headers?: Record<string, string> },
  ) {
    const ip = req.headers?.['x-forwarded-for']?.split(',')[0]?.trim() ?? req.ip ?? '127.0.0.1';
    const userAgent = req.headers?.['user-agent'] ?? null;
    return this.service.listSubmissionsByCourse(courseOfferingId, req.user, ip, userAgent);
  }

  @Get('assignments/:id/submissions')
  @UseGuards(JwtAuthGuard, ScopedRbacGuard)
  @Roles(Role.ADMIN, Role.INSTRUCTOR)
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Giảng viên (đúng lớp) / Admin xem danh sách bài nộp theo bài tập (assignmentId)',
  })
  public listSubmissionsByAssignment(
    @Param('id') assignmentId: string,
    @Req() req: { user: JwtUserPayload; ip?: string; headers?: Record<string, string> },
  ) {
    const ip = req.headers?.['x-forwarded-for']?.split(',')[0]?.trim() ?? req.ip ?? '127.0.0.1';
    const userAgent = req.headers?.['user-agent'] ?? null;
    return this.service.listSubmissionsByAssignment(assignmentId, req.user, ip, userAgent);
  }

  @Post('assignments')
  @UseGuards(JwtAuthGuard, ScopedRbacGuard)
  @Roles(Role.ADMIN, Role.INSTRUCTOR)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Tạo bài tập mới (soft/hard deadline, định dạng, dung lượng)' })
  public createAssignment(@Body() dto: CreateAssignmentDto) {
    return this.service.createAssignment(dto);
  }

  @Patch('assignments/:assignmentId')
  @UseGuards(JwtAuthGuard, ScopedRbacGuard)
  @Roles(Role.ADMIN, Role.INSTRUCTOR)
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Cập nhật bài tập (Anti-IDOR: chỉ GV phụ trách lớp hoặc ADMIN, giữ nguyên bài nộp cũ)',
  })
  public updateAssignment(
    @Param('assignmentId') assignmentId: string,
    @Body() dto: UpdateAssignmentDto,
    @Req() req: { user: JwtUserPayload; ip?: string; headers?: Record<string, string> },
  ) {
    const ip = req.headers?.['x-forwarded-for']?.split(',')[0]?.trim() ?? req.ip ?? '127.0.0.1';
    const userAgent = req.headers?.['user-agent'] ?? null;
    return this.service.updateAssignment(assignmentId, req.user, dto, ip, userAgent);
  }

  @Delete('assignments/:id')
  @UseGuards(JwtAuthGuard, ScopedRbacGuard)
  @Roles(Role.ADMIN, Role.INSTRUCTOR)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Xóa bài tập' })
  public deleteAssignment(@Param('id') id: string) {
    return this.service.deleteAssignment(id);
  }

  @Post('assignments/:id/presigned-url')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiHeader({ name: 'Idempotency-Key', required: false, description: 'Chống nộp trùng bài' })
  @ApiOperation({ summary: 'QAS-2 (Bước 1-6): Xin Presigned PUT URL (TTL 5 phút) + submissionId tạm' })
  public requestPresignedUrl(
    @Param('id') assignmentId: string,
    @Body() dto: RequestPresignedUrlDto,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
    @Req() req: { user: JwtUserPayload },
  ) {
    return this.service.requestPresignedUrl(assignmentId, req.user, dto, idempotencyKey);
  }

  @Post('submissions/:id/confirm')
  @HttpCode(HttpStatus.ACCEPTED)
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'QAS-2 (Bước 7-11): Xác nhận đã upload S3 -> đẩy RabbitMQ -> trả HTTP 202 Accepted + Biên nhận' })
  public confirmSubmission(
    @Param('id') submissionId: string,
    @Body() dto: ConfirmSubmissionDto,
    @Req() req: { user: JwtUserPayload },
  ) {
    return this.service.confirmSubmission(submissionId, req.user, dto.clientSha256);
  }

  @Get('submissions/:id/view-url')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Cấp Presigned GET URL xem/tải tệp bài nộp từ SeaweedFS S3 (GV đúng lớp/Admin hoặc chính SV chủ bài nộp)',
  })
  public getSubmissionViewUrl(
    @Param('id') submissionId: string,
    @Req() req: { user: JwtUserPayload; ip?: string; headers?: Record<string, string> },
  ) {
    const ip = req.headers?.['x-forwarded-for']?.split(',')[0]?.trim() ?? req.ip ?? '127.0.0.1';
    const userAgent = req.headers?.['user-agent'] ?? null;
    return this.service.getSubmissionViewUrl(submissionId, req.user, ip, userAgent);
  }

  @Get('submissions/:id')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Kiểm tra trạng thái bài nộp (Anti-IDOR: chỉ chủ bài nộp / GV lớp / Admin)' })
  public getSubmission(
    @Param('id') submissionId: string,
    @Req() req: { user: JwtUserPayload; ip?: string; headers?: Record<string, string> },
  ) {
    const ip = req.headers?.['x-forwarded-for']?.split(',')[0]?.trim() ?? req.ip ?? '127.0.0.1';
    const userAgent = req.headers?.['user-agent'] ?? null;
    return this.service.getSubmission(submissionId, req.user, ip, userAgent);
  }

  @Get('assignments/:courseOfferingId/gradebook')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Sổ điểm & Thống kê phổ điểm lớp học phần (Anti-IDOR: SV chỉ thấy điểm của mình)' })
  public getGradebook(
    @Param('courseOfferingId') courseOfferingId: string,
    @Req() req: { user: JwtUserPayload; ip?: string; headers?: Record<string, string> },
  ) {
    const ip = req.headers?.['x-forwarded-for']?.split(',')[0]?.trim() ?? req.ip ?? '127.0.0.1';
    const userAgent = req.headers?.['user-agent'] ?? null;
    return this.service.getCourseGradebook(courseOfferingId, req.user, ip, userAgent);
  }

  @Post('assignments/:courseOfferingId/sync-portal')
  @UseGuards(JwtAuthGuard, ScopedRbacGuard)
  @Roles(Role.ADMIN, Role.INSTRUCTOR)
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Adapter (ACL): Khóa sổ điểm và đồng bộ bảng điểm cuối kỳ sang Cổng Đào tạo Đại học',
  })
  public syncGradebookToPortal(
    @Param('courseOfferingId') courseOfferingId: string,
    @Req() req: { user: JwtUserPayload; ip?: string; headers?: Record<string, string> },
  ) {
    const ip = req.headers?.['x-forwarded-for']?.split(',')[0]?.trim() ?? req.ip ?? '127.0.0.1';
    return this.service.lockAndSyncGradebookToPortal(courseOfferingId, req.user, ip);
  }

  @Put('grades/:id')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'QAS-5 (Anti-IDOR): Chấm/sửa điểm (chỉ INSTRUCTOR đúng lớp; vi phạm -> 403 + SecurityAuditLogs)' })
  public updateGrade(
    @Param('id') submissionId: string,
    @Body() dto: UpdateGradeDto,
    @Req() req: { user: JwtUserPayload; ip?: string; headers?: Record<string, string> },
  ) {
    const ip = req.headers?.['x-forwarded-for']?.split(',')[0]?.trim() ?? req.ip ?? '127.0.0.1';
    const userAgent = req.headers?.['user-agent'] ?? null;
    return this.service.updateGradeStrict(submissionId, req.user, ip, dto, userAgent);
  }
}

@Module({
  controllers: [AssignmentController],
  providers: [
    AssignmentRepository,
    AssignmentService,
    {
      provide: ACADEMIC_PORTAL_ADAPTER_TOKEN,
      useClass: AcademicPortalAdapter,
    },
  ],
  exports: [AssignmentService],
})
export class AssignmentModule {}
