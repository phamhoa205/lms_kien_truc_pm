import {
  Body,
  Controller,
  Delete,
  Get,
  Module,
  Param,
  Patch,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiProperty, ApiTags } from '@nestjs/swagger';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Length,
  Min,
} from 'class-validator';
import {
  JwtAuthGuard,
  JwtUserPayload,
  Role,
  Roles,
  ScopedRbacGuard,
} from '@unilms/building-blocks/security';
import { LessonResourceType } from '../contracts';
import { CourseService, LessonRagService } from '../application';
import {
  CourseRepository,
  LessonChunkRepository,
  LessonTextExtractor,
} from '../infrastructure';

export class UpsertSemesterDto {
  @ApiProperty({ example: 'HK1-2026' })
  @IsString()
  @IsNotEmpty()
  id!: string;

  @ApiProperty({ example: 'Học kỳ 1 Năm học 2026-2027' })
  @IsString()
  @IsNotEmpty()
  name!: string;

  @ApiProperty({ example: '2026-09-01' })
  @IsString()
  startDate!: string;

  @ApiProperty({ example: '2027-01-15' })
  @IsString()
  endDate!: string;

  @ApiProperty({ example: true })
  @IsBoolean()
  isActive!: boolean;
}

export class CreateCourseOfferingDto {
  @ApiProperty({ example: 'AI401' })
  @IsString()
  @IsNotEmpty()
  code!: string;

  @ApiProperty({ example: 'Trí tuệ Nhân tạo' })
  @IsString()
  @IsNotEmpty()
  title!: string;

  @ApiProperty({ example: 'HK1-2026' })
  @IsString()
  @IsNotEmpty()
  semesterId!: string;

  @ApiProperty({ example: '22222222-2222-4222-8222-222222222201' })
  @IsString()
  @IsNotEmpty()
  instructorId!: string;

  @ApiProperty({ example: 'TS. Nguyễn Văn A' })
  @IsString()
  @IsNotEmpty()
  instructorName!: string;

  @ApiProperty({ example: 3 })
  @IsInt()
  @Min(1)
  credits!: number;

  @ApiProperty({ example: 'Nhập môn AI và Học máy' })
  @IsString()
  description!: string;
}

export class CreateSectionDto {
  @ApiProperty({ example: 'Tuần 3: Clean Architecture' })
  @IsString()
  @IsNotEmpty()
  title!: string;

  @ApiProperty({ example: 3 })
  @IsInt()
  @Min(1)
  orderIndex!: number;
}

export class CreateLessonDto {
  @ApiProperty({ example: 'Bài 3.1: Dependency Rule' })
  @IsString()
  @IsNotEmpty()
  title!: string;

  @ApiProperty({ enum: ['PDF', 'SLIDE', 'VIDEO_LINK', 'MARKDOWN'], example: 'PDF' })
  @IsIn(['PDF', 'SLIDE', 'VIDEO_LINK', 'MARKDOWN'])
  resourceType!: LessonResourceType;

  @ApiProperty({ example: 'courses/SE301/bai-3-1.pdf' })
  @IsString()
  @IsNotEmpty()
  resourceUrl!: string;

  @ApiProperty({ example: 1 })
  @IsInt()
  @Min(1)
  orderIndex!: number;

  @ApiProperty({ required: false, example: 'les-se301-1' })
  @IsOptional()
  @IsString()
  prerequisiteLessonId?: string | null;
}

export class RequestLessonPresignedUrlDto {
  @ApiProperty({ example: 'chuong-3-clean-architecture.pdf' })
  @IsString()
  @IsNotEmpty()
  fileName!: string;

  @ApiProperty({ example: 'application/pdf' })
  @IsString()
  @IsNotEmpty()
  contentType!: string;

  @ApiProperty({ example: 524288 })
  @IsInt()
  @Min(1)
  fileSizeBytes!: number;
}

export class UpdateSectionDto {
  @ApiProperty({ example: 'Tuần 1: Tổng quan Kiến trúc Modular Monolith (Cập nhật)' })
  @IsString()
  @IsNotEmpty()
  title!: string;
}

export class UpdateLessonDto {
  @ApiProperty({ required: false, example: 'Bài 1.1: Bounded Context (Cập nhật)' })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  title?: string;

  @ApiProperty({ required: false, enum: ['PDF', 'SLIDE', 'VIDEO_LINK', 'MARKDOWN'] })
  @IsOptional()
  @IsIn(['PDF', 'SLIDE', 'VIDEO_LINK', 'MARKDOWN'])
  resourceType?: LessonResourceType;

  @ApiProperty({ required: false, example: 'courses/SE301/bai-1-1-v2.pdf' })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  resourceUrl?: string;
}

export class AskLessonAiDto {
  @ApiProperty({ example: 'Tóm tắt nội dung chính của bài giảng này?' })
  @IsString()
  @IsNotEmpty({ message: 'Câu hỏi không được để trống.' })
  @Length(3, 500, { message: 'Câu hỏi phải từ 3 đến 500 ký tự.' })
  question!: string;
}

