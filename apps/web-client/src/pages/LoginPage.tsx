import React, { useState } from 'react';
import { GraduationCap, KeyRound, ShieldCheck, UserCheck } from 'lucide-react';
import { apiFetch } from '../lib/api';
import { AuthResponse, UserProfile } from '../types';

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

  const handleAuthResponse = (data: AuthResponse) => {
    if (data.requiresMfa && data.mfaChallengeId) {
      setMfaChallengeId(data.mfaChallengeId);
      setDevOtpPreview(data.devOtpPreview ?? null);
      if (data.devOtpPreview) setOtpCode(data.devOtpPreview);
      onToast('info', 'Yêu cầu xác thực MFA', 'Vui lòng nhập mã OTP 6 chữ số để tiếp tục.');
      return;
    }
    if (data.accessToken && data.user) {
      onToast('success', 'Đăng nhập thành công', `Xin chào ${data.user.fullName}`);
      onAuthenticated(data.accessToken, data.user);
    }
  };

  const handlePasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    let valid = true;
    if (!email.trim().toLowerCase().endsWith('@ictu.edu.vn')) {
      setEmailError('Email phải thuộc tên miền nhà trường (@ictu.edu.vn).');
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
          {mfaChallengeId ? (
            <form onSubmit={handleVerifyMfa} className="space-y-4">
              <div className="flex items-start gap-2.5 rounded-md border border-[#1E62B5]/30 bg-[#EFF6FF] p-3 text-xs text-slate-800">
                <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[#1E62B5]" />
                <div>
                  <div className="font-semibold text-[#1E62B5]">Xác thực bảo mật đa lớp (MFA)</div>
                  <p className="mt-0.5">
                    Nhập mã OTP 6 chữ số dành cho tài khoản Giảng viên/Quản trị viên.
                  </p>
                  {devOtpPreview && (
                    <div className="mt-1.5 font-mono text-sm font-bold text-slate-900">
                      Mã OTP (Dev Preview): {devOtpPreview}
                    </div>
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
                    Email nhà trường (@ictu.edu.vn)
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

              <button
                type="button"
                disabled={loading}
                onClick={() => handleSsoLogin(email.endsWith('@ictu.edu.vn') ? email : 'sv01@ictu.edu.vn')}
                className="mb-3 inline-flex w-full items-center justify-center gap-2 rounded-md border border-[#1E62B5] bg-[#EFF6FF] py-2 text-sm font-semibold text-[#1E62B5] hover:bg-[#1E62B5] hover:text-white transition-colors"
              >
                <UserCheck className="h-4 w-4" />
                Đăng nhập SSO Trường (ICTU SSO)
              </button>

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
