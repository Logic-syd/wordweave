import { pageTitle } from "@/lib/interface-request";

export const generateMetadata = pageTitle("/extension");

export default function ExtensionLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return children;
}
