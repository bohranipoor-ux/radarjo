const CITY_SLUGS: Record<string, string> = {
  "همه شهرها": "iran",
  "سراسر ایران": "iran",
  "تهران": "tehran",
  "رودبار": "rudbar",
  "یزد": "yazd",
  "کرج": "karaj",
  "رشت": "rasht",
  "شیراز": "shiraz",
  "اصفهان": "isfahan",
  "مشهد": "mashhad",
  "قم": "qom",
  "تبریز": "tabriz",
  "اهواز": "ahvaz",
};

const CITY_IDS: Record<string, string[]> = {
  "تهران": ["1"],
  "کرج": ["2"],
  "مشهد": ["3"],
  "اصفهان": ["4"],
  "تبریز": ["5"],
  "شیراز": ["6"],
  "اهواز": ["7"],
  "قم": ["8"],
  "رشت": ["12"],
  "یزد": ["16"],
  "رودبار": ["1810"],
};

// Top 35 major Iranian cities for accurate nationwide real-time Divar API search
const NATIONWIDE_CITY_IDS = Array.from({ length: 35 }, (_, i) => String(i + 1));

export interface LiveDivarListing {
  id: string;
  adCode: string;
  adUrl: string;
  title: string;
  priceToman: number;
  unitLabel: string;
  city: string;
  neighborhood: string;
  postedAt: string;
  sellerName: string;
  phoneNumber: string;
  category: string;
  description: string;
  chatEnabled: boolean;
  verifiedSeller: boolean;
  isLiveUrl: boolean;
}

const DIVAR_SSR_UA =
  "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)";

function decodeHtmlEntities(str: string): string {
  return str
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function stripTags(html: string): string {
  return decodeHtmlEntities(html.replace(/<[^>]+>/g, " "));
}

function normalizeDigits(text: string): string {
  const map: Record<string, string> = {
    "۰": "0", "۱": "1", "۲": "2", "۳": "3", "۴": "4",
    "۵": "5", "۶": "6", "۷": "7", "۸": "8", "۹": "9",
    "٠": "0", "١": "1", "٢": "2", "٣": "3", "٤": "4",
    "٥": "5", "٦": "6", "٧": "7", "٨": "8", "٩": "9",
  };
  return text.replace(/[۰-۹٠-٩]/g, (d) => map[d] || d);
}

function parsePriceToNumber(text: string): number {
  if (!text) return 0;
  const ascii = normalizeDigits(text).replace(/[^\d]/g, "");
  return Number(ascii) || 0;
}

function extractPhoneFromText(text: string): string {
  const norm = normalizeDigits(text).replace(/[\s\-_().]/g, "");
  const mobileMatch = norm.match(/09(?:0[1-5]|1\d|2[0-3]|3\d|9[0-9])\d{7}/);
  if (mobileMatch) return mobileMatch[0];
  const plus98Match = norm.match(/(?:\+98|0098)(9(?:0[1-5]|1\d|2[0-3]|3\d|9[0-9])\d{7})/);
  if (plus98Match) return `0${plus98Match[1]}`;
  return "";
}

async function fetchLiveAdDetail(
  adUrl: string
): Promise<{ description: string; phone: string }> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5500);
  try {
    const res = await fetch(adUrl, {
      signal: controller.signal,
      headers: {
        "User-Agent": DIVAR_SSR_UA,
        Accept: "text/html,application/xhtml+xml",
        "Accept-Language": "fa-IR,fa;q=0.9",
      },
    });
    if (!res.ok) return { description: "", phone: "" };
    const html = await res.text();
    const ldMatch = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/);
    let description = "";
    if (ldMatch) {
      try {
        const parsed = JSON.parse(ldMatch[1]);
        const item = Array.isArray(parsed) ? parsed[0] : parsed;
        if (item && typeof item.description === "string") {
          description = item.description.trim();
        }
      } catch {
        // ignore JSON-LD parse error
      }
    }
    const phone = extractPhoneFromText(description);
    return { description, phone };
  } catch {
    return { description: "", phone: "" };
  } finally {
    clearTimeout(timeout);
  }
}

