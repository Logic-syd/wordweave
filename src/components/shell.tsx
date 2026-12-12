"use client";
import { LanguageSelect, useLanguage } from "./interface-language";
import { interfaceTitle } from "@/lib/interface-titles";

/* eslint-disable @next/next/no-html-link-for-pages -- Read Along is a standalone document; navigation to it must load HTML. */
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";
import {
  NotebookPen,
  Puzzle,
  KeyRound,
  Ellipsis,
  Library,
  Mic,
} from "lucide-react";
import { rememberSkill } from "@/lib/learning-entry";
import { SpriteIcon } from "./sprite-icon";
const nav = [
  {
    href: "/read",
    label: "阅读",
    english: "Read",
    skill: "read",
  },
  {
    href: "/listen",
    label: "听力",
    english: "Listen",
    skill: "listen",
  },
  {
    href: "/speak",
    label: "口语",
    english: "Speak",
    skill: "speak",
  },
] as const;
export function Shell({ children }: { children: React.ReactNode }) {
  const { ui, language } = useLanguage();
  const path = usePathname(),
    menu = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    document.title = interfaceTitle(path, language);
  }, [path, language]);
  useEffect(() => {
    const skill = nav.find(
      (item) => path === item.href || path.startsWith(item.href + "/"),
    )?.skill;
    if (skill) rememberSkill(skill);
    if (menu.current) menu.current.open = false;
  }, [path]);
  if (path === "/login")
    return (
      <>
        <div className="login-language">
          <LanguageSelect />
        </div>
        {children}
      </>
    );
  const active = (href: string) =>
    href === "/read"
      ? path === "/" ||
        path.startsWith("/read") ||
        path.startsWith("/library") ||
        path.startsWith("/new")
      : path.startsWith(href);
  return (
    <div
      className={`app learning-shell direct-learning study-app${path === "/" || path.startsWith("/read") ? " reading-app" : ""}`}
      data-theme={
        active("/read") ? "read" : active("/listen") ? "listen" : undefined
      }
    >
      <header className="platform-header">
        <div className="platform-header-inner">
          <a
            href="/"
            className="platform-brand"
            aria-label={ui("语境 · 继续学习", "WordWeave · Continue learning")}
          >
            <span className="platform-brand-icon">
              <SpriteIcon size={27} />
            </span>
            <span>{ui("语境", "WordWeave")}</span>
          </a>
          <div className="platform-controls">
            <nav
              className="platform-nav study-nav"
              aria-label={ui("听说读导航", "Learning activities")}
            >
              {nav.map(({ href, label, english, skill }) => (
                <a
                  key={href}
                  href={href}
                  data-skill={skill}
                  className={active(href) ? "active" : ""}
                  aria-current={active(href) ? "page" : undefined}
                >
                  <span>
                    <strong>{ui(label, english)}</strong>
                  </span>
                </a>
              ))}
            </nav>
            <LanguageSelect />
            <details
              className="platform-more"
              ref={menu}
              onKeyDown={(e) => {
                if (e.key === "Escape" && menu.current) {
                  menu.current.open = false;
                  menu.current.querySelector("summary")?.focus();
                }
              }}
            >
              <summary aria-label={ui("更多功能", "More options")}>
                <Ellipsis size={21} />
              </summary>
              <div
                className="platform-menu"
                onClick={() => {
                  if (menu.current) menu.current.open = false;
                }}
              >
                <Link href="/vocabulary">
                  <NotebookPen size={17} />
                  {ui("单词库")}
                </Link>
                <Link href="/library">
                  <Library size={17} />
                  {ui("我的库", "My library")}
                </Link>
                <Link href="/settings">
                  <KeyRound size={17} />
                  {ui("我的 API")}
                </Link>
                <Link href="/speak/practice">
                  <Mic size={17} />
                  {ui("复述与录音", "Retell & record")}
                </Link>
                <Link href="/extension">
                  <Puzzle size={17} />
                  {ui("浏览器插件")}
                </Link>
              </div>
            </details>
          </div>
        </div>
      </header>
      <div className="main-shell">{children}</div>
      <footer className="platform-footer">
        <span>{ui("语境 · 每次一点")}</span>
        <Link href="/vocabulary">{ui("单词库")}</Link>
      </footer>
    </div>
  );
}
