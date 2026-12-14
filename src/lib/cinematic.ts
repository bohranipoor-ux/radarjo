export const MIN_SEARCH_MS = 5000;

export function delay(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

export const SEARCH_PHASES = [
  "اتصال به سرور دیوار...",
  "دریافت صفحه نتایج...",
  "بررسی تک‌تک آگهی‌ها...",
  "استخراج قیمت و شماره‌ها...",
  "آماده‌سازی نتایج...",
] as const;
