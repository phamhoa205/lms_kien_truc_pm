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
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiProperty, ApiTags } from '@nestjs/swagger';
import {
  IsArray,
  IsBoolean,
  IsNotEmpty,
  IsOptional,
  IsString,
} from 'class-validator';
import {
  JwtAuthGuard,
  JwtUserPayload,
  Role,
  Roles,
  ScopedRbacGuard,
} from '@unilms/building-blocks/security';
import { ForumService } from '../application';
import { ForumRepository } from '../infrastructure';

export class CreateTopicDto {
  @ApiProperty({ example: 'SE301-HK1-2026' })
  @IsString()
  @IsNotEmpty()
  courseOfferingId!: string;

  @ApiProperty({ example: 'HK1-2026' })
  @IsString()
  @IsNotEmpty()
  semesterId!: string;

  @ApiProperty({ example: 'Hỏi đáp về Presigned PUT URL & SHA-256' })
  @IsString()
  @IsNotEmpty()
  title!: string;

  @ApiProperty({ example: 'Em cần tính SHA-256 trên trình duyệt bằng Web Crypto API như thế nào ạ?' })
  @IsString()
  @IsNotEmpty()
  body!: string;

  @ApiProperty({ required: false, example: ['assignment', 's3'] })
  @IsOptional()
  @IsArray()
  tags?: string[];
}

export class AddReplyDto {
  @ApiProperty({ example: 'Bạn dùng crypto.subtle.digest("SHA-256", arrayBuffer) nhé!' })
  @IsString()
  @IsNotEmpty()
  body!: string;
}

export class PinTopicDto {
  @ApiProperty({ example: true })
  @IsBoolean()
  isPinned!: boolean;
}

@ApiTags('Forum')
@Controller('api/forum')
export class ForumController {
  constructor(private readonly service: ForumService) {}

  @Get('topics')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Danh sách chủ đề thảo luận theo lớp học phần (lọc theo tag)' })
  public listTopics(
    @Query('courseOfferingId') courseOfferingId: string,
    @Query('tag') tag?: string,
  ) {
    return this.service.listTopics(courseOfferingId, tag);
  }

  @Post('topics')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Tạo chủ đề thảo luận mới' })
  public createTopic(
    @Req() req: { user: JwtUserPayload },
    @Body() dto: CreateTopicDto,
  ) {
    return this.service.createTopic(req.user, dto);
  }

  @Post('topics/:id/replies')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Trả lời chủ đề thảo luận (phát ForumRepliedEvent)' })
  public addReply(
    @Param('id') topicId: string,
    @Req() req: { user: JwtUserPayload },
    @Body() dto: AddReplyDto,
  ) {
    return this.service.addReply(topicId, req.user, dto.body);
  }

  @Post('topics/:id/upvote')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Bình chọn chủ đề hữu ích' })
  public upvote(@Param('id') topicId: string) {
    return this.service.upvoteTopic(topicId);
  }

  @Patch('topics/:id/pin')
  @UseGuards(JwtAuthGuard, ScopedRbacGuard)
  @Roles(Role.ADMIN, Role.INSTRUCTOR)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Giảng viên/Admin ghim hoặc bỏ ghim bài viết' })
  public togglePin(@Param('id') topicId: string, @Body() dto: PinTopicDto) {
    return this.service.togglePin(topicId, dto.isPinned);
  }

  @Delete('topics/:id')
  @UseGuards(JwtAuthGuard, ScopedRbacGuard)
  @Roles(Role.ADMIN, Role.INSTRUCTOR)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Xóa chủ đề thảo luận' })
  public deleteTopic(@Param('id') topicId: string) {
    return this.service.deleteTopic(topicId);
  }
}

@Module({
  controllers: [ForumController],
  providers: [ForumRepository, ForumService],
  exports: [ForumService],
})
export class ForumModule {}
