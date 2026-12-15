import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  Building2,
  Check,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Lock,
  LogOut,
  Mail,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  User as UserIcon,
  WifiOff,
  Wrench,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { ROLE_LABELS } from '../lib/automotiveSeeds';
import { useAppRoute } from '../lib/router';
import { MentoryLogoMark } from '../components/layout/AppShell';
import { Modal } from '../components/ui/Modal';
import { PWAInstallButton } from '../components/ui/PWAInstallButton';
import { ThemeToggle } from '../components/ui/ThemeToggle';

type AuthScreenMode = 'login' | 'signup' | 'forgot';

function GoogleMark() {
  return (
    <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24z"
      />
      <path
        fill="#FBBC05"
        d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14z"
      />
      <path
        fill="#EA4335"
        d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96z"
      />
    </svg>
  );
}

function AppleMark() {
  return (
    <svg className="w-4 h-4 shrink-0 fill-current" viewBox="0 0 24 24" aria-hidden="true">
      <path d="M16.365 1.43c0 1.14-.493 2.27-1.177 3.08-.744.9-1.99 1.57-2.987 1.57-.12 0-.23-.02-.3-.03-.01-.06-.04-.22-.04-.39 0-1.15.572-2.27 1.206-2.98.804-.94 2.142-1.64 3.248-1.68.03.13.05.28.05.43zm4.565 15.71c-.03.07-.463 1.58-1.518 3.12-.945 1.34-1.94 2.71-3.43 2.71-1.517 0-1.9-.88-3.63-.88-1.698 0-2.302.91-3.67.91-1.377 0-2.332-1.26-3.428-2.8-1.287-1.82-2.323-4.63-2.323-7.28 0-4.28 2.797-6.55 5.552-6.55 1.448 0 2.675.95 3.6.95.865 0 2.222-1.01 3.902-1.01.613 0 2.886.06 4.374 2.19-.13.09-2.383 1.37-2.383 4.19 0 3.26 2.854 4.42 2.955 4.45z" />
    </svg>
  );
}

function evaluatePasswordStrength(pw: string): {
  score: number;
  label: 'Weak' | 'Fair' | 'Good' | 'Strong';
  colorClass: string;
  checks: { length: boolean; upper: boolean; lower: boolean; number: boolean; symbol: boolean };
} {
  const checks = {
    length: pw.length >= 8,
    upper: /[A-Z]/.test(pw),
    lower: /[a-z]/.test(pw),
    number: /[0-9]/.test(pw),
    symbol: /[^A-Za-z0-9]/.test(pw),
  };
  let points = 0;
  if (checks.length) points += 1;
  if (checks.upper) points += 1;
  if (checks.lower) points += 1;
  if (checks.number) points += 1;
  if (checks.symbol) points += 1;

  if (points <= 2) {
    return { score: points, label: 'Weak', colorClass: 'bg-red-500', checks };
  }
  if (points === 3) {
    return { score: points, label: 'Fair', colorClass: 'bg-amber-500', checks };
  }
  if (points === 4) {
    return { score: points, label: 'Good', colorClass: 'bg-blue-600', checks };
  }
  return { score: points, label: 'Strong', colorClass: 'bg-emerald-600', checks };
}

