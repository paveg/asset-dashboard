import { chmod, mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { load, type CheerioAPI } from "cheerio";

// Turns a saved MoneyForward ME page into a skeleton that keeps its markup
// and none of its data, for the fake MoneyForward the crawler is tested
// against. It works by allowlist: an element keeps its tag, its attribute
// names and the few attribute values below, and a text node survives only as
// labels from LABELS, punctuation and typed placeholders. Anything else
// becomes {{text}}, {{attr}}, {{id}} or {{url}}.
//
// Placeholder grammar: {{kind}} or {{kind:format}}.
//   {{text}}             a text node that is not all labels and shapes
//   {{yen}}              an integer with comma groups, a sign or ¥ before it, or 円 after it
//   {{int}}              any other integer
//   {{decimal}}          a number with a decimal point
//   {{date:<format>}}    a date, the format written as below (y/m/d, m/d(w), y-m, ...)
//   {{time}}             H:MM or H:MM:SS
//   {{id}}               an id in an id attribute, a URL path, a query value or a class
//   {{url}}              a URL that is not on MoneyForward or not a path
//   {{attr}}             any other attribute value
// A sign (-, ▲, +) stays outside the placeholder, as the parsers read it.
//
// Usage:
//   node apps/crawler/scripts/skeleton.ts [--report] <in.html> <out.html>
//   node apps/crawler/scripts/skeleton.ts [--report] <in-dir> <out-dir>
// --report prints each output's surviving text nodes and attribute values
// with counts, for checking by eye that no data is left.

// A group marked category names categories that differ from user to user.
// minimize.ts hides them, so a published page does not show which ones the
// user has.
type LabelGroup = { why: string; category?: true; labels: string[] };

export const LABELS: LabelGroup[] = [
  {
    why: "parse.ts or build.ts matches it",
    labels: [
      "振替",
      "未設定",
      "日付",
      "合計",
      "詳細",
      "種類",
      "名称・説明",
      "種類・名称",
      "名称",
      "残高",
      "保有金融機関",
      "引き落とし予定額",
      "引き落とし予定額合計",
      "未確定",
      "未定",
      "利用分",
      "分",
      "月末",
    ],
  },
  {
    why: "parse.ts or build.ts matches it, as an account or asset category",
    category: true,
    labels: ["銀行", "カード", "証券", "預金・現金", "株式(現物)", "投資信託"],
  },
  {
    why: "fixed MoneyForward headings, column headers and controls",
    labels: [
      "計算対象",
      "計算対象外",
      "内容",
      "金額",
      "円",
      "大項目",
      "中項目",
      "メモ",
      "変更",
      "削除",
      "編集",
      "追加",
      "保存",
      "キャンセル",
      "更新",
      "一括更新",
      "手入力",
      "資産の時系列推移",
      "資産",
      "負債",
      "負債構成",
      "負債詳細",
      "負債を追加",
      "ダウンロード",
      "CSV",
      "Excel",
      "ヶ月",
      "全期間",
      "銘柄コード",
      "銘柄名",
      "保有数",
      "平均取得単価",
      "現在値",
      "基準価額",
      "評価額",
      "前日比",
      "評価損益",
      "評価損益率",
      "利用残高",
      "引き落とし日",
      "ご利用残高",
      "現在のご利用額",
      "今日",
      "前月",
      "次月",
      "年",
      "月",
      "日",
      "火",
      "水",
      "木",
      "金",
      "土",
    ],
  },
  {
    why: "MoneyForward's asset, liability and account categories",
    category: true,
    labels: [
      "預金・現金・暗号資産",
      "株式(信用)",
      "債券",
      "先物OP",
      "FX",
      "暗号資産",
      "保険",
      "年金",
      "不動産",
      "ポイント",
      "ポイント・マイル",
      "その他の資産",
      "普通預金",
      "定期預金",
      "当座預金",
      "外貨預金",
      "預り金",
      "現金",
      "ポイント残高",
      "クレジットカード利用残高",
      "住宅ローン",
      "自動車ローン",
      "教育ローン",
      "カードローン",
      "奨学金",
      "その他",
      "その他の負債",
      "電子マネー",
      "電子マネー・プリペイド",
      "通販",
      "携帯",
      "仮想通貨・FX・貴金属",
      "その他保有資産",
    ],
  },
  {
    why: "MoneyForward's standard transaction categories (大項目, 中項目)",
    category: true,
    labels: [
      "未分類",
      "収入",
      "給与",
      "一時所得",
      "事業・副業",
      "配当所得",
      "不動産所得",
      "不明な入金",
      "その他入金",
      "食費",
      "食料品",
      "外食",
      "朝ご飯",
      "昼ご飯",
      "夜ご飯",
      "カフェ",
      "その他食費",
      "日用品",
      "子育て用品",
      "ドラッグストア",
      "おこづかい",
      "ペット用品",
      "タバコ",
      "その他日用品",
      "趣味・娯楽",
      "アウトドア",
      "ゴルフ",
      "スポーツ",
      "映画・音楽・ゲーム",
      "本",
      "旅行",
      "秘密の趣味",
      "その他趣味・娯楽",
      "交際費",
      "飲み会",
      "プレゼント代",
      "冠婚葬祭",
      "その他交際費",
      "交通費",
      "電車",
      "バス",
      "タクシー",
      "飛行機",
      "その他交通費",
      "衣服・美容",
      "衣服",
      "クリーニング",
      "美容院・理髪",
      "化粧品",
      "アクセサリー",
      "その他衣服・美容",
      "健康・医療",
      "フィットネス",
      "ボディケア",
      "医療費",
      "薬",
      "その他健康・医療",
      "自動車",
      "道路料金",
      "ガソリン",
      "駐車場",
      "車両",
      "車検・整備",
      "自動車保険",
      "その他自動車",
      "教養・教育",
      "書籍",
      "新聞・雑誌",
      "習いごと",
      "学費",
      "塾",
      "その他教養・教育",
      "特別な支出",
      "家具・家電",
      "住宅・リフォーム",
      "その他特別な支出",
      "現金・カード",
      "ATM引き出し",
      "カード引き落とし",
      "使途不明金",
      "その他現金・カード",
      "水道・光熱費",
      "光熱費",
      "電気代",
      "ガス・灯油代",
      "水道代",
      "その他水道・光熱費",
      "通信費",
      "携帯電話",
      "固定電話",
      "インターネット",
      "放送視聴料",
      "情報サービス",
      "宅配便・運送",
      "切手・はがき",
      "その他通信費",
      "住宅",
      "家賃・地代",
      "ローン返済",
      "管理費・積立金",
      "地震・火災保険",
      "その他住宅",
      "税・社会保障",
      "所得税・住民税",
      "年金保険料",
      "健康保険",
      "その他税・社会保障",
      "生命保険",
      "医療保険",
      "その他保険",
      "仕送り",
      "事業経費",
      "事業原価",
      "事業投資",
      "寄付金",
      "雑費",
    ],
  },
];

const D = "[0-9０-９]";
const AMOUNT_PREFIX = "[+＋\\-−－▲△¥￥]";

// Shapes a text is cut into, tried in this order at each position. The
// placeholder keeps the shape's kind and format so the fake MoneyForward can
// write a value of the same form back.
const SHAPES: { placeholder: string; pattern: string }[] = [
  { placeholder: "{{date:y/m/d}}", pattern: `${D}{4}/${D}{1,2}/${D}{1,2}` },
  { placeholder: "{{date:y-m-d}}", pattern: `${D}{4}-${D}{1,2}-${D}{1,2}` },
  { placeholder: "{{date:y年m月d日}}", pattern: `${D}{4}年${D}{1,2}月${D}{1,2}日` },
  { placeholder: "{{date:y年m月}}", pattern: `${D}{4}年${D}{1,2}月` },
  { placeholder: "{{date:m月d日}}", pattern: `${D}{1,2}月${D}{1,2}日` },
  { placeholder: "{{date:y/m}}", pattern: `${D}{4}/${D}{1,2}` },
  { placeholder: "{{date:y-m}}", pattern: `${D}{4}-${D}{1,2}` },
  { placeholder: "{{date:m/d(w)}}", pattern: `${D}{1,2}/${D}{1,2}[(（][日月火水木金土][)）]` },
  { placeholder: "{{date:m/d}}", pattern: `${D}{1,2}/${D}{1,2}` },
  { placeholder: "{{time}}", pattern: `${D}{1,2}[:：]${D}{2}(?:[:：]${D}{2})?` },
  { placeholder: "{{decimal}}", pattern: `${D}+(?:[,，]${D}{3})*[.．]${D}+` },
  {
    placeholder: "{{yen}}",
    pattern: `${D}{1,3}(?:[,，]${D}{3})+|(?<=${AMOUNT_PREFIX})${D}+|${D}+(?=\\s*円)`,
  },
  { placeholder: "{{int}}", pattern: `${D}+` },
];

const PUNCTUATION =
  /[\s:：/／()（）・\-－−‐、,，.．。~〜「」『』[\]【】|｜+＋%％▲△¥￥*＊#＃&＆=＝→←…!！?？]+/y;

const sticky = (pattern: string) => new RegExp(pattern, "y");
const escape = (label: string) => label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const LABEL_PATTERN = sticky(
  LABELS.flatMap((group) => group.labels)
    .toSorted((a, b) => b.length - a.length)
    .map(escape)
    .join("|"),
);
const TEXT_SHAPES = SHAPES.map(({ placeholder, pattern }) => ({
  placeholder,
  pattern: sticky(pattern),
}));

// The text cut into shapes, labels and punctuation, or null when some part
// is none of them.
function shapeOf(text: string, withLabels: boolean): string | null {
  let out = "";
  let at = 0;
  const matchAt = (pattern: RegExp) => {
    pattern.lastIndex = at;
    return pattern.exec(text)?.[0] ?? "";
  };
  while (at < text.length) {
    const shape = TEXT_SHAPES.find(({ pattern }) => matchAt(pattern) !== "");
    if (shape) {
      at += matchAt(shape.pattern).length;
      out += shape.placeholder;
      continue;
    }
    const kept = (withLabels ? matchAt(LABEL_PATTERN) : "") || matchAt(PUNCTUATION);
    if (kept === "") return null;
    at += kept.length;
    out += kept;
  }
  return out;
}

function skeletonText(raw: string): string {
  const [, lead = "", core = "", trail = ""] = /^(\s*)([\s\S]*?)(\s*)$/.exec(raw) ?? [];
  if (core === "") return raw;
  return `${lead}${shapeOf(core, true) ?? "{{text}}"}${trail}`;
}

// Ids the parsers or the browser select by, kept whole or up to the id part.
const IDS = {
  kept: new Set(["cf-detail-table", "submitto"]),
  prefixes: ["js-transaction-"],
};

// Path segments of MoneyForward URLs. Any other segment is an id or a date.
const PATH_WORDS = new Set([
  "accounts",
  "show",
  "show_manual",
  "edit",
  "new",
  "cf",
  "csv",
  "fetch",
  "summary",
  "bs",
  "portfolio",
  "history",
  "liability",
  "list",
  "monthly",
  "excel",
  "sign_in",
  "sign_out",
]);
const SITE_ORIGINS = new Set(["https://moneyforward.com", "https://id.moneyforward.com"]);
const QUERY_DATES: Record<string, string> = {
  year: "{{date:yyyy}}",
  month: "{{date:m}}",
  day: "{{date:d}}",
};

function skeletonUrl(raw: string): string {
  if (raw === "" || raw === "#") return raw;
  if (raw.startsWith("#")) return "#{{id}}";
  const absolute = /^[a-z][a-z\d+.-]*:|^\/\//i.test(raw);
  if (!absolute && !raw.startsWith("/")) return "{{url}}";
  let url: URL;
  try {
    url = new URL(raw, "https://moneyforward.com");
  } catch {
    return "{{url}}";
  }
  if (!SITE_ORIGINS.has(url.origin)) return "{{url}}";
  const segments = url.pathname.split("/").map((segment) => {
    if (segment === "" || PATH_WORDS.has(segment)) return segment;
    return shapeOf(safeDecode(segment), false) ?? "{{id}}";
  });
  const query = [...url.searchParams].map(([key, value]) => {
    if (!/^[a-z_[\]]+$/.test(key)) return "{{attr}}={{id}}";
    if (value === "") return key;
    return `${key}=${QUERY_DATES[key] ?? shapeOf(value, false) ?? "{{id}}"}`;
  });
  return [
    absolute ? url.origin : "",
    segments.join("/"),
    query.length > 0 ? `?${query.join("&")}` : "",
    url.hash ? "#{{id}}" : "",
  ].join("");
}

function safeDecode(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

const LONG_DIGITS = /\d{4,}/g;
const WORD = /^[A-Za-z][\w-]*$/;
// MoneyForward puts account hashes in class lists, so only lowercase CSS-style
// class names survive, plus the few camelCase ones its scripts use.
const CSS_CLASS = /^[a-z][a-z0-9_:-]*$/;
const CAMEL_CLASSES = new Set(["monthController"]);

function keepClass(token: string): string {
  if (/\d{4,}/.test(token)) return token.replace(LONG_DIGITS, "{{id}}");
  return CSS_CLASS.test(token) || CAMEL_CLASSES.has(token) ? token : "{{id}}";
}

// Attribute values that are kept, as the parsers, the browser or the page's
// layout read them. Every other value becomes {{attr}}.
const ATTRIBUTES: Record<string, (value: string) => string> = {
  class: (value) =>
    value
      .split(/(\s+)/)
      .map((part) => (/^\s*$/.test(part) ? part : keepClass(part)))
      .join(""),
  name: (value) => value.replace(LONG_DIGITS, "{{id}}"),
  type: (value) => (WORD.test(value) ? value : "{{attr}}"),
  role: (value) => (WORD.test(value) ? value : "{{attr}}"),
  charset: (value) => (WORD.test(value) ? value : "{{attr}}"),
  lang: (value) => (WORD.test(value) ? value : "{{attr}}"),
  colspan: (value) => (/^\d{1,2}$/.test(value) ? value : "{{attr}}"),
  rowspan: (value) => (/^\d{1,2}$/.test(value) ? value : "{{attr}}"),
  id: (value) => {
    if (IDS.kept.has(value)) return value;
    const prefix = IDS.prefixes.find((candidate) => value.startsWith(candidate));
    return prefix ? `${prefix}{{id}}` : "{{id}}";
  },
  href: skeletonUrl,
  action: skeletonUrl,
  src: () => "{{url}}",
};

function skeletonAttribute(name: string, value: string): string {
  if (value === "") return value;
  return (ATTRIBUTES[name.toLowerCase()] ?? (() => "{{attr}}"))(value);
}

// Elements dropped with all they hold.
const DROPPED = new Set(["noscript", "iframe", "frame", "object", "embed"]);
// Elements kept empty: their bodies are code or data, not markup.
const EMPTIED = new Set(["script", "style"]);

type Root = ReturnType<CheerioAPI["root"]>[number];
type Child = Root["children"][number];

function walk($: CheerioAPI, node: Root | Child): void {
  if (node.nodeType === 3) {
    node.data = skeletonText(node.data);
    return;
  }
  if (node.nodeType === 8 || node.nodeType === 4) {
    $(node).remove();
    return;
  }
  if (!("attribs" in node)) {
    if (node.nodeType === 9) for (const child of node.children.slice()) walk($, child);
    else if (!/^!doctype\b/i.test(node.name)) $(node).remove();
    return;
  }
  const tag = node.name.toLowerCase();
  if (DROPPED.has(tag)) {
    $(node).remove();
    return;
  }
  for (const [name, value] of Object.entries(node.attribs)) {
    // Tag managers write ids into attribute names, so those attributes go whole.
    if (/\d{4,}/.test(name)) delete node.attribs[name];
    else node.attribs[name] = skeletonAttribute(name, value);
  }
  if (EMPTIED.has(tag)) {
    $(node).empty();
    return;
  }
  for (const child of node.children.slice()) walk($, child);
}

export function skeleton(html: string): string {
  const $ = load(html);
  for (const root of $.root()) walk($, root);
  return $.html();
}

export type Survivors = { texts: Map<string, number>; attributes: Map<string, number> };

const count = (map: Map<string, number>, key: string) => map.set(key, (map.get(key) ?? 0) + 1);

// Every distinct text node and name=value attribute left in a page.
export function survivors(html: string): Survivors {
  const $ = load(html);
  const texts = new Map<string, number>();
  const attributes = new Map<string, number>();
  const visit = (node: Root | Child): void => {
    if (node.nodeType === 3) {
      const text = node.data.trim();
      if (text !== "") count(texts, text);
      return;
    }
    if ("attribs" in node) {
      for (const [name, value] of Object.entries(node.attribs))
        count(attributes, `${name}=${value}`);
    }
    if ("children" in node) for (const child of node.children) visit(child);
  };
  for (const root of $.root()) visit(root);
  return { texts, attributes };
}

const countLines = (map: Map<string, number>) =>
  [...map]
    .toSorted(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([value, n]) => `  ${String(n).padStart(5)}  ${JSON.stringify(value)}`);

function formatSurvivors(file: string, { texts, attributes }: Survivors): string {
  return [
    `== ${file}`,
    "texts:",
    ...countLines(texts),
    "attributes:",
    ...countLines(attributes),
    "",
  ].join("\n");
}

// Skeletons are written for the owner only until a person has checked them.
async function writePrivate(file: string, content: string): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  await writeFile(file, content, { mode: 0o600 });
  await chmod(file, 0o600);
}

async function main(args: string[]): Promise<void> {
  const report = args.includes("--report");
  const [input, output] = args.filter((arg) => arg !== "--report");
  if (!input || !output) {
    throw new Error("usage: skeleton.ts [--report] <in.html|in-dir> <out.html|out-dir>");
  }
  const pairs = (await stat(input)).isDirectory()
    ? (await readdir(input))
        .filter((name) => name.endsWith(".html"))
        .toSorted()
        .map((name) => [path.join(input, name), path.join(output, name)] as const)
    : [[input, output] as const];
  for (const [from, to] of pairs) {
    const result = skeleton(await readFile(from, "utf8"));
    await writePrivate(to, result);
    if (report) console.log(formatSurvivors(path.basename(to), survivors(result)));
  }
}

if (import.meta.main) await main(process.argv.slice(2));
