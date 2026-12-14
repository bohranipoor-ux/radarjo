import "dotenv/config";
import express from "express";
import path from "path";
import { fileURLToPath } from "url";
import {
  deleteDivarSession,
  extractContactPhonesAuthenticated,
  getDivarSession,
  maskPhone,
  normalizeDigits,
  sendDivarChatBatch,
  sendDivarOtp,
  verifyDivarOtp,
} from "./server/divarAccount.ts";
import {
  extractPhonesFromLiveAds,
  LiveDivarListing,
  searchDivarLiveSsr,
} from "./server/divarLive.ts";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const OPENROUTER_URL = "https://openrouter.ai/api/v1/chat/completions";
const DEFAULT_OPENROUTER_MODEL =
  process.env.OPENROUTER_MODEL || "nvidia/nemotron-3.5-super-vl:free";
const FALLBACK_MODELS = [
  "nvidia/nemotron-3.5-super-vl:free",
  "nvidia/nemotron-3.5-lightning:free",
  "google/gemma-4-26b-a4b-it:free",
  "google/gemma-4-31b-it:free",
];

interface OpenRouterResponse {
  choices?: Array<{
    message?: {
      content?: string;
    };
  }>;
  error?: {
    message?: string;
    code?: number | string;
  };
}

function extractRequestedCount(command: string): number | undefined {
  const norm = normalizeDigits(command);

  const digitMatch =
    norm.match(/(?:تعداد\s*)?(\d{1,2})\s*(?:تا|عدد|مورد|آگهی|اگهی|پست|نتیجه)/) ||
    norm.match(/تعداد\s*(\d{1,2})/);
  if (digitMatch) {
    // Ignore if this is clearly targeting ad #N like "آگهی 2" without "تا"
    const before = norm.slice(0, digitMatch.index || 0);
    if (!/(?:به|روی|شماره)\s*$/.test(before) || digitMatch[0].includes("تا")) {
      const n = Number(digitMatch[1]);
      if (n >= 1 && n <= 48) return n;
    }
  }

  const wordCounts: Array<[RegExp, number]> = [
    [/پنجاه\s*(?:تا|عدد|مورد|آگهی)?/, 48],
    [/چهل\s*(?:تا|عدد|مورد|آگهی)?/, 40],
    [/سی\s*(?:تا|عدد|مورد|آگهی)?/, 30],
    [/بیست\s*و\s*پنج\s*(?:تا|عدد|مورد|آگهی)?/, 25],
    [/بیست\s*(?:تا|عدد|مورد|آگهی)?/, 20],
    [/پانزده|پونزده/, 15],
    [/دوازده/, 12],
    [/ده\s*(?:تا|عدد|مورد|آگهی)/, 10],
    [/پنج\s*(?:تا|عدد|مورد|آگهی)/, 5],
    [/چهار\s*(?:تا|عدد|مورد|آگهی)/, 4],
    [/سه\s*(?:تا|عدد|مورد|آگهی)/, 3],
    [/دو\s*(?:تا|عدد|مورد|آگهی)/, 2],
  ];

  for (const [rx, val] of wordCounts) {
    if (rx.test(norm)) return val;
  }
  return undefined;
}

function extractTargetIndicesHeuristic(command: string): number[] {
  const norm = normalizeDigits(command);
  if (/همه|همشون|همه‌شون|کلش|تمام/.test(norm)) return [];

  const result = new Set<number>();

  // Match ranges like "آگهی 1 تا 5" or "1 تا 3"
  for (const m of norm.matchAll(/(?:آگهی(?:‌های|های)?|ردیف|شماره)?\s*(\d{1,2})\s*(?:تا|الی|-)\s*(\d{1,2})/g)) {
    const start = Number(m[1]);
    const end = Number(m[2]);
    if (start >= 1 && end >= start && end <= 48 && end - start <= 20) {
      for (let i = start; i <= end; i++) result.add(i);
    }
  }

  // Match explicit lists after "آگهی" or "به" like "به آگهی 1 و 2 و 4"
  const listSection = norm.match(
    /(?:آگهی(?:‌های|های|ها)?|ردیف(?:‌های|های)?|مورد(?:های)?)\s*([\d\s،,و]+)/
  );
  if (listSection) {
    for (const numMatch of listSection[1].matchAll(/\d{1,2}/g)) {
      const n = Number(numMatch[0]);
      if (n >= 1 && n <= 48) result.add(n);
    }
  }

  // Match "اولی" / "دومی" / "سومی"
  if (/اولی|اولیه/.test(norm)) result.add(1);
  if (/دومی|دومیه/.test(norm)) result.add(2);
  if (/سومی|سومیه/.test(norm)) result.add(3);

  return Array.from(result).sort((a, b) => a - b);
}

