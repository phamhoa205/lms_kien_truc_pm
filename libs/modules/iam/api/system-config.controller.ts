import { Body, Controller, Get, Put, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiProperty, ApiTags } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { ArrayMinSize, IsArray, IsNotEmpty, IsString, ValidateNested } from 'class-validator';
import {
  JwtAuthGuard,
  JwtUserPayload,
  Role,
  Roles,
  ScopedRbacGuard,
} from '@unilms/building-blocks/security';
import { SystemConfigService } from '../application';

export class UpdateSystemConfigItemDto {
  @ApiProperty({ example: 'max_upload_size_mb' })
  @IsString()
  @IsNotEmpty()
  configKey!: string;

  @ApiProperty({ example: '15' })
  @IsString()
  @IsNotEmpty()
  configValue!: string;
}

export class UpdateSystemConfigsDto {
  @ApiProperty({ type: [UpdateSystemConfigItemDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => UpdateSystemConfigItemDto)
  items!: UpdateSystemConfigItemDto[];
}

@ApiTags('Admin System Configs')
@Controller('api/admin/configs')
@UseGuards(JwtAuthGuard, ScopedRbacGuard)
@Roles(Role.ADMIN)
@ApiBearerAuth()
export class SystemConfigController {
  constructor(private readonly configService: SystemConfigService) {}

  @Get()
  @ApiOperation({ summary: 'Lấy toàn bộ cấu hình hệ thống (iam_schema.system_configs, chỉ ADMIN)' })
  public listConfigs() {
    return this.configService.listConfigs();
  }

  @Put()
  @ApiOperation({ summary: 'Cập nhật cấu hình hệ thống & ghi SecurityAuditLogs (chỉ ADMIN)' })
  public updateConfigs(
    @Body() dto: UpdateSystemConfigsDto,
    @Req() req: { user: JwtUserPayload; ip?: string; headers?: Record<string, string> },
  ) {
    const ip = req.headers?.['x-forwarded-for']?.split(',')[0]?.trim() ?? req.ip ?? '127.0.0.1';
    const userAgent = req.headers?.['user-agent'] ?? null;
    return this.configService.updateConfigs(dto.items, req.user, { ip, userAgent });
  }
}
