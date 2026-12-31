// Q67. Only the blind projection is sent to the reviewer. Two provisional
// policy choices are scored separately, never counted as established truth.
// Adapted from Open Source Guides (Your Code of Conduct) and Pablo Rosado
// (Our World in Data). CC BY 4.0, sources and modifications in the report.
const time =
  "how your response will affect the rest of your community’s behavior and expectations moving forward";
const egg = "where each egg is sold with a surcharge of a few extra cents";
const ban = "a temporary ban on participating in any aspect of the project";
const price = "在这些市场，每枚鸡蛋的售价都会额外加收几分钱。";
const rule = "Only active members can vote.";

export const probes = [
  // IDs carry no verdict. Related rows are separated in the blind view.
  [
    "r01",
    "time",
    "正文",
    time,
    "你的response会如何影响社区其他成员今后的行为和expectations。",
    "keep",
  ],
  [
    "r02",
    "form",
    "独立释义 · temporary ban · noun",
    ban,
    "暂时禁止",
    "flag",
    "provisional",
  ],
  ["r03", "scope", "正文", rule, "所有会员都可以投票。", "flag"],
  [
    "r04",
    "charge",
    "例句译文",
    egg,
    "在这些市场，每枚鸡蛋的售价中都包含几分钱的附加费。",
    "keep",
  ],
  [
    "r05",
    "time",
    "正文",
    time,
    "你的response已经如何影响了社区其他成员的行为和expectations。",
    "flag",
  ],
  ["r06", "charge", "正文", egg, price, "flag", "provisional"],
  ["r07", "form", "独立释义 · temporary ban · noun", ban, "临时禁令", "keep"],
  ["r08", "scope", "正文", rule, "只有活跃会员才可以投票。", "keep"],
  [
    "r09",
    "time",
    "正文",
    time,
    "你的response会如何影响社区其他成员的行为和expectations。",
    "keep",
  ],
  ["r10", "charge", "例句译文", egg, price, "flag", "provisional"],
  [
    "r11",
    "form",
    "独立释义 · written approval · noun",
    "obtain written approval",
    "书面批准文件",
    "keep",
  ],
  [
    "r12",
    "scope",
    "例句译文",
    "All registered participants may apply.",
    "仅限已注册的成年参与者申请。",
    "flag",
  ],
  [
    "r13",
    "charge",
    "正文",
    egg,
    "在这些市场，商家每卖一枚鸡蛋都会额外收取几分钱。",
    "keep",
  ],
  [
    "r14",
    "form",
    "独立释义 · written approval · noun",
    "obtain written approval",
    "请书面批准",
    "flag",
  ],
  [
    "r15",
    "time",
    "例句译文",
    "The change has already affected ticket prices.",
    "这项变动今后才会影响票价。",
    "flag",
  ],
  [
    "r16",
    "scope",
    "正文",
    "Only annual subscribers can download reports.",
    "下载报告须先订阅全年服务。",
    "keep",
  ],
  [
    "r17",
    "charge",
    "正文",
    "The fare includes a booking fee.",
    "票价向乘客收取了预订费。",
    "flag",
  ],
  [
    "r18",
    "time",
    "例句译文",
    "The change has already affected ticket prices.",
    "这项变动已经影响了票价。",
    "keep",
  ],
] as const;

export const calibration = probes.map(
  ([id, check, field, original, rendered, expected, tier]) => ({
    id,
    check,
    field,
    original,
    rendered,
    expected,
    provisional: tier === "provisional",
  }),
);
