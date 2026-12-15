import { InterfaceLanguageProvider } from "@/components/interface-language";
import { requestLanguage } from "@/lib/interface-request";
import { Shell } from "@/components/shell";
import "./globals.css";
import "./learning.css";
import "./learning-nav.css";
import "./reading-workspace.css";
import "./daily-learning.css";
import "./study-workspace.css";
import "./api-connection.css";
import "./study-themes.css";
export async function generateMetadata() {
  const { language } = await requestLanguage();
  if (language === "de")
    return {
      title: "WordWeave · Hören, Sprechen, Lesen",
      description: "Übe Englisch und Deutsch mit einem gemeinsamen Wortschatz.",
    };
  return language === "zh"
    ? {
        title: "语境 · 听说读",
        description: "英语与德语的听力、口语和语境阅读，共用一个单词库。",
      }
    : {
        title: "WordWeave · Listen, Speak, Read",
        description:
          "Practice English and German listening, speaking and contextual reading with a shared vocabulary list.",
      };
}
export default async function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const { preference, language } = await requestLanguage();
  return (
    <html lang={language === "zh" ? "zh-CN" : language}>
      <body>
        <InterfaceLanguageProvider initial={language} preference={preference}>
          <Shell>{children}</Shell>
        </InterfaceLanguageProvider>
      </body>
    </html>
  );
}