async function mapInBatches<T, R>(
  items: T[],
  batchSize: number,
  fn: (item: T) => Promise<R>
): Promise<R[]> {
  const results: R[] = [];
  for (let i = 0; i < items.length; i += batchSize) {
    const chunk = items.slice(i, i + batchSize);
    const chunkResults = await Promise.all(chunk.map(fn));
    results.push(...chunkResults);
  }
  return results;
}

export async function extractPhonesFromLiveAds(listings: LiveDivarListing[]) {
  const details = await mapInBatches(listings, 6, (item) =>
    item.adUrl && item.adUrl.startsWith("https://divar.ir/v/")
      ? fetchLiveAdDetail(item.adUrl)
      : Promise.resolve({ description: "", phone: "" })
  );

  let foundCount = 0;
  const updated = listings.map((item, i) => {
    const detail = details[i];
    if (detail.phone) foundCount++;
    return {
      ...item,
      description: detail.description || item.description,
      phoneNumber: detail.phone || "در متن آگهی ذکر نشده",
    };
  });

  return { listings: updated, foundCount };
}

interface ParsedCard {
  adUrl: string;
  adCode: string;
  title: string;
  descriptions: string[];
  bottom: string;
  redText: string;
  cityPersian: string;
  districtPersian: string;
  sortDateMs: number;
}

function isStalePostedAt(bottom: string): boolean {
  if (!bottom) return true;
  const norm = normalizeDigits(bottom);
  return /دیروز|پریروز|روز\s*پیش|هفته\s*پیش|ماه\s*پیش/.test(norm);
}

/**
 * Strictly checks whether a Divar card is a genuine fresh listing posted today
 * (minutes / quarter-hour / hours ago), NOT an old ad bumped via "نردبان شده"
 * (where Divar hides the real age and shows only "در تهران" / "ارسال از ...").
 */
function isTrulyFreshTodayCard(card: ParsedCard): boolean {
  if (card.redText && /نردبان/.test(card.redText)) {
    return false;
  }
  if (!card.bottom) return false;
  const norm = normalizeDigits(card.bottom);
  if (isStalePostedAt(norm)) return false;
  return /لحظاتی\s*پیش|دقایقی\s*پیش|یک\s*ربع\s*پیش|نیم\s*ساعت\s*پیش|\d+\s*ساعت\s*پیش|امروز/.test(
    norm
  );
}

function estimateAgeMinutes(bottom: string): number {
  const norm = normalizeDigits(bottom);
  if (/لحظاتی\s*پیش/.test(norm)) return 1;
  if (/دقایقی\s*پیش/.test(norm)) return 5;
  if (/یک\s*ربع\s*پیش/.test(norm)) return 15;
  if (/نیم\s*ساعت\s*پیش/.test(norm)) return 30;
  const hoursMatch = norm.match(/(\d+)\s*ساعت\s*پیش/);
  if (hoursMatch) return Number(hoursMatch[1]) * 60;
  if (/امروز/.test(norm)) return 12 * 60;
  if (/دیروز/.test(norm)) return 24 * 60;
  const daysMatch = norm.match(/(\d+)\s*روز\s*پیش/);
  if (daysMatch) return Number(daysMatch[1]) * 24 * 60;
  if (/هفته\s*پیش/.test(norm)) return 7 * 24 * 60;
  return 30 * 24 * 60;
}

interface DivarPostListWidget {
  widget_type?: string;
  data?: {
    title?: string;
    top_description_text?: string;
    middle_description_text?: string;
    bottom_description_text?: string;
    red_text?: string;
    token?: string;
    action?: {
      payload?: {
        token?: string;
        web_info?: {
          city_persian?: string;
          district_persian?: string;
        };
      };
    };
  };
  action_log?: {
    server_side_info?: {
      info?: {
        sort_date?: string;
      };
    };
  };
}

interface DivarPostListResponse {
  list_widgets?: DivarPostListWidget[];
  pagination?: {
    has_next_page?: boolean;
    data?: Record<string, unknown>;
  };
}

/**
 * Queries Divar's official real-time postlist JSON API with `sort: "sort_date"`
 * across up to `maxPages` pages so promoted/Nardeban old ads don't crowd out fresh posts.
 */
