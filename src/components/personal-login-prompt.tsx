"use client";
import { useUI } from "@/components/interface-language";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";

export function PersonalLoginPrompt({
  onClose,
  onSuccess,
}: {
  onClose: () => void;
  onSuccess: () => void;
}) {
  const ui = useUI();
  const dialog = useRef<HTMLDialogElement>(null);
  const pending = useRef(false);
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const element = dialog.current;
    element?.showModal();
    return () => {
      element?.close();
      previous?.focus({ preventScroll: true });
    };
  }, []);
  async function login(event: React.FormEvent) {
    event.preventDefault();
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token: token.trim() }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error ?? "验证失败");
      onSuccess();
    } catch (error) {
      setError(error instanceof Error ? error.message : "连接失败，请重试。");
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }
  return (
    <dialog
      ref={dialog}
      className="invite-prompt"
      aria-labelledby="invite-prompt-title"
      onCancel={onClose}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <h2 id="invite-prompt-title">{ui("登录个人空间")}</h2>
      <p>
        {ui("网页版供你自己使用。登录后可以上传、生成文章，继续上次的学习。")}
      </p>
      <form onSubmit={login}>
        <label htmlFor="upload-invite">{ui("访问密码")}</label>
        <input
          id="upload-invite"
          type="password"
          autoComplete="current-password"
          required
          value={token}
          onChange={(e) => setToken(e.target.value)}
          placeholder={ui("粘贴访问密码")}
          maxLength={512}
        />
        {error && (
          <p className="error-text" role="alert">
            {ui(error)}
          </p>
        )}
        <div className="invite-prompt-actions">
          <button type="button" className="button secondary" onClick={onClose}>
            {ui("暂时不用")}
          </button>
          <button type="submit" className="button primary" disabled={busy}>
            {busy ? ui("正在验证…") : ui("验证并继续")}
          </button>
        </div>
      </form>
      <Link href="/library">{ui("先读免费范文 →")}</Link>
    </dialog>
  );
}
