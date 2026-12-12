import { pageTitle } from "@/lib/interface-request";
import { PracticePage, type PracticeSearch } from "@/components/practice-page";
export const dynamic = "force-dynamic";
export const generateMetadata = pageTitle("/speak/practice");
export default function SpeakPage({
  searchParams,
}: {
  searchParams: PracticeSearch;
}) {
  return <PracticePage skill="speak" searchParams={searchParams} />;
}
