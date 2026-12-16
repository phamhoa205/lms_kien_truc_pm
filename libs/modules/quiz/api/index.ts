import {
  Body,
  Controller,
  Delete,
  Get,
  Module,
  Param,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiProperty, ApiTags } from '@nestjs/swagger';
import {
  IsArray,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  Min,
} from 'class-validator';
import {
  JwtAuthGuard,
  JwtUserPayload,
  Role,
  Roles,
  ScopedRbacGuard,
} from '@unilms/building-blocks/security';
import { ParsedQuestionDto, QuestionOptionDto } from '../contracts';
import { QuizFileParserService, QuizService } from '../application';
import { QuizRepository } from '../infrastructure';

export class CreateQuestionBankDto {
  @ApiProperty({ example: 'SE301-HK1-2026' })
  @IsString()
  @IsNotEmpty()
  courseOfferingId!: string;

  @ApiProperty({ example: 'Mục tiêu chính của dependency-cruiser là gì?' })
  @IsString()
  @IsNotEmpty()
  prompt!: string;

  @ApiProperty({
    example: [
      { id: 'A', text: 'Kiểm tra và chặn vi phạm ranh giới module tự động' },
      { id: 'B', text: 'Nén hình ảnh trên trình duyệt' },
    ],
  })
  @IsArray()
  options!: QuestionOptionDto[];

  @ApiProperty({ example: 'A' })
  @IsString()
  @IsNotEmpty()
  correctOptionId!: string;

  @ApiProperty({ example: 5 })
  @IsNumber()
  @Min(0.5)
  points!: number;
}

export class CreateQuizDto {
  @ApiProperty({ example: 'SE301-HK1-2026' })
  @IsString()
  @IsNotEmpty()
  courseOfferingId!: string;

  @ApiProperty({ example: 'HK1-2026' })
  @IsString()
  @IsNotEmpty()
  semesterId!: string;

  @ApiProperty({ example: 'Kiểm tra cuối kỳ Kiến trúc Phần mềm' })
  @IsString()
  @IsNotEmpty()
  title!: string;

  @ApiProperty({ example: 45 })
  @IsInt()
  @Min(1)
  durationMinutes!: number;

  @ApiProperty({ example: 2 })
  @IsInt()
  @Min(1)
  questionCount!: number;

  @ApiProperty({ required: false, enum: ['RANDOM_SHUFFLED', 'FIXED_ORDER'] })
  @IsOptional()
  @IsIn(['RANDOM_SHUFFLED', 'FIXED_ORDER'])
  shuffleStrategy?: 'RANDOM_SHUFFLED' | 'FIXED_ORDER';
}

export class AutosaveQuizDto {
  @ApiProperty({ example: { 'qb-se301-1': 'B', 'qb-se301-2': 'A' } })
  @IsObject()
  answers!: Record<string, unknown>;
}

export class ImportParseQuizFileDto {
  @ApiProperty({ example: 'de-thi-se301.docx' })
  @IsString()
  @IsNotEmpty()
  fileName!: string;

  @ApiProperty({ required: false, description: 'Nội dung tệp .docx/.txt mã hóa Base64' })
  @IsOptional()
  @IsString()
  fileBase64?: string;

  @ApiProperty({ required: false, description: 'Văn bản thô (.txt) nếu gửi trực tiếp' })
  @IsOptional()
  @IsString()
  rawText?: string;
}

export class CreateQuizFromFileDto {
  @ApiProperty({ example: 'SE301-HK1-2026' })
  @IsString()
  @IsNotEmpty()
  courseOfferingId!: string;

  @ApiProperty({ example: 'HK1-2026' })
  @IsString()
  @IsNotEmpty()
  semesterId!: string;

  @ApiProperty({ example: 'Đề kiểm tra tổng hợp 5 dạng câu hỏi' })
  @IsString()
  @IsNotEmpty()
  title!: string;

  @ApiProperty({ example: 30 })
  @IsInt()
  @Min(1)
  durationMinutes!: number;

  @ApiProperty({ required: false, enum: ['RANDOM_SHUFFLED', 'FIXED_ORDER'] })
  @IsOptional()
  @IsIn(['RANDOM_SHUFFLED', 'FIXED_ORDER'])
  shuffleStrategy?: 'RANDOM_SHUFFLED' | 'FIXED_ORDER';

  @ApiProperty({ type: [Object] })
  @IsArray()
  questions!: ParsedQuestionDto[];
}

@ApiTags('Quizzes & Online Exams (Redis Write-Behind)')
@Controller('api/quizzes')
export class QuizController {
  constructor(
    private readonly service: QuizService,
    private readonly parser: QuizFileParserService,
  ) {}

