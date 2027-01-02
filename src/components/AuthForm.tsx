"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { BarChart3 } from "lucide-react";
import GoogleSignInButton from "@/components/GoogleSignInButton";
import TurnstileWidget from "@/components/TurnstileWidget";
import PasswordStrengthMeter from "@/components/PasswordStrengthMeter";
import PasswordInput from "@/components/PasswordInput";
import { apiMessage } from "@/lib/i18n/apiMessage";
import { useI18n } from "@/lib/i18n/provider";
import { MIN_PASSWORD_LENGTH, isValidPassword } from "@/lib/password";

// Разрешаем только внутренние разделы кабинета. URL нормализует путь до проверки.
export function loginDestination(search: string): string {
  const next = new URLSearchParams(search).get("next");
  if (next?.startsWith("/") && !next.startsWith("//") && !next.includes("\\") && !/[\r\n\t]/.test(next)) {
    const url = new URL(next, window.location.origin);
    if (url.origin === window.location.origin && /^\/(dashboard|admin)(\/|$)/.test(url.pathname)) {
      return url.pathname + url.search + url.hash;
    }
  }
  return "/dashboard";
}

export default function AuthForm({ mode }: { mode: "login" | "register" }) {
  const router = useRouter();
  const { t, locale } = useI18n();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [twoFactor, setTwoFactor] = useState(false);
  const [code, setCode] = useState("");
  // Honeypot (заполняют только боты) и токен капчи.
  const [website, setWebsite] = useState("");
  const [turnstileToken, setTurnstileToken] = useState("");

  const isRegister = mode === "register";
  const turnstileOn = !!process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY;

  function showError(data: { error?: string; details?: { code?: string } }) {
    const code = data.details?.code;
    if (code === "INVALID_CREDENTIALS") return setError(t("auth.invalidCredentials"));
    if (code === "EMAIL_TAKEN") return setError(t("auth.emailTaken"));
    setError(apiMessage(data.error ?? t("auth.networkError"), locale));
  }

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await fetch(`/api/auth/${mode}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          isRegister
            ? { email, password, name, website, turnstileToken }
            : { email, password },
        ),
      });
      const data = await res.json();
      if (!res.ok) {
        showError(data);
        return;
      }
      // 2FA: switch to the code-entry step instead of navigating.
      if (data.twoFactorRequired) {
        setTwoFactor(true);
        return;
      }
      router.push(isRegister ? "/dashboard" : loginDestination(window.location.search));
      router.refresh();
    } catch {
      setError(t("auth.networkError"));
    } finally {
      setLoading(false);
    }
  }

  async function onGoogle(credential: string) {
    setError(null);
    setLoading(true);
    try {
      const res = await fetch("/api/auth/google", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ credential }),
      });
      const data = await res.json();
      if (!res.ok) {
        showError(data);
        return;
      }
      if (data.twoFactorRequired) {
        setTwoFactor(true);
        return;
      }
      router.push(isRegister ? "/dashboard" : loginDestination(window.location.search));
      router.refresh();
    } catch {
      setError(t("auth.networkError"));
    } finally {
      setLoading(false);
    }
  }

  async function onSubmitCode(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await fetch("/api/auth/2fa/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code }),
      });
      const data = await res.json();
      if (!res.ok) {
        showError(data);
        return;
      }
      router.push(isRegister ? "/dashboard" : loginDestination(window.location.search));
      router.refresh();
    } catch {
      setError(t("auth.networkError"));
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen flex items-center justify-center px-4">
      <div className="w-full max-w-sm">
        {/* onPointerDown, а не только клик: когда фокус внутри iframe кнопки
            Google, браузер тратит первый клик по странице на возврат фокуса в
            документ — логотип срабатывал лишь со второго раза. href остаётся:
            без JS и для «открыть в новой вкладке» работает как обычная ссылка. */}
        <Link
          href="/"
          onPointerDown={(e) => {
            if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
            e.preventDefault();
            router.push("/");
          }}
          className="flex items-center justify-center gap-2 font-semibold text-lg mb-8"
        >
          <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-accent/15 text-accent">
            <BarChart3 size={18} />
          </span>
          TradeStats
        </Link>

        <div className="card p-6">
          <h1 className="text-xl font-semibold mb-1">
            {twoFactor
              ? t("auth.twoFactor.title")
              : isRegister
                ? t("auth.register.title")
                : t("auth.login.title")}
          </h1>
          <p className="text-sm text-muted mb-5">
            {twoFactor
              ? t("auth.twoFactor.subtitle")
              : isRegister
                ? t("auth.register.subtitle")
                : t("auth.login.subtitle")}
          </p>

          {twoFactor ? (
            <form onSubmit={onSubmitCode} className="space-y-3">
              <div>
                <label className="block text-xs text-muted mb-1">{t("auth.twoFactor.code")}</label>
                <input
                  autoFocus
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={6}
                  required
                  className="input-base w-full text-center text-lg tracking-[0.4em]"
                  value={code}
                  onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
                  placeholder="000000"
                />
              </div>
              {error && (
                <div className="text-sm text-loss bg-loss/10 border border-loss/30 rounded-lg px-3 py-2">
                  {error}
                </div>
              )}
              <button
                type="submit"
                disabled={loading || code.length < 6}
                className="w-full py-2.5 rounded-lg bg-accent text-white font-medium hover:bg-accent/90 transition disabled:opacity-50"
              >
                {loading ? t("auth.wait") : t("auth.twoFactor.verify")}
              </button>
              <button
                type="button"
                onClick={() => { setTwoFactor(false); setCode(""); setError(null); }}
                className="w-full py-2 text-sm text-muted hover:text-fg transition"
              >
                {t("common.back")}
              </button>
            </form>
          ) : (
          <form onSubmit={onSubmit} className="space-y-3">
            {/* Honeypot: скрыт от людей, видят только боты. Заполнен → отказ. */}
            {isRegister && (
              <input
                type="text"
                name="website"
                tabIndex={-1}
                autoComplete="off"
                aria-hidden="true"
                value={website}
                onChange={(e) => setWebsite(e.target.value)}
                style={{ position: "absolute", left: "-9999px", width: 1, height: 1, opacity: 0 }}
              />
            )}
            {isRegister && (
              <div>
                <label className="block text-xs text-muted mb-1">{t("auth.name")}</label>
                <input
                  className="input-base w-full"
                  maxLength={80}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder={t("auth.namePlaceholder")}
                />
              </div>
            )}
            <div>
              <label className="block text-xs text-muted mb-1">{t("auth.email")}</label>
              <input
                type="email"
                required
                maxLength={254}
                className="input-base w-full"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
              />
            </div>
            <div>
              <label className="block text-xs text-muted mb-1">{t("auth.password")}</label>
              <PasswordInput
                required
                minLength={isRegister ? MIN_PASSWORD_LENGTH : undefined}
                maxLength={200}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={isRegister ? t("auth.passwordHintReg") : "••••••••"}
              />
              {isRegister && <PasswordStrengthMeter password={password} />}
            </div>

            {isRegister && <TurnstileWidget onToken={setTurnstileToken} />}

            {error && (
              <div className="text-sm text-loss bg-loss/10 border border-loss/30 rounded-lg px-3 py-2">
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={
                loading ||
                (isRegister && turnstileOn && !turnstileToken) ||
                (isRegister && !isValidPassword(password))
              }
              className="w-full py-2.5 rounded-lg bg-accent text-white font-medium hover:bg-accent/90 transition disabled:opacity-50"
            >
              {loading
                ? t("auth.wait")
                : isRegister
                  ? t("auth.signUp")
                  : t("auth.signIn")}
            </button>
          </form>
          )}

          {!twoFactor && (
            <div className="mt-4">
              <div className="flex items-center gap-3 mb-4">
                <div className="h-px flex-1 bg-border" />
                <span className="text-xs text-faint">{t("auth.or")}</span>
                <div className="h-px flex-1 bg-border" />
              </div>
              <GoogleSignInButton onCredential={onGoogle} />
            </div>
          )}
        </div>

        <p className="text-center text-sm text-muted mt-4">
          {isRegister ? (
            <>
              {t("auth.haveAccount")}{" "}
              <Link href="/login" className="text-accent hover:underline">
                {t("auth.toLogin")}
              </Link>
            </>
          ) : (
            <>
              {t("auth.noAccount")}{" "}
              <Link href="/register" className="text-accent hover:underline">
                {t("auth.toRegister")}
              </Link>
            </>
          )}
        </p>

        <p className="text-center text-sm mt-2">
          <Link href="/" className="text-muted hover:text-fg transition">
            ← {t("auth.toHome")}
          </Link>
        </p>
      </div>
    </div>
  );
}