async function fetchDivarApiSearchCards(
  cityIds: string[],
  cleanQuery: string,
  freshTargetCount: number,
  freshOnly: boolean,
  maxPages = 5
): Promise<ParsedCard[]> {
  let paginationData: Record<string, unknown> = {
    "@type": "type.googleapis.com/post_list.PaginationData",
    page: 1,
    layer_page: 1,
  };

  const seen = new Set<string>();
  const allCards: ParsedCard[] = [];
  let freshCount = 0;

  for (let p = 0; p < maxPages; p++) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 9500);
    try {
      const res = await fetch("https://api.divar.ir/v8/postlist/w/search", {
        method: "POST",
        signal: controller.signal,
        headers: {
          "Content-Type": "application/json",
          "User-Agent":
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
          Accept: "application/json, text/plain, */*",
          "Accept-Language": "fa-IR,fa;q=0.9",
          Origin: "https://divar.ir",
          Referer: "https://divar.ir/",
        },
        body: JSON.stringify({
          city_ids: cityIds,
          pagination_data: paginationData,
          search_data: {
            form_data: {
              data: {
                sort: { str: { value: "sort_date" } },
              },
            },
            query: cleanQuery,
          },
        }),
      });

      if (!res.ok) break;
      const json = (await res.json()) as DivarPostListResponse;
      const widgets = json.list_widgets || [];
      if (widgets.length === 0) break;

      for (const w of widgets) {
        if (w.widget_type !== "POST_ROW" || !w.data) continue;
        const d = w.data;
        const token = (d.action?.payload?.token || d.token || "").trim();
        const title = (d.title || "").trim();
        if (!token || !title || seen.has(token)) continue;
        seen.add(token);

        const descriptions = [d.middle_description_text, d.top_description_text]
          .filter((v): v is string => typeof v === "string" && v.trim().length > 0)
          .map((v) => v.trim());

        const bottom = (d.bottom_description_text || "").trim();
        const redText = (d.red_text || "").trim();
        const sortDateStr = w.action_log?.server_side_info?.info?.sort_date || "";
        const sortDateMs = sortDateStr ? Date.parse(sortDateStr) || 0 : 0;

        const card: ParsedCard = {
          adUrl: `https://divar.ir/v/${token}`,
          adCode: token,
          title,
          descriptions,
          bottom,
          redText,
          cityPersian: (d.action?.payload?.web_info?.city_persian || "").trim(),
          districtPersian: (d.action?.payload?.web_info?.district_persian || "").trim(),
          sortDateMs,
        };

        allCards.push(card);
        if (isTrulyFreshTodayCard(card)) {
          freshCount++;
        }
      }

      if (freshOnly && freshCount >= freshTargetCount) break;
      if (!freshOnly && allCards.length >= freshTargetCount) break;

      if (!json.pagination?.has_next_page || !json.pagination.data) break;
      paginationData = json.pagination.data;
    } catch {
      break;
    } finally {
      clearTimeout(timeout);
    }
  }

  return allCards;
}