export function AuthGatePage() {
  const {
    firebaseUser,
    userProfile,
    organization,
    platformSettings,
    isBootstrappedAdmin,
    isPlatformAdmin,
    needsEmailVerification,
    pendingInvitation,
    pendingCredentialLink,
    authError,
    profileLoading,
    clearAuthError,
    clearPendingCredentialLink,
    registerWithEmail,
    signInWithEmail,
    signInWithGoogle,
    signInWithApple,
    sendResetPassword,
    resendVerificationEmail,
    refreshAuthUser,
    logout,
    initializeWorkspace,
    acceptPendingInvitation,
    refreshWorkspaceData,
  } = useAuth();

  const { route, navigate } = useAppRoute();

  const mode: AuthScreenMode =
    route.kind === 'signup' ? 'signup' : route.kind === 'forgot_password' ? 'forgot' : 'login';

  // Sign-In Form State
  const [loginEmail, setLoginEmail] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [rememberMe, setRememberMe] = useState(true);
  const [showLoginPw, setShowLoginPw] = useState(false);

  // Sign-Up Form State
  const [fullName, setFullName] = useState('');
  const [signupEmail, setSignupEmail] = useState('');
  const [signupPassword, setSignupPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showSignupPw, setShowSignupPw] = useState(false);
  const [showConfirmPw, setShowConfirmPw] = useState(false);
  const [acceptTerms, setAcceptTerms] = useState(false);
  const [acceptPrivacy, setAcceptPrivacy] = useState(false);
  const [legalModal, setLegalModal] = useState<'terms' | 'privacy' | null>(null);

  // Forgot Password State
  const [resetEmail, setResetEmail] = useState('');
  const [resetSent, setResetSent] = useState(false);

  // Verification State
  const [resendCooldown, setResendCooldown] = useState(0);
  const [verifyNotice, setVerifyNotice] = useState<string | null>(null);

  // Onboarding Form State
  const [businessName, setBusinessName] = useState('Dar Auto Spares Ltd');
  const [phone, setPhone] = useState('');
  const [city, setCity] = useState('Dar es Salaam');
  const [country, setCountry] = useState('Tanzania');
  const [address, setAddress] = useState('');

  // Shared UI State
  const [submitting, setSubmitting] = useState(false);
  const [oauthSubmitting, setOauthSubmitting] = useState<'google' | 'apple' | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [isOnline, setIsOnline] = useState(() =>
    typeof navigator === 'undefined' ? true : navigator.onLine,
  );
  const submitGuardRef = useRef(false);

  useEffect(() => {
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  useEffect(() => {
    setFormError(null);
    clearAuthError();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [route.kind]);

  // Auto-check email verification when user returns to this tab after clicking the link
  useEffect(() => {
    if (!firebaseUser || firebaseUser.emailVerified) return;
    const onFocusOrVisible = () => {
      if (document.visibilityState === 'visible' && navigator.onLine) {
        void refreshAuthUser().catch(() => {});
      }
    };
    window.addEventListener('focus', onFocusOrVisible);
    document.addEventListener('visibilitychange', onFocusOrVisible);
    return () => {
      window.removeEventListener('focus', onFocusOrVisible);
      document.removeEventListener('visibilitychange', onFocusOrVisible);
    };
  }, [firebaseUser, refreshAuthUser]);

  useEffect(() => {
    if (resendCooldown <= 0) return;
    const timer = window.setInterval(() => {
      setResendCooldown((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [resendCooldown]);

  const strength = useMemo(() => evaluatePasswordStrength(signupPassword), [signupPassword]);

  const switchMode = (nextMode: AuthScreenMode) => {
    setFormError(null);
    clearAuthError();
    setResetSent(false);
    if (nextMode === 'signup') navigate('/signup');
    else if (nextMode === 'forgot') navigate('/forgot-password');
    else navigate('/login');
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitGuardRef.current || submitting) return;
    const cleanEmail = loginEmail.trim().toLowerCase();
    if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      setFormError('Please enter a valid email address.');
      return;
    }
    if (!loginPassword) {
      setFormError('Please enter your password.');
      return;
    }

    submitGuardRef.current = true;
    setSubmitting(true);
    setFormError(null);
    try {
      await signInWithEmail({ email: cleanEmail, password: loginPassword, rememberMe });
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Unable to sign in.');
    } finally {
      submitGuardRef.current = false;
      setSubmitting(false);
    }
  };

  const handleSignup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitGuardRef.current || submitting) return;
    const cleanName = fullName.trim();
    const cleanEmail = signupEmail.trim().toLowerCase();

    if (cleanName.length < 2) {
      setFormError('Please enter your full name.');
      return;
    }
    if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      setFormError('Please enter a valid email address.');
      return;
    }
    if (signupPassword.length < 8) {
      setFormError('Password must be at least 8 characters long.');
      return;
    }
    if (
      platformSettings.requireStrongPasswords !== false &&
      (!strength.checks.upper || !strength.checks.lower || !strength.checks.number)
    ) {
      setFormError('Password must contain uppercase, lowercase, and numeric characters.');
      return;
    }
    if (signupPassword !== confirmPassword) {
      setFormError('Password and confirmation password do not match.');
      return;
    }
    if (!acceptTerms || !acceptPrivacy) {
      setFormError(
        'You must accept both the Terms and Conditions and Privacy Policy to create an account.',
      );
      return;
    }

    submitGuardRef.current = true;
    setSubmitting(true);
    setFormError(null);
    try {
      await registerWithEmail({
        fullName: cleanName,
        email: cleanEmail,
        password: signupPassword,
      });
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Unable to create account.');
    } finally {
      submitGuardRef.current = false;
      setSubmitting(false);
    }
  };

  const handleForgotPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitGuardRef.current || submitting) return;
    const cleanEmail = resetEmail.trim().toLowerCase();
    if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      setFormError('Please enter a valid email address.');
      return;
    }

    submitGuardRef.current = true;
    setSubmitting(true);
    setFormError(null);
    try {
      await sendResetPassword(cleanEmail);
      setResetSent(true);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Unable to send reset email.');
    } finally {
      submitGuardRef.current = false;
      setSubmitting(false);
    }
  };

  const handleGoogleAuth = async () => {
    if (submitting || oauthSubmitting) return;
    setFormError(null);
    setOauthSubmitting('google');
    try {
      await signInWithGoogle();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Google sign-in failed.');
    } finally {
      setOauthSubmitting(null);
    }
  };

  const handleAppleAuth = async () => {
    if (submitting || oauthSubmitting) return;
    setFormError(null);
    setOauthSubmitting('apple');
    try {
      await signInWithApple();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Apple sign-in failed.');
    } finally {
      setOauthSubmitting(null);
    }
  };

  const handleInitBusiness = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!businessName.trim()) {
      setFormError('Business name is required.');
      return;
    }
    setFormError(null);
    setSubmitting(true);
    try {
      await initializeWorkspace({ businessName, phone, city, country, address });
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed to initialize business workspace.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleAcceptInvite = async () => {
    setFormError(null);
    setSubmitting(true);
    try {
      await acceptPendingInvitation();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed to accept invitation.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleResendVerification = async () => {
    if (resendCooldown > 0) return;
    setFormError(null);
    setVerifyNotice(null);
    setSubmitting(true);
    try {
      await resendVerificationEmail();
      setResendCooldown(60);
      setVerifyNotice('A new verification link has been sent to your email address.');
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Could not resend verification email.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleCheckVerification = async () => {
    setFormError(null);
    setVerifyNotice(null);
    setSubmitting(true);
    try {
      const verified = await refreshAuthUser();
      if (!verified) {
        setVerifyNotice(
          'Email is not verified yet. Please click the link inside your inbox (and check spam).',
        );
      }
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Could not check verification status.');
    } finally {
      setSubmitting(false);
    }
  };

  // Unauthenticated Authentication Flows (/login, /signup, /forgot-password)
  if (!firebaseUser) {
    const activeError = formError || authError;

    return (
      <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex flex-col justify-center items-center p-4 sm:p-6 relative">
        <div className="fixed top-4 right-4 z-10 flex items-center gap-2">
          <PWAInstallButton />
          <ThemeToggle />
        </div>

        <div className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 sm:p-8 space-y-6">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <MentoryLogoMark className="w-9 h-9 shrink-0" />
              <div>
                <h1 className="text-xl font-bold text-slate-900 dark:text-slate-100 tracking-tight">
                  {platformSettings.platformName || 'MENTORY'}
                </h1>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Automotive Spare-Parts Inventory &amp; Operations
                </p>
              </div>
            </div>
          </div>

          {!isOnline && (
            <div className="p-3.5 bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900/60 rounded-lg text-xs text-amber-900 dark:text-amber-200 flex items-start gap-2.5">
              <WifiOff className="w-4 h-4 text-amber-700 dark:text-amber-400 shrink-0 mt-0.5" />
              <div>
                <div className="font-semibold">You are currently offline</div>
                <p className="mt-0.5 text-amber-800 dark:text-amber-300/90">
                  Initial sign-in and account registration require an internet connection. Signed-in
                  workspaces load automatically without internet.
                </p>
              </div>
            </div>
          )}

          {platformSettings.maintenanceMode && (
            <div className="p-3.5 bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900/60 rounded-lg text-xs text-amber-900 dark:text-amber-200 flex items-start gap-2.5">
              <Wrench className="w-4 h-4 text-amber-700 dark:text-amber-400 shrink-0 mt-0.5" />
              <div>
                <div className="font-semibold">Scheduled Maintenance Notice</div>
                <p className="mt-0.5 text-amber-800 dark:text-amber-300/90">
                  {platformSettings.maintenanceMessage ||
                    'Platform maintenance is underway. Regular workspace access may be temporarily restricted.'}
                </p>
              </div>
            </div>
          )}

          {pendingCredentialLink && (
            <div className="p-3.5 bg-blue-50 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-900/60 rounded-lg text-xs text-blue-900 dark:text-blue-200 space-y-1.5">
              <div className="flex items-center justify-between gap-2 font-semibold">
                <span>Link Existing Account ({pendingCredentialLink.email})</span>
                <button
                  type="button"
                  onClick={clearPendingCredentialLink}
                  className="text-blue-700 dark:text-blue-400 hover:text-blue-900 dark:hover:text-blue-200"
                  aria-label="Dismiss account link notice"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
              <p className="text-blue-800 dark:text-blue-300/90 leading-relaxed">
                Sign in below using your existing password or provider to automatically link your{' '}
                {pendingCredentialLink.providerId === 'apple.com' ? 'Apple' : 'Google'} sign-in
                method.
              </p>
            </div>
          )}

          {mode === 'forgot' && (
            <div className="space-y-5 border-t border-slate-200 dark:border-slate-800 pt-5">
              <div>
                <button
                  type="button"
                  onClick={() => switchMode('login')}
                  className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline mb-2"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  Back to Sign In
                </button>
                <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  Reset your password
                </h2>
                <p className="text-xs text-slate-600 dark:text-slate-400 mt-1">
                  Enter your account email and we will send password recovery instructions if an
                  account matches.
                </p>
              </div>

              {activeError && (
                <div className="p-3 text-xs text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900/60 rounded-md flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{activeError}</span>
                </div>
              )}

              {resetSent ? (
                <div className="p-4 bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900/60 rounded-lg text-xs text-emerald-900 dark:text-emerald-200 space-y-2">
                  <div className="flex items-center gap-2 font-semibold">
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                    Recovery Instructions Sent
                  </div>
                  <p className="text-emerald-800 dark:text-emerald-300/90 leading-relaxed">
                    If an account exists for{' '}
                    <span className="font-mono font-medium">{resetEmail.trim()}</span>, a password
                    reset link has been sent. Please check your inbox and spam folder.
                  </p>
                  <button
                    type="button"
                    onClick={() => switchMode('login')}
                    className="w-full ui-btn-primary mt-2"
                  >
                    Return to Sign In
                  </button>
                </div>
              ) : (
                <form onSubmit={handleForgotPassword} className="space-y-4">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Email Address
                    </label>
                    <input
                      type="email"
                      required
                      autoComplete="email"
                      value={resetEmail}
                      onChange={(e) => setResetEmail(e.target.value)}
                      placeholder="you@company.com"
                      className="ui-input"
                    />
                  </div>
                  <button type="submit" disabled={submitting} className="w-full ui-btn-primary h-10 text-sm">
                    <KeyRound className="w-4 h-4" />
                    {submitting ? 'Sending Reset Link...' : 'Send Password Reset Link'}
                  </button>
                </form>
              )}
            </div>
          )}

          {mode === 'signup' && (
            <div className="space-y-4 border-t border-slate-200 dark:border-slate-800 pt-5">
              <div>
                <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  Create your MENTORY account
                </h2>
                <p className="text-xs text-slate-600 dark:text-slate-400 mt-1">
                  Register with your email or continue with Google or Apple.
                </p>
              </div>

              {platformSettings.allowRegistration === false ? (
                <div className="p-4 bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-800 rounded-lg text-xs text-slate-700 dark:text-slate-300 space-y-3">
                  <p>
                    New self-service registrations are currently closed by the platform
                    administrator. Sign in with an existing or invited account instead.
                  </p>
                  <button
                    type="button"
                    onClick={() => switchMode('login')}
                    className="w-full ui-btn-primary"
                  >
                    Go to Sign In
                  </button>
                </div>
              ) : (
                <>
                  {activeError && (
                    <div className="p-3 text-xs text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900/60 rounded-md flex items-start gap-2">
                      <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                      <span>{activeError}</span>
                    </div>
                  )}

                  <form onSubmit={handleSignup} className="space-y-3.5">
                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                        Full Name *
                      </label>
                      <input
                        type="text"
                        required
                        autoComplete="name"
                        maxLength={120}
                        value={fullName}
                        onChange={(e) => setFullName(e.target.value)}
                        placeholder="Juma Hassan"
                        className="ui-input"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                        Email Address *
                      </label>
                      <input
                        type="email"
                        required
                        autoComplete="email"
                        maxLength={160}
                        value={signupEmail}
                        onChange={(e) => setSignupEmail(e.target.value)}
                        placeholder="you@company.com"
                        className="ui-input"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                        Password *
                      </label>
                      <div className="relative">
                        <input
                          type={showSignupPw ? 'text' : 'password'}
                          required
                          autoComplete="new-password"
                          value={signupPassword}
                          onChange={(e) => setSignupPassword(e.target.value)}
                          placeholder="Minimum 8 characters"
                          className="ui-input pr-9"
                        />
                        <button
                          type="button"
                          onClick={() => setShowSignupPw((v) => !v)}
                          className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                          aria-label={showSignupPw ? 'Hide password' : 'Show password'}
                        >
                          {showSignupPw ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                        </button>
                      </div>

                      {signupPassword.length > 0 && (
                        <div className="mt-2 space-y-1.5">
                          <div className="flex items-center justify-between text-[11px]">
                            <span className="text-slate-500 dark:text-slate-400">
                              Password strength
                            </span>
                            <span className="font-semibold text-slate-800 dark:text-slate-200">
                              {strength.label}
                            </span>
                          </div>
                          <div className="grid grid-cols-5 gap-1 h-1.5">
                            {[1, 2, 3, 4, 5].map((step) => (
                              <div
                                key={step}
                                className={`rounded-full ${
                                  strength.score >= step
                                    ? strength.colorClass
                                    : 'bg-slate-200 dark:bg-slate-800'
                                }`}
                              />
                            ))}
                          </div>
                          <div className="grid grid-cols-2 gap-1 text-[11px] text-slate-500 dark:text-slate-400 pt-0.5">
                            <span
                              className={
                                strength.checks.length ? 'text-emerald-600 dark:text-emerald-400' : ''
                              }
                            >
                              {strength.checks.length ? '✓' : '•'} 8+ characters
                            </span>
                            <span
                              className={
                                strength.checks.upper ? 'text-emerald-600 dark:text-emerald-400' : ''
                              }
                            >
                              {strength.checks.upper ? '✓' : '•'} Uppercase letter
                            </span>
                            <span
                              className={
                                strength.checks.lower ? 'text-emerald-600 dark:text-emerald-400' : ''
                              }
                            >
                              {strength.checks.lower ? '✓' : '•'} Lowercase letter
                            </span>
                            <span
                              className={
                                strength.checks.number ? 'text-emerald-600 dark:text-emerald-400' : ''
                              }
                            >
                              {strength.checks.number ? '✓' : '•'} Number
                            </span>
                          </div>
                        </div>
                      )}
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                        Confirm Password *
                      </label>
                      <div className="relative">
                        <input
                          type={showConfirmPw ? 'text' : 'password'}
                          required
                          autoComplete="new-password"
                          value={confirmPassword}
                          onChange={(e) => setConfirmPassword(e.target.value)}
                          placeholder="Re-enter password"
                          className="ui-input pr-9"
                        />
                        <button
                          type="button"
                          onClick={() => setShowConfirmPw((v) => !v)}
                          className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                          aria-label={
                            showConfirmPw
                              ? 'Hide confirmation password'
                              : 'Show confirmation password'
                          }
                        >
                          {showConfirmPw ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                        </button>
                      </div>
                      {confirmPassword.length > 0 && confirmPassword !== signupPassword && (
                        <p className="text-[11px] text-red-600 dark:text-red-400 mt-1">
                          Passwords do not match.
                        </p>
                      )}
                    </div>

                    <div className="space-y-2 pt-1 text-xs text-slate-700 dark:text-slate-300">
                      <label className="flex items-start gap-2 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={acceptTerms}
                          onChange={(e) => setAcceptTerms(e.target.checked)}
                          className="mt-0.5 rounded border-slate-300 dark:border-slate-700 text-blue-600 focus:ring-blue-600"
                        />
                        <span>
                          I accept the{' '}
                          <button
                            type="button"
                            onClick={() => setLegalModal('terms')}
                            className="text-blue-600 dark:text-blue-400 font-medium hover:underline"
                          >
                            Terms and Conditions
                          </button>
                        </span>
                      </label>

                      <label className="flex items-start gap-2 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={acceptPrivacy}
                          onChange={(e) => setAcceptPrivacy(e.target.checked)}
                          className="mt-0.5 rounded border-slate-300 dark:border-slate-700 text-blue-600 focus:ring-blue-600"
                        />
                        <span>
                          I accept the{' '}
                          <button
                            type="button"
                            onClick={() => setLegalModal('privacy')}
                            className="text-blue-600 dark:text-blue-400 font-medium hover:underline"
                          >
                            Privacy Policy
                          </button>
                        </span>
                      </label>
                    </div>

                    <button
                      type="submit"
                      disabled={submitting || oauthSubmitting !== null}
                      className="w-full ui-btn-primary h-10 text-sm"
                    >
                      <Check className="w-4 h-4" />
                      {submitting ? 'Creating Account...' : 'Create Account'}
                    </button>
                  </form>

                  {(platformSettings.allowGoogleAuth !== false ||
                    platformSettings.allowAppleAuth !== false) && (
                    <>
                      <div className="relative py-1">
                        <div className="absolute inset-0 flex items-center">
                          <div className="w-full border-t border-slate-200 dark:border-slate-800" />
                        </div>
                        <div className="relative flex justify-center text-[11px] uppercase">
                          <span className="bg-white dark:bg-slate-900 px-2 text-slate-400 dark:text-slate-500">
                            Or continue with
                          </span>
                        </div>
                      </div>

                      <div className="space-y-2.5">
                        {platformSettings.allowGoogleAuth !== false && (
                          <button
                            type="button"
                            disabled={submitting || oauthSubmitting !== null}
                            onClick={() => void handleGoogleAuth()}
                            className="w-full ui-btn-secondary h-10 text-sm"
                          >
                            <GoogleMark />
                            {oauthSubmitting === 'google'
                              ? 'Connecting to Google...'
                              : 'Continue with Google'}
                          </button>
                        )}
                        {platformSettings.allowAppleAuth !== false && (
                          <button
                            type="button"
                            disabled={submitting || oauthSubmitting !== null}
                            onClick={() => void handleAppleAuth()}
                            className="w-full inline-flex items-center justify-center gap-2.5 h-10 px-4 text-sm font-medium text-white bg-slate-950 dark:bg-slate-800 hover:bg-slate-800 dark:hover:bg-slate-700 border border-slate-950 dark:border-slate-700 rounded-md disabled:opacity-50 transition-colors"
                          >
                            <AppleMark />
                            {oauthSubmitting === 'apple'
                              ? 'Connecting to Apple...'
                              : 'Continue with Apple'}
                          </button>
                        )}
                      </div>
                    </>
                  )}

                  <div className="text-center text-xs text-slate-600 dark:text-slate-400 pt-1">
                    Already have an account?{' '}
                    <button
                      type="button"
                      onClick={() => switchMode('login')}
                      className="font-semibold text-blue-600 dark:text-blue-400 hover:underline"
                    >
                      Sign in
                    </button>
                  </div>
                </>
              )}
            </div>
          )}

          {mode === 'login' && (
            <div className="space-y-4 border-t border-slate-200 dark:border-slate-800 pt-5">
              <div>
                <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  Sign in to your workspace
                </h2>
                <p className="text-xs text-slate-600 dark:text-slate-400 mt-1">
                  Access spare-parts inventory, purchasing, sales, and business reporting.
                </p>
              </div>

              {activeError && (
                <div className="p-3 text-xs text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900/60 rounded-md flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{activeError}</span>
                </div>
              )}

              <form onSubmit={handleLogin} className="space-y-3.5">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Email Address
                  </label>
                  <input
                    type="email"
                    required
                    autoComplete="email"
                    value={loginEmail}
                    onChange={(e) => setLoginEmail(e.target.value)}
                    placeholder="you@company.com"
                    className="ui-input"
                  />
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                      Password
                    </label>
                    <button
                      type="button"
                      onClick={() => switchMode('forgot')}
                      className="text-[11px] font-medium text-blue-600 dark:text-blue-400 hover:underline"
                    >
                      Forgot password?
                    </button>
                  </div>
                  <div className="relative">
                    <input
                      type={showLoginPw ? 'text' : 'password'}
                      required
                      autoComplete="current-password"
                      value={loginPassword}
                      onChange={(e) => setLoginPassword(e.target.value)}
                      placeholder="Enter your password"
                      className="ui-input pr-9"
                    />
                    <button
                      type="button"
                      onClick={() => setShowLoginPw((v) => !v)}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                      aria-label={showLoginPw ? 'Hide password' : 'Show password'}
                    >
                      {showLoginPw ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={rememberMe}
                    onChange={(e) => setRememberMe(e.target.checked)}
                    className="rounded border-slate-300 dark:border-slate-700 text-blue-600 focus:ring-blue-600"
                  />
                  Remember session on this browser
                </label>

                <button
                  type="submit"
                  disabled={submitting || oauthSubmitting !== null}
                  className="w-full ui-btn-primary h-10 text-sm"
                >
                  <Lock className="w-4 h-4" />
                  {submitting ? 'Signing in...' : 'Sign In'}
                </button>
              </form>

              {(platformSettings.allowGoogleAuth !== false ||
                platformSettings.allowAppleAuth !== false) && (
                <>
                  <div className="relative py-1">
                    <div className="absolute inset-0 flex items-center">
                      <div className="w-full border-t border-slate-200 dark:border-slate-800" />
                    </div>
                    <div className="relative flex justify-center text-[11px] uppercase">
                      <span className="bg-white dark:bg-slate-900 px-2 text-slate-400 dark:text-slate-500">
                        Or continue with
                      </span>
                    </div>
                  </div>

                  <div className="space-y-2.5">
                    {platformSettings.allowGoogleAuth !== false && (
                      <button
                        type="button"
                        disabled={submitting || oauthSubmitting !== null}
                        onClick={() => void handleGoogleAuth()}
                        className="w-full ui-btn-secondary h-10 text-sm"
                      >
                        <GoogleMark />
                        {oauthSubmitting === 'google'
                          ? 'Connecting to Google...'
                          : 'Continue with Google'}
                      </button>
                    )}

                    {platformSettings.allowAppleAuth !== false && (
                      <button
                        type="button"
                        disabled={submitting || oauthSubmitting !== null}
                        onClick={() => void handleAppleAuth()}
                        className="w-full inline-flex items-center justify-center gap-2.5 h-10 px-4 text-sm font-medium text-white bg-slate-950 dark:bg-slate-800 hover:bg-slate-800 dark:hover:bg-slate-700 border border-slate-950 dark:border-slate-700 rounded-md disabled:opacity-50 transition-colors"
                      >
                        <AppleMark />
                        {oauthSubmitting === 'apple'
                          ? 'Connecting to Apple...'
                          : 'Continue with Apple'}
                      </button>
                    )}
                  </div>
                </>
              )}

              {platformSettings.allowRegistration !== false && (
                <div className="text-center text-xs text-slate-600 dark:text-slate-400 pt-1">
                  New to MENTORY?{' '}
                  <button
                    type="button"
                    onClick={() => switchMode('signup')}
                    className="font-semibold text-blue-600 dark:text-blue-400 hover:underline"
                  >
                    Create an account
                  </button>
                </div>
              )}
            </div>
          )}

          <p className="text-[11px] text-slate-500 dark:text-slate-400 text-center border-t border-slate-100 dark:border-slate-800 pt-4">
            Role-based access control and organization data isolation enforced server-side.
          </p>
        </div>

        {/* Legal Modal */}
        <Modal
          open={Boolean(legalModal)}
          onClose={() => setLegalModal(null)}
          title={
            legalModal === 'terms' ? 'MENTORY Terms and Conditions' : 'MENTORY Privacy Policy'
          }
          maxWidthClass="max-w-lg"
        >
          <div className="space-y-4">
            <div className="text-xs text-slate-600 dark:text-slate-300 space-y-2.5 max-h-72 overflow-y-auto leading-relaxed">
              {legalModal === 'terms' ? (
                <>
                  <p>
                    1. <strong>Business Use</strong>: MENTORY provides spare-parts catalog,
                    purchasing, sales, invoicing, and reporting tools for authorized automotive
                    businesses and staff members.
                  </p>
                  <p>
                    2. <strong>Account Security</strong>: You are responsible for maintaining the
                    confidentiality of your credentials and actions performed under your user
                    profile.
                  </p>
                  <p>
                    3. <strong>Data Isolation &amp; Auditability</strong>: Operational edits, stock
                    adjustments, and administrative actions are logged in immutable audit trails.
                  </p>
                </>
              ) : (
                <>
                  <p>
                    1. <strong>Identity Information</strong>: MENTORY stores your name, email
                    address, linked auth providers, and optional avatar metadata to verify identity
                    and enforce role permissions.
                  </p>
                  <p>
                    2. <strong>Business Records</strong>: Inventory, supplier, and invoice records
                    remain scoped to your assigned organization and are not sold or shared with
                    external brokers.
                  </p>
                  <p>
                    3. <strong>Account Controls</strong>: You may update your profile details,
                    upload or remove your profile image, or request account deletion at any time
                    from Account Profile.
                  </p>
                </>
              )}
            </div>
            <div className="flex justify-end pt-3 border-t border-slate-200 dark:border-slate-800">
              <button
                type="button"
                onClick={() => {
                  if (legalModal === 'terms') setAcceptTerms(true);
                  else setAcceptPrivacy(true);
                  setLegalModal(null);
                }}
                className="ui-btn-primary"
              >
                Accept &amp; Close
              </button>
            </div>
          </div>
        </Modal>
      </div>
    );
  }

  if (profileLoading) {
    return (
      <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex items-center justify-center p-6">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg px-5 py-3.5 text-sm text-slate-600 dark:text-slate-300 flex items-center gap-2.5">
          <Loader2 className="w-4 h-4 animate-spin text-blue-600 dark:text-blue-400" />
          <span>Loading MENTORY workspace...</span>
        </div>
      </div>
    );
  }

  // Email Verification Gate
  if (needsEmailVerification || (route.kind === 'verify_email' && !firebaseUser.emailVerified)) {
    return (
      <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex items-center justify-center p-6 relative">
        <div className="fixed top-4 right-4 flex items-center gap-2">
          <PWAInstallButton />
          <ThemeToggle />
        </div>
        <div className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-7 space-y-5">
          <div className="flex items-center gap-3">
            <MentoryLogoMark className="w-8 h-8" />
            <div>
              <h1 className="text-lg font-bold text-slate-900 dark:text-slate-100">
                Verify Your Email Address
              </h1>
              <p className="text-xs text-slate-500 dark:text-slate-400">{firebaseUser.email}</p>
            </div>
          </div>

          <div className="p-4 bg-blue-50 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-900/60 rounded-lg text-xs text-blue-900 dark:text-blue-200 space-y-2 leading-relaxed">
            <div className="flex items-center gap-2 font-semibold">
              <Mail className="w-4 h-4 text-blue-600 dark:text-blue-400" />
              Email Verification Required
            </div>
            <p>
              We sent a verification link to{' '}
              <span className="font-mono font-medium">{firebaseUser.email}</span>. Click the link in
              your email to unlock your MENTORY workspace and profile features.
            </p>
          </div>

          {verifyNotice && (
            <div className="p-3 text-xs text-blue-800 dark:text-blue-300 bg-blue-50 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-900/60 rounded-md">
              {verifyNotice}
            </div>
          )}

          {(formError || authError) && (
            <div className="p-3 text-xs text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900/60 rounded-md">
              {formError || authError}
            </div>
          )}

          <div className="space-y-2.5">
            <button
              type="button"
              disabled={submitting}
              onClick={() => void handleCheckVerification()}
              className="w-full ui-btn-primary h-10 text-sm"
            >
              <RefreshCw className={`w-4 h-4 ${submitting ? 'animate-spin' : ''}`} />
              I&apos;ve Verified — Continue
            </button>

            <button
              type="button"
              disabled={submitting || resendCooldown > 0}
              onClick={() => void handleResendVerification()}
              className="w-full ui-btn-secondary"
            >
              <Mail className="w-3.5 h-3.5" />
              {resendCooldown > 0
                ? `Resend Available in ${resendCooldown}s`
                : 'Resend Verification Email'}
            </button>

            <button
              type="button"
              onClick={() => void logout()}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100"
            >
              <LogOut className="w-3.5 h-3.5" />
              Sign Out
            </button>
          </div>
        </div>
      </div>
    );
  }

  // Maintenance Lockout (non-Platform Admins)
  if (platformSettings.maintenanceMode && !isPlatformAdmin) {
    return (
      <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex items-center justify-center p-6">
        <div className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-7 space-y-5">
          <div className="flex items-center gap-3">
            <MentoryLogoMark className="w-8 h-8" />
            <div>
              <h1 className="text-lg font-bold text-slate-900 dark:text-slate-100">
                Maintenance Mode Active
              </h1>
              <p className="text-xs text-slate-500 dark:text-slate-400">{firebaseUser.email}</p>
            </div>
          </div>

          <div className="p-4 bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900/60 rounded-lg text-xs text-amber-900 dark:text-amber-200 space-y-1.5">
            <div className="flex items-center gap-2 font-semibold">
              <Wrench className="w-4 h-4 text-amber-700 dark:text-amber-400" />
              Workspace Temporarily Unavailable
            </div>
            <p className="leading-relaxed">
              {platformSettings.maintenanceMessage ||
                'MENTORY is currently undergoing scheduled maintenance. Please check back shortly.'}
            </p>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => navigate('/profile')}
              className="flex-1 ui-btn-secondary"
            >
              <UserIcon className="w-3.5 h-3.5" />
              My Profile
            </button>
            <button
              type="button"
              onClick={() => void logout()}
              className="flex-1 ui-btn-secondary"
            >
              <LogOut className="w-3.5 h-3.5" />
              Sign Out
            </button>
          </div>
        </div>
      </div>
    );
  }

  // Suspended User Account
  if (userProfile && userProfile.status !== 'active') {
    return (
      <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex items-center justify-center p-6">
        <div className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-7 space-y-5">
          <div className="flex items-center gap-3">
            <MentoryLogoMark className="w-8 h-8" />
            <div>
              <h1 className="text-lg font-bold text-slate-900 dark:text-slate-100">
                Account Suspended
              </h1>
              <p className="text-xs text-slate-500 dark:text-slate-400">{userProfile.email}</p>
            </div>
          </div>

          <div className="p-4 bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900/60 rounded-md space-y-1.5 text-sm text-red-900 dark:text-red-200">
            <div className="flex items-center gap-2 font-semibold">
              <ShieldAlert className="w-4 h-4 text-red-600 dark:text-red-400" />
              Workspace Access Disabled
            </div>
            <p className="text-xs leading-relaxed text-red-800 dark:text-red-300">
              Your account has been suspended by an administrator.
              {userProfile.suspensionReason ? ` Reason: ${userProfile.suspensionReason}` : ''}
            </p>
          </div>

          <button type="button" onClick={() => void logout()} className="w-full ui-btn-secondary">
            <LogOut className="w-4 h-4" />
            Sign Out
          </button>
        </div>
      </div>
    );
  }

  // Suspended Organization
  if (organization && organization.status === 'suspended') {
    return (
      <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex items-center justify-center p-6">
        <div className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-7 space-y-5">
          <div className="flex items-center gap-3">
            <MentoryLogoMark className="w-8 h-8" />
            <div>
              <h1 className="text-lg font-bold text-slate-900 dark:text-slate-100">
                Organization Suspended
              </h1>
              <p className="text-xs text-slate-500 dark:text-slate-400">{organization.name}</p>
            </div>
          </div>

          <div className="p-4 bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900/60 rounded-md space-y-1.5 text-sm text-red-900 dark:text-red-200">
            <div className="flex items-center gap-2 font-semibold">
              <ShieldAlert className="w-4 h-4 text-red-600 dark:text-red-400" />
              Workspace Access Paused
            </div>
            <p className="text-xs leading-relaxed text-red-800 dark:text-red-300">
              This organization workspace is currently suspended.
              {organization.suspendedReason ? ` Reason: ${organization.suspendedReason}` : ''}
            </p>
          </div>

          <div className="flex flex-wrap gap-2">
            {isPlatformAdmin && (
              <button
                type="button"
                onClick={() => navigate('/admin')}
                className="flex-1 ui-btn-primary"
              >
                <ShieldCheck className="w-3.5 h-3.5" />
                Open Admin Center
              </button>
            )}
            <button
              type="button"
              onClick={() => void logout()}
              className="flex-1 ui-btn-secondary"
            >
              <LogOut className="w-4 h-4" />
              Sign Out
            </button>
          </div>
        </div>
      </div>
    );
  }

  // Pending Invitation Acceptance
  if (pendingInvitation) {
    return (
      <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex items-center justify-center p-6">
        <div className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-7 space-y-5">
          <div className="flex items-center gap-3">
            <MentoryLogoMark className="w-8 h-8" />
            <div>
              <h1 className="text-lg font-bold text-slate-900 dark:text-slate-100">
                Workspace Invitation
              </h1>
              <p className="text-xs text-slate-500 dark:text-slate-400">{firebaseUser.email}</p>
            </div>
          </div>

          <div className="p-4 bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-800 rounded-md space-y-1.5 text-sm">
            <p className="text-slate-700 dark:text-slate-300">
              You have been invited to join a MENTORY business workspace with the role:
            </p>
            <p className="font-semibold text-blue-600 dark:text-blue-400">
              {ROLE_LABELS[pendingInvitation.role] || pendingInvitation.role}
            </p>
          </div>

          {formError && (
            <div className="p-3 text-xs text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900/60 rounded-md">
              {formError}
            </div>
          )}

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={submitting}
              onClick={handleAcceptInvite}
              className="flex-1 ui-btn-primary"
            >
              <CheckCircle2 className="w-4 h-4" />
              {submitting ? 'Joining...' : 'Accept & Enter Workspace'}
            </button>
            <button
              type="button"
              onClick={() => navigate('/profile')}
              className="ui-btn-secondary"
            >
              Profile
            </button>
            <button
              type="button"
              onClick={() => void logout()}
              className="ui-btn-secondary"
            >
              Sign Out
            </button>
          </div>
        </div>
      </div>
    );
  }

  // Assigned user whose organization record is missing or could not be loaded
  if (
    userProfile &&
    userProfile.organizationId !== 'unassigned' &&
    userProfile.role !== 'user' &&
    !organization
  ) {
    return (
      <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex items-center justify-center p-6">
        <div className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-7 space-y-5">
          <div className="flex items-center gap-3">
            <MentoryLogoMark className="w-8 h-8" />
            <div>
              <h1 className="text-lg font-bold text-slate-900 dark:text-slate-100">
                Workspace Unavailable
              </h1>
              <p className="text-xs text-slate-500 dark:text-slate-400">{firebaseUser.email}</p>
            </div>
          </div>

          <div className="p-4 bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900/60 rounded-md space-y-1.5 text-xs text-amber-900 dark:text-amber-200">
            <div className="flex items-center gap-2 font-semibold">
              <ShieldAlert className="w-4 h-4 text-amber-700 dark:text-amber-400" />
              Unable to Load Organization ({userProfile.organizationId})
            </div>
            <p className="leading-relaxed">
              Your account is linked to an organization workspace that could not be loaded. Retry
              loading or contact a Platform Administrator.
            </p>
          </div>

          {authError && (
            <div className="p-3 text-xs text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900/60 rounded-md">
              {authError}
            </div>
          )}

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => void refreshWorkspaceData()}
              className="flex-1 ui-btn-primary"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Retry Loading
            </button>
            {isPlatformAdmin && (
              <button
                type="button"
                onClick={() => navigate('/admin')}
                className="ui-btn-secondary"
              >
                <ShieldCheck className="w-3.5 h-3.5" />
                Admin Center
              </button>
            )}
            <button
              type="button"
              onClick={() => void logout()}
              className="ui-btn-secondary"
            >
              <LogOut className="w-3.5 h-3.5" />
              Sign Out
            </button>
          </div>
        </div>
      </div>
    );
  }

  // Self-Service Business Workspace Setup
  const canCreateOwnBusiness =
    isBootstrappedAdmin || isPlatformAdmin || platformSettings.allowSelfServeOrgCreation !== false;

  if (canCreateOwnBusiness) {
    return (
      <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex items-center justify-center p-6 relative">
        <div className="fixed top-4 right-4 flex items-center gap-2">
          <PWAInstallButton />
          <ThemeToggle />
        </div>
        <div className="w-full max-w-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 sm:p-8 space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <MentoryLogoMark className="w-9 h-9" />
              <div>
                <h1 className="text-lg font-bold text-slate-900 dark:text-slate-100">
                  Set Up Your MENTORY Business
                </h1>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Signed in as {firebaseUser.email}
                  {isPlatformAdmin ? ' · Platform Super Admin' : ''}
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              {isPlatformAdmin && (
                <button
                  type="button"
                  onClick={() => navigate('/admin')}
                  className="ui-btn-secondary h-8 px-2.5"
                >
                  <ShieldCheck className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                  Admin Center
                </button>
              )}
              <button
                type="button"
                onClick={() => navigate('/profile')}
                className="ui-btn-secondary h-8 px-2.5"
              >
                <UserIcon className="w-3.5 h-3.5" />
                Profile
              </button>
              <button
                type="button"
                onClick={() => void logout()}
                className="text-xs text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 inline-flex items-center gap-1 px-2 py-1"
              >
                <LogOut className="w-3.5 h-3.5" />
                Sign out
              </button>
            </div>
          </div>

          <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
            Create your organization workspace, configure currency{' '}
            <span className="font-mono font-medium text-slate-900 dark:text-slate-100">
              {platformSettings.defaultCurrency || 'TZS'}
            </span>{' '}
            and timezone{' '}
            <span className="font-mono font-medium text-slate-900 dark:text-slate-100">
              {platformSettings.defaultTimezone || 'Africa/Dar_es_Salaam'}
            </span>
            , initialize your default warehouse, and preload automotive spare-part categories.
          </p>

          <form onSubmit={handleInitBusiness} className="space-y-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Business / Shop Name *
              </label>
              <input
                type="text"
                required
                maxLength={160}
                value={businessName}
                onChange={(e) => setBusinessName(e.target.value)}
                className="ui-input"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Phone
                </label>
                <input
                  type="text"
                  maxLength={40}
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="+255 700 000 000"
                  className="ui-input"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  City
                </label>
                <input
                  type="text"
                  maxLength={100}
                  value={city}
                  onChange={(e) => setCity(e.target.value)}
                  className="ui-input"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Country
                </label>
                <input
                  type="text"
                  maxLength={100}
                  value={country}
                  onChange={(e) => setCountry(e.target.value)}
                  className="ui-input"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Street Address
                </label>
                <input
                  type="text"
                  maxLength={300}
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  placeholder="Kariakoo / Ilala"
                  className="ui-input"
                />
              </div>
            </div>

            {formError && (
              <div className="p-3 text-xs text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900/60 rounded-md">
                {formError}
              </div>
            )}

            <button type="submit" disabled={submitting} className="w-full ui-btn-primary h-10 text-sm">
              <Building2 className="w-4 h-4" />
              {submitting ? 'Initializing Workspace...' : 'Launch MENTORY Workspace'}
            </button>
          </form>
        </div>
      </div>
    );
  }

  // Standard Unassigned User Awaiting Invitation
  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex items-center justify-center p-6 relative">
      <div className="fixed top-4 right-4">
        <ThemeToggle />
      </div>
      <div className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-7 space-y-5">
        <div className="flex items-center gap-3">
          <MentoryLogoMark className="w-8 h-8" />
          <div>
            <h1 className="text-lg font-bold text-slate-900 dark:text-slate-100">Access Pending</h1>
            <p className="text-xs text-slate-500 dark:text-slate-400">{firebaseUser.email}</p>
          </div>
        </div>

        <div className="p-4 bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-800 rounded-md space-y-2 text-sm text-slate-600 dark:text-slate-400">
          <div className="flex items-center gap-2 font-medium text-slate-900 dark:text-slate-100">
            <Mail className="w-4 h-4 text-slate-500 dark:text-slate-400" />
            Organization Assignment Required
          </div>
          <p className="text-xs leading-relaxed">
            Your account is verified and active, but not assigned to a MENTORY business workspace
            yet. Ask an administrator to assign or invite{' '}
            <span className="font-mono font-medium text-slate-900 dark:text-slate-100">
              {firebaseUser.email}
            </span>
            , then check again.
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => void refreshWorkspaceData()}
            className="flex-1 ui-btn-primary"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Check Assignment
          </button>
          <button
            type="button"
            onClick={() => navigate('/profile')}
            className="ui-btn-secondary"
          >
            <UserIcon className="w-3.5 h-3.5" />
            My Profile
          </button>
          <button
            type="button"
            onClick={() => void logout()}
            className="ui-btn-secondary"
          >
            <LogOut className="w-3.5 h-3.5" />
            Sign Out
          </button>
        </div>
      </div>
    </div>
  );
}
