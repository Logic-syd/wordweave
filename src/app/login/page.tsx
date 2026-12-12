import { pageTitle } from "@/lib/interface-request";
import { UiText } from "@/components/interface-language";
/* eslint-disable @next/next/no-html-link-for-pages -- Enter the public workspace with a full document load. */
import { Suspense } from "react";
import { Layers } from "lucide-react";
import { LoginForm } from "./login-form";
import styles from "./login.module.css";

export const generateMetadata = pageTitle("/login");

export default function LoginPage() {
  return (
    <main className={styles.page}>
      <section className={styles.card} aria-labelledby="login-title">
        <div className={styles.brand}>
          <span className={styles.mark}>
            <Layers size={25} aria-hidden="true" />
          </span>
          <span>
            <UiText value="语境" en="WordWeave" />
          </span>
        </div>
        <p className={styles.eyebrow}>
          <UiText value="一点一点，读懂更多" />
        </p>
        <h1 id="login-title">
          <UiText value="旧版私人数据入口" />
        </h1>
        <p className={styles.intro}>
          <UiText value="仅供站主访问原有数据库记录。公开版听、说、读无需登录，使用自己的 API，记录保存在浏览器。" />
        </p>
        <Suspense
          fallback={
            <p className={styles.status} role="status">
              <UiText value="正在检查访问设置…" />
            </p>
          }
        >
          <LoginForm />
        </Suspense>
        <a href="/">
          <UiText value="进入公开学习页面 →" />
        </a>
      </section>
      <p className={styles.footer}>
        <UiText value="让语言回到故事里。" />
      </p>
    </main>
  );
}
