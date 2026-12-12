import { pageTitle } from "@/lib/interface-request";
import { BrowserAiSettings } from "@/components/browser-ai-settings";
export const generateMetadata = pageTitle("/settings");
export default function SettingsPage() {
  return <BrowserAiSettings />;
}
