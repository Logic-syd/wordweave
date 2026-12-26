import type { Segment, Term } from "../../src/lib/schemas";
import type { TargetLanguage } from "./languages";

// Small, hand-maintained alignment lexicon, not a stemmer or a translation
// service. Only an exact source form AND an unambiguous translated span qualify.
// Noun capitalization and umlauts are preserved in the actual source form.
// A fourth column shares the lemma when an inflection needs its own glosses.
const entries = [
  [
    "künstliche Intelligenz|künstlichen Intelligenz",
    "人工智能",
    "artificial intelligence",
  ],
  [
    "maschinelles Lernen|maschinellen Lernens|maschinellen Lernen",
    "机器学习",
    "machine learning",
  ],
  [
    "neuronale Netze|neuronalen Netze|neuronalen Netzen",
    "神经网络",
    "neural networks",
  ],
  [
    "erneuerbare Energien|erneuerbaren Energien",
    "可再生能源",
    "renewable energy|renewable energies",
  ],
  [
    "kritisches Denken|kritischen Denkens",
    "批判性思维|批判性思考",
    "critical thinking",
  ],
  ["Datenschutz", "数据保护|隐私保护", "data protection|privacy"],
  [
    "Datenschutzrichtlinie",
    "隐私政策|数据保护政策",
    "privacy policy|data protection policy",
  ],
  [
    "Datenschutzrichtlinien",
    "隐私政策|数据保护政策",
    "privacy policies|data protection policies",
    "Datenschutzrichtlinie",
  ],
  [
    "Datenschutzerklärung",
    "隐私声明|数据保护声明",
    "privacy notice|privacy statement",
  ],
  [
    "Datenschutzerklärungen",
    "隐私声明|数据保护声明",
    "privacy notices|privacy statements",
    "Datenschutzerklärung",
  ],
  ["Datensicherheit", "数据安全", "data security"],
  ["Datenbank|Datenbanken", "数据库", "database|databases"],
  ["Datenverarbeitung", "数据处理", "data processing"],
  ["Datenanalyse", "数据分析", "data analysis"],
  ["Schnittstelle|Schnittstellen", "接口", "interface|interfaces"],
  ["Quellcode|Quellcodes", "源代码", "source code"],
  ["Dokumentation|Dokumentationen", "文档", "documentation"],
  ["Anleitung", "指南|说明书", "guide|instructions|manual"],
  ["Anleitungen", "指南|说明书", "guides|instructions|manuals", "Anleitung"],
  [
    "Bedienungsanleitung",
    "使用说明书|操作指南",
    "user manual|operating instructions",
  ],
  [
    "Bedienungsanleitungen",
    "使用说明书|操作指南",
    "user manuals|operating instructions",
    "Bedienungsanleitung",
  ],
  ["Verschlüsselung", "加密", "encryption"],
  ["Authentifizierung", "身份验证|认证", "authentication"],
  [
    "Berechtigung|Berechtigungen",
    "权限|授权",
    "permission|permissions|authorization",
  ],
  ["Zugriffskontrolle", "访问控制", "access control"],
  ["Nebenläufigkeit", "并发性|并发", "concurrency"],
  ["Fehlerbehandlung", "错误处理|异常处理", "error handling"],
  ["Fehlerbehebung", "故障排除|错误修复", "troubleshooting|bug fixing"],
  [
    "Benutzeroberfläche|Benutzeroberflächen",
    "用户界面",
    "user interface|user interfaces",
  ],
  [
    "Arbeitsablauf|Arbeitsabläufe|Arbeitsabläufen",
    "工作流程|工作流",
    "workflow|workflows",
  ],
  ["Anforderung|Anforderungen", "需求|要求", "requirement|requirements"],
  ["Anwendung|Anwendungen", "应用程序|应用", "application|applications"],
  ["Abhängigkeit|Abhängigkeiten", "依赖关系|依赖项", "dependency|dependencies"],
  ["Bereitstellung", "部署|交付", "deployment|provision"],
  ["Veröffentlichung", "发布|出版", "release|publication"],
  ["Leistung", "性能|表现", "performance"],
  ["Leistungsfähigkeit", "性能|能力", "performance|capability"],
  ["Skalierbarkeit", "可扩展性", "scalability"],
  ["Wartbarkeit", "可维护性", "maintainability"],
  ["Verfügbarkeit", "可用性", "availability"],
  ["Zuverlässigkeit", "可靠性", "reliability"],
  ["Nachhaltigkeit", "可持续性", "sustainability"],
  ["Wahrscheinlichkeit", "概率|可能性", "probability|likelihood"],
  ["Verantwortung", "责任", "responsibility"],
  ["Entscheidung|Entscheidungen", "决策|决定", "decision|decisions"],
  ["Herausforderung|Herausforderungen", "挑战", "challenge|challenges"],
  [
    "Voraussetzung|Voraussetzungen",
    "前提条件|先决条件|前提",
    "prerequisite|prerequisites|precondition|preconditions",
  ],
  ["Zusammenarbeit", "合作|协作", "collaboration|cooperation"],
  ["Entwicklung|Entwicklungen", "开发|发展", "development|developments"],
  ["Erfahrung|Erfahrungen", "经验", "experience|experiences"],
  ["Auswirkung|Auswirkungen", "影响", "impact|impacts|effect|effects"],
  [
    "Zusammenhang|Zusammenhänge",
    "关联|联系|背景",
    "context|connection|connections",
  ],
  ["Zusammenfassung", "摘要|总结", "summary"],
  ["Rückmeldung|Rückmeldungen", "反馈", "feedback"],
  ["Verbesserung|Verbesserungen", "改进|改善", "improvement|improvements"],
  ["Verständnis", "理解", "understanding"],
  ["Kenntnisse", "知识|技能", "knowledge|skills"],
  ["Fähigkeit|Fähigkeiten", "能力|技能", "ability|abilities|skill|skills"],
  ["Ausbildung", "培训|教育", "training|education"],
  [
    "Weiterbildung",
    "继续教育|进修|培训",
    "further education|continuing education|training",
  ],
  [
    "Vorstellungsgespräch|Vorstellungsgespräche",
    "面试",
    "job interview|job interviews|interview|interviews",
  ],
  [
    "Bewerbung|Bewerbungen",
    "求职申请|申请",
    "job application|job applications|application|applications",
  ],
  ["Arbeitgeber", "雇主", "employer|employers"],
  ["Arbeitnehmer", "雇员|员工", "employee|employees"],
  ["Arbeitsbedingungen", "工作条件", "working conditions"],
  ["Verhandlung|Verhandlungen", "谈判", "negotiation|negotiations"],
  ["Vereinbarung|Vereinbarungen", "协议|约定", "agreement|agreements"],
  ["Frist|Fristen", "截止日期|期限", "deadline|deadlines"],
  ["Lieferzeit", "交货时间|交付时间|配送时间|送达时间", "delivery time"],
  [
    "Lieferzeiten",
    "交货时间|交付时间|配送时间|送达时间",
    "delivery times",
    "Lieferzeit",
  ],
  ["Freigabe", "批准|核准", "approval"],
  ["Freigaben", "批准|核准", "approvals", "Freigabe"],
  [
    "Genehmigung|Genehmigungen",
    "批准|许可",
    "approval|approvals|permit|permits",
  ],
  ["Versicherung|Versicherungen", "保险", "insurance"],
  ["Wirtschaft", "经济", "economy"],
  ["Wettbewerb", "竞争", "competition"],
  ["Investition|Investitionen", "投资", "investment|investments"],
  ["Infrastruktur", "基础设施", "infrastructure"],
  ["Energieversorgung", "能源供应", "energy supply"],
  ["Klimawandel", "气候变化", "climate change"],
  ["Umweltschutz", "环境保护", "environmental protection"],
  ["Forschung", "研究", "research"],
  ["Wissenschaft", "科学", "science"],
  ["Technologie|Technologien", "技术", "technology|technologies"],
  ["Algorithmus|Algorithmen", "算法", "algorithm|algorithms"],
  ["Trainer", "教练|主教练|训练师", "coach|trainer|manager"],
  ["Trainerin", "教练|主教练|训练师", "coach|trainer|manager"],
  ["Spieler", "球员|选手|玩家", "player|players"],
  ["Spielerin", "球员|选手|玩家", "player"],
  ["Aufstellung", "阵容", "lineup|line-up"],
  ["Aufstellungen", "阵容", "lineups|line-ups", "Aufstellung"],
  ["Startaufstellung", "首发阵容", "starting lineup|starting line-up"],
  [
    "Startaufstellungen",
    "首发阵容",
    "starting lineups|starting line-ups",
    "Startaufstellung",
  ],
  ["Torwart", "守门员|门将", "goalkeeper|goalie"],
  ["Elfmeter", "点球", "penalty kick|penalty kicks|penalty|penalties"],
  ["Elfmeters", "点球", "penalty kick|penalty", "Elfmeter"],
  ["Elfmetern", "点球", "penalty kicks|penalties", "Elfmeter"],
  ["Gift|Gifts|Giftes", "毒药|毒物", "poison"],
  ["Gifte|Giften", "毒药|毒物", "poisons", "Gift"],
  ["Patient", "患者|病人", "patient"],
  // Weak masculine noun: "dem Patienten" is singular, "den Patienten" can be plural.
  ["Patienten", "患者|病人", "patients|patient", "Patient"],
  ["Patientin", "患者|病人", "patient"],
  ["Patientinnen", "患者|病人", "patients", "Patientin"],
  [
    "berücksichtigen|berücksichtigt",
    "考虑|顾及",
    "consider|considers|considered|take into account",
  ],
  [
    "gewährleisten|gewährleistet",
    "确保|保证",
    "ensure|ensures|guarantee|guarantees",
  ],
  ["vermeiden|vermieden", "避免", "avoid|avoided"],
  ["überprüfen|überprüft", "检查|验证", "check|checks|verify|verifies"],
  ["verbessern|verbessert", "改进|改善", "improve|improves|improved"],
  ["entwickeln|entwickelt", "开发|发展", "develop|develops|developed"],
  ["umsetzen|umgesetzt", "实施|实现", "implement|implemented"],
  [
    "nachvollziehbar",
    "可追溯|可以理解|可理解",
    "traceable|understandable|comprehensible",
  ],
  ["zuverlässig|zuverlässige|zuverlässigen", "可靠", "reliable"],
  ["nachhaltig|nachhaltige|nachhaltigen", "可持续", "sustainable"],
] as const;