@ApiTags('Courses & Semesters')
@Controller('api/courses')
export class CourseController {
  constructor(
    private readonly service: CourseService,
    private readonly lessonRag: LessonRagService,
  ) {}

  @Get('semesters')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Danh sách học kỳ' })
  public listSemesters() {
    return this.service.listSemesters();
  }

  @Post('semesters')
  @UseGuards(JwtAuthGuard, ScopedRbacGuard)
  @Roles(Role.ADMIN)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Tạo/Cập nhật học kỳ (ADMIN)' })
  public upsertSemester(@Body() dto: UpsertSemesterDto) {
    return this.service.upsertSemester(dto);
  }

  @Delete('semesters/:id')
  @UseGuards(JwtAuthGuard, ScopedRbacGuard)
  @Roles(Role.ADMIN)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Xóa học kỳ (ADMIN)' })
  public deleteSemester(@Param('id') id: string) {
    return this.service.deleteSemester(id);
  }

  @Get()
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Tìm kiếm/Lọc lớp học phần (Redis Cache-Aside 5 phút, trả X-Cache: HIT|MISS)' })
  public async listOfferings(
    @Res({ passthrough: true }) reply: { header: (name: string, val: string) => void },
    @Query('semesterId') semesterId?: string,
    @Query('instructorId') instructorId?: string,
    @Query('q') q?: string,
  ) {
    const result = await this.service.listOfferings({ semesterId, instructorId, q });
    reply.header('X-Cache', result.cacheHit ? 'HIT' : 'MISS');
    return result.data;
  }

  @Post()
  @UseGuards(JwtAuthGuard, ScopedRbacGuard)
  @Roles(Role.ADMIN, Role.INSTRUCTOR)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Tạo lớp học phần mới (ADMIN/INSTRUCTOR)' })
  public createOffering(@Body() dto: CreateCourseOfferingDto) {
    return this.service.createOffering(dto);
  }

  @Delete(':courseOfferingId')
  @UseGuards(JwtAuthGuard, ScopedRbacGuard)
  @Roles(Role.ADMIN)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Xóa lớp học phần (ADMIN)' })
  public deleteOffering(@Param('courseOfferingId') courseOfferingId: string) {
    return this.service.deleteOffering(courseOfferingId);
  }

  @Get(':courseOfferingId/tree')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Lấy cây bài giảng Composite (Redis Cache-Aside 5 phút, trả X-Cache: HIT|MISS)' })
  public async getCourseTree(
    @Param('courseOfferingId') courseOfferingId: string,
    @Res({ passthrough: true }) reply: { header: (name: string, val: string) => void },
  ) {
    const result = await this.service.getCourseTree(courseOfferingId);
    reply.header('X-Cache', result.cacheHit ? 'HIT' : 'MISS');
    return result.data;
  }

  @Post(':courseOfferingId/sections')
  @UseGuards(JwtAuthGuard, ScopedRbacGuard)
  @Roles(Role.ADMIN, Role.INSTRUCTOR)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Thêm Tuần/Chương vào cây bài giảng' })
  public createSection(
    @Param('courseOfferingId') courseOfferingId: string,
    @Body() dto: CreateSectionDto,
  ) {
    return this.service.createSection(courseOfferingId, dto.title, dto.orderIndex);
  }

