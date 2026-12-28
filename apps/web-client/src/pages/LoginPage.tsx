import React, { useCallback, useEffect, useRef, useState } from 'react';
import { GraduationCap, KeyRound, ShieldCheck } from 'lucide-react';
import { apiFetch } from '../lib/api';
import { AuthResponse, UserProfile } from '../types';

const GOOGLE_CLIENT_ID = (
  (import.meta.env.VITE_GOOGLE_CLIENT_ID as string | undefined) ?? ''
).trim();

interface PublicSystemConfig {
  googleOauthEnabled: boolean;
  allowedEmailDomain: string;
  googleAllowedDomains: string[];
  mfaRequiredForPrivileged: boolean;
  maintenanceMode: boolean;
}

function GoogleLogoSvg() {
  return (
    <svg className="h-4 w-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M23.49 12.27c0-.79-.07-1.54-.2-2.27H12v4.3h6.45a5.52 5.52 0 0 1-2.39 3.62v3h3.87c2.26-2.08 3.56-5.15 3.56-8.65z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.24 0 5.95-1.07 7.93-2.91l-3.87-3c-1.07.72-2.45 1.15-4.06 1.15-3.12 0-5.77-2.11-6.72-4.95H1.28v3.1A12 12 0 0 0 12 24z"
      />
      <path
        fill="#FBBC05"
        d="M5.28 14.29A7.2 7.2 0 0 1 4.9 12c0-.79.14-1.56.38-2.29v-3.1H1.28A12 12 0 0 0 0 12c0 1.94.46 3.77 1.28 5.39l4-3.1z"
      />
      <path
        fill="#EA4335"
        d="M12 4.77c1.76 0 3.34.61 4.58 1.8l3.44-3.44C17.95 1.19 15.24 0 12 0A12 12 0 0 0 1.28 6.61l4 3.1c.95-2.84 3.6-4.94 6.72-4.94z"
      />
    </svg>
  );
}

const DEMO_ACCOUNTS = [
  { label: 'Sinh viên: Lê Minh Tuấn', role: 'STUDENT', email: 'sv01@ictu.edu.vn' },
  { label: 'Giảng viên: TS. Nguyễn Văn A (MFA)', role: 'INSTRUCTOR', email: 'gv.nguyenvana@ictu.edu.vn' },
  { label: 'Giảng viên: ThS. Trần Thị B', role: 'INSTRUCTOR', email: 'gv.tranthib@ictu.edu.vn' },
  { label: 'Quản trị viên: Admin (MFA)', role: 'ADMIN', email: 'admin@ictu.edu.vn' },
];