export const germanWordPattern =
  /(?<![\p{L}\p{N}_'’‐‑-])[\p{Script=Latin}]+(?:[-'’][\p{Script=Latin}]+)*(?![\p{L}\p{N}_'’‐‑-])/gu;
const basic = new Set(
  "der die das den dem des ein eine einer eines einem einen und oder aber denn weil dass wenn als obwohl deshalb trotzdem außerdem zum beispiel im gegensatz ist sind war waren sein haben hat hatte werden wird wurde es ich du er sie wir ihr man sich nicht kein keine auch nur schon noch sehr so dann immer oft gut besser einfach wichtig schön groß klein heute morgen gestern montag dienstag mittwoch donnerstag freitag samstag sonntag arbeit tag zeit menschen sagen sagte sagt machen macht gehen geht kommen kommt sehen sieht können kann müssen muss sollen soll wollen will für mit bei von zu auf in an am im vom beim über unter durch ohne gegen zwischen selbst".split(
    " ",
  ),
);
const ordinary = new Set([
  "in bezug auf",
  "im allgemeinen",
  "auf der anderen seite",
  "aus diesem grund",
  "mit anderen worten",
  "react",
  "typescript",
  "javascript",
  "google",
  "openai",
  "deepseek",
  "claude",
  "microsoft",
  "apple",
  "api",
  "http",
  "https",
  "html",
  "css",
  "json",
  "ki",
]);
export function keepGermanExpression(form: string, sentence: string) {
  const normalized = form.trim().toLocaleLowerCase("de").replace(/\s+/g, " ");
  if (ordinary.has(normalized)) return false;
  const words = normalized.split(" ");
  if (
    !words.length ||
    words.length > 5 ||
    words.every((word) => basic.has(word))
  )
    return false;
  const escaped = form.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(
    `(?<![\\p{L}\\p{N}_'’‐‑-])${escaped}(?![\\p{L}\\p{N}_'’‐‑-])`,
    "iu",
  ).test(sentence);
}

// Single-form lookups must not scan the entire German lexicon per saved
// word. Both paths use the same headword, category and noun-capitalization rule.
type GermanForm = Pick<Term, "lemma" | "partOfSpeech" | "category">;
const byForm = new Map<string, GermanForm>();
const lexicon = entries.map(([forms, zh, en, lemma]) => {
  const variants = forms.split("|");
  const technical =
    /(?:daten|schnitt|code|verschlüssel|authent|nebenläufig|fehler|neuron|intelligenz|lernen|skalier|algorithm|benutzer)/i.test(
      forms,
    );
  const word: GermanForm = {
    lemma: lemma ?? variants[0],
    partOfSpeech: forms.includes(" ")
      ? "phrase"
      : /^[A-ZÄÖÜ]/.test(forms)
        ? "noun"
        : "other",
    category: technical ? "technical" : "general",
  };
  for (const form of variants) byForm.set(form.toLowerCase(), word);
  const pattern = variants
    .map((form) => form.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
    .join("|");
  const matcher = new RegExp(
    `(?<![\\p{L}\\p{M}\\p{N}_'’‐‑-])(?:${pattern})(?![\\p{L}\\p{M}\\p{N}_'’‐‑-])`,
    "giu",
  );
  return { word, zh, en, matcher, score: technical ? 100 : 55 };
});

function capitalized(word: GermanForm, form: string) {
  return word.partOfSpeech !== "noun" || /^[A-ZÄÖÜ]/.test(form);
}

export function germanForm(form: string) {
  const word = byForm.get(form.toLowerCase());
  return word && capitalized(word, form) ? word : undefined;
}

export function germanExpressions(text: string, target: TargetLanguage) {
  return lexicon.flatMap(({ matcher, word, zh, en, score }) =>
    [...text.matchAll(matcher)]
      .filter((match) => capitalized(word, match[0]))
      .map((match) => ({
        match,
        ...word,
        meanings: (target === "en" ? en : zh).split("|"),
        score,
      })),
  );
}

/** Downsample excessive AI terms locally. Keep complete source forms spread
 * over the paragraph; dropped terms use their already supplied translation. */
export function selectGermanTerms(
  segments: Segment[],
  source: string,
  terms: Term[],
  limit: number,
  preferred: ReadonlySet<Segment> = new Set(),
): Set<Segment> {
  const words = [...source.matchAll(germanWordPattern)];
  const candidates = segments.flatMap((segment) => {
    if (
      segment.type !== "term" ||
      !keepGermanExpression(segment.text, segment.sentence)
    )
      return [];
    const start = source.indexOf(segment.text);
    const term = terms.find((term) => term.id === segment.termId);
    return [
      {
        segment,
        preferred: Number(preferred.has(segment)),
        start,
        wordIndex: words.filter((w) => w.index! < start).length,
        lemma: term?.lemma ?? segment.text,
        score: term?.category === "technical" ? 100 : 50,
      },
    ];
  });
  const chosen: typeof candidates = [];
  const available = (candidate: (typeof candidates)[number]) =>
    !chosen.some((c) => c.lemma === candidate.lemma);
  const width = Math.max(1, words.length / Math.max(1, limit));
  for (let bucket = 0; bucket < limit; bucket++) {
    const center = (bucket + 0.5) * width;
    const choices = candidates.filter(
      (c) =>
        available(c) &&
        c.wordIndex >= bucket * width &&
        c.wordIndex < (bucket + 1) * width,
    );
    choices.sort(
      (a, b) =>
        b.preferred - a.preferred ||
        b.score -
          Math.abs(b.wordIndex - center) -
          (a.score - Math.abs(a.wordIndex - center)),
    );
    if (choices[0]) chosen.push(choices[0]);
  }
  while (chosen.length < limit) {
    const next = candidates
      .filter(available)
      .sort((a, b) => b.preferred - a.preferred || b.score - a.score)[0];
    if (!next) break;
    chosen.push(next);
  }
  return new Set(chosen.map((c) => c.segment));
}

/** Remove only an exact adjacent Chinese gloss duplicated by the model.
 * This does not guess synonyms, alter source terms or touch protected markup. */
export function deduplicateGermanGlosses(segments: Segment[]): Segment[] {
  let changed = false;
  const result = segments.map((segment) => ({ ...segment }));
  for (let i = 1; i < result.length; i++) {
    const term = result[i],
      previous = result[i - 1];
    if (
      term.type !== "term" ||
      previous.type !== "text" ||
      !/^[\u3400-\u9fff]{2,}$/.test(term.meaning)
    )
      continue;
    if (previous.text.endsWith(term.meaning)) {
      previous.text = previous.text.slice(0, -term.meaning.length);
      changed = true;
    }
  }
  return changed ? result : segments;
}