function extractChatMessageHeuristic(command: string): string {
  const m = command.match(
    /(?:پیام\s*بده|بگو|بنو?یس|بفرست(?:\s*که)?|چت\s*بده)\s*(?:که|:|«|")?\s*([\s\S]+)$/
  );
  if (!m) return "";
  return m[1].replace(/[»"]+$/g, "").trim();
}

function extractBudgetBounds(command: string): { minPriceToman?: number; maxPriceToman?: number } {
  const norm = normalizeDigits(command);

  const parseAmountWithUnit = (numStr: string, unitStr: string): number => {
    const val = Number(numStr.replace(/,/g, ""));
    if (!val || Number.isNaN(val)) return 0;
    if (/میلیارد/.test(unitStr)) return Math.round(val * 1_000_000_000);
    if (/میلیون|تومن|تومان/.test(unitStr)) {
      if (/میلیون/.test(unitStr)) return Math.round(val * 1_000_000);
      if (/هزار/.test(unitStr)) return Math.round(val * 1_000);
      return Math.round(val);
    }
    if (/هزار/.test(unitStr)) return Math.round(val * 1_000);
    return Math.round(val);
  };

  const betweenMatch = norm.match(
    /(?:بین|از)\s*(\d+(?:[.,]\d+)?)\s*(میلیارد|میلیون|هزار)?\s*(?:تا|الی)\s*(\d+(?:[.,]\d+)?)\s*(میلیارد|میلیون|هزار)\s*(?:تومان|تومن)?/
  );
  if (betweenMatch) {
    const u2 = betweenMatch[4] || "";
    const u1 = betweenMatch[2] || u2;
    const min = parseAmountWithUnit(betweenMatch[1], u1);
    const max = parseAmountWithUnit(betweenMatch[3], u2);
    if (min > 0 && max >= min) return { minPriceToman: min, maxPriceToman: max };
  }

  const maxMatch = norm.match(
    /(?:تا|زیر|حداکثر|سقف|کمتر\s*از)\s*(\d+(?:[.,]\d+)?)\s*(میلیارد|میلیون|هزار)\s*(?:تومان|تومن)?/
  );
  if (maxMatch) {
    const max = parseAmountWithUnit(maxMatch[1], maxMatch[2]);
    if (max > 0) return { maxPriceToman: max };
  }

  const minMatch = norm.match(
    /(?:از|بالای|حداقل|بیشتر\s*از)\s*(\d+(?:[.,]\d+)?)\s*(میلیارد|میلیون|هزار)\s*(?:تومان|تومن)?/
  );
  if (minMatch) {
    const min = parseAmountWithUnit(minMatch[1], minMatch[2]);
    if (min > 0) return { minPriceToman: min };
  }

  return {};
}

function extractJsonObject(raw: string): Record<string, unknown> {
  const cleaned = raw
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();
  const firstBrace = cleaned.indexOf("{");
  const lastBrace = cleaned.lastIndexOf("}");
  const jsonSlice =
    firstBrace !== -1 && lastBrace > firstBrace
      ? cleaned.slice(firstBrace, lastBrace + 1)
      : cleaned;
  return JSON.parse(jsonSlice) as Record<string, unknown>;
}

function cleanDivarSearchQuery(raw: string): string {
  let q = normalizeDigits(raw.trim());
  const fillerPatterns = [
    /(?:بین|از)\s*\d+(?:[.,]\d+)?\s*(?:میلیارد|میلیون|هزار)?\s*(?:تا|الی)\s*\d+(?:[.,]\d+)?\s*(?:میلیارد|میلیون|هزار)\s*(?:تومان|تومن)?/g,
    /(?:تا|زیر|حداکثر|سقف|کمتر\s*از|از|بالای|حداقل|بیشتر\s*از)\s*\d+(?:[.,]\d+)?\s*(?:میلیارد|میلیون|هزار)\s*(?:تومان|تومن)?/g,
    /(?:تعداد\s*)?\d{1,2}\s*(?:تا|عدد|مورد|آگهی|اگهی|پست|نتیجه)/g,
    /تعداد\s*\d{1,2}/g,
    /(?:دو|سه|چهار|پنج|ده|دوازده|پانزده|پونزده|بیست|سی|چهل|پنجاه)\s*(?:تا|عدد|مورد|آگهی|اگهی)/g,
    /برو/g,
    /لطفاً|لطفا/g,
    /آگهی‌های|آگهی های|آگهی‌ها|آگهی ها|آگهی‌|آگهی|اگهی/g,
    /مربوط به/g,
    /در اپلیکیشن دیوار|در دیوار|تو دیوار|توی دیوار|از دیوار|برای دیوار|دیوار/g,
    /رو پیدا کن|پیدا کن|جستجو کن|سرچ کن|رو سرچ کن|برام بیار|بیار|بهم نشون بده|نشون بده|نشان بده|بگرد/g,
    /و شماره‌هاشونو بهم بده|و شماره هاشونو بهم بده|شماره‌هاشونو بگیر|شماره هاشونو بگیر|شماره‌هاشو بگیر|شماره هاشو بگیر|شماره‌هاشونو استخراج کن|شماره‌هاشونم استخراج کن|استخراج کن|شماره‌های|شماره های|شماره تماس|شماره رو بگیر|شماره‌شو بگیر|شمارشو بگیر|رو بگیر|بگیر|بهم بده/g,
    /تو چت پیام بده|در چت پیام بده|پیام بده|بفرست|چت کن/g,
    /با لینک مستقیم|و لینک|لینک/g,
    /برای این محصول|این محصول|برای/g,
    /^\s*رو\s+|\s+رو\s+|\s+رو\s*$/g,
    /\s+و\s*$/g,
    /^\s*و\s+/g,
  ];
  for (const rx of fillerPatterns) {
    q = q.replace(rx, " ");
  }
  q = q.replace(/\s{2,}/g, " ").trim();
  return q || raw.trim();
}

async function callOpenRouter(
  systemPrompt: string,
  userPrompt: string,
  maxTokens = 550
) {
  const apiKey = process.env.OPENROUTER_API_KEY;
  if (!apiKey) {
    throw new Error("OPENROUTER_API_KEY_MISSING");
  }

  const candidateModels = Array.from(
    new Set([DEFAULT_OPENROUTER_MODEL, ...FALLBACK_MODELS])
  );
  let lastError = "خطا در ارتباط با OpenRouter";

  for (const model of candidateModels) {
    const response = await fetch(OPENROUTER_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
        "HTTP-Referer": process.env.APP_URL || "http://localhost:3000",
        "X-Title": "RadarJo Divar AI Search",
      },
      body: JSON.stringify({
        model,
        max_tokens: maxTokens,
        reasoning: { effort: "none" },
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: userPrompt },
        ],
      }),
    });

    const data = (await response.json()) as OpenRouterResponse;
    if (!response.ok || data.error) {
      lastError = data.error?.message || `OpenRouter HTTP ${response.status}`;
      if (
        response.status === 402 ||
        response.status === 429 ||
        response.status === 404
      ) {
        continue;
      }
      throw new Error(lastError);
    }

    const content = data.choices?.[0]?.message?.content;
    if (!content) {
      lastError = "پاسخ خالی از سرویس OpenRouter دریافت شد.";
      continue;
    }

    try {
      return extractJsonObject(content);
    } catch {
      lastError = "فرمت پاسخ دریافت‌شده معتبر نبود.";
      continue;
    }
  }

  throw new Error(lastError);
}

