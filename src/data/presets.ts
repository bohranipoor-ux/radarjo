import { AgentTab, DivarListing } from "../types";

export interface CapabilityCardItem {
  id: string;
  kicker: string;
  title: string;
  subtitle: string;
  image: string;
  presetCommand: string;
  targetTab: AgentTab;
}

export const HERO_IMAGE = "/src/assets/images/hero_divar_bot_radar_1797059104787.jpg";
export const CENTER_HUB_IMAGE = "/src/assets/images/center_divar_hub_1797059105132.jpg";

export const CAPABILITY_CARDS: CapabilityCardItem[] = [
  {
    id: "deep-search",
    kicker: "جستجو در دیوار",
    title: "شکار دقیق آگهی‌ها با لینک مستقیم",
    subtitle: "پایش آنی دسته‌بندی‌ها و شهرهای ایران",
    image: "/src/assets/images/card_divar_browse_1797059104756.jpg",
    presetCommand: "برو آگهی‌های مربوط به روغن زیتون بکر و فرابکر رو تو دیوار سرچ کن و لینک آگهی‌هاشو بیار",
    targetTab: "ads",
  },
  {
    id: "phone-extract",
    kicker: "استخراج شماره",
    title: "دریافت لیست شماره تماس فروشندگان",
    subtitle: "استخراج مرتب به همراه خروجی اکسل و لینک",
    image: "/src/assets/images/card_divar_phones_1797059104724.jpg",
    presetCommand: "آگهی‌های روغن زیتون رو تو دیوار پیدا کن و شماره تماس و لینک آگهی‌هاشونو بهم بده",
    targetTab: "phones",
  },
  {
    id: "ad-inspect",
    kicker: "مقایسه و قیمت",
    title: "تحلیل قیمت و اصالت آگهی‌های دیوار",
    subtitle: "بررسی فروشندگان معتبر و قیمت روز بازار",
    image: "/src/assets/images/card_divar_analytics_1797059105426.jpg",
    presetCommand: "فروش عمده و خرده روغن زیتون رودبار و طارم رو تو دیوار مقایسه کن و آگهی‌هاشو نشون بده",
    targetTab: "ads",
  },
  {
    id: "auto-chat",
    kicker: "چت خودکار دیوار",
    title: "ارسال پیام هوشمند به آگهی‌دهندگان",
    subtitle: "ارسال پیام تکی یا گروهی در چت دیوار",
    image: "/src/assets/images/card_divar_chat_1797059105073.jpg",
    presetCommand: "آگهی‌های روغن زیتون تهران رو پیدا کن و آماده ارسال پیام تو چت دیوار باش",
    targetTab: "chat",
  },
];

export const QUICK_COMMANDS: Array<{ label: string; command: string; tab: AgentTab }> = [
  {
    label: "روغن زیتون دیوار + شماره‌ها",
    command: "برو آگهی‌های مربوط به روغن زیتون رو تو دیوار سرچ کن و شماره‌هاشونو بهم بده",
    tab: "phones",
  },
  {
    label: "آگهی و لینک روغن زیتون رودبار",
    command: "آگهی‌های روغن زیتون اصل رودبار رو با لینک مستقیم دیوار و قیمت برام بیار",
    tab: "ads",
  },
  {
    label: "پیام در چت دیوار به فروشندگان",
    command: "فروشنده‌های روغن زیتون فرابکر رو پیدا کن و تو چت دیوار پیام استعلام قیمت بفرست",
    tab: "chat",
  },
];

export const HERO_SUGGESTIONS: string[] = [
  "۱۰ تا آگهی ارده سنتی پیدا کن",
  "۱۵ تا روغن زیتون پیدا کن و شماره‌هاشو بده",
  "۱۰ تا لپ‌تاپ استوک تهران پیدا کن",
];

export const CITIES = [
  "همه شهرها",
  "تهران",
  "یزد",
  "رودبار",
  "کرج",
  "رشت",
  "شیراز",
  "اصفهان",
  "مشهد",
  "قم",
];

export function formatToman(amount: number): string {
  return new Intl.NumberFormat("fa-IR").format(amount) + " تومان";
}

export function exportListingsCsv(listings: DivarListing[], query: string) {
  const headers = [
    "کد آگهی",
    "عنوان آگهی",
    "لینک آگهی در دیوار",
    "قیمت (تومان)",
    "واحد",
    "شهر",
    "محله",
    "فروشنده",
    "شماره تماس",
    "زمان انتشار",
  ];
  const rows = listings.map((item) => [
    item.adCode,
    `"${item.title.replace(/"/g, '""')}"`,
    item.adUrl,
    item.priceToman,
    `"${item.unitLabel.replace(/"/g, '""')}"`,
    item.city,
    item.neighborhood,
    item.sellerName,
    item.phoneNumber,
    item.postedAt,
  ]);
  const csvContent = "\uFEFF" + [headers.join(","), ...rows.map((r) => r.join(","))].join("\n");
  const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `radarjo-divar-${query || "ads"}.csv`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
