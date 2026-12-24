import { ApiProperty } from '@nestjs/swagger';
import {
  IsBoolean,
  IsEmail,
  IsEnum,
  IsNotEmpty,
  IsOptional,
  IsString,
  Length,
  Matches,
} from 'class-validator';
import { Role } from '@unilms/building-blocks/security';

export class LoginDto {
  @ApiProperty({ example: 'gv.nguyenvana@ictu.edu.vn' })
  @IsEmail()
  @Matches(/@ictu\.edu\.vn$/i, {
    message: 'Email phải thuộc tên miền trường @ictu.edu.vn',
  })
  email!: string;

  @ApiProperty({ example: 'Ictu@2026' })
  @IsString()
  @IsNotEmpty()
  password!: string;
}

export class SsoMockLoginDto {
  @ApiProperty({
    example: 'sv01@ictu.edu.vn',
    description: 'Email @ictu.edu.vn dùng để mô phỏng Đăng nhập SSO Trường',
  })
  @IsEmail()
  @Matches(/@ictu\.edu\.vn$/i, {
    message: 'Email SSO phải thuộc tên miền @ictu.edu.vn',
  })
  email!: string;
}

export class GoogleLoginDto {
  @ApiProperty({
    required: false,
    description: 'Google OIDC ID Token (credential) trả về từ Google Identity Services',
  })
  @IsOptional()
  @IsString()
  idToken?: string;

  @ApiProperty({
    required: false,
    description: 'Google OAuth 2.0 Access Token trả về từ initTokenClient (select_account)',
  })
  @IsOptional()
  @IsString()
  accessToken?: string;
}

export class VerifyMfaDto {
  @ApiProperty({ example: 'f2a8b1c4-0000-4000-8000-123456789abc' })
  @IsString()
  @IsNotEmpty()
  mfaChallengeId!: string;

  @ApiProperty({ example: '123456', description: 'Mã OTP 6 chữ số' })
  @IsString()
  @Length(6, 6)
  @Matches(/^\d{6}$/, { message: 'OTP phải gồm đúng 6 chữ số' })
  otpCode!: string;
}

export class ToggleMfaDto {
  @ApiProperty({ example: true })
  @IsBoolean()
  enabled!: boolean;
}

export class AssignScopedRoleDto {
  @ApiProperty({ example: '33333333-3333-4333-8333-333333333301' })
  @IsString()
  @IsNotEmpty()
  userId!: string;

  @ApiProperty({ enum: Role, example: Role.STUDENT })
  @IsEnum(Role)
  role!: Role;

  @ApiProperty({ example: 'HK1-2026' })
  @IsString()
  @IsNotEmpty()
  semesterId!: string;

  @ApiProperty({ example: 'SE301-HK1-2026' })
  @IsString()
  @IsNotEmpty()
  courseOfferingId!: string;
}
