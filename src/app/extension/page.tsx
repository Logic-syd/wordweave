"use client";
import { useUI } from "@/components/interface-language";
import Link from "next/link";
import { ExternalLink } from "lucide-react";
import { SpriteIcon } from "@/components/sprite-icon";
import { ExtensionNotebookGuide } from "@/components/extension-notebook-guide";
import styles from "./extension.module.css";

export default function ExtensionPage() {
  const ui = useUI();
  return (
    <main className={`page ${styles.page}`}>
      <header className={styles.hero}>
        <span className={styles.sprite}>
          <SpriteIcon size={42} />
        </span>
        <div>
          <p className="eyebrow">{ui("语境 · 浏览器插件")}</p>
          <h1>{ui("把小精灵装进浏览器")}</h1>
          <p className={styles.lead}>
            {ui("英文网页，边翻译边学。默认免费，不用登录。")}
          </p>
        </div>
      </header>
      <ExtensionNotebookGuide />
      <div className={styles.steps}>
        <section className={styles.step}>
          <h2>
            <span>1</span> {ui("安装语境")}
          </h2>
          <a
            className={styles.installButton}
            href="https://chromewebstore.google.com/detail/mmopomngnbeogjchjlbcegphejjpkfll"
            target="_blank"
            rel="noopener noreferrer"
          >
            {ui("前往 Chrome 应用商店安装")}
            <ExternalLink size={18} aria-hidden="true" />
          </a>
          <p className={styles.shortHint}>
            {ui("在电脑上打开商店，点击「添加至 Chrome」，再确认添加扩展程序。")}
          </p>
        </section>
        <section className={styles.step}>
          <h2>
            <span>2</span> {ui("固定到工具栏")}
          </h2>
          <p className={styles.instruction}>
            {ui("点击浏览器右上角的拼图图标，找到「语境」，点击旁边的图钉。")}
          </p>
        </section>
      </div>
      <section className={styles.ready}>
        <h2>{ui("装好了？读一小段试试。")}</h2>
        <p>
          {ui("打开英文网页 → 点小精灵 →")}{" "}
          <strong>{ui("翻译本页")}</strong>
          {ui("。", ".")}
        </p>
        <a
          className={styles.example}
          href="https://react.dev/learn/state-as-a-snapshot"
          target="_blank"
          rel="noopener noreferrer"
        >
          {ui("打开一篇英文文章")}
          <ExternalLink size={16} />
        </a>
      </section>
      <p>
        <Link href="/extension/privacy">{ui("插件隐私说明")}</Link>
      </p>
      <div className={styles.faq}>
        <details>
          <summary>{ui("可以在 Edge 上安装吗？")}</summary>
          <p>
            {ui(
              "可以。在电脑上用 Edge 打开上方的商店链接。如果浏览器提示，请允许来自其他商店的扩展，然后确认添加。",
            )}
          </p>
        </details>
        <details>
          <summary>{ui("如何更新？")}</summary>
          <p>
            {ui(
              "从商店安装后，浏览器会自动更新语境。更新后，刷新已打开的网页即可。",
            )}
          </p>
        </details>
        <details>
          <summary>{ui("免费和 AI 有什么区别？")}</summary>
          <p>
            {ui(
              "免费模式用翻译服务翻译正文，再按规则保留英文表达，可能不够自然。AI 模式更灵活：点插件里的「设置」，选「AI 翻译」，填自己的 DeepSeek Key 即可；费用由服务商收取。",
            )}
          </p>
        </details>
        <details>
          <summary>{ui("译文会保存吗？")}</summary>
          <p>
            {ui(
              "译文会在当前浏览器缓存，重复翻译相同内容时直接使用。旧缓存自动清理，也可在设置中清除；没有文章库，不同步到网站。只有点击翻译时，正文才会发送给当前选用的翻译服务。",
            )}
          </p>
        </details>
        <details>
          <summary>{ui("哪些网页不能翻译？")}</summary>
          <p>{ui("暂不支持手机浏览器、PDF、浏览器设置页和扩展商店页面。")}</p>
        </details>
      </div>
    </main>
  );
}