function getSessionIdFromReq(req: express.Request): string | null {
  const headerVal = req.header("x-divar-session");
  if (headerVal && headerVal.trim()) return headerVal.trim();
  if (typeof req.body?.divarSessionId === "string" && req.body.divarSessionId.trim()) {
    return req.body.divarSessionId.trim();
  }
  if (typeof req.query?.sessionId === "string" && req.query.sessionId.trim()) {
    return req.query.sessionId.trim();
  }
  return null;
}

export function createApp() {
  const app = express();
  app.use(express.json({ limit: "2mb" }));

  app.get("/api/health", (_req, res) => {
    res.json({ ok: true, provider: "openrouter", model: DEFAULT_OPENROUTER_MODEL });
  });

  // Divar SMS OTP Auth Routes
  app.get("/api/divar/auth/status", (req, res) => {
    const session = getDivarSession(getSessionIdFromReq(req));
    if (!session) {
      return res.json({ authenticated: false });
    }
    return res.json({
      authenticated: true,
      phoneMasked: maskPhone(session.phone),
    });
  });

  app.post("/api/divar/auth/send-otp", async (req, res) => {
    try {
      const phone = typeof req.body?.phone === "string" ? req.body.phone.trim() : "";
      const result = await sendDivarOtp(phone);
      return res.json(result);
    } catch (error: unknown) {
      return res.status(400).json({
        error: error instanceof Error ? error.message : "خطا در ارسال کد پیامکی",
      });
    }
  });

  app.post("/api/divar/auth/verify-otp", async (req, res) => {
    try {
      const phone = typeof req.body?.phone === "string" ? req.body.phone.trim() : "";
      const code = typeof req.body?.code === "string" ? req.body.code.trim() : "";
      const result = await verifyDivarOtp(phone, code);
      return res.json({ authenticated: true, ...result });
    } catch (error: unknown) {
      return res.status(400).json({
        error: error instanceof Error ? error.message : "کد تایید معتبر نیست.",
      });
    }
  });

  app.post("/api/divar/auth/logout", (req, res) => {
    deleteDivarSession(getSessionIdFromReq(req));
    return res.json({ ok: true, authenticated: false });
  });

  // Live Divar Search
  app.post("/api/divar/search", async (req, res) => {
    try {
      const query = typeof req.body?.query === "string" ? req.body.query.trim() : "";
      const city = typeof req.body?.city === "string" ? req.body.city.trim() : "همه شهرها";
      const extractPhones = Boolean(req.body?.extractPhones);
      const limit = Number(req.body?.limit) || 8;
      const minPrice = Number(req.body?.minPriceToman) || undefined;
      const maxPrice = Number(req.body?.maxPriceToman) || undefined;
      const freshOnly = req.body?.freshOnly !== false;
      const radarMode = Boolean(req.body?.radarMode);
      if (!query) return res.status(400).json({ error: "عبارت جستجو خالی است." });

      const data = await searchDivarLiveSsr(
        query,
        city,
        extractPhones,
        limit,
        minPrice,
        maxPrice,
        freshOnly,
        radarMode
      );

      const session = getDivarSession(getSessionIdFromReq(req));
      if (extractPhones && session && data.listings.length > 0) {
        const authPhones = await extractContactPhonesAuthenticated(data.listings, session);
        data.listings = authPhones.listings;
        data.summary =
          authPhones.foundCount > 0
            ? `${data.listings.length} آگهی برای «${data.searchQuery}» پیدا شد و ${authPhones.foundCount} شماره تماس واقعی از اطلاعات تماس دیوار استخراج گردید.`
            : `${data.listings.length} آگهی برای «${data.searchQuery}» پیدا شد. ${authPhones.statusNote || "فروشندگان شماره تماس را در آگهی مخفی کرده‌اند و فقط چت فعال است."}`;
      }

      return res.json(data);
    } catch (error: unknown) {
      return res.status(500).json({
        error: error instanceof Error ? error.message : "خطا در جستجوی دیوار",
      });
    }
  });

  // Phone Extraction (Authenticated Divar Contact API + public description fallback)
  app.post("/api/divar/extract-phones", async (req, res) => {
    try {
      const listings = Array.isArray(req.body?.listings)
        ? (req.body.listings as LiveDivarListing[])
        : [];
      const targetIndices = Array.isArray(req.body?.targetIndices)
        ? (req.body.targetIndices as number[]).filter((n) => Number.isInteger(n) && n >= 1)
        : [];

      if (!listings.length) {
        return res.status(400).json({ error: "لیست آگهی‌ها خالی است." });
      }

      const session = getDivarSession(getSessionIdFromReq(req));
      const indicesToProcess =
        targetIndices.length > 0
          ? targetIndices.map((n) => n - 1).filter((idx) => idx >= 0 && idx < listings.length)
          : listings.map((_, idx) => idx);

      const subset = indicesToProcess.map((idx) => listings[idx]);

      if (!session) {
        const fallback = await extractPhonesFromLiveAds(subset);
        const merged = [...listings];
        indicesToProcess.forEach((origIdx, j) => {
          merged[origIdx] = fallback.listings[j];
        });
        return res.json({
          listings: merged,
          foundCount: fallback.foundCount,
          needsDivarAuth: true,
          statusNote:
            "دیوار برای نمایش شماره‌های بخش «اطلاعات تماس»، ورود با شماره موبایل و کد پیامکی را الزامی می‌کند.",
        });
      }

      const authResult = await extractContactPhonesAuthenticated(subset, session);
      const merged = [...listings];
      indicesToProcess.forEach((origIdx, j) => {
        merged[origIdx] = authResult.listings[j];
      });

      return res.json({
        listings: merged,
        foundCount: authResult.foundCount,
        needsDivarAuth: authResult.authExpired,
        captchaBlocked: authResult.captchaBlocked,
        statusNote: authResult.statusNote,
      });
    } catch (error: unknown) {
      return res.status(500).json({
        error: error instanceof Error ? error.message : "خطا در استخراج شماره‌ها",
      });
    }
  });

  // Real Divar Chat Message Sender (User-Controlled)
  app.post("/api/divar/send-chat", async (req, res) => {
    try {
      const session = getDivarSession(getSessionIdFromReq(req));
      if (!session) {
        return res.status(401).json({
          needsDivarAuth: true,
          sentCount: 0,
          results: [],
          error:
            "برای ارسال پیام در چت دیوار، ابتدا حساب دیوار خود را با کد پیامکی متصل کنید.",
        });
      }

      const targets = Array.isArray(req.body?.targets)
        ? (req.body.targets as Array<{ adCode?: string; title?: string; adUrl?: string }>)
            .filter((t) => typeof t?.adCode === "string" && t.adCode.trim().length > 0)
            .map((t) => ({
              adCode: t.adCode!.trim(),
              title: typeof t.title === "string" ? t.title.trim() : "",
              adUrl: typeof t.adUrl === "string" ? t.adUrl.trim() : "",
            }))
        : [];

      const messageText =
        typeof req.body?.messageText === "string" ? req.body.messageText.trim() : "";

      if (!targets.length) {
        return res.status(400).json({ error: "حداقل یک آگهی برای ارسال پیام انتخاب کنید." });
      }
      if (!messageText) {
        return res.status(400).json({ error: "متن پیام را وارد کنید." });
      }
      if (targets.length > 48) {
        return res.status(400).json({
          error: "در هر مرحله حداکثر برای ۴۸ آگهی می‌توان پیام ارسال کرد.",
        });
      }

      const batchResult = await sendDivarChatBatch(targets, messageText, session);
      if (batchResult.authExpired && batchResult.sentCount === 0) {
        return res.status(401).json({
          needsDivarAuth: true,
          ...batchResult,
          error: "نشست دیوار منقضی شده است؛ لطفاً دوباره با کد پیامکی وارد شوید.",
        });
      }

      return res.json({
        needsDivarAuth: batchResult.authExpired,
        ...batchResult,
      });
    } catch (error: unknown) {
      return res.status(500).json({
        error: error instanceof Error ? error.message : "خطا در ارسال پیام در چت دیوار",
      });
    }
  });

  // AI Promotional Business Pitch Generator for Divar Chat Outreach
  app.post("/api/divar/draft-pitch", async (req, res) => {
    const businessIntro =
      typeof req.body?.businessIntro === "string" ? req.body.businessIntro.trim() : "";
    const query = typeof req.body?.query === "string" ? req.body.query.trim() : "محصولات";
    const sampleTitles = Array.isArray(req.body?.sampleTitles)
      ? (req.body.sampleTitles as string[]).slice(0, 5)
      : [];

    const fallbackPitch = businessIntro
      ? `سلام وقت بخیر 🌱 آگهی «{عنوان}» شما رو در دیوار دیدم. ما ${businessIntro} هستیم و فروش عمده به عطاری‌ها، ارگانیک‌سراها و فروشگاه‌ها داریم. شماره تماس‌تون رو بفرستید تا باهاتون تماس بگیریم، یا شما با 09137981306 تماس بگیرید تا شرایط همکاری و محصولات رو براتون بگم.`
      : `سلام وقت بخیر 🌱 آگهی «{عنوان}» شما رو در دیوار دیدم. ما نمایندگی و پخش محصولات ارگانیک و سلامت‌محور (ارده، نبات، ترشی، تخمه، روغن و...) با فروش عمده و کارتنی به عطاری‌ها و فروشگاه‌ها هستیم. شماره‌تون رو بفرستید تا تماس بگیریم، یا شما با 09137981306 تماس بگیرید تا شرایط همکاری رو توضیح بدم.`;

    try {
      const parsed = await callOpenRouter(
        `شما متخصص نگارش پیام‌های تبلیغاتی و همکاری B2B مؤدبانه در چت دیوار هستید.
کسب‌وکار کاربر بر اساس کانال ایتای eitaa.com/tejaratesf: «نمایندگی و پخش محصولات ارگانیک و سلامت‌محور» — ارده، نبات، ترشی، تخمه آفتابگردان، روغن خوراکی، نان جو و محصولات مشابه — با فروش عمده و کارتنی به عطاری‌ها، ارگانیک‌سراها، سوپرمارکت‌ها، فروشگاه‌ها و بنکداران. اگر معرفی اختصاصی کاربر آمده باشد، آن ملاک اصلی است.
قوانین سخت‌گیرانه پیام:
1. اصلاً هیچ قیمتی ذکر نکن — نه عدد، نه «قیمت مناسب/همکاری»، نه درخواست استعلام قیمت.
2. پیام را طوری بنویس که گیرنده تشویق شود شماره تماس خودش را بفرستد، یا با شماره 09137981306 تماس بگیرد.
3. می‌توانی حداکثر یک بار لینک کانال محصولات (https://eitaa.com/tejaratesf) را برای دیدن محصولات بیاوری (اختیاری).
4. متن ۲ تا ۴ خط، صمیمی، حرفه‌ای و بدون حس اسپم؛ دقیقاً یک بار از {عنوان} برای اشاره به آگهی طرف مقابل استفاده کن.
فقط یک JSON با این فرمت برگردانید:
{
  "pitch": "متن پیام فارسی"
}`,
        `معرفی کسب‌وکار کاربر: "${businessIntro || `نمایندگی و پخش محصولات ارگانیک و سلامت‌محور — ${query}`}"\nموضوع آگهی‌های هدف در دیوار: "${query}"\nنمونه عنوان آگهی‌ها: ${JSON.stringify(sampleTitles)}`,
        380
      );

      const pitch =
        typeof parsed.pitch === "string" && parsed.pitch.trim()
          ? parsed.pitch.trim()
          : fallbackPitch;

      return res.json({ pitch });
    } catch {
      return res.json({ pitch: fallbackPitch });
    }
  });

  // OpenRouter Market Analysis
  app.post("/api/divar/analyze", async (req, res) => {
    const query = typeof req.body?.query === "string" ? req.body.query.trim() : "محصول";
    const listings = Array.isArray(req.body?.listings)
      ? (req.body.listings as LiveDivarListing[])
      : [];

    if (!listings.length) {
      return res.status(400).json({ error: "آگهی‌ای برای تحلیل وجود ندارد." });
    }

    const priced = listings
      .filter((l) => l.priceToman > 0)
      .sort((a, b) => a.priceToman - b.priceToman);
    const minItem = priced[0];
    const maxItem = priced[priced.length - 1];
    const avgPrice = priced.length
      ? Math.round(priced.reduce((s, l) => s + l.priceToman, 0) / priced.length)
      : 0;

    const compactList = listings.slice(0, 15).map((l, idx) => ({
      index: idx + 1,
      title: l.title,
      priceToman: l.priceToman,
      location: l.neighborhood,
    }));

    try {
      const parsed = await callOpenRouter(
        `شما تحلیل‌گر هوشمند خرید در دیوار هستید. بر اساس لیست آگهی‌های واقعی داده‌شده، یک جمع‌بندی دقیق و کوتاه فارسی به صورت JSON با این ساختار برگردانید:
{
  "analysisText": "تحلیل بازار، بازه قیمت، بهترین گزینه‌ها با شماره ردیف و یک نکته کلیدی خرید (حداکثر ۴ خط)",
  "chatTemplate": "یک متن پیام مؤدبانه و حرفه‌ای برای ارسال در چت دیوار جهت استعلام قیمت و موجودی"
}`,
        `جستجو: "${query}"\nآگهی‌ها:\n${JSON.stringify(compactList)}`,
        480
      );

      return res.json({
        analysisText:
          typeof parsed.analysisText === "string" && parsed.analysisText.trim()
            ? parsed.analysisText.trim()
            : `میانگین قیمت ${priced.length} آگهی قیمت‌دار حدود ${avgPrice.toLocaleString("fa-IR")} تومان است.`,
        chatTemplate:
          typeof parsed.chatTemplate === "string" && parsed.chatTemplate.trim()
            ? parsed.chatTemplate.trim()
            : `سلام وقت بخیر، آگهی «${query}» شما رو در دیوار دیدم. آیا هنوز موجوده و امکان تخفیف داره؟`,
      });
    } catch {
      const priceRange =
        minItem && maxItem
          ? `بازه قیمت از ${minItem.priceToman.toLocaleString("fa-IR")} تا ${maxItem.priceToman.toLocaleString("fa-IR")} تومان (میانگین: ${avgPrice.toLocaleString("fa-IR")} تومان).`
          : "بیشتر آگهی‌ها با قیمت توافقی ثبت شده‌اند.";
      const bestLine = minItem
        ? `ارزان‌ترین گزینه: «${minItem.title}» با قیمت ${minItem.priceToman.toLocaleString("fa-IR")} تومان.`
        : "";
      return res.json({
        analysisText: `${listings.length} آگهی برای «${query}» بررسی شد.\n${priceRange}\n${bestLine}`,
        chatTemplate: `سلام وقت بخیر، آگهی «${query}» شما رو در دیوار دیدم. آیا هنوز موجود هست و قیمت نهایی چنده؟`,
      });
    }
  });

  // Natural-language Agent Intent Parser
  app.post("/api/agent/parse-intent", async (req, res) => {
    const command = typeof req.body?.command === "string" ? req.body.command.trim() : "";
    const cityFilter = typeof req.body?.city === "string" ? req.body.city.trim() : "همه شهرها";
    const hasCurrentListings = Boolean(req.body?.hasCurrentListings);

    if (!command) {
      return res.status(400).json({ error: "لطفاً پیام خود را بنویسید." });
    }

    const heuristicCount = extractRequestedCount(command);
    const heuristicBudget = extractBudgetBounds(command);
    const heuristicIndices = extractTargetIndicesHeuristic(command);
    const heuristicChatMsg = extractChatMessageHeuristic(command);
    const wantsPhonesHeuristic = /شماره|تماس|موبایل|تلفن/.test(command);
    const wantsChatHeuristic = /پیام\s*بده|پیام\s*بفرست|چت\s*کن|تو\s*چت|در\s*چت|بهشون\s*پیام|به\s*آگهی.*پیام/.test(
      command
    );
    const wantsAnalyzeHeuristic = /تحلیل|مقایسه|ارزون|ارزان|بهترین|میانگین|بررسی قیمت/.test(
      command
    );

    // Deterministic shortcut when user clearly commands action on currently loaded ads
    if (hasCurrentListings && wantsChatHeuristic) {
      return res.json({
        action: "send_chat",
        searchQuery: "",
        city: cityFilter,
        requestedCount: heuristicCount,
        wantsPhones: false,
        wantsChat: true,
        targetIndices: heuristicIndices,
        chatMessage: heuristicChatMsg,
        replyText: "",
      });
    }

    if (
      hasCurrentListings &&
      wantsPhonesHeuristic &&
      (heuristicIndices.length > 0 ||
        /این\s*آگهی|شماره‌هاشون|شماره هاشون|شماره رو|شماره‌هاشونو|شماره هاشونو|همه/.test(
          command
        ))
    ) {
      return res.json({
        action: "extract_phones",
        searchQuery: "",
        city: cityFilter,
        requestedCount: heuristicCount,
        wantsPhones: true,
        wantsChat: false,
        targetIndices: heuristicIndices,
        chatMessage: "",
        replyText: "",
      });
    }

    try {
      const systemPrompt = `شما مغز متفکر ربات جستجو و اتوماسیون دیوار هستید. دستور فارسی کاربر را تحلیل کنید و فقط یک JSON برگردانید:
{
  "action": "search یا extract_phones یا send_chat یا analyze یا reply",
  "searchQuery": "فقط نام خالص کالا برای سرچ در دیوار (بدون عدد تعداد، بدون مبلغ بودجه و کلمه اضافی). اگر کاربر به آگهی‌های فعلی اشاره کرد خالی بگذارید",
  "city": "نام شهر یا همه شهرها",
  "requestedCount": عدد تعداد آگهی درخواستی (یا null),
  "minPriceToman": عدد حداقل بودجه به تومان (یا null),
  "maxPriceToman": عدد حداکثر بودجه به تومان (یا null),
  "wantsPhones": true یا false,
  "wantsChat": true یا false,
  "targetIndices": آرایه‌ای از شماره ردیف‌های آگهی مورد نظر مثل [1, 2] یا [] اگر همه/نامشخص است,
  "chatMessage": "اگر کاربر متن پیامی برای ارسال در چت گفته، دقیقاً همان متن پیام را بنویسید، وگرنه خالی",
  "replyText": ""
}`;

      const parsed = await callOpenRouter(
        systemPrompt,
        `دستور کاربر: "${command}"\nشهر فعلی: "${cityFilter}"\nhasCurrentListings: ${hasCurrentListings}`,
        380
      );

      const rawQuery = typeof parsed.searchQuery === "string" ? parsed.searchQuery : command;
      const cleanQuery = rawQuery.trim() ? cleanDivarSearchQuery(rawQuery) : "";
      const parsedCount =
        typeof parsed.requestedCount === "number" && parsed.requestedCount >= 1
          ? Math.min(48, Math.round(parsed.requestedCount))
          : heuristicCount;

      const parsedMinPrice =
        typeof parsed.minPriceToman === "number" && parsed.minPriceToman > 0
          ? Math.round(parsed.minPriceToman)
          : heuristicBudget.minPriceToman;
      const parsedMaxPrice =
        typeof parsed.maxPriceToman === "number" && parsed.maxPriceToman > 0
          ? Math.round(parsed.maxPriceToman)
          : heuristicBudget.maxPriceToman;

      const parsedIndices = Array.isArray(parsed.targetIndices)
        ? (parsed.targetIndices as unknown[])
            .map((v) => Number(v))
            .filter((n) => Number.isInteger(n) && n >= 1 && n <= 48)
        : heuristicIndices;

      const actionVal =
        parsed.action === "extract_phones" ||
        parsed.action === "send_chat" ||
        parsed.action === "analyze" ||
        parsed.action === "reply"
          ? parsed.action
          : "search";

      return res.json({
        action: actionVal,
        searchQuery: cleanQuery,
        city:
          typeof parsed.city === "string" && parsed.city.trim()
            ? parsed.city.trim()
            : cityFilter,
        requestedCount: parsedCount,
        minPriceToman: parsedMinPrice,
        maxPriceToman: parsedMaxPrice,
        wantsPhones:
          typeof parsed.wantsPhones === "boolean"
            ? parsed.wantsPhones
            : wantsPhonesHeuristic,
        wantsChat:
          typeof parsed.wantsChat === "boolean"
            ? parsed.wantsChat
            : wantsChatHeuristic,
        targetIndices: parsedIndices.length ? parsedIndices : heuristicIndices,
        chatMessage:
          typeof parsed.chatMessage === "string" && parsed.chatMessage.trim()
            ? parsed.chatMessage.trim()
            : heuristicChatMsg,
        replyText: typeof parsed.replyText === "string" ? parsed.replyText.trim() : "",
      });
    } catch {
      const cleaned = cleanDivarSearchQuery(command);
      let fallbackAction: "search" | "extract_phones" | "send_chat" | "analyze" = "search";
      if (hasCurrentListings && wantsChatHeuristic) {
        fallbackAction = "send_chat";
      } else if (hasCurrentListings && wantsAnalyzeHeuristic && cleaned.length < 5) {
        fallbackAction = "analyze";
      } else if (hasCurrentListings && wantsPhonesHeuristic && cleaned.length < 5) {
        fallbackAction = "extract_phones";
      }
      return res.json({
        action: fallbackAction,
        searchQuery: cleaned,
        city: cityFilter,
        requestedCount: heuristicCount,
        minPriceToman: heuristicBudget.minPriceToman,
        maxPriceToman: heuristicBudget.maxPriceToman,
        wantsPhones: wantsPhonesHeuristic,
        wantsChat: wantsChatHeuristic,
        targetIndices: heuristicIndices,
        chatMessage: heuristicChatMsg,
        replyText: "",
      });
    }
  });

  return app;
}

async function startServer() {
  const app = createApp();

  if (process.env.NODE_ENV !== "production") {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, "dist");
    app.use(express.static(distDir));
    app.get("/{*path}", (_req, res) => {
      res.sendFile(path.join(distDir, "index.html"));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(
      `RadarJo server listening on http://0.0.0.0:${PORT} (OpenRouter: ${DEFAULT_OPENROUTER_MODEL})`
    );
  });
}

if (!process.env.VERCEL) {
  startServer();
}
