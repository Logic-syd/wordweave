"use client";
import { useUI } from "@/components/interface-language";

import { useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { ArrowRight } from "lucide-react";
import styles from "./login.module.css";

type Session = {
  authenticated: boolean;
  ownerId?: string;
  configured: boolean;
  enabled: boolean;
  error?: string;
};

function safeNextPath(value: string | null) {
  if (
    !value?.startsWith("/") ||
    value.startsWith("//") ||
    /[\\\u0000-\u0020\u007f]/.test(value)
  )
    return "/";
  try {
    const url = new URL(value, window.location.origin);
    if (url.origin !== window.location.origin || url.pathname === "/login")
      return "/";
    return `${url.pathname}${url.search}${url.hash}`;
  } catch {
    return "/";
  }
}

export function LoginForm() {
  const ui = useUI();
  const params = useSearchParams();
  const [session, setSession] = useState<Session | null>(null);
  const [checkError, setCheckError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [token, setToken] = useState("");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const submitting = useRef(false);

  useEffect(() => {
    // Old invite URLs must not retain credentials or prefill a retired login path.
    if (window.location.hash)
      window.history.replaceState(
        window.history.state,
        "",
        window.location.pathname + window.location.search,
      );
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    async function check() {
      setCheckError("");
      try {
        const response = await fetch("/api/auth/session", {
          cache: "no-store",
          signal: controller.signal,
        });
        const data: Session = await response.json();
        if (
          typeof data.authenticated !== "boolean" ||
          typeof data.configured !== "boolean" ||
          typeof data.enabled !== "boolean"
        )
          throw new Error("invalid session");
        setSession(data);
      } catch {
        if (!controller.signal.aborted)
          setCheckError("暂时无法检查访问设置，请稍后重试。");
      }
    }
    void check();
    return () => controller.abort();
  }, [attempt]);

  function enter() {
    window.location.assign(safeNextPath(params.get("next")));
  }

  async function login(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting.current) return;
    if (!token.trim()) {
      setError("请输入访问密码。");
      return;
    }
    submitting.current = true;
    setPending(true);
    setError("");
    let navigating = false;
    try {
      const response = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token: token.trim() }),
      });
      const data = await response.json();
      if (!response.ok || data.ok !== true) {
        setError(
          typeof data.error === "string"
            ? data.error
            : "暂时无法登录，请稍后重试。",
        );
        return;
      }
      setToken("");
      enter();
      navigating = true;
    } catch {
      setError("连接失败，请检查网络后重试。");
    } finally {
      if (!navigating) {
        submitting.current = false;
        setPending(false);
      }
    }
  }

  if (checkError)
    return (
      <div className={styles.help}>
        <p role="alert">{ui(checkError)}</p>
        <button
          className={styles.secondary}
          onClick={() => setAttempt((value) => value + 1)}
        >
          {ui("重新检查")}
        </button>
      </div>
    );
  if (!session)
    return (
      <p className={styles.status} role="status">
        {ui("正在检查访问设置…")}
      </p>
    );
  if (!session.enabled)
    return (
      <div className={styles.help}>
        <p>{ui("本地空间未启用访问密码，可以直接开始阅读。")}</p>
        <button className={styles.primary} onClick={enter}>
          {ui("进入学习空间")}
          <ArrowRight size={17} aria-hidden="true" />
        </button>
      </div>
    );
  if (!session.configured)
    return (
      <div className={styles.help}>
        <h2>{ui("站主还没有完成首次设置")}</h2>
        <p>{ui("设置个人访问密码后即可使用自己的空间。")}</p>
        <details className={styles.setup}>
          <summary>{ui("我是站主，查看首次设置")}</summary>
          <p>
            {ui("在部署平台设置")} <code>ADMIN_ACCESS_TOKEN</code>{" "}
            {ui(
              "，使用至少 32 个字符的随机值， 保存并重新部署一次。以后只需用这个密码登录。",
            )}
          </p>
          <p>{ui("已经配置过的站主访问密码或插件访问令牌也可以继续使用。")}</p>
        </details>
      </div>
    );
  if (session.authenticated)
    return (
      <div className={styles.help}>
        <p>
          {ui("你已登录")}
          {session.ownerId ? ` · ${session.ownerId}` : ""}
        </p>
        <button className={styles.primary} onClick={enter}>
          {ui("继续阅读")}
          <ArrowRight size={17} aria-hidden="true" />
        </button>
      </div>
    );

  return (
    <form className={styles.form} onSubmit={login}>
      <label htmlFor="invitation-token">{ui("访问密码")}</label>
      <input
        id="invitation-token"
        name="token"
        type="password"
        value={token}
        onChange={(event) => setToken(event.target.value)}
        placeholder={ui("粘贴你的专属访问密码")}
        autoComplete="current-password"
        autoCapitalize="none"
        spellCheck={false}
        maxLength={512}
        disabled={pending}
        aria-invalid={Boolean(error)}
        aria-describedby={error ? "login-error" : "login-hint"}
      />
      <p id="login-hint" className={styles.hint}>
        {ui(
          "仅供你本人使用。使用之前配置的站主凭据即可，不需要申请或生成邀请码。",
        )}
      </p>
      {error && (
        <p id="login-error" className={styles.error} role="alert">
          {ui(error)}
        </p>
      )}
      <button
        className={styles.primary}
        type="submit"
        disabled={pending}
        aria-busy={pending}
      >
        {pending ? ui("正在进入…") : ui("进入学习空间")}
        <ArrowRight size={17} aria-hidden="true" />
      </button>
    </form>
  );
}
