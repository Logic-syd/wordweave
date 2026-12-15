import { translateUI, type InterfaceLanguage } from "./ui";

const titles: Record<string, [string, string]> = {
  "/read": ["语境阅读", "Reading"],
  "/listen": ["听力练习", "Listening"],
  "/speak/practice": ["复述与录音", "Retell and record"],
  "/library": ["我的库", "My library"],
  "/vocabulary": ["单词库", "Vocabulary"],
  "/new": ["导入文章", "Import an article"],
  "/login": ["旧版私人数据入口", "Private data sign-in"],
  "/settings": ["我的 API", "My API"],
  "/extension": ["安装浏览器插件", "Install the browser extension"],
  "/extension/privacy": ["插件隐私说明", "Extension privacy"],
  "/invites": ["邀请", "Invitations"],
};

export function interfaceTitle(path: string, language: InterfaceLanguage) {
  const route = path === "/" || path.startsWith("/read/") ? "/read" : path;
  const brand = language === "zh" ? "语境" : "WordWeave";
  const label = titles[route] && translateUI(language, ...titles[route]);
  return !label || label.startsWith(brand)
    ? label || brand
    : label + " · " + brand;
}