  @Post('import-parse')
  @UseGuards(JwtAuthGuard, ScopedRbacGuard)
  @Roles(Role.ADMIN, Role.INSTRUCTOR)
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Phân tích cú pháp tệp câu hỏi .docx/.txt theo 5 dạng [SINGLE], [MULTI], [TF], [MATCH], [ORDER]',
  })
  public importParse(@Body() dto: ImportParseQuizFileDto) {
    return this.parser.parseFile(dto);
  }

  @Post('create-from-file')
  @UseGuards(JwtAuthGuard, ScopedRbacGuard)
  @Roles(Role.ADMIN, Role.INSTRUCTOR)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Lưu danh sách câu hỏi đã parse vào Ngân hàng và tạo Đề thi mới' })
  public createFromFile(@Body() dto: CreateQuizFromFileDto) {
    return this.service.createQuizFromParsedQuestions(dto);
  }

  @Get('question-bank')
  @UseGuards(JwtAuthGuard, ScopedRbacGuard)
  @Roles(Role.ADMIN, Role.INSTRUCTOR)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Danh sách ngân hàng câu hỏi' })
  public listBank(@Query('courseOfferingId') courseOfferingId?: string) {
    return this.service.listQuestionBank(courseOfferingId);
  }

  @Post('question-bank')
  @UseGuards(JwtAuthGuard, ScopedRbacGuard)
  @Roles(Role.ADMIN, Role.INSTRUCTOR)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Thêm câu hỏi vào ngân hàng đề thi' })
  public addQuestion(@Body() dto: CreateQuestionBankDto) {
    return this.service.addQuestion(dto);
  }

  @Get()
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Danh sách đề thi theo lớp học phần' })
  public listQuizzes(@Query('courseOfferingId') courseOfferingId?: string) {
    return this.service.listQuizzes(courseOfferingId);
  }

  @Post()
  @UseGuards(JwtAuthGuard, ScopedRbacGuard)
  @Roles(Role.ADMIN, Role.INSTRUCTOR)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Tạo đề thi mới (Strategy Pattern: xáo trộn câu hỏi & đáp án)' })
  public createQuiz(@Body() dto: CreateQuizDto) {
    return this.service.createQuiz(dto);
  }

  @Delete(':quizId')
  @UseGuards(JwtAuthGuard, ScopedRbacGuard)
  @Roles(Role.ADMIN, Role.INSTRUCTOR)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Xóa đề thi và các lượt làm bài liên quan (ADMIN/INSTRUCTOR)' })
  public deleteQuiz(@Param('quizId') quizId: string) {
    return this.service.deleteQuiz(quizId);
  }

  @Get('course/:courseOfferingId/attempts')
  @UseGuards(JwtAuthGuard, ScopedRbacGuard)
  @Roles(Role.ADMIN, Role.INSTRUCTOR)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Danh sách lịch sử làm bài & điểm thi (thang 10) của sinh viên trong lớp' })
  public listCourseAttempts(
    @Param('courseOfferingId') courseOfferingId: string,
    @Query('quizId') quizId?: string,
  ) {
    return this.service.listCourseAttempts(courseOfferingId, quizId);
  }

  @Get('course/:courseOfferingId/my-attempts')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Lịch sử làm bài và điểm số (thang 10) của chính sinh viên trong lớp' })
  public listMyAttempts(
    @Param('courseOfferingId') courseOfferingId: string,
    @Req() req: { user: JwtUserPayload },
  ) {
    return this.service.listMyAttempts(req.user.sub, courseOfferingId);
  }

  @Post(':quizId/start')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Bắt đầu làm bài thi (sinh đề ngẫu nhiên + đồng hồ đếm ngược Server)' })
  public startAttempt(
    @Param('quizId') quizId: string,
    @Req() req: { user: JwtUserPayload },
  ) {
    return this.service.startAttempt(quizId, req.user.sub, req.user.fullName, req.user.email);
  }

  @Post(':attemptId/autosave')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'QAS-3: Lưu nhanh đáp án vào Redis Hash exam:attempt:{attemptId} (Write-Behind)' })
  public autosave(
    @Param('attemptId') attemptId: string,
    @Body() dto: AutosaveQuizDto,
    @Req() req: { user: JwtUserPayload },
  ) {
    return this.service.autosave(attemptId, req.user.sub, dto.answers);
  }

  @Get(':attemptId/resume')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'QAS-3: Khôi phục phiên thi từ Redis + thời gian còn lại theo Server Clock (< 5s)' })
  public resume(
    @Param('attemptId') attemptId: string,
    @Req() req: { user: JwtUserPayload },
  ) {
    return this.service.resume(attemptId, req.user.sub);
  }

  @Post(':attemptId/submit')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Nộp bài thi, chấm điểm tự động và phát ExamSubmittedEvent' })
  public submit(
    @Param('attemptId') attemptId: string,
    @Req() req: { user: JwtUserPayload },
  ) {
    return this.service.submitAttempt(attemptId, req.user.sub, false);
  }
}

@Module({
  controllers: [QuizController],
  providers: [QuizRepository, QuizFileParserService, QuizService],
  exports: [QuizService, QuizFileParserService],
})
export class QuizModule {}
