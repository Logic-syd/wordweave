"use client";
import type { ReactNode } from "react";
import { useUI } from "./interface-language";

/** A compact mode label keeps the lesson above the fold. */
export function StudyIntro({
  skill,
  children,
}: {
  skill: "read" | "listen";
  children?: ReactNode;
}) {
  const ui = useUI();
  // The reading article supplies the page's h1.
  const Heading = skill === "read" ? "h2" : "h1";
  return (
    <section className="study-intro">
      <Heading>
        {skill === "read"
          ? ui("语境阅读", "Context reading")
          : ui("听力练习", "Listening")}
      </Heading>
      <p className="study-intro-hint">
        {skill === "read"
          ? ui("点击表达看释义", "Tap an expression for its meaning")
          : ui("先听，再写下重点", "Listen, then take notes")}
      </p>
      {children}
    </section>
  );
}
