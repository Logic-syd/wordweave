import { pageTitle } from "@/lib/interface-request";
import { PracticePage, type PracticeSearch } from "@/components/practice-page";
export const dynamic = "force-dynamic";
export const generateMetadata = pageTitle("/listen");
export default function ListenPage({
  searchParams,
}: {
  searchParams: PracticeSearch;
}) {
  return <PracticePage skill="listen" searchParams={searchParams} />;
}
