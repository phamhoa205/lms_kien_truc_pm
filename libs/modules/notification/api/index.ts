import {
  Controller,
  Get,
  Global,
  Module,
  Param,
  Patch,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard, JwtUserPayload } from '@unilms/building-blocks/security';
import { NotificationService } from '../application';
import { EMAIL_ADAPTER_TOKEN } from '../domain';
import { NotificationRepository, SmtpEmailAdapter } from '../infrastructure';

@ApiTags('Notifications')
@Controller('api/notifications')
export class NotificationController {
  constructor(private readonly service: NotificationService) {}

  @Get('me')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Danh sách thông báo realtime/polling của người dùng hiện tại' })
  public listMine(@Req() req: { user: JwtUserPayload }) {
    return this.service.listForUser(req.user.sub);
  }

  @Patch(':id/read')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Đánh dấu đã đọc thông báo' })
  public markRead(
    @Param('id') id: string,
    @Req() req: { user: JwtUserPayload },
  ) {
    return this.service.markAsRead(id, req.user.sub);
  }
}

@Global()
@Module({
  controllers: [NotificationController],
  providers: [
    NotificationRepository,
    NotificationService,
    {
      provide: EMAIL_ADAPTER_TOKEN,
      useClass: SmtpEmailAdapter,
    },
  ],
  exports: [NotificationService, EMAIL_ADAPTER_TOKEN],
})
export class NotificationModule {}
