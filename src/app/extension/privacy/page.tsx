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
      <h2>
        <UiText
          value="在本机同步生词"
          en="Syncing vocabulary on this device"
        />
      </h2>
      <p>
        <UiText
          value="插件 1.3.0 起，只有你在生词本授权，指定的官网单词库标签页才能在两分钟内领取一次词条。你也可以手动选择插件 1.2.0 起导出的 JSON 文件。预览包含词条编号、语言、原形、原文词形、词性、释义、收藏时间和最多 200 个字符的语境。普通访问不会读取插件收藏。"
          en="From version 1.3.0, your permission lets the designated web vocabulary tab read the notebook once within two minutes. You can also select a JSON export from version 1.2.0 or later. Preview data includes entry IDs, languages, lemmas, word forms, parts of speech, meanings, save times and up to 200 characters of context. Ordinary visits do not read your notebook."
        />
      </p>
      <p>
        <UiText
          value="确认后，新增生词保存在当前浏览器的本站存储中。导入不上传词条，不调用 AI。之后主动使用 AI 功能时，相关词汇和练习内容可能会发给你选择的服务商。删除插件词条或卸载插件不会删除网页副本。清除本站数据会一并移除网页副本和其他本机学习记录。"
          en="Confirmation saves new entries in this browser’s site storage. Importing does not upload words or call AI. Later AI actions you initiate may share relevant words and exercises with your chosen provider. Removing extension entries or uninstalling the extension leaves web copies intact. Clearing site data removes web copies along with other local learning records."
        />
      </p>
      <p>
        <UiText
          value="插件 1.4.0 起，选择双向同步并在网页确认后，网页才会把缺少的收藏词条发给本机插件。默认不附带网页原句，勾选后最多附带 200 个字符。首次发回需核对配对码，成功后本站只记住配对的插件编号。可在同步预览中解除配对。每次仍需授权，预览后的回传授权两分钟内有效。也可手动导出不含原句的网页收藏文件。"
          en="Starting in 1.4.0, choosing two-way sync and confirming the preview sends missing web favorites to the local extension. Web examples are optional and limited to 200 characters. The first send requires a pairing code. Only the extension ID is remembered for pairing and you can forget it in the preview. Each transfer requires approval and the return grant lasts two minutes. You can also export web favorites without examples."
        />
      </p>
      <p>
        <UiText
          value="同步只添加新词，不传递学习进度或删除操作。只在一端移除的词可能在下次同步时重新加入。"
          en="Sync only adds missing words. Progress and deletions stay local. Words removed on one side may return on the next sync."
        />
      </p>
      <h2>
        <UiText value="旧版插件说明" en="Earlier extension version" />
      </h2>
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