  @Post(':offeringId/lessons/presigned-url')
  @UseGuards(JwtAuthGuard, ScopedRbacGuard)
  @Roles(Role.ADMIN, Role.INSTRUCTOR)
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Cấp Presigned PUT URL upload tệp bài giảng (.pdf, .pptx, .docx) trực tiếp lên SeaweedFS S3',
  })
  public requestLessonPresignedUrl(
    @Param('offeringId') offeringId: string,
    @Body() dto: RequestLessonPresignedUrlDto,
  ) {
    return this.service.requestLessonUploadPresignedUrl(offeringId, dto);
  }

  @Post(':courseOfferingId/sections/:sectionId/lessons')
  @UseGuards(JwtAuthGuard, ScopedRbacGuard)
  @Roles(Role.ADMIN, Role.INSTRUCTOR)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Thêm Bài học (PDF/Slide/Video) vào Tuần/Chương' })
  public addLesson(
    @Param('courseOfferingId') courseOfferingId: string,
    @Param('sectionId') sectionId: string,
    @Body() dto: CreateLessonDto,
  ) {
    return this.service.addLesson(courseOfferingId, sectionId, dto);
  }

  @Patch(':offeringId/sections/:sectionId')
  @UseGuards(JwtAuthGuard, ScopedRbacGuard)
  @Roles(Role.ADMIN, Role.INSTRUCTOR)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Sửa tiêu đề Tuần/Chương (xóa Redis Cache)' })
  public updateSection(
    @Param('offeringId') offeringId: string,
    @Param('sectionId') sectionId: string,
    @Body() dto: UpdateSectionDto,
    @Req() req: { user: JwtUserPayload },
  ) {
    return this.service.updateSection(offeringId, sectionId, dto.title, req.user);
  }

  @Delete(':offeringId/sections/:sectionId')
  @UseGuards(JwtAuthGuard, ScopedRbacGuard)
  @Roles(Role.ADMIN, Role.INSTRUCTOR)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Xóa Tuần/Chương và toàn bộ bài học con (xóa Redis Cache)' })
  public deleteSection(
    @Param('offeringId') offeringId: string,
    @Param('sectionId') sectionId: string,
    @Req() req: { user: JwtUserPayload },
  ) {
    return this.service.deleteSection(offeringId, sectionId, req.user);
  }

  @Patch(':offeringId/lessons/:lessonId')
  @UseGuards(JwtAuthGuard, ScopedRbacGuard)
  @Roles(Role.ADMIN, Role.INSTRUCTOR)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Sửa tên, loại hoặc đường dẫn bài học (xóa Redis Cache)' })
  public updateLesson(
    @Param('offeringId') offeringId: string,
    @Param('lessonId') lessonId: string,
    @Body() dto: UpdateLessonDto,
    @Req() req: { user: JwtUserPayload },
  ) {
    return this.service.updateLesson(offeringId, lessonId, dto, req.user);
  }

  @Delete(':offeringId/lessons/:lessonId')
  @UseGuards(JwtAuthGuard, ScopedRbacGuard)
  @Roles(Role.ADMIN, Role.INSTRUCTOR)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Xóa bài học khỏi chương (xóa Redis Cache)' })
  public deleteLesson(
    @Param('offeringId') offeringId: string,
    @Param('lessonId') lessonId: string,
    @Req() req: { user: JwtUserPayload },
  ) {
    return this.service.deleteLesson(offeringId, lessonId, req.user);
  }

  @Get(':offeringId/lessons/:lessonId/view-url')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Lấy URL xem bài giảng (Link Video hoặc Presigned GET URL trực tiếp từ SeaweedFS S3, có kiểm tra tiên quyết)',
  })
  public getLessonViewUrl(
    @Param('offeringId') offeringId: string,
    @Param('lessonId') lessonId: string,
    @Req() req: { user: JwtUserPayload },
  ) {
    return this.service.getLessonViewUrl(req.user.sub, offeringId, lessonId, req.user.globalRole);
  }

  @Post(':courseOfferingId/lessons/:lessonId/complete')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Ghi nhận hoàn thành bài giảng (%) & kiểm tra bài học tiên quyết' })
  public completeLesson(
    @Param('courseOfferingId') courseOfferingId: string,
    @Param('lessonId') lessonId: string,
    @Req() req: { user: JwtUserPayload },
  ) {
    return this.service.completeLesson(req.user.sub, courseOfferingId, lessonId);
  }

  @Get(':courseOfferingId/progress')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Xem tiến độ hoàn thành khóa học (%) của sinh viên' })
  public getProgress(
    @Param('courseOfferingId') courseOfferingId: string,
    @Req() req: { user: JwtUserPayload },
  ) {
    return this.service.getProgress(req.user.sub, courseOfferingId);
  }

  @Post(':courseOfferingId/modules/:moduleId/ai-ask')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Trợ lý hỏi đáp học liệu (AI Tutor / RAG mini) theo bài giảng' })
  public askLessonAi(
    @Param('courseOfferingId') courseOfferingId: string,
    @Param('moduleId') moduleId: string,
    @Body() dto: AskLessonAiDto,
    @Req()
    req: {
      user: JwtUserPayload;
      ip?: string;
      headers?: Record<string, string | string[] | undefined>;
    },
  ) {
    const corrHeader = req.headers?.['x-correlation-id'];
    const correlationId = Array.isArray(corrHeader) ? corrHeader[0] : corrHeader;
    const uaHeader = req.headers?.['user-agent'];
    const userAgent = Array.isArray(uaHeader) ? uaHeader[0] : uaHeader;
    return this.lessonRag.askLessonQuestion(courseOfferingId, moduleId, dto.question, req.user, {
      ip: req.ip,
      userAgent,
      correlationId,
    });
  }

  @Get(':courseOfferingId/modules/:moduleId/ai-status')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Kiểm tra trạng thái lập chỉ mục RAG của bài giảng' })
  public getLessonAiStatus(
    @Param('courseOfferingId') courseOfferingId: string,
    @Param('moduleId') moduleId: string,
    @Req()
    req: {
      user: JwtUserPayload;
      ip?: string;
      headers?: Record<string, string | string[] | undefined>;
    },
  ) {
    const uaHeader = req.headers?.['user-agent'];
    const userAgent = Array.isArray(uaHeader) ? uaHeader[0] : uaHeader;
    return this.lessonRag.getLessonAiStatus(courseOfferingId, moduleId, req.user, {
      ip: req.ip,
      userAgent,
    });
  }
}

@Module({
  controllers: [CourseController],
  providers: [
    CourseRepository,
    LessonTextExtractor,
    LessonChunkRepository,
    LessonRagService,
    CourseService,
  ],
  exports: [CourseService, LessonRagService],
})
export class CourseModule {}
