import { UiText } from "@/components/interface-language";
import { pageTitle } from "@/lib/interface-request";
import Link from "next/link";
import styles from "../extension.module.css";

export const generateMetadata = pageTitle("/extension/privacy");

export default function ExtensionPrivacyPage() {
  return (
    <main className={`page ${styles.privacy}`}>
      <Link href="/extension">
        <UiText value="← 浏览器插件" />
      </Link>
      <h1>
        <UiText value="语境插件隐私说明" />
      </h1>
      <p>
        <UiText value="适用于插件 0.2.1，更新于 2026 年 11 月 6 日。" />
      </p>
      <h2>
        <UiText value="翻译时，正文会发给谁？" />
      </h2>
      <p>
        <UiText value="你主动点击翻译后，插件读取当前网页正文或选中的段落。免费模式将待翻译文字发送到 Google（translate.googleapis.com）；AI 模式将正文发送到你在设置中选择的模型服务，默认地址为 DeepSeek。 插件不会自动翻译你浏览过的所有网页，也不收集完整浏览历史。" />
      </p>
      <p>
        <UiText value="免费服务使用带有待译文字的 HTTPS 请求参数；服务商可能记录这些请求。 AI 模式还会向所选服务查询模型列表，并使用你填写的 API Key 认证。 服务商会接收网络连接信息（例如 IP 地址），其保存、使用和删除规则由该服务商决定。 请先查看对应隐私政策，不要翻译你无权发送给该服务的机密内容。" />
      </p>
      <h2>
        <UiText value="哪些东西保存在浏览器里？" />
      </h2>
      <p>
        <UiText value="网页标题、来源网址、原文与译文作为翻译缓存在当前浏览器中保存，旧缓存自动淘汰。设置也保存在本机。 API Key 也保存在本地，仅扩展的受信任页面和后台可以访问，不提供给网页或内容脚本。 本地存储不是加密密码库。上述数据不通过语境网站同步，不发送给语境运营者；插件未加入广告或行为统计服务。" />
      </p>
      <h2>
        <UiText value="权限用来做什么？" />
      </h2>
      <p>
        <UiText value="当前标签页和脚本权限用于在你点击后读取正文、展示译文；存储权限用于保存设置与翻译缓存。 Google 域名权限用于免费翻译。可选的网站权限仅在你配置 AI 服务时申请对应服务地址； 自定义服务必须使用 HTTPS，本机调试地址允许 HTTP。" />
      </p>
      <h2>
        <UiText value="如何删除？" />
      </h2>
      <p>
        <UiText value="在插件设置中点击「删除已保存的 Key」会清除保存的凭据并切回免费翻译，翻译缓存保留。 已经进行的请求可能仍会完成；要使 Key 失效，请到模型服务商控制台撤销它。" />
      </p>
      <p>
        <UiText value="在设置页点击「清除翻译缓存」可以删除当前翻译缓存。旧版本已保存的文章和收藏暂时保留，不再展示文章库；清除新缓存不会删除旧数据。卸载插件会删除其全部本机数据（包括 API Key）。 如需使 Key 彻底失效，可到模型服务商控制台撤销它；卸载插件不会撤回已经发送给服务商的请求。 插件记录与网页版记录互相独立。" />
      </p>
      <h2>
        <UiText value="联系与变更" />
      </h2>
      <p>
        <UiText value="功能或数据处理发生变化时，会随插件更新此说明。问题可通过" />{" "}
        <a
          href="https://github.com/Logic-syd/wordweave/issues"
          target="_blank"
          rel="noopener noreferrer"
        >
          <UiText value="项目问题页" />
        </a>
        <UiText value="联系维护者。该页面公开，请勿提交 API Key、密码或私人文章。" />
      </p>
    </main>
  );
}
