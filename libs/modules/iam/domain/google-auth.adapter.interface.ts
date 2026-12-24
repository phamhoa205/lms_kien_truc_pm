export const GOOGLE_AUTH_ADAPTER_TOKEN = Symbol('UNILMS_IAM_GOOGLE_AUTH_ADAPTER');

export interface GoogleIdentityProfile {
  sub: string;
  email: string;
  name: string;
  emailVerified: boolean;
  picture?: string;
}

/**
 * Adapter Pattern / Anti-Corruption Layer:
 * Decouples IAM application logic from google-auth-library / Google OIDC protocol details.
 */
export interface IGoogleAuthAdapter {
  verifyIdToken(idToken: string): Promise<GoogleIdentityProfile>;
  verifyAccessToken?(accessToken: string): Promise<GoogleIdentityProfile>;
}