async function fetchDivarSsrFallback(
  citySlug: string,
  cleanQuery: string
): Promise<ParsedCard[]> {
  const searchUrl = `https://divar.ir/s/${citySlug}?q=${encodeURIComponent(cleanQuery)}&sort=sort_date`;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 11000);

  try {
    const res = await fetch(searchUrl, {
      signal: controller.signal,
      headers: {
        "User-Agent": DIVAR_SSR_UA,
        Accept: "text/html,application/xhtml+xml",
        "Accept-Language": "fa-IR,fa;q=0.9",
      },
    });
    if (!res.ok) return [];
    const html = await res.text();

    const cardRegex =
      /<article class="kt-post-card[\s\S]*?<a class="kt-post-card__action" href="(\/v\/[^"]+)"[\s\S]*?<h2 class="kt-post-card__title">([\s\S]*?)<\/h2>([\s\S]*?)<\/article>/g;

    const cards: ParsedCard[] = [];
    for (const match of html.matchAll(cardRegex)) {
      const href = match[1];
      const title = stripTags(match[2]);
      if (!href || !title) continue;

      const bodyHtml = match[3];
      const descriptions = [
        ...bodyHtml.matchAll(/<div class="kt-post-card__description">([\s\S]*?)<\/div>/g),
      ]
        .map((m) => stripTags(m[1]))
        .filter(Boolean);

      const bottomMatch = bodyHtml.match(
        /kt-post-card__bottom-description[^>]*>([\s\S]*?)<\/span>/
      );
      const bottom = bottomMatch ? stripTags(bottomMatch[1]) : "";
      const redMatch = bodyHtml.match(/kt-post-card__red-text[^>]*>([\s\S]*?)<\/span>/);
      const redText = redMatch ? stripTags(redMatch[1]) : "";
      const tokenMatch = href.match(/\/([A-Za-z0-9_-]{6,16})(?:\?|$)/);
      const adCode = tokenMatch ? tokenMatch[1] : `ad-${cards.length + 1}`;

      cards.push({
        adUrl: `https://divar.ir${href}`,
        adCode,
        title,
        descriptions,
        bottom,
        redText,
        cityPersian: "",
        districtPersian: "",
        sortDateMs: 0,
      });
    }
    return cards;
  } catch {
    return [];
  } finally {
    clearTimeout(timeout);
  }
}

export async function searchDivarLiveSsr(
  query: string,
  city = "همه شهرها",
  extractPhones = false,
  requestedLimit = 8,
  minPrice?: number,
  maxPrice?: number,
  freshOnly = true,
  radarMode = false
) {
  const cleanQuery = query.trim();
  const limit = Math.max(1, Math.min(48, Math.round(requestedLimit || 8)));
  const primarySlug = CITY_SLUGS[city] || "iran";
  const cityIds = CITY_IDS[city] || NATIONWIDE_CITY_IDS;
  const hasBudgetFilter =
    (typeof minPrice === "number" && minPrice > 0) ||
    (typeof maxPrice === "number" && maxPrice > 0);
  const fetchTarget = hasBudgetFilter ? Math.min(48, limit * 3) : limit;

  // Primary: real-time Divar JSON Search API sorted by newest date
  let collected = await fetchDivarApiSearchCards(
    cityIds,
    cleanQuery,
    fetchTarget,
    freshOnly || radarMode,
    radarMode ? 2 : 5
  );

  // Fallback to SSR HTML only if API returned nothing
  if (collected.length === 0) {
    collected = await fetchDivarSsrFallback(primarySlug, cleanQuery);
  }

  if (collected.length === 0) {
    if (radarMode) {
      return {
        summary: `در حال پایش زنده برای «${cleanQuery}»...`,
        searchQuery: cleanQuery,
        targetCity: city,
        requestedActions: ["رادار لحظه‌ای"],
        suggestedChatTemplate: "",
        listings: [],
        source: "live-divar" as const,
        wantsPhones: false,
        minPriceToman: minPrice,
        maxPriceToman: maxPrice,
      };
    }
    throw new Error(`آگهی‌ای برای «${cleanQuery}» در دیوار یافت نشد.`);
  }

  const trulyFresh = collected.filter(isTrulyFreshTodayCard);
  const nonPromoted = collected.filter(
    (card) => !(card.redText && /نردبان/.test(card.redText))
  );

  let workingPool: ParsedCard[];
  if (radarMode) {
    // Live radar MUST ONLY surface genuinely new organic today ads — never 2-week-old Nardeban ads
    workingPool = trulyFresh;
  } else if (freshOnly) {
    // Strict today-only pool; only fall back to non-promoted recent ads if literally 0 ads today
    workingPool = trulyFresh.length > 0 ? trulyFresh : nonPromoted;
  } else {
    workingPool = collected;
  }

  // Sort strictly chronologically newest-first
  workingPool = [...workingPool].sort((a, b) => {
    const ageDiff = estimateAgeMinutes(a.bottom) - estimateAgeMinutes(b.bottom);
    if (ageDiff !== 0) return ageDiff;
    return b.sortDateMs - a.sortDateMs;
  });

  const budgetFilteredCards = hasBudgetFilter
    ? workingPool.filter((card) => {
        const priceLine =
          card.descriptions.find((d) => d.includes("تومان")) ||
          card.descriptions[0] ||
          "";
        const price = parsePriceToNumber(priceLine);
        if (price <= 0) return false;
        if (minPrice && price < minPrice) return false;
        if (maxPrice && price > maxPrice) return false;
        return true;
      })
    : workingPool;

  if (budgetFilteredCards.length === 0) {
    if (radarMode) {
      return {
        summary: `آگهی تازه‌ای در این بازه ثبت نشده است.`,
        searchQuery: cleanQuery,
        targetCity: city,
        requestedActions: ["رادار لحظه‌ای"],
        suggestedChatTemplate: "",
        listings: [],
        source: "live-divar" as const,
        wantsPhones: false,
        minPriceToman: minPrice,
        maxPriceToman: maxPrice,
      };
    }
    throw new Error(
      `آگهی قیمت‌داری برای «${cleanQuery}» در بازه بودجه درخواستی یافت نشد.`
    );
  }

  const finalCards = budgetFilteredCards.slice(0, limit);
  const details = extractPhones
    ? await mapInBatches(finalCards, 6, (c) => fetchLiveAdDetail(c.adUrl))
    : finalCards.map(() => ({ description: "", phone: "" }));

  let foundPhoneCount = 0;
  const listings: LiveDivarListing[] = finalCards.map((card, i) => {
    const priceLine =
      card.descriptions.find((d) => d.includes("تومان")) ||
      card.descriptions[0] ||
      "";
    const priceToman = parsePriceToNumber(priceLine);
    const detail = details[i];
    if (detail.phone) foundPhoneCount++;

    const phoneNumber = extractPhones
      ? detail.phone || "در متن آگهی ذکر نشده"
      : "آماده اسکن از متن آگهی";

    const displayCity =
      card.cityPersian || (city === "همه شهرها" ? "دیوار ایران" : city);
    const displayDistrict = card.districtPersian || card.bottom || displayCity;

    return {
      id: `live-${i + 1}-${card.adCode}`,
      adCode: card.adCode,
      adUrl: card.adUrl,
      title: card.title,
      priceToman,
      unitLabel: priceToman > 0 ? "قیمت آگهی" : "توافقی",
      city: displayCity,
      neighborhood: displayDistrict,
      postedAt: card.bottom || "آگهی به‌روز",
      sellerName: "آگهی‌دهنده دیوار",
      phoneNumber,
      category: cleanQuery,
      description: detail.description || card.descriptions.join(" · ") || "آگهی زنده دیوار",
      chatEnabled: true,
      verifiedSeller: true,
      isLiveUrl: true,
    };
  });

  const freshnessNote =
    freshOnly && trulyFresh.length > 0
      ? " (همگی جدید و ثبت‌شده امروز)"
      : freshOnly && trulyFresh.length === 0
        ? " (امروز آگهی جدیدی نبود؛ نزدیک‌ترین آگهی‌های غیرنردبانی نمایش داده شدند)"
        : "";

  let summary = `${listings.length} آگهی واقعی برای «${cleanQuery}» در دیوار پیدا شد${freshnessNote}.`;
  if (extractPhones) {
    summary =
      foundPhoneCount > 0
        ? `${listings.length} آگهی برای «${cleanQuery}» پیدا شد${freshnessNote} و ${foundPhoneCount} شماره تماس از توضیحات آگهی‌ها استخراج گردید.`
        : `${listings.length} آگهی برای «${cleanQuery}» پیدا و بررسی شد${freshnessNote}.`;
  }

  return {
    summary,
    searchQuery: cleanQuery,
    targetCity: city,
    requestedActions: extractPhones
      ? ["جستجوی خودکار دیوار", "اسکن شماره تماس"]
      : ["جستجوی خودکار دیوار"],
    suggestedChatTemplate: "",
    listings,
    source: "live-divar" as const,
    wantsPhones: extractPhones,
    minPriceToman: minPrice,
    maxPriceToman: maxPrice,
  };
}