export function LoginPage({
  onAuthenticated,
  onToast,
}: {
  onAuthenticated: (token: string, user: UserProfile) => void;
  onToast: (type: 'success' | 'error' | 'info', title: string, message?: string) => void;
}) {
  const [email, setEmail] = useState('sv01@ictu.edu.vn');
  const [password, setPassword] = useState('Ictu@2026');
  const [emailError, setEmailError] = useState<string | null>(null);
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [otpCode, setOtpCode] = useState('');
  const [otpError, setOtpError] = useState<string | null>(null);
  const [mfaChallengeId, setMfaChallengeId] = useState<string | null>(null);
  const [devOtpPreview, setDevOtpPreview] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);
  const [googleError, setGoogleError] = useState<string | null>(null);
  const [publicConfig, setPublicConfig] = useState<PublicSystemConfig>({
    googleOauthEnabled: true,
    allowedEmailDomain: 'ictu.edu.vn',
    googleAllowedDomains: ['ictu.edu.vn'],
    mfaRequiredForPrivileged: false,
    maintenanceMode: false,
  });
  const handledOAuthHashRef = useRef(false);

  useEffect(() => {
    let active = true;
    apiFetch<PublicSystemConfig>('/api/v1/iam/auth/public-config')
      .then((res) => {
        if (active && res.data) {
          setPublicConfig(res.data);
        }
      })
      .catch(() => {
        // keep safe defaults if backend is offline
      });
    return () => {
      active = false;
    };
  }, []);

  const handleAuthResponse = useCallback(
    (data: AuthResponse) => {
      const mfaNeeded = Boolean(data.requiresMfa || (data as { mfaRequired?: boolean }).mfaRequired);
      if (mfaNeeded && data.mfaChallengeId) {
        const otpHint = data.devOtp ?? data.devOtpPreview ?? null;
        setMfaChallengeId(data.mfaChallengeId);
        setDevOtpPreview(otpHint);
        if (otpHint) setOtpCode(otpHint);
        onToast(
          'info',
          'Yêu cầu xác thực MFA',
          otpHint
            ? 'Đã hiển thị mã OTP thử nghiệm cho Demo.'
            : 'Mã OTP 6 chữ số đã được gửi tới email của bạn.',
        );
        return;
      }
      if (data.accessToken && data.user) {
        onToast('success', 'Đăng nhập thành công', `Xin chào ${data.user.fullName}`);
        onAuthenticated(data.accessToken, data.user);
      }
    },
    [onAuthenticated, onToast],
  );

  const handleGoogleAccessToken = useCallback(
    async (accessToken: string) => {
      setGoogleError(null);
      setGoogleLoading(true);
      setLoading(true);
      try {
        const res = await apiFetch<AuthResponse>('/api/v1/iam/auth/google', {
          method: 'POST',
          body: { accessToken },
        });
        handleAuthResponse(res.data);
      } catch (err) {
        const message = (err as Error).message || 'Đăng nhập Google thất bại.';
        setGoogleError(message);
        onToast('error', 'Đăng nhập Google thất bại', message);
      } finally {
        setGoogleLoading(false);
        setLoading(false);
      }
    },
    [handleAuthResponse, onToast],
  );

  useEffect(() => {
    if (handledOAuthHashRef.current) return;
    const rawHash = window.location.hash;
    if (!rawHash || rawHash.length <= 1) return;

    const hashParams = new URLSearchParams(rawHash.slice(1));
    const accessToken = hashParams.get('access_token');
    const oauthError = hashParams.get('error');
    const oauthErrorDesc = hashParams.get('error_description');

    if (!accessToken && !oauthError) return;
    handledOAuthHashRef.current = true;

    // Clean OAuth fragment from address bar immediately
    window.history.replaceState(null, '', window.location.pathname + window.location.search);

    if (oauthError) {
      const msg =
        oauthError === 'access_denied'
          ? 'Bạn đã hủy đăng nhập Google hoặc tài khoản chưa được cấp quyền truy cập.'
          : oauthErrorDesc || `Google OAuth lỗi: ${oauthError}`;
      setGoogleError(msg);
      onToast('error', 'Đăng nhập Google thất bại', msg);
      return;
    }

    if (accessToken) {
      void handleGoogleAccessToken(accessToken);
    }
  }, [handleGoogleAccessToken, onToast]);

  const handleGoogleButtonClick = () => {
    setGoogleError(null);
    if (!GOOGLE_CLIENT_ID) {
      setGoogleError('Chưa cấu hình biến môi trường VITE_GOOGLE_CLIENT_ID.');
      return;
    }

    setGoogleLoading(true);
    const params = new URLSearchParams({
      client_id: GOOGLE_CLIENT_ID,
      redirect_uri: window.location.origin,
      response_type: 'token',
      scope: 'openid email profile',
      prompt: 'select_account',
    });
    window.location.href = `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`;
  };

  const handlePasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    let valid = true;
    const expectedDomain = publicConfig.allowedEmailDomain || 'ictu.edu.vn';
    if (!email.trim().toLowerCase().endsWith(`@${expectedDomain}`)) {
      setEmailError(`Email phải thuộc tên miền nhà trường (@${expectedDomain}).`);
      valid = false;
    } else {
      setEmailError(null);
    }

    if (password.trim().length < 6) {
      setPasswordError('Mật khẩu phải có ít nhất 6 ký tự.');
      valid = false;
    } else {
      setPasswordError(null);
    }

    if (!valid) return;

    setLoading(true);
    try {
      const res = await apiFetch<AuthResponse>('/api/v1/iam/auth/login', {
        method: 'POST',
        body: { email, password },
      });
      handleAuthResponse(res.data);
    } catch (err) {
      onToast('error', 'Đăng nhập thất bại', (err as Error).message);
    } finally {
      setLoading(false);
    }
  };

  const handleSsoLogin = async (targetEmail: string) => {
    setLoading(true);
    try {
      const res = await apiFetch<AuthResponse>('/api/v1/iam/auth/sso-mock', {
        method: 'POST',
        body: { email: targetEmail },
      });
      handleAuthResponse(res.data);
    } catch (err) {
      onToast('error', 'Đăng nhập SSO thất bại', (err as Error).message);
    } finally {
      setLoading(false);
    }
  };

  const handleVerifyMfa = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!/^\d{6}$/.test(otpCode.trim())) {
      setOtpError('Mã OTP phải gồm đúng 6 chữ số.');
      return;
    }
    setOtpError(null);
    if (!mfaChallengeId) return;

    setLoading(true);
    try {
      const res = await apiFetch<AuthResponse>('/api/v1/iam/auth/mfa/verify', {
        method: 'POST',
        body: { mfaChallengeId, otpCode: otpCode.trim() },
      });
      handleAuthResponse(res.data);
    } catch (err) {
      setOtpError((err as Error).message);
      onToast('error', 'Xác thực OTP thất bại', (err as Error).message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex min-h-screen flex-col justify-center bg-[#F8FAFC] px-4 py-8">
      <div className="mx-auto w-full max-w-md">
        <div className="mb-6 flex flex-col items-center text-center">
          <div className="flex h-12 w-12 items-center justify-center rounded-lg bg-[#1E62B5] text-white">
            <GraduationCap className="h-7 w-7" />
          </div>
          <h1 className="mt-3 text-2xl font-bold text-slate-900">UniLMS — Cổng Học tập Đại học</h1>
          <p className="mt-1 text-sm text-slate-600">
            Trường Đại học Công nghệ Thông tin &amp; Truyền thông (ICTU)
          </p>
        </div>

        <div className="rounded-lg border border-[#E2E8F0] bg-white p-6 shadow-sm">
          {publicConfig.maintenanceMode && (
            <div className="mb-4 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900">
              <strong>Hệ thống đang bảo trì:</strong> Tạm dừng các thao tác ghi đối với người dùng không phải Quản trị viên.
            </div>
          )}
          {mfaChallengeId ? (
            <form onSubmit={handleVerifyMfa} className="space-y-4">
              <div className="flex items-start gap-2.5 rounded-md border border-[#1E62B5]/30 bg-[#EFF6FF] p-3 text-xs text-slate-800">
                <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[#1E62B5]" />
                <div>
                  <div className="font-semibold text-[#1E62B5]">Xác thực bảo mật đa lớp (MFA)</div>
                  <p className="mt-0.5">
                    Nhập mã OTP 6 chữ số dành cho tài khoản Giảng viên/Quản trị viên.
                  </p>
                  {devOtpPreview ? (
                    <div className="mt-1.5 rounded border border-[#1E62B5]/30 bg-white px-2.5 py-1.5 font-mono text-xs font-bold text-[#1E62B5]">
                      [Mã OTP thử nghiệm cho Demo]: {devOtpPreview}
                    </div>
                  ) : (
                    <p className="mt-1 text-[11px] text-slate-600">
                      Mã OTP 6 chữ số đã được gửi tới email của tài khoản. Vui lòng kiểm tra hộp thư đến.
                    </p>
                  )}
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700">Mã OTP 6 chữ số</label>
                <input
                  type="text"
                  maxLength={6}
                  value={otpCode}
                  onChange={(e) => setOtpCode(e.target.value)}
                  placeholder="123456"
                  className="mt-1 w-full rounded-md border border-[#E2E8F0] px-3 py-2 text-center font-mono text-lg tracking-widest focus:border-[#1E62B5] focus:outline-none"
                />
                {otpError && <p className="mt-1 text-xs text-red-600">{otpError}</p>}
              </div>

              <button
                type="submit"
                disabled={loading}
                className="w-full rounded-md bg-[#1E62B5] py-2 text-sm font-semibold text-white hover:bg-[#174E93] disabled:opacity-50"
              >
                {loading ? 'Đang xác thực...' : 'Xác thực OTP'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setMfaChallengeId(null);
                  setDevOtpPreview(null);
                  setOtpCode('');
                }}
                className="w-full py-1 text-xs font-medium text-slate-500 hover:text-slate-700"
              >
                Quay lại màn hình đăng nhập
              </button>
            </form>
          ) : (
            <>
              <form onSubmit={handlePasswordSubmit} className="space-y-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700">
                    Email nhà trường (@{publicConfig.allowedEmailDomain || 'ictu.edu.vn'})
                  </label>
                  <input
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="sv01@ictu.edu.vn"
                    className={`mt-1 w-full rounded-md border px-3 py-2 text-sm focus:outline-none ${
                      emailError
                        ? 'border-red-500 focus:border-red-600'
                        : 'border-[#E2E8F0] focus:border-[#1E62B5]'
                    }`}
                  />
                  {emailError && <p className="mt-1 text-xs text-red-600">{emailError}</p>}
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700">Mật khẩu</label>
                  <input
                    type="password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className={`mt-1 w-full rounded-md border px-3 py-2 text-sm focus:outline-none ${
                      passwordError
                        ? 'border-red-500 focus:border-red-600'
                        : 'border-[#E2E8F0] focus:border-[#1E62B5]'
                    }`}
                  />
                  {passwordError && <p className="mt-1 text-xs text-red-600">{passwordError}</p>}
                </div>

                <button
                  type="submit"
                  disabled={loading}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-md bg-[#1E62B5] py-2 text-sm font-semibold text-white hover:bg-[#174E93] disabled:opacity-50"
                >
                  <KeyRound className="h-4 w-4" />
                  {loading ? 'Đang đăng nhập...' : 'Đăng nhập bằng tài khoản ICTU'}
                </button>
              </form>

              <div className="my-4 flex items-center gap-3">
                <div className="h-px flex-1 bg-[#E2E8F0]" />
                <span className="text-[11px] font-medium uppercase text-slate-400">
                  SSO &amp; Tài khoản mẫu
                </span>
                <div className="h-px flex-1 bg-[#E2E8F0]" />
              </div>

              <div className="mb-3 space-y-2">
                {!publicConfig.googleOauthEnabled ? (
                  <div className="rounded-lg border border-dashed border-slate-200 bg-[#F8FAFC] px-3 py-2 text-center">
                    <button
                      type="button"
                      disabled
                      className="inline-flex w-full cursor-not-allowed items-center justify-center gap-2.5 rounded-lg border border-slate-200 bg-white py-2 text-sm font-semibold text-slate-400"
                    >
                      <GoogleLogoSvg />
                      <span>Google</span>
                    </button>
                    <p className="mt-1.5 text-[11px] text-slate-500">
                      Đăng nhập Google hiện đang tạm tắt bởi Quản trị viên.
                    </p>
                  </div>
                ) : GOOGLE_CLIENT_ID ? (
                  <>
                    <button
                      type="button"
                      disabled={loading || googleLoading}
                      onClick={handleGoogleButtonClick}
                      className="inline-flex w-full items-center justify-center gap-2.5 rounded-lg border border-slate-200 bg-white py-2.5 text-sm font-semibold text-slate-700 shadow-sm transition-colors hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-60"
                    >
                      <GoogleLogoSvg />
                      <span>{googleLoading ? 'Đang chuyển hướng Google...' : 'Google'}</span>
                    </button>
                    {googleError && (
                      <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                        <span className="font-semibold">Lỗi đăng nhập Google:</span> {googleError}
                      </div>
                    )}
                  </>
                ) : (
                  <div className="rounded-lg border border-dashed border-slate-200 bg-[#F8FAFC] px-3 py-2 text-center">
                    <button
                      type="button"
                      disabled
                      className="inline-flex w-full cursor-not-allowed items-center justify-center gap-2.5 rounded-lg border border-slate-200 bg-white py-2 text-sm font-semibold text-slate-400"
                    >
                      <GoogleLogoSvg />
                      <span>Google</span>
                    </button>
                    <p className="mt-1.5 text-[11px] text-slate-500">
                      Chưa cấu hình <code className="font-mono">VITE_GOOGLE_CLIENT_ID</code> — có thể dùng form ICTU hoặc tài khoản mẫu bên dưới.
                    </p>
                  </div>
                )}
              </div>

              <div className="rounded-md border border-[#E2E8F0] bg-[#F8FAFC] p-3">
                <div className="mb-2 text-xs font-semibold text-slate-700">
                  Đăng nhập nhanh tài khoản mẫu (Demo):
                </div>
                <div className="grid gap-1.5">
                  {DEMO_ACCOUNTS.map((acc) => (
                    <button
                      key={acc.email}
                      type="button"
                      disabled={loading}
                      onClick={() => handleSsoLogin(acc.email)}
                      className="flex items-center justify-between rounded border border-[#E2E8F0] bg-white px-2.5 py-1.5 text-left text-xs hover:border-[#1E62B5] hover:bg-[#EFF6FF]"
                    >
                      <span className="font-medium text-slate-800">{acc.label}</span>
                      <span className="rounded bg-[#F8FAFC] px-1.5 py-0.5 font-mono text-[10px] text-slate-500">
                        {acc.role}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
