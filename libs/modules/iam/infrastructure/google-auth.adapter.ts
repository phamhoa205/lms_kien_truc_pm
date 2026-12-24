import {
  Injectable,
  Optional,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { OAuth2Client } from 'google-auth-library';
import { GoogleIdentityProfile, IGoogleAuthAdapter } from '../domain';

@Injectable()
export class GoogleAuthAdapter implements IGoogleAuthAdapter {
  private readonly oauthClient = new OAuth2Client();

  constructor(@Optional() private readonly config?: ConfigService) {}

  public async verifyIdToken(idToken: string): Promise<GoogleIdentityProfile> {
    const clientId = (
      this.config?.get<string>('GOOGLE_CLIENT_ID') ??
      process.env.GOOGLE_CLIENT_ID ??
      ''
    ).trim();

    if (!clientId) {
      throw new ServiceUnavailableException(
        'Chưa cấu hình GOOGLE_CLIENT_ID trên máy chủ.',
      );
    }

    try {
      const ticket = await this.oauthClient.verifyIdToken({
        idToken,
        audience: clientId,
      });
      const payload = ticket.getPayload();
      if (!payload || !payload.sub || !payload.email) {
        throw new UnauthorizedException('Google ID Token không chứa thông tin định danh hợp lệ.');
      }

      return {
        sub: payload.sub,
        email: payload.email.trim().toLowerCase(),
        name: payload.name?.trim() || payload.email.split('@')[0] || 'UniLMS Student',
        emailVerified: Boolean(payload.email_verified),
        picture: payload.picture,
      };
    } catch (err) {
      if (
        err instanceof ServiceUnavailableException ||
        err instanceof UnauthorizedException
      ) {
        throw err;
      }
      throw new UnauthorizedException(
        `Xác thực Google ID Token thất bại: ${(err as Error).message}`,
      );
    }
  }

  public async verifyAccessToken(accessToken: string): Promise<GoogleIdentityProfile> {
    const clientId = (
      this.config?.get<string>('GOOGLE_CLIENT_ID') ??
      process.env.GOOGLE_CLIENT_ID ??
      ''
    ).trim();

    if (!clientId) {
      throw new ServiceUnavailableException(
        'Chưa cấu hình GOOGLE_CLIENT_ID trên máy chủ.',
      );
    }

    try {
      const response = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
        headers: {
          Authorization: `Bearer ${accessToken.trim()}`,
        },
      });

      if (!response.ok) {
        throw new UnauthorizedException(
          `Google từ chối Access Token (HTTP ${response.status}). Vui lòng thử đăng nhập lại.`,
        );
      }

      const payload = (await response.json()) as {
        sub?: string;
        email?: string;
        name?: string;
        email_verified?: boolean;
        picture?: string;
      };

      if (!payload.sub || !payload.email) {
        throw new UnauthorizedException(
          'Google UserInfo không trả về thông tin định danh (sub/email) hợp lệ.',
        );
      }

      return {
        sub: payload.sub,
        email: payload.email.trim().toLowerCase(),
        name: payload.name?.trim() || payload.email.split('@')[0] || 'UniLMS Student',
        emailVerified: Boolean(payload.email_verified),
        picture: payload.picture,
      };
    } catch (err) {
      if (
        err instanceof ServiceUnavailableException ||
        err instanceof UnauthorizedException
      ) {
        throw err;
      }
      throw new UnauthorizedException(
        `Xác thực Google Access Token thất bại: ${(err as Error).message}`,
      );
    }
  }
}
