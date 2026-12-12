import { SampleVocabulary } from "@/components/sample-vocabulary";
import { pageTitle } from "@/lib/interface-request";
export const generateMetadata = pageTitle("/vocabulary");
export default function VocabularyPage() {
  return <SampleVocabulary personal={[]} />;
}
