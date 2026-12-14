import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import {
  ArrowDownWideNarrow,
  ArrowUp,
  ArrowUpWideNarrow,
  Bell,
  BellRing,
  Bookmark,
  Bot,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Download,
  ExternalLink,
  Filter,
  KeyRound,
  Loader2,
  LogOut,
  MapPin,
  MessageSquare,
  Phone,
  Plus,
  RefreshCw,
  Send,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { CITIES, exportListingsCsv, formatToman } from "../data/presets";
import {
  AgentExecutionResult,
  AgentTab,
  BotChatMessage,
  ChatSendResultItem,
  DivarAuthState,
  DivarListing,
  ParsedIntent,
} from "../types";
import { SearchLoader } from "./cinematic/SearchLoader";
import { MIN_SEARCH_MS, delay } from "../lib/cinematic";

interface BotDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  initialCommand?: string;
  initialTab?: AgentTab;
  autoRunToken?: number;
}

type SortMode = "default" | "price-asc" | "price-desc" | "priced-only" | "phones-only";

type PendingProtectedAction =
  | {
      type: "phones";
      listings: DivarListing[];
      queryLabel: string;
      cityLabel: string;
      targetIndices?: number[];
    }
  | {
      type: "chat";
      targets: DivarListing[];
      messageText: string;
    };

const COUNT_OPTIONS = [6, 10, 15, 20, 30, 40];
const BUDGET_OPTIONS: Array<{ label: string; maxToman?: number }> = [
  { label: "همه قیمت‌ها" },
  { label: "تا ۵ میلیون", maxToman: 5_000_000 },
  { label: "تا ۱۵ میلیون", maxToman: 15_000_000 },
  { label: "تا ۳۰ میلیون", maxToman: 30_000_000 },
  { label: "تا ۸۰ میلیون", maxToman: 80_000_000 },
];
const SESSION_STORAGE_KEY = "radarjo_divar_session_id";
const BOOKMARKS_STORAGE_KEY = "radarjo_bookmarked_ads";
const BUSINESS_INTRO_STORAGE_KEY = "radarjo_business_intro";

function buildLocalPromotionalPitch(intro: string, queryLabel: string): string {
  const cleanIntro = intro.trim();
  if (cleanIntro) {
    return `سلام وقت بخیر 🌱 آگهی «{عنوان}» شما رو در دیوار دیدم.\nما ${cleanIntro} هستیم. شماره تماس‌تون رو بفرستید تا باهاتون تماس بگیریم، یا شما با 09137981306 تماس بگیرید تا شرایط همکاری و محصولات رو براتون بگم.`;
  }
  return `سلام وقت بخیر 🌱 آگهی «{عنوان}» شما رو در دیوار دیدم.\nما نمایندگی و پخش محصولات ارگانیک و سلامت‌محور (${queryLabel || "ارده، نبات، ترشی، روغن و..."}، فروش عمده به عطاری‌ها و فروشگاه‌ها) هستیم. شماره‌تون رو بفرستید تا تماس بگیریم، یا شما با 09137981306 تماس بگیرید تا شرایط همکاری رو توضیح بدم.`;
}

const CLEAN_PROMPTS = [
  "۱۰ تا آگهی ارده سنتی پیدا کن",
  "۱۰ تا گوشی آیفون تا ۳۰ میلیون پیدا کن",
  "۱۵ تا روغن زیتون بگرد و شماره‌هاشو استخراج کن",
];

function nowTimeFa() {
  return new Date().toLocaleTimeString("fa-IR", {
    hour: "2-digit",
    minute: "2-digit",
  });
}

function getFilteredListings(listings: DivarListing[], mode: SortMode): DivarListing[] {
  if (mode === "price-asc") {
    return [...listings]
      .filter((l) => l.priceToman > 0)
      .sort((a, b) => a.priceToman - b.priceToman);
  }
  if (mode === "price-desc") {
    return [...listings]
      .filter((l) => l.priceToman > 0)
      .sort((a, b) => b.priceToman - a.priceToman);
  }
  if (mode === "priced-only") {
    return listings.filter((l) => l.priceToman > 0);
  }
  if (mode === "phones-only") {
    return listings.filter((l) => l.phoneNumber.startsWith("09"));
  }
  return listings;
}

export function BotDrawer({
  isOpen,
  onClose,
  initialCommand,
  autoRunToken = 0,
}: BotDrawerProps) {
  const [messages, setMessages] = useState<BotChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [selectedCity, setSelectedCity] = useState("همه شهرها");
  const [selectedCount, setSelectedCount] = useState<number>(10);
  const [maxBudgetToman, setMaxBudgetToman] = useState<number | undefined>(undefined);
  const [freshOnly, setFreshOnly] = useState<boolean>(true);
  const [isBusy, setIsBusy] = useState(false);
  const [liveStatus, setLiveStatus] = useState<string | null>(null);
  const [searchLoader, setSearchLoader] = useState<{
    query: string;
    targetCount: number;
  } | null>(null);
  const [latestListings, setLatestListings] = useState<DivarListing[]>([]);
  const [latestQuery, setLatestQuery] = useState("");
  const [latestCity, setLatestCity] = useState("همه شهرها");

  // Business self-promotion description persisted locally
  const [businessIntro, setBusinessIntro] = useState<string>(() => {
    try {
      return window.localStorage.getItem(BUSINESS_INTRO_STORAGE_KEY) || "";
    } catch {
      return "";
    }
  });
  const [isDraftingPitch, setIsDraftingPitch] = useState(false);

  // Bookmarks persisted locally
  const [bookmarks, setBookmarks] = useState<DivarListing[]>(() => {
    try {
      const raw = window.localStorage.getItem(BOOKMARKS_STORAGE_KEY);
      return raw ? (JSON.parse(raw) as DivarListing[]) : [];
    } catch {
      return [];
    }
  });

  // Live Auto-Radar Watch for Newly Posted Divar Listings (updates every 15s)
  const [autoLiveUpdate, setAutoLiveUpdate] = useState<boolean>(true);
  const [isRadarChecking, setIsRadarChecking] = useState<boolean>(false);
  const [radarWatch, setRadarWatch] = useState<{
    active: boolean;
    query: string;
    city: string;
    knownCodes: string[];
    maxPriceToman?: number;
    lastCheckedAt: string;
  } | null>(null);

  // Divar Account OTP Auth State
  const [divarAuth, setDivarAuth] = useState<DivarAuthState>(() => {
    try {
      const saved = window.localStorage.getItem(SESSION_STORAGE_KEY);
      return { sessionId: saved || null, authenticated: false };
    } catch {
      return { sessionId: null, authenticated: false };
    }
  });
  const [showOtpBox, setShowOtpBox] = useState(false);
  const [otpPhone, setOtpPhone] = useState("");
  const [otpCode, setOtpCode] = useState("");
  const [otpStep, setOtpStep] = useState<"phone" | "code">("phone");
  const [otpLoading, setOtpLoading] = useState(false);
  const [otpError, setOtpError] = useState<string | null>(null);
  const [otpNotice, setOtpNotice] = useState<string | null>(null);
  const [pendingAction, setPendingAction] = useState<PendingProtectedAction | null>(null);

  // Per-message selection & inline chat dispatcher
  const [sortByMsg, setSortByMsg] = useState<Record<string, SortMode>>({});
  const [selectedByMsg, setSelectedByMsg] = useState<Record<string, string[]>>({});
  const [chatComposerMsgId, setChatComposerMsgId] = useState<string | null>(null);
  const [chatDraft, setChatDraft] = useState("");
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    try {
      window.localStorage.setItem(BOOKMARKS_STORAGE_KEY, JSON.stringify(bookmarks));
    } catch {
      // ignore
    }
  }, [bookmarks]);

  useEffect(() => {
    try {
      window.localStorage.setItem(BUSINESS_INTRO_STORAGE_KEY, businessIntro);
    } catch {
      // ignore
    }
  }, [businessIntro]);

  useEffect(() => {
    if (!radarWatch?.active) return;
    const id = window.setInterval(() => {
      checkRadarUpdates(true);
    }, 15_000);
    return () => window.clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [radarWatch]);

  useEffect(() => {
    if (isOpen) {
      window.setTimeout(() => inputRef.current?.focus(), 180);
      refreshAuthStatus();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, liveStatus, isBusy, showOtpBox]);

  useEffect(() => {
    if (isOpen && autoRunToken > 0 && initialCommand) {
      handleSendMessage(initialCommand);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoRunToken]);

  async function refreshAuthStatus(sidOverride?: string | null) {
    const sid = sidOverride !== undefined ? sidOverride : divarAuth.sessionId;
    if (!sid) {
      setDivarAuth({ sessionId: null, authenticated: false });
      return;
    }
    try {
      const res = await fetch("/api/divar/auth/status", {
        headers: { "x-divar-session": sid },
      });
      const data = (await res.json()) as { authenticated?: boolean; phoneMasked?: string };
      if (data.authenticated) {
        setDivarAuth({
          sessionId: sid,
          authenticated: true,
          phoneMasked: data.phoneMasked,
        });
      } else {
        try {
          window.localStorage.removeItem(SESSION_STORAGE_KEY);
        } catch {
          // ignore
        }
        setDivarAuth({ sessionId: null, authenticated: false });
      }
    } catch {
      // keep silent
    }
  }

  async function handleSendOtp() {
    setOtpError(null);
    setOtpNotice(null);
    setOtpLoading(true);
    try {
      const res = await fetch("/api/divar/auth/send-otp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phone: otpPhone }),
      });
      const data = (await res.json()) as { phone?: string; message?: string; error?: string };
      if (!res.ok) {
        throw new Error(data.error || "خطا در ارسال کد پیامکی");
      }
      if (data.phone) setOtpPhone(data.phone);
      setOtpStep("code");
      setOtpNotice(data.message || "کد تایید پیامکی دیوار ارسال شد.");
    } catch (err: unknown) {
      setOtpError(err instanceof Error ? err.message : "خطا در ارسال کد");
    } finally {
      setOtpLoading(false);
    }
  }

  async function handleVerifyOtp() {
    setOtpError(null);
    setOtpNotice(null);
    setOtpLoading(true);
    try {
      const res = await fetch("/api/divar/auth/verify-otp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phone: otpPhone, code: otpCode }),
      });
      const data = (await res.json()) as {
        authenticated?: boolean;
        sessionId?: string;
        phoneMasked?: string;
        error?: string;
      };
      if (!res.ok || !data.sessionId) {
        throw new Error(data.error || "کد تایید نامعتبر است.");
      }

      try {
        window.localStorage.setItem(SESSION_STORAGE_KEY, data.sessionId);
      } catch {
        // ignore
      }

      const newSessionId = data.sessionId;
      setDivarAuth({
        sessionId: newSessionId,
        authenticated: true,
        phoneMasked: data.phoneMasked,
      });
      setShowOtpBox(false);
      setOtpCode("");
      setOtpStep("phone");

      // Automatically resume pending phone extraction or chat dispatch if queued
      const queued = pendingAction;
      setPendingAction(null);
      if (queued) {
        if (queued.type === "phones") {
          await runPhoneScan(
            queued.listings,
            queued.queryLabel,
            queued.cityLabel,
            queued.targetIndices,
            newSessionId
          );
        } else if (queued.type === "chat") {
          await runChatDispatch(queued.targets, queued.messageText, newSessionId);
        }
      } else {
        setMessages((prev) => [
          ...prev,
          {
            id: `auth-${Date.now()}`,
            role: "assistant",
            text: `حساب دیوار (${data.phoneMasked || otpPhone}) با موفقیت متصل شد. اکنون استخراج شماره از «اطلاعات تماس» و ارسال پیام مستقیم در چت دیوار فعال است.`,
            timestamp: nowTimeFa(),
          },
        ]);
      }
    } catch (err: unknown) {
      setOtpError(err instanceof Error ? err.message : "خطا در تایید کد");
    } finally {
      setOtpLoading(false);
    }
  }

  async function handleLogoutDivar() {
    if (divarAuth.sessionId) {
      try {
        await fetch("/api/divar/auth/logout", {
          method: "POST",
          headers: { "x-divar-session": divarAuth.sessionId },
        });
      } catch {
        // ignore
      }
    }
    try {
      window.localStorage.removeItem(SESSION_STORAGE_KEY);
    } catch {
      // ignore
    }
    setDivarAuth({ sessionId: null, authenticated: false });
  }

  async function runPhoneScan(
    targetListings: DivarListing[],
    queryLabel: string,
    cityLabel: string,
    targetIndices?: number[],
    sessionIdOverride?: string | null
  ) {
    const activeSid = sessionIdOverride !== undefined ? sessionIdOverride : divarAuth.sessionId;
    const countLabel =
      targetIndices && targetIndices.length > 0
        ? `${targetIndices.length} آگهی انتخاب‌شده`
        : `${targetListings.length} آگهی`;

    setIsBusy(true);
    setLiveStatus(
      activeSid
        ? `در حال استخراج واقعی شماره از «اطلاعات تماس» ${countLabel} در دیوار...`
        : `در حال بررسی شماره در ${countLabel}...`
    );

    try {
      const res = await fetch("/api/divar/extract-phones", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(activeSid ? { "x-divar-session": activeSid } : {}),
        },
        body: JSON.stringify({
          listings: targetListings,
          targetIndices: targetIndices || [],
          divarSessionId: activeSid,
        }),
      });
      const data = (await res.json()) as {
        listings?: DivarListing[];
        foundCount?: number;
        needsDivarAuth?: boolean;
        captchaBlocked?: boolean;
        statusNote?: string;
        error?: string;
      };
      if (!res.ok) {
        throw new Error(data.error || "خطا در استخراج شماره‌ها");
      }

      const updated = (data.listings || targetListings) as DivarListing[];
      const foundCount = updated.filter((l) => l.phoneNumber.startsWith("09")).length;
      setLatestListings(updated);

      if (data.needsDivarAuth) {
        setDivarAuth({ sessionId: null, authenticated: false });
        setPendingAction({
          type: "phones",
          listings: updated,
          queryLabel,
          cityLabel,
          targetIndices,
        });
        setShowOtpBox(true);
      }

      const summaryText = data.needsDivarAuth
        ? foundCount > 0
          ? `${foundCount} شماره از متن آگهی‌ها استخراج شد. برای استخراج بقیه شماره‌ها از بخش «اطلاعات تماس دیوار»، حساب دیوار خود را در کادر بالا تایید کنید تا ادامه دهم.`
          : `برای استخراج شماره‌های مخفی بخش «اطلاعات تماس» دیوار، کادر ورود پیامکی دیوار را تکمیل کنید تا بلافاصله شماره‌های ${countLabel} را بگیرم.`
        : data.statusNote
          ? `${data.statusNote}\n(${foundCount} شماره در دسترس است)`
          : foundCount > 0
            ? `استخراج واقعی شماره‌های «${queryLabel}» انجام شد و ${foundCount} شماره تماس به دست آمد:`
            : `اطلاعات تماس ${countLabel} «${queryLabel}» بررسی شد؛ فروشندگان نمایش شماره را مخفی کرده و فقط چت دیوار را فعال گذاشته‌اند.`;

      setMessages((prev) => [
        ...prev,
        {
          id: `a-${Date.now()}`,
          role: "assistant",
          text: summaryText,
          timestamp: nowTimeFa(),
          searchQuery: queryLabel,
          city: cityLabel,
          listings: updated,
          showPhones: true,
          source: "live-divar",
          needsDivarAuth: Boolean(data.needsDivarAuth),
          steps: [`بررسی ${countLabel}`, `${foundCount} شماره استخراج شد`],
        },
      ]);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "خطا در بررسی شماره‌ها.";
      setMessages((prev) => [
        ...prev,
        {
          id: `err-${Date.now()}`,
          role: "assistant",
          text: `خطا: ${msg}`,
          timestamp: nowTimeFa(),
        },
      ]);
    } finally {
      setLiveStatus(null);
      setIsBusy(false);
    }
  }

  async function runChatDispatch(
    targets: DivarListing[],
    messageText: string,
    sessionIdOverride?: string | null
  ) {
    const activeSid = sessionIdOverride !== undefined ? sessionIdOverride : divarAuth.sessionId;
    const cleanText = messageText.trim();
    if (!targets.length || !cleanText) return;

    if (!activeSid) {
      setPendingAction({ type: "chat", targets, messageText: cleanText });
      setShowOtpBox(true);
      setMessages((prev) => [
        ...prev,
        {
          id: `auth-req-${Date.now()}`,
          role: "assistant",
          text: `برای ارسال پیام «${cleanText}» به ${targets.length} آگهی در چت دیوار، ابتدا شماره موبایل دیوار خود را در کادر بالا تایید کنید تا بلافاصله ارسال شود.`,
          timestamp: nowTimeFa(),
          needsDivarAuth: true,
        },
      ]);
      return;
    }

    setIsBusy(true);
    setLiveStatus(`در حال ارسال پیام واقعی در چت دیوار به ${targets.length} آگهی...`);
    try {
      const res = await fetch("/api/divar/send-chat", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-divar-session": activeSid,
        },
        body: JSON.stringify({
          divarSessionId: activeSid,
          messageText: cleanText,
          targets: targets.map((t) => ({
            adCode: t.adCode,
            title: t.title,
            adUrl: t.adUrl,
          })),
        }),
      });
      const data = (await res.json()) as {
        needsDivarAuth?: boolean;
        sentCount?: number;
        results?: ChatSendResultItem[];
        error?: string;
      };

      if (data.needsDivarAuth) {
        setDivarAuth({ sessionId: null, authenticated: false });
        setPendingAction({ type: "chat", targets, messageText: cleanText });
        setShowOtpBox(true);
        setMessages((prev) => [
          ...prev,
          {
            id: `auth-exp-${Date.now()}`,
            role: "assistant",
            text:
              data.error ||
              "نشست دیوار منقضی شده است؛ لطفاً کد پیامکی را دوباره تایید کنید تا ارسال پیام ادامه پیدا کند.",
            timestamp: nowTimeFa(),
            needsDivarAuth: true,
          },
        ]);
        return;
      }

      if (!res.ok) {
        throw new Error(data.error || "خطا در ارسال پیام چت دیوار");
      }

      const sentCount = data.sentCount || 0;
      const results = data.results || [];
      setChatComposerMsgId(null);

      setMessages((prev) => [
        ...prev,
        {
          id: `chat-res-${Date.now()}`,
          role: "assistant",
          text:
            sentCount > 0
              ? `پیام «${cleanText}» به چت دیوار ${sentCount} آگهی (از ${targets.length} مورد) ارسال شد:`
              : `پیام به هیچ‌کدام از آگهی‌های انتخاب‌شده ارسال نشد؛ جزئیات وضعیت:`,
          timestamp: nowTimeFa(),
          chatSendResults: results,
          steps: [`ارسال در چت دیوار`, `${sentCount} از ${targets.length} موفق`],
        },
      ]);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "خطا در ارسال پیام";
      setMessages((prev) => [
        ...prev,
        {
          id: `err-${Date.now()}`,
          role: "assistant",
          text: `خطا: ${msg}`,
          timestamp: nowTimeFa(),
        },
      ]);
    } finally {
      setLiveStatus(null);
      setIsBusy(false);
    }
  }

  async function runAiAnalysis(targetListings: DivarListing[], queryLabel: string) {
    setIsBusy(true);
    setLiveStatus(`در حال تحلیل قیمت‌ها و انتخاب بهترین آگهی‌های «${queryLabel}»...`);
    try {
      const res = await fetch("/api/divar/analyze", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ query: queryLabel, listings: targetListings }),
      });
      const data = (await res.json()) as {
        analysisText?: string;
        chatTemplate?: string;
        error?: string;
      };
      if (!res.ok) {
        throw new Error(data.error || "خطا در تحلیل قیمت‌ها");
      }
      setMessages((prev) => [
        ...prev,
        {
          id: `a-${Date.now()}`,
          role: "assistant",
          text: data.analysisText || "تحلیل قیمت آماده شد.",
          timestamp: nowTimeFa(),
          searchQuery: queryLabel,
          suggestedChatTemplate: data.chatTemplate,
          steps: ["تحلیل هوشمند قیمت", `${targetListings.length} آگهی`],
        },
      ]);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "خطا در تحلیل قیمت‌ها.";
      setMessages((prev) => [
        ...prev,
        {
          id: `err-${Date.now()}`,
          role: "assistant",
          text: `خطا: ${msg}`,
          timestamp: nowTimeFa(),
        },
      ]);
    } finally {
      setLiveStatus(null);
      setIsBusy(false);
    }
  }

  async function handleSendMessage(customText?: string, overrideCount?: number) {
    const text = (customText ?? input).trim();
    if (!text || isBusy) return;

    if (!customText) setInput("");

    const userMsg: BotChatMessage = {
      id: `u-${Date.now()}`,
      role: "user",
      text,
      timestamp: nowTimeFa(),
    };
    setMessages((prev) => [...prev, userMsg]);
    setIsBusy(true);
    setLiveStatus("در حال درک دستور...");

    try {
      const intentRes = await fetch("/api/agent/parse-intent", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          command: text,
          city: selectedCity,
          hasCurrentListings: latestListings.length > 0,
        }),
      });
      const intent: ParsedIntent = await intentRes.json();

      const targetCity =
        selectedCity !== "همه شهرها" ? selectedCity : intent.city || "همه شهرها";
      const targetCount = overrideCount ?? intent.requestedCount ?? selectedCount;

      if (intent.requestedCount && COUNT_OPTIONS.includes(intent.requestedCount)) {
        setSelectedCount(intent.requestedCount);
      }

      if (intent.action === "reply" && intent.replyText) {
        setMessages((prev) => [
          ...prev,
          {
            id: `a-${Date.now()}`,
            role: "assistant",
            text: intent.replyText || "در خدمتم؛ نام محصول و تعداد آگهی را بنویسید.",
            timestamp: nowTimeFa(),
          },
        ]);
        return;
      }

      // Send chat command on currently loaded ads
      if (intent.action === "send_chat" && latestListings.length > 0) {
        const picked =
          intent.targetIndices && intent.targetIndices.length > 0
            ? intent.targetIndices
                .map((n) => latestListings[n - 1])
                .filter(Boolean)
            : latestListings.slice(0, 5);

        const chatMsgText = (intent.chatMessage || "").trim();
        if (!chatMsgText) {
          // Open controlled composer pre-selected to those targets with promotional pitch
          const latestAssistantWithAds = [...messages]
            .reverse()
            .find((m) => m.listings && m.listings.length > 0);
          if (latestAssistantWithAds) {
            setSelectedByMsg((prev) => ({
              ...prev,
              [latestAssistantWithAds.id]: picked.map((p) => p.adCode),
            }));
            setChatComposerMsgId(latestAssistantWithAds.id);
            generatePromotionalPitch(
              latestQuery,
              picked.map((p) => p.title),
              undefined,
              picked
            );
          }
          setMessages((prev) => [
            ...prev,
            {
              id: `a-${Date.now()}`,
              role: "assistant",
              text: `${picked.length} آگهی برای ارسال پیام تبلیغاتی انتخاب شد. پیام پیشنهادی زیر آگهی‌ها آماده شد؛ می‌توانید ویرایش کنید و یکجا به همه بفرستید.`,
              timestamp: nowTimeFa(),
            },
          ]);
          return;
        }

        setIsBusy(false);
        await runChatDispatch(picked, chatMsgText);
        return;
      }

      // Follow-up: analyze existing listings
      if (intent.action === "analyze" && latestListings.length > 0) {
        setIsBusy(false);
        await runAiAnalysis(latestListings, latestQuery);
        return;
      }

      // Follow-up: extract phones on existing listings (all or targeted indices)
      const isFollowupPhones =
        intent.action === "extract_phones" &&
        latestListings.length > 0 &&
        (!intent.searchQuery ||
          intent.searchQuery === latestQuery ||
          intent.searchQuery.length < 3);

      if (isFollowupPhones) {
        setIsBusy(false);
        await runPhoneScan(
          latestListings,
          latestQuery,
          latestCity,
          intent.targetIndices
        );
        return;
      }

      // Fresh Autonomous Divar Search
      const pureQuery = intent.searchQuery || text;
      setLatestQuery(pureQuery);
      setLatestCity(targetCity);

      const targetMaxBudget = intent.maxPriceToman || maxBudgetToman;
      const targetMinBudget = intent.minPriceToman;

      setLiveStatus(
        intent.wantsPhones
          ? `در حال جستجوی ${targetCount} آگهی «${pureQuery}» در دیوار و بررسی شماره‌ها...`
          : `در حال جستجوی ${targetCount} آگهی «${pureQuery}» در دیوار...`
      );
      setSearchLoader({ query: pureQuery, targetCount });

      const [searchRes] = await Promise.all([
        fetch("/api/divar/search", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...(divarAuth.sessionId ? { "x-divar-session": divarAuth.sessionId } : {}),
          },
          body: JSON.stringify({
            query: pureQuery,
            city: targetCity,
            extractPhones: intent.wantsPhones,
            limit: targetCount,
            minPriceToman: targetMinBudget,
            maxPriceToman: targetMaxBudget,
            freshOnly,
            divarSessionId: divarAuth.sessionId,
          }),
        }),
        delay(MIN_SEARCH_MS),
      ]);
      const resultData = (await searchRes.json()) as AgentExecutionResult & {
        error?: string;
      };
      if (!searchRes.ok) {
        throw new Error(resultData.error || "خطا در جستجوی دیوار");
      }

      const listings = resultData.listings || [];
      setLatestListings(listings);

      const needsAuthPrompt = Boolean(intent.wantsPhones && !divarAuth.authenticated);
      if (needsAuthPrompt && listings.length > 0) {
        setPendingAction({
          type: "phones",
          listings,
          queryLabel: pureQuery,
          cityLabel: targetCity,
        });
        setShowOtpBox(true);
      }

      const budgetStep = targetMaxBudget
        ? [`سقف بودجه: ${formatToman(targetMaxBudget)}`]
        : [];

      setMessages((prev) => [
        ...prev,
        {
          id: `a-${Date.now()}`,
          role: "assistant",
          text: needsAuthPrompt
            ? `${listings.length} آگهی برای «${pureQuery}» پیدا شد. برای استخراج خودکار شماره‌های بخش «اطلاعات تماس دیوار»، شماره موبایل خود را در کادر بالا تایید کنید تا شماره‌ها را بگیرم:`
            : resultData.summary,
          timestamp: nowTimeFa(),
          searchQuery: pureQuery,
          city: targetCity,
          requestedCount: targetCount,
          listings,
          showPhones: intent.wantsPhones,
          source: "live-divar",
          suggestedChatTemplate: resultData.suggestedChatTemplate,
          steps: [
            `عبارت: «${pureQuery}»`,
            freshOnly ? "فقط آگهی‌های به‌روز امروز" : "همه تاریخ‌ها",
            `تعداد درخواستی: ${targetCount}`,
            `یافت‌شده: ${listings.length}`,
            ...budgetStep,
          ],
        },
      ]);

      if (autoLiveUpdate && listings.length > 0) {
        setRadarWatch({
          active: true,
          query: pureQuery,
          city: targetCity,
          knownCodes: listings.map((l) => l.adCode),
          maxPriceToman: targetMaxBudget,
          lastCheckedAt: new Date().toLocaleTimeString("fa-IR", {
            hour: "2-digit",
            minute: "2-digit",
            second: "2-digit",
          }),
        });
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "خطا در پردازش درخواست.";
      setMessages((prev) => [
        ...prev,
        {
          id: `err-${Date.now()}`,
          role: "assistant",
          text: `خطا: ${msg}`,
          timestamp: nowTimeFa(),
        },
      ]);
    } finally {
      setLiveStatus(null);
      setSearchLoader(null);
      setIsBusy(false);
    }
  }

  function toggleAdSelection(msgId: string, adCode: string) {
    setSelectedByMsg((prev) => {
      const current = prev[msgId] || [];
      const exists = current.includes(adCode);
      return {
        ...prev,
        [msgId]: exists
          ? current.filter((c) => c !== adCode)
          : [...current, adCode],
      };
    });
  }

  async function generatePromotionalPitch(
    queryLabel: string,
    sampleTitles: string[],
    introOverride?: string,
    targetListings?: DivarListing[]
  ) {
    const activeIntro = (introOverride !== undefined ? introOverride : businessIntro).trim();
    const cleanQuery = queryLabel || latestQuery || "محصولات";
    setChatDraft(buildLocalPromotionalPitch(activeIntro, cleanQuery));
    setIsDraftingPitch(true);
    if (targetListings && targetListings.length > 0) {
      void runPhoneScan(targetListings, cleanQuery, latestCity);
    }
    try {
      const res = await fetch("/api/divar/draft-pitch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          businessIntro: activeIntro,
          query: cleanQuery,
          sampleTitles: sampleTitles.slice(0, 5),
        }),
      });
      const data = (await res.json()) as { pitch?: string };
      if (res.ok && data.pitch && data.pitch.trim()) {
        setChatDraft(data.pitch.trim());
      }
    } catch {
      // keep clean local promotional pitch
    } finally {
      setIsDraftingPitch(false);
    }
  }

  function openSingleAdChat(msgId: string, item: DivarListing) {
    setSelectedByMsg((prev) => ({
      ...prev,
      [msgId]: [item.adCode],
    }));
    setChatComposerMsgId(msgId);
    generatePromotionalPitch(item.title, [item.title], undefined, [item]);
  }

  function toggleBookmark(item: DivarListing) {
    setBookmarks((prev) => {
      const exists = prev.some((b) => b.adCode === item.adCode);
      return exists ? prev.filter((b) => b.adCode !== item.adCode) : [item, ...prev];
    });
  }

  function showBookmarkedList() {
    if (bookmarks.length === 0) {
      setMessages((prev) => [
        ...prev,
        {
          id: `bm-empty-${Date.now()}`,
          role: "assistant",
          text: "هنوز آگهی‌ای را نشان‌گذاری نکرده‌اید؛ روی آیکون نشان کنار هر آگهی بزنید تا اینجا ذخیره شود.",
          timestamp: nowTimeFa(),
        },
      ]);
      return;
    }
    setLatestListings(bookmarks);
    setMessages((prev) => [
      ...prev,
      {
        id: `bm-${Date.now()}`,
        role: "assistant",
        text: `${bookmarks.length} آگهی نشان‌شده شما برای استخراج شماره، پیام در چت یا خروجی CSV:`,
        timestamp: nowTimeFa(),
        searchQuery: "آگهی‌های منتخب",
        city: "همه شهرها",
        listings: bookmarks,
        showPhones: bookmarks.some((b) => b.phoneNumber.startsWith("09")),
        source: "live-divar",
        steps: ["لیست منتخب‌ها", `${bookmarks.length} آگهی`],
      },
    ]);
  }

  async function checkRadarUpdates(silentIfNone = false) {
    if (!radarWatch || isRadarChecking) return;
    setIsRadarChecking(true);
    const checkedLabel = new Date().toLocaleTimeString("fa-IR", {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    try {
      const res = await fetch("/api/divar/search", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          query: radarWatch.query,
          city: radarWatch.city,
          limit: 20,
          maxPriceToman: radarWatch.maxPriceToman,
          freshOnly: true,
          radarMode: true,
        }),
      });
      if (!res.ok) return;
      const data = (await res.json()) as AgentExecutionResult;
      const known = new Set(radarWatch.knownCodes);
      const fresh = (data.listings || []).filter((l) => !known.has(l.adCode));
      if (fresh.length > 0) {
        setRadarWatch((prev) =>
          prev
            ? {
                ...prev,
                knownCodes: [...prev.knownCodes, ...fresh.map((f) => f.adCode)],
                lastCheckedAt: checkedLabel,
              }
            : null
        );
        setLatestListings((prev) => [...fresh, ...prev]);
        setMessages((prev) => [
          ...prev,
          {
            id: `radar-${Date.now()}`,
            role: "assistant",
            text: `آپدیت رادار زنده: ${fresh.length} آگهی تازه برای «${radarWatch.query}» همین الان در دیوار ثبت شد:`,
            timestamp: nowTimeFa(),
            searchQuery: radarWatch.query,
            city: radarWatch.city,
            listings: fresh,
            source: "live-divar",
            steps: ["آپدیت زنده دیوار", `${fresh.length} آگهی جدید`],
          },
        ]);
      } else {
        setRadarWatch((prev) =>
          prev ? { ...prev, lastCheckedAt: checkedLabel } : null
        );
        if (!silentIfNone) {
          setMessages((prev) => [
            ...prev,
            {
              id: `radar-none-${Date.now()}`,
              role: "assistant",
              text: `رادار زنده «${radarWatch.query}» در ساعت ${checkedLabel} بررسی شد؛ هنوز آگهی تازه‌تری ثبت نشده است (آپدیت خودکار هر ۱۵ ثانیه ادامه دارد).`,
              timestamp: nowTimeFa(),
            },
          ]);
        }
      }
    } catch {
      // ignore transient poll errors
    } finally {
      setIsRadarChecking(false);
    }
  }

  async function handleCopyText(key: string, value: string) {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedId(key);
      window.setTimeout(() => setCopiedId(null), 1600);
    } catch {
      // ignore
    }
  }

  return (
    <AnimatePresence>
      {isOpen && (
        <motion.div
          initial={{ opacity: 0, scale: 0.98, filter: "blur(8px)" }}
          animate={{ opacity: 1, scale: 1, filter: "blur(0px)" }}
          exit={{ opacity: 0, scale: 0.985, filter: "blur(6px)" }}
          transition={{ duration: 0.3, ease: [0.22, 1, 0.36, 1] }}
          className="fixed inset-0 z-50 flex flex-col bg-[#080E09]/98 backdrop-blur-2xl"
          role="dialog"
          aria-modal="true"
          aria-label="چت‌بات هوشمند رادارجو"
        >
          {/* Minimal Clean Top Bar */}
          <header className="mx-auto flex w-full max-w-4xl items-center justify-between gap-3 px-4 py-3.5 sm:px-6 border-b border-white/10">
            <div className="flex items-center gap-2.5">
              <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-[#9AE056]/12 text-[#9AE056]">
                <Bot className="h-4 w-4" />
              </span>
              <span className="text-sm font-medium text-[#F5F8F2]">
                دستیار هوشمند رادارجو
              </span>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={showBookmarkedList}
                className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-white/[0.03] px-2.5 py-1 text-[11px] font-light text-[#C8D6C3] hover:border-[#9AE056]/50 hover:text-[#9AE056] transition-colors cursor-pointer tabular-nums"
              >
                <Bookmark className="h-3 w-3 text-[#9AE056]" />
                <span>منتخب‌ها ({bookmarks.length})</span>
              </button>

              {radarWatch?.active && (
                <button
                  type="button"
                  onClick={() => checkRadarUpdates(false)}
                  title="بررسی فوری آگهی جدید"
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#9AE056]/45 bg-[#9AE056]/12 px-2.5 py-1 text-[11px] font-light text-[#9AE056] cursor-pointer"
                >
                  <span className="h-1.5 w-1.5 rounded-full bg-[#9AE056] animate-ping" />
                  <span className="hidden sm:inline">آپدیت زنده: {radarWatch.query}</span>
                </button>
              )}

              {divarAuth.authenticated ? (
                <div className="flex items-center gap-1.5 rounded-lg border border-[#9AE056]/35 bg-[#9AE056]/10 px-2.5 py-1 text-[11px] font-light text-[#9AE056]">
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                  <span dir="ltr" className="font-mono-num">
                    {divarAuth.phoneMasked || "متصل"}
                  </span>
                  <button
                    type="button"
                    onClick={handleLogoutDivar}
                    title="خروج از حساب دیوار"
                    aria-label="خروج از حساب دیوار"
                    className="mr-1 text-[#8FA18B] hover:text-[#F5F8F2] cursor-pointer"
                  >
                    <LogOut className="h-3 w-3" />
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setShowOtpBox((v) => !v)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/[0.03] px-2.5 py-1 text-[11px] font-light text-[#C8D6C3] hover:border-[#9AE056]/50 hover:text-[#9AE056] transition-colors cursor-pointer"
                >
                  <KeyRound className="h-3 w-3 text-[#9AE056]" />
                  <span>ورود پیامکی دیوار</span>
                </button>
              )}

              {messages.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setMessages([]);
                    setLatestListings([]);
                    setLatestQuery("");
                    setSortByMsg({});
                    setSelectedByMsg({});
                    setChatComposerMsgId(null);
                  }}
                  aria-label="پاک کردن گفتگو"
                  className="flex h-7 w-7 items-center justify-center rounded-full border border-white/10 text-[#8FA18B] hover:bg-white/10 hover:text-[#F5F8F2] transition-colors cursor-pointer"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              )}

              <button
                type="button"
                onClick={onClose}
                aria-label="بستن چت‌بات"
                className="flex h-7 w-7 items-center justify-center rounded-full border border-white/10 text-[#C8D6C3] hover:bg-white/10 hover:text-[#F5F8F2] transition-colors cursor-pointer"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </header>

          {/* Compact Inline SMS OTP Verification Panel for Real Phone & Chat Actions */}
          <AnimatePresence>
            {showOtpBox && !divarAuth.authenticated && (
              <motion.div
                initial={{ opacity: 0, y: -8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -8 }}
                className="mx-auto w-full max-w-3xl px-4 pt-3 sm:px-6"
              >
                <div className="rounded-2xl border border-[#9AE056]/30 bg-[#0E1810] p-4 space-y-3">
                  <div className="flex items-start justify-between gap-3">
                    <div className="space-y-0.5">
                      <h3 className="text-xs sm:text-[13px] font-medium text-[#F5F8F2]">
                        اتصال حساب دیوار با کد پیامکی
                      </h3>
                      <p className="text-[11px] font-light text-[#8FA18B] leading-relaxed">
                        دیوار برای نمایش شماره‌های «اطلاعات تماس» و ارسال پیام در چت، ورود پیامکی می‌خواهد.
                        {pendingAction
                          ? " پس از تایید کد، عملیات درخواستی شما خودکار انجام می‌شود."
                          : ""}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setShowOtpBox(false);
                        setPendingAction(null);
                      }}
                      aria-label="بستن کادر ورود"
                      className="text-[#8FA18B] hover:text-[#F5F8F2] cursor-pointer"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>

                  {otpStep === "phone" ? (
                    <div className="flex flex-col sm:flex-row gap-2">
                      <input
                        type="tel"
                        dir="ltr"
                        value={otpPhone}
                        onChange={(e) => setOtpPhone(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault();
                            handleSendOtp();
                          }
                        }}
                        placeholder="09123456789"
                        className="flex-1 rounded-xl border border-white/10 bg-[#080E09] px-3 py-2 text-xs font-light text-[#F5F8F2] placeholder-[#687A64] focus:border-[#9AE056]/60 focus:outline-none text-left font-mono-num"
                      />
                      <button
                        type="button"
                        disabled={otpLoading || !otpPhone.trim()}
                        onClick={handleSendOtp}
                        className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#9AE056] px-4 py-2 text-xs font-medium text-[#0A140B] hover:bg-[#ADEB6F] disabled:opacity-40 cursor-pointer"
                      >
                        {otpLoading ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <span>دریافت کد تایید</span>
                        )}
                      </button>
                    </div>
                  ) : (
                    <div className="flex flex-col sm:flex-row gap-2">
                      <input
                        type="text"
                        inputMode="numeric"
                        dir="ltr"
                        value={otpCode}
                        onChange={(e) => setOtpCode(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault();
                            handleVerifyOtp();
                          }
                        }}
                        placeholder="کد پیامکی دیوار (مثلاً 123456)"
                        className="flex-1 rounded-xl border border-white/10 bg-[#080E09] px-3 py-2 text-xs font-light text-[#F5F8F2] placeholder-[#687A64] focus:border-[#9AE056]/60 focus:outline-none text-left font-mono-num"
                      />
                      <button
                        type="button"
                        disabled={otpLoading || !otpCode.trim()}
                        onClick={handleVerifyOtp}
                        className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#9AE056] px-4 py-2 text-xs font-medium text-[#0A140B] hover:bg-[#ADEB6F] disabled:opacity-40 cursor-pointer"
                      >
                        {otpLoading ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <span>تایید و ادامه</span>
                        )}
                      </button>
                      <button
                        type="button"
                        disabled={otpLoading}
                        onClick={() => {
                          setOtpStep("phone");
                          setOtpCode("");
                          setOtpError(null);
                        }}
                        className="rounded-xl border border-white/10 px-3 py-2 text-xs font-light text-[#C8D6C3] hover:text-[#F5F8F2] cursor-pointer"
                      >
                        تغییر شماره
                      </button>
                    </div>
                  )}

                  {otpNotice && (
                    <p className="text-[11px] font-light text-[#9AE056]">{otpNotice}</p>
                  )}
                  {otpError && (
                    <p className="text-[11px] font-light text-rose-400">{otpError}</p>
                  )}
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          {/* Always-Visible Live Auto-Updating Radar Bar */}
          {radarWatch?.active && (
            <div className="mx-auto w-full max-w-3xl px-4 pt-2.5 sm:px-6">
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#9AE056]/30 bg-[#131F15] px-3.5 py-2 text-[11px]">
                <div className="flex items-center gap-2 text-[#D9F2BA]">
                  <span className="relative flex h-2 w-2 shrink-0">
                    <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-[#9AE056] opacity-75" />
                    <span className="relative inline-flex h-2 w-2 rounded-full bg-[#9AE056]" />
                  </span>
                  <span>
                    پایش زنده «{radarWatch.query}» فعال است · آپدیت خودکار هر ۱۵ ثانیه
                  </span>
                  <span className="hidden sm:inline text-[#8FA18B] font-mono-num">
                    · آخرین بررسی: {radarWatch.lastCheckedAt}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={isRadarChecking}
                    onClick={() => checkRadarUpdates(false)}
                    className="inline-flex items-center gap-1 rounded-lg border border-[#9AE056]/35 bg-[#9AE056]/10 px-2.5 py-1 text-[#9AE056] hover:bg-[#9AE056] hover:text-[#0A140B] transition-colors cursor-pointer disabled:opacity-50"
                  >
                    <RefreshCw
                      className={`h-3 w-3 ${isRadarChecking ? "animate-spin" : ""}`}
                    />
                    <span>بررسی الان</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setRadarWatch(null)}
                    className="rounded-lg border border-white/10 px-2 py-1 text-[#8FA18B] hover:text-[#F5F8F2] cursor-pointer"
                  >
                    توقف
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Serene Centered Conversation Canvas */}
          <div className="flex-1 overflow-y-auto px-4 py-6 sm:px-6">
            <div className="mx-auto flex w-full max-w-3xl flex-col gap-5">
              {/* Empty Clean Greeting State */}
              {messages.length === 0 && !isBusy && (
                <div className="my-auto flex flex-col items-center justify-center py-14 sm:py-20 text-center space-y-5">
                  <div className="space-y-2">
                    <h2 className="text-xl sm:text-2xl font-medium text-[#F5F8F2] [text-wrap:balance]">
                      چه آگهی‌ای و چند تا در دیوار پیدا کنم؟
                    </h2>
                    <p className="mx-auto max-w-md text-xs font-light text-[#8FA18B] leading-relaxed">
                      رادارجو، دستیار هوشمند فروش شما در دیوار است؛ فقط نام محصول و تعداد دلخواه را بگویید تا در چشم‌هم زدن آگهی‌های واقعی و به‌روز را بیاورم، شماره‌های «اطلاعات تماس» فروشندگان را یک‌جا استخراج کنم و با یک دستور ساده، پیام شما را مستقیماً در چت دیوار برایشان بفرستم — بدون جستجوی دستی، بدون اتلاف وقت، فقط نتیجه!
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center justify-center gap-2">
                    {CLEAN_PROMPTS.map((p) => (
                      <button
                        key={p}
                        type="button"
                        onClick={() => handleSendMessage(p)}
                        className="rounded-full border border-white/10 bg-white/[0.03] px-3.5 py-1.5 text-xs font-light text-[#C8D6C3] transition-all hover:border-[#9AE056]/45 hover:bg-[#9AE056]/10 hover:text-[#9AE056] active:scale-95 cursor-pointer"
                      >
                        {p}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Message Thread */}
              {messages.map((msg) => {
                const sortMode = sortByMsg[msg.id] || "default";
                const visibleListings = msg.listings
                  ? getFilteredListings(msg.listings, sortMode)
                  : [];
                const selectedCodes = selectedByMsg[msg.id] || [];
                const isComposerOpen = chatComposerMsgId === msg.id;

                return (
                  <motion.div
                    key={msg.id}
                    initial={{ opacity: 0, y: 16, filter: "blur(5px)" }}
                    animate={{ opacity: 1, y: 0, filter: "blur(0px)" }}
                    transition={{
                      duration: 0.4,
                      ease: [0.22, 1, 0.36, 1],
                      delay: 0.04,
                    }}
                    className={`flex flex-col ${
                      msg.role === "user" ? "items-start" : "items-stretch"
                    }`}
                  >
                    {msg.role === "user" ? (
                      <div className="max-w-[85%] rounded-2xl border border-white/10 bg-[#131F15] px-4 py-2.5 text-[13px] font-normal text-[#F5F8F2] leading-relaxed">
                        {msg.text}
                      </div>
                    ) : (
                      <div className="space-y-3">
                        {msg.steps && msg.steps.length > 0 && (
                          <div className="flex flex-wrap items-center gap-2 text-[11px] font-light text-[#8FA18B]">
                            {msg.steps.map((step, i) => (
                              <span key={step} className="inline-flex items-center gap-1.5">
                                {i > 0 && <span aria-hidden="true">·</span>}
                                <span className="text-[#9AE056]/90">{step}</span>
                              </span>
                            ))}
                          </div>
                        )}

                        <p className="whitespace-pre-line text-[13px] font-light leading-relaxed text-[#C8D6C3]">
                          {msg.text}
                        </p>

                        {/* Chat Delivery Per-Ad Report */}
                        {msg.chatSendResults && msg.chatSendResults.length > 0 && (
                          <div className="rounded-xl border border-white/10 bg-[#0E1810] p-3 space-y-2">
                            {msg.chatSendResults.map((r) => (
                              <div
                                key={r.adCode}
                                className="flex items-center justify-between gap-2 text-xs font-light"
                              >
                                <span className="text-[#C8D6C3] truncate">{r.title}</span>
                                {r.status === "sent" ? (
                                  <span className="inline-flex items-center gap-1 text-[#9AE056] shrink-0">
                                    <Check className="h-3.5 w-3.5" />
                                    <span>ارسال شد</span>
                                  </span>
                                ) : (
                                  <span className="text-amber-300 text-[11px] shrink-0">
                                    {r.error || "ارسال نشد"}
                                  </span>
                                )}
                              </div>
                            ))}
                          </div>
                        )}

                        {/* Copyable Smart Inquiry Message Card (when AI Analysis produces template) */}
                        {msg.suggestedChatTemplate && !msg.listings?.length && (
                          <div className="rounded-xl border border-white/10 bg-[#0E1810] p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                            <p className="text-xs font-light text-[#C8D6C3]">
                              پیام پیشنهادی برای چت دیوار: «{msg.suggestedChatTemplate}»
                            </p>
                            <button
                              type="button"
                              onClick={() =>
                                handleCopyText(`tpl-${msg.id}`, msg.suggestedChatTemplate!)
                              }
                              className="inline-flex items-center gap-1.5 shrink-0 rounded-lg border border-[#9AE056]/30 bg-[#9AE056]/10 px-3 py-1.5 text-[11px] font-normal text-[#9AE056] hover:bg-[#9AE056] hover:text-[#0A140B] transition-colors cursor-pointer"
                            >
                              {copiedId === `tpl-${msg.id}` ? (
                                <>
                                  <Check className="h-3 w-3" />
                                  <span>کپی شد</span>
                                </>
                              ) : (
                                <>
                                  <Copy className="h-3 w-3" />
                                  <span>کپی متن پیام</span>
                                </>
                              )}
                            </button>
                          </div>
                        )}

                        {/* Live Divar Results + Selection + Sort/Filter Controls */}
                        {msg.listings && msg.listings.length > 0 && (
                          <div className="space-y-2.5 pt-1">
                            <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                              <span className="inline-flex items-center gap-1 text-[#8FA18B] ml-1">
                                <Filter className="h-3 w-3" />
                                <span>نمایش:</span>
                              </span>
                              {(
                                [
                                  { id: "default", label: `همه (${msg.listings.length})` },
                                  {
                                    id: "price-asc",
                                    label: "ارزان‌ترین",
                                    icon: ArrowDownWideNarrow,
                                  },
                                  {
                                    id: "price-desc",
                                    label: "گران‌ترین",
                                    icon: ArrowUpWideNarrow,
                                  },
                                  { id: "priced-only", label: "فقط قیمت‌دار" },
                                  ...(msg.showPhones
                                    ? [{ id: "phones-only" as const, label: "فقط شماره‌دار" }]
                                    : []),
                                ] as Array<{ id: SortMode; label: string }>
                              ).map((tab) => (
                                <button
                                  key={tab.id}
                                  type="button"
                                  onClick={() =>
                                    setSortByMsg((prev) => ({ ...prev, [msg.id]: tab.id }))
                                  }
                                  className={`rounded-lg border px-2.5 py-1 transition-colors cursor-pointer ${
                                    sortMode === tab.id
                                      ? "border-[#9AE056]/50 bg-[#9AE056]/15 text-[#9AE056]"
                                      : "border-white/10 bg-white/[0.03] text-[#8FA18B] hover:border-white/25 hover:text-[#F5F8F2]"
                                  }`}
                                >
                                  {tab.label}
                                </button>
                              ))}
                            </div>

                            {visibleListings.length === 0 ? (
                              <div className="rounded-xl border border-white/10 bg-[#0E1810] p-4 text-xs font-light text-[#8FA18B]">
                                موردی با این فیلتر پیدا نشد؛ روی «همه» کلیک کنید.
                              </div>
                            ) : (
                              visibleListings.map((item, idx) => {
                                const hasMobile = item.phoneNumber.startsWith("09");
                                const isSelected = selectedCodes.includes(item.adCode);
                                return (
                                  <motion.div
                                    key={item.id}
                                    initial={{ opacity: 0, y: 18, scale: 0.97 }}
                                    animate={{ opacity: 1, y: 0, scale: 1 }}
                                    transition={{
                                      duration: 0.4,
                                      ease: [0.22, 1, 0.36, 1],
                                      delay: Math.min(idx * 0.06, 0.6),
                                    }}
                                    className={`flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-2xl border p-3.5 transition-colors ${
                                      isSelected
                                        ? "border-[#9AE056]/55 bg-[#131F15]"
                                        : "border-white/10 bg-[#0E1810] hover:border-[#9AE056]/35"
                                    }`}
                                  >
                                    <div className="flex items-start gap-2.5 min-w-0">
                                      <input
                                        type="checkbox"
                                        checked={isSelected}
                                        onChange={() => toggleAdSelection(msg.id, item.adCode)}
                                        aria-label={`انتخاب آگهی ${item.title}`}
                                        className="mt-1 h-3.5 w-3.5 accent-[#9AE056] cursor-pointer shrink-0"
                                      />
                                      <div className="space-y-1 min-w-0">
                                        <div className="flex items-center gap-2">
                                          <span className="text-xs font-medium text-[#9AE056] tabular-nums">
                                            {idx + 1}.
                                          </span>
                                          <h3 className="text-xs sm:text-[13px] font-medium text-[#F5F8F2] truncate">
                                            {item.title}
                                          </h3>
                                        </div>
                                        <div className="flex flex-wrap items-center gap-2 text-[11px] font-light text-[#8FA18B]">
                                          <span className="inline-flex items-center gap-1">
                                            <MapPin className="h-3 w-3 text-[#9AE056]" />
                                            {item.city}
                                            {item.neighborhood && item.neighborhood !== item.postedAt
                                              ? ` · ${item.neighborhood}`
                                              : ""}
                                          </span>
                                          <span aria-hidden="true">·</span>
                                          <span className="inline-flex items-center gap-1 text-[#9AE056]">
                                            <Clock className="h-3 w-3" />
                                            {item.postedAt}
                                          </span>
                                          <span aria-hidden="true">·</span>
                                          <span className="font-normal text-[#D9F2BA] tabular-nums">
                                            {item.priceToman > 0
                                              ? formatToman(item.priceToman)
                                              : "توافقی"}
                                          </span>
                                        </div>
                                      </div>
                                    </div>

                                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                                      {msg.showPhones &&
                                        (hasMobile ? (
                                          <button
                                            type="button"
                                            onClick={() =>
                                              handleCopyText(`ph-${item.id}`, item.phoneNumber)
                                            }
                                            className="inline-flex items-center gap-1.5 rounded-xl border border-[#9AE056]/30 bg-[#9AE056]/10 px-3 py-1.5 text-xs font-normal text-[#9AE056] hover:bg-[#9AE056] hover:text-[#0A140B] transition-colors cursor-pointer"
                                          >
                                            {copiedId === `ph-${item.id}` ? (
                                              <>
                                                <Check className="h-3.5 w-3.5" />
                                                <span>کپی شد</span>
                                              </>
                                            ) : (
                                              <>
                                                <Phone className="h-3.5 w-3.5" />
                                                <span className="font-mono-num" dir="ltr">
                                                  {item.phoneNumber}
                                                </span>
                                              </>
                                            )}
                                          </button>
                                        ) : (
                                          <span className="rounded-xl border border-white/10 px-2.5 py-1.5 text-[11px] font-light text-[#8FA18B]">
                                            {item.phoneNumber}
                                          </span>
                                        ))}

                                      <a
                                        href={item.adUrl}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        className="inline-flex items-center gap-1 rounded-xl border border-white/10 bg-white/[0.03] px-3 py-1.5 text-xs font-light text-[#C8D6C3] hover:border-[#9AE056]/50 hover:text-[#9AE056] transition-colors"
                                      >
                                        <ExternalLink className="h-3.5 w-3.5" />
                                        <span>باز کردن آگهی</span>
                                      </a>

                                      <button
                                        type="button"
                                        onClick={() => openSingleAdChat(msg.id, item)}
                                        className="inline-flex items-center gap-1 rounded-xl border border-white/10 bg-white/[0.03] px-3 py-1.5 text-xs font-light text-[#C8D6C3] hover:border-[#9AE056]/50 hover:text-[#9AE056] transition-colors cursor-pointer"
                                      >
                                        <MessageSquare className="h-3.5 w-3.5" />
                                        <span>پیام در چت</span>
                                      </button>

                                      <button
                                        type="button"
                                        onClick={() => toggleBookmark(item)}
                                        aria-label="نشان کردن آگهی"
                                        title={
                                          bookmarks.some((b) => b.adCode === item.adCode)
                                            ? "حذف از منتخب‌ها"
                                            : "ذخیره در منتخب‌ها"
                                        }
                                        className={`flex h-8 w-8 items-center justify-center rounded-xl border transition-colors cursor-pointer ${
                                          bookmarks.some((b) => b.adCode === item.adCode)
                                            ? "border-[#9AE056]/50 bg-[#9AE056]/15 text-[#9AE056]"
                                            : "border-white/10 bg-white/[0.03] text-[#8FA18B] hover:border-[#9AE056]/40 hover:text-[#9AE056]"
                                        }`}
                                      >
                                        <Bookmark className="h-3.5 w-3.5" />
                                      </button>
                                    </div>
                                  </motion.div>
                                );
                              })
                            )}

                            {/* Post-Discovery Options Box */}
                            <div className="rounded-2xl border border-white/10 bg-[#131F15] p-3.5 space-y-3">
                              <p className="text-[11px] font-light text-[#8FA18B]">
                                آپشن‌های کنترلی روی این {msg.listings.length} آگهی
                                {selectedCodes.length > 0
                                  ? ` (${selectedCodes.length} مورد انتخاب شده)`
                                  : ""}
                                :
                              </p>

                              <div className="flex flex-wrap items-center gap-2 text-xs">
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => {
                                    const selectedIndices =
                                      selectedCodes.length > 0
                                        ? msg.listings!
                                            .map((l, i) =>
                                              selectedCodes.includes(l.adCode) ? i + 1 : -1
                                            )
                                            .filter((n) => n > 0)
                                        : undefined;
                                    runPhoneScan(
                                      msg.listings!,
                                      msg.searchQuery || latestQuery,
                                      msg.city || latestCity,
                                      selectedIndices
                                    );
                                  }}
                                  className="inline-flex items-center gap-1.5 rounded-xl border border-[#9AE056]/30 bg-[#9AE056]/10 px-3 py-1.5 text-xs font-normal text-[#9AE056] hover:bg-[#9AE056] hover:text-[#0A140B] transition-colors cursor-pointer disabled:opacity-40"
                                >
                                  <Phone className="h-3.5 w-3.5" />
                                  <span>
                                    {selectedCodes.length > 0
                                      ? `استخراج شماره (${selectedCodes.length} مورد)`
                                      : "استخراج واقعی شماره‌های تماس"}
                                  </span>
                                </button>

                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => {
                                    if (isComposerOpen) {
                                      setChatComposerMsgId(null);
                                    } else {
                                      if (selectedCodes.length === 0) {
                                        setSelectedByMsg((prev) => ({
                                          ...prev,
                                          [msg.id]: msg.listings!.slice(0, 5).map((l) => l.adCode),
                                        }));
                                      }
                                      setChatComposerMsgId(msg.id);
                                      const pitchTargets =
                                        selectedCodes.length > 0
                                          ? msg.listings!.filter((l) =>
                                              selectedCodes.includes(l.adCode)
                                            )
                                          : msg.listings!.slice(0, 5);
                                      generatePromotionalPitch(
                                        msg.searchQuery || latestQuery,
                                        pitchTargets.map((l) => l.title),
                                        undefined,
                                        pitchTargets
                                      );
                                    }
                                  }}
                                  className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-normal transition-colors cursor-pointer disabled:opacity-40 ${
                                    isComposerOpen
                                      ? "border-[#9AE056] bg-[#9AE056] text-[#0A140B]"
                                      : "border-white/10 bg-white/[0.03] text-[#C8D6C3] hover:border-[#9AE056]/50 hover:text-[#9AE056]"
                                  }`}
                                >
                                  <Send className="h-3.5 w-3.5" />
                                  <span>
                                    {selectedCodes.length > 0
                                      ? `ارسال یکجا در چت (${selectedCodes.length} آگهی)`
                                      : "ارسال پیام تبلیغاتی در چت"}
                                  </span>
                                </button>

                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() =>
                                    runAiAnalysis(
                                      msg.listings!,
                                      msg.searchQuery || latestQuery
                                    )
                                  }
                                  className="inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-white/[0.03] px-3 py-1.5 text-xs font-normal text-[#C8D6C3] hover:border-[#9AE056]/50 hover:text-[#9AE056] transition-colors cursor-pointer disabled:opacity-40"
                                >
                                  <Sparkles className="h-3.5 w-3.5 text-[#9AE056]" />
                                  <span>تحلیل قیمت و بهترین گزینه</span>
                                </button>

                                {msg.listings.length < 40 && (
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() => {
                                      const nextCount = Math.min(48, msg.listings!.length + 5);
                                      setSelectedCount(
                                        COUNT_OPTIONS.find((n) => n >= nextCount) || nextCount
                                      );
                                      handleSendMessage(
                                        `${nextCount} تا آگهی ${msg.searchQuery || latestQuery} پیدا کن`,
                                        nextCount
                                      );
                                    }}
                                    className="inline-flex items-center gap-1 rounded-xl border border-white/10 px-3 py-1.5 text-xs font-light text-[#C8D6C3] hover:border-[#9AE056]/50 hover:text-[#9AE056] transition-colors cursor-pointer disabled:opacity-40"
                                  >
                                    <Plus className="h-3.5 w-3.5" />
                                    <span>۵ آگهی بیشتر بیار</span>
                                  </button>
                                )}

                                <button
                                  type="button"
                                  onClick={() =>
                                    handleCopyText(
                                      `links-${msg.id}`,
                                      msg.listings!
                                        .map((l, i) => `${i + 1}. ${l.title}\n${l.adUrl}`)
                                        .join("\n\n")
                                    )
                                  }
                                  className="inline-flex items-center gap-1.5 rounded-xl border border-white/10 px-3 py-1.5 text-xs font-light text-[#C8D6C3] hover:border-[#9AE056]/50 cursor-pointer"
                                >
                                  {copiedId === `links-${msg.id}` ? (
                                    <>
                                      <Check className="h-3.5 w-3.5 text-[#9AE056]" />
                                      <span>لینک‌ها کپی شد</span>
                                    </>
                                  ) : (
                                    <>
                                      <Copy className="h-3.5 w-3.5" />
                                      <span>کپی همه لینک‌ها</span>
                                    </>
                                  )}
                                </button>

                                <button
                                  type="button"
                                  onClick={() =>
                                    exportListingsCsv(
                                      msg.listings!,
                                      msg.searchQuery || "divar"
                                    )
                                  }
                                  className="inline-flex items-center gap-1.5 rounded-xl border border-white/10 px-3 py-1.5 text-xs font-light text-[#C8D6C3] hover:border-[#9AE056]/50 cursor-pointer"
                                >
                                  <Download className="h-3.5 w-3.5" />
                                  <span>خروجی CSV</span>
                                </button>

                                {msg.searchQuery && msg.searchQuery !== "آگهی‌های منتخب" && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      const isSameActive =
                                        radarWatch?.active &&
                                        radarWatch.query === msg.searchQuery;
                                      if (isSameActive) {
                                        setRadarWatch(null);
                                      } else {
                                        setRadarWatch({
                                          active: true,
                                          query: msg.searchQuery || latestQuery,
                                          city: msg.city || latestCity,
                                          knownCodes: msg.listings!.map((l) => l.adCode),
                                          maxPriceToman: maxBudgetToman,
                                          lastCheckedAt: new Date().toLocaleTimeString("fa-IR", {
                                            hour: "2-digit",
                                            minute: "2-digit",
                                            second: "2-digit",
                                          }),
                                        });
                                      }
                                    }}
                                    className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-light transition-colors cursor-pointer ${
                                      radarWatch?.active &&
                                      radarWatch.query === msg.searchQuery
                                        ? "border-[#9AE056]/60 bg-[#9AE056]/15 text-[#9AE056]"
                                        : "border-white/10 text-[#C8D6C3] hover:border-[#9AE056]/50 hover:text-[#9AE056]"
                                    }`}
                                  >
                                    <Bell className="h-3.5 w-3.5" />
                                    <span>
                                      {radarWatch?.active &&
                                      radarWatch.query === msg.searchQuery
                                        ? "توقف رادار لحظه‌ای"
                                        : "رادار لحظه‌ای آگهی جدید"}
                                    </span>
                                  </button>
                                )}
                              </div>

                              {/* Controlled Real Divar Chat Dispatcher with Promotional Pitch Builder */}
                              {isComposerOpen && (
                                <div className="rounded-xl border border-[#9AE056]/30 bg-[#080E09] p-3.5 space-y-3">
                                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                                    <span className="text-[#C8D6C3] font-normal">
                                      ارسال یکجا به{" "}
                                      <span className="text-[#9AE056] font-medium tabular-nums">
                                        {selectedCodes.length}
                                      </span>{" "}
                                      آگهی انتخاب‌شده:
                                    </span>
                                    <div className="flex flex-wrap items-center gap-2.5">
                                      <button
                                        type="button"
                                        onClick={() =>
                                          setSelectedByMsg((prev) => ({
                                            ...prev,
                                            [msg.id]: msg.listings!
                                              .slice(0, 48)
                                              .map((l) => l.adCode),
                                          }))
                                        }
                                        className="text-[#9AE056] hover:underline cursor-pointer"
                                      >
                                        انتخاب همه ({Math.min(48, msg.listings!.length)})
                                      </button>
                                      {msg.listings!.length > 5 && (
                                        <button
                                          type="button"
                                          onClick={() =>
                                            setSelectedByMsg((prev) => ({
                                              ...prev,
                                              [msg.id]: msg.listings!
                                                .slice(0, 5)
                                                .map((l) => l.adCode),
                                            }))
                                          }
                                          className="text-[#C8D6C3] hover:text-[#9AE056] cursor-pointer"
                                        >
                                          ۵ تای اول
                                        </button>
                                      )}
                                      {msg.listings!.length > 10 && (
                                        <button
                                          type="button"
                                          onClick={() =>
                                            setSelectedByMsg((prev) => ({
                                              ...prev,
                                              [msg.id]: msg.listings!
                                                .slice(0, 10)
                                                .map((l) => l.adCode),
                                            }))
                                          }
                                          className="text-[#C8D6C3] hover:text-[#9AE056] cursor-pointer"
                                        >
                                          ۱۰ تای اول
                                        </button>
                                      )}
                                      <button
                                        type="button"
                                        onClick={() =>
                                          setSelectedByMsg((prev) => ({
                                            ...prev,
                                            [msg.id]: [],
                                          }))
                                        }
                                        className="text-[#8FA18B] hover:text-[#F5F8F2] cursor-pointer"
                                      >
                                        لغو انتخاب
                                      </button>
                                    </div>
                                  </div>

                                  {/* User's own business intro for AI pitch crafting */}
                                  <div className="flex flex-col sm:flex-row gap-2">
                                    <input
                                      type="text"
                                      value={businessIntro}
                                      onChange={(e) => setBusinessIntro(e.target.value)}
                                      placeholder="معرفی کار یا محصول شما (مثلاً: تولید و پخش عمده ارده و روغن زیتون با ارسال فوری)"
                                      className="flex-1 rounded-xl border border-white/10 bg-[#0E1810] px-3 py-2 text-xs font-light text-[#F5F8F2] placeholder-[#687A64] focus:border-[#9AE056]/60 focus:outline-none"
                                    />
                                    <button
                                      type="button"
                                      disabled={isDraftingPitch}
                                      onClick={() => {
                                        const pitchTargets =
                                          selectedCodes.length > 0
                                            ? msg.listings!.filter((l) =>
                                                selectedCodes.includes(l.adCode)
                                              )
                                            : msg.listings!.slice(0, 5);
                                        generatePromotionalPitch(
                                          msg.searchQuery || latestQuery,
                                          pitchTargets.map((l) => l.title),
                                          businessIntro,
                                          pitchTargets
                                        );
                                      }}
                                      className="inline-flex items-center justify-center gap-1.5 shrink-0 rounded-xl border border-[#9AE056]/40 bg-[#9AE056]/12 px-3 py-2 text-[11px] font-normal text-[#9AE056] hover:bg-[#9AE056] hover:text-[#0A140B] transition-colors cursor-pointer disabled:opacity-50"
                                    >
                                      {isDraftingPitch ? (
                                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                      ) : (
                                        <Sparkles className="h-3.5 w-3.5" />
                                      )}
                                      <span>ساخت بهترین پیام تبلیغاتی با AI</span>
                                    </button>
                                  </div>

                                  <div className="space-y-1">
                                    <textarea
                                      rows={3}
                                      value={chatDraft}
                                      onChange={(e) => setChatDraft(e.target.value)}
                                      placeholder="متن پیام تبلیغاتی شما برای ارسال در چت دیوار..."
                                      className="w-full rounded-xl border border-white/10 bg-[#0E1810] p-2.5 text-xs font-light leading-relaxed text-[#F5F8F2] placeholder-[#687A64] focus:border-[#9AE056]/60 focus:outline-none"
                                    />
                                    <p className="text-[10px] font-light text-[#8FA18B]">
                                      عبارت <span className="text-[#9AE056] font-mono-num">{"{عنوان}"}</span> هنگام ارسال یکجا، خودکار با عنوان آگهی هر فرد جایگزین می‌شود.
                                    </p>
                                  </div>

                                  <div className="flex flex-wrap items-center justify-between gap-2">
                                    <span className="text-[11px] font-light text-[#8FA18B]">
                                      {divarAuth.authenticated
                                        ? "حساب دیوار متصل است؛ پیام به تمام تیک‌خورده‌ها یکجا ارسال می‌شود."
                                        : "با زدن ارسال، ورود پیامکی دیوار باز می‌شود."}
                                    </span>
                                    <button
                                      type="button"
                                      disabled={
                                        isBusy ||
                                        selectedCodes.length === 0 ||
                                        !chatDraft.trim()
                                      }
                                      onClick={() => {
                                        const targets = msg.listings!.filter((l) =>
                                          selectedCodes.includes(l.adCode)
                                        );
                                        runChatDispatch(targets, chatDraft);
                                      }}
                                      className="inline-flex items-center gap-1.5 rounded-xl bg-[#9AE056] px-4 py-2 text-xs font-medium text-[#0A140B] hover:bg-[#ADEB6F] disabled:opacity-40 cursor-pointer"
                                    >
                                      <Send className="h-3.5 w-3.5" />
                                      <span>
                                        {selectedCodes.length > 1
                                          ? `ارسال یکجا به ${selectedCodes.length} چت دیوار`
                                          : "ارسال واقعی در چت دیوار"}
                                      </span>
                                    </button>
                                  </div>
                                </div>
                              )}
                            </div>
                          </div>
                        )}
                      </div>
                    )}
                  </motion.div>
                );
              })}

              {/* Cinematic Search Loader + Live Working Status */}
              <AnimatePresence mode="wait">
                {isBusy && searchLoader && (
                  <SearchLoader
                    key="search-loader"
                    query={searchLoader.query}
                    targetCount={searchLoader.targetCount}
                  />
                )}
                {isBusy && !searchLoader && liveStatus && (
                  <motion.div
                    key="live-status"
                    initial={{ opacity: 0, y: 8 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -8 }}
                    transition={{ duration: 0.22 }}
                    className="flex items-center gap-2 text-xs font-light text-[#9AE056]"
                  >
                    <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" />
                    <span>{liveStatus}</span>
                  </motion.div>
                )}
              </AnimatePresence>

              <div ref={messagesEndRef} />
            </div>
          </div>

          {/* Razor-Thin 1px Animated Dynamic Gradient Border Chat Box (AI Studio Build Style) */}
          <div className="px-4 pb-5 pt-2 sm:px-6 sm:pb-7">
            <div className="mx-auto max-w-3xl">
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  handleSendMessage();
                }}
                className="ai-studio-border rounded-2xl p-[1px]"
              >
                <div className="flex flex-col gap-2 rounded-[15px] bg-[#0C150E] px-4 py-3">
                  <input
                    ref={inputRef}
                    type="text"
                    value={input}
                    onChange={(e) => setInput(e.target.value)}
                    placeholder="دستور دهید... (مثلاً: ۱۰ تا ارده پیدا کن، یا شماره آگهی ۱ تا ۵ رو بگیر، یا به آگهی ۱ پیام بده...)"
                    disabled={isBusy}
                    className="w-full bg-transparent text-[13px] font-light text-[#F5F8F2] placeholder-[#8FA18B] focus:outline-none"
                  />

                  <div className="flex items-center justify-between gap-3 pt-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <select
                        aria-label="انتخاب شهر"
                        value={selectedCity}
                        onChange={(e) => setSelectedCity(e.target.value)}
                        className="rounded-lg border border-white/10 bg-white/[0.03] px-2.5 py-1 text-[11px] font-light text-[#C8D6C3] focus:border-[#9AE056]/60 focus:outline-none cursor-pointer"
                      >
                        {CITIES.map((c) => (
                          <option key={c} value={c} className="bg-[#0C150E]">
                            {c}
                          </option>
                        ))}
                      </select>

                      <select
                        aria-label="تعداد آگهی"
                        value={selectedCount}
                        onChange={(e) => setSelectedCount(Number(e.target.value))}
                        className="rounded-lg border border-white/10 bg-white/[0.03] px-2.5 py-1 text-[11px] font-light text-[#C8D6C3] focus:border-[#9AE056]/60 focus:outline-none cursor-pointer tabular-nums"
                      >
                        {COUNT_OPTIONS.map((n) => (
                          <option key={n} value={n} className="bg-[#0C150E]">
                            {n} آگهی
                          </option>
                        ))}
                      </select>

                      <select
                        aria-label="سقف بودجه"
                        value={maxBudgetToman ?? ""}
                        onChange={(e) =>
                          setMaxBudgetToman(
                            e.target.value ? Number(e.target.value) : undefined
                          )
                        }
                        className="rounded-lg border border-white/10 bg-white/[0.03] px-2.5 py-1 text-[11px] font-light text-[#C8D6C3] focus:border-[#9AE056]/60 focus:outline-none cursor-pointer"
                      >
                        {BUDGET_OPTIONS.map((opt) => (
                          <option
                            key={opt.label}
                            value={opt.maxToman ?? ""}
                            className="bg-[#0C150E]"
                          >
                            {opt.label}
                          </option>
                        ))}
                      </select>

                      <button
                        type="button"
                        onClick={() => setFreshOnly((v) => !v)}
                        title="در صورت فعال بودن، فقط آگهی‌های تازه و به‌روز امروز بدون آگهی‌های قدیمی نردبان‌شده نمایش داده می‌شوند"
                        className={`rounded-lg border px-2.5 py-1 text-[11px] font-light transition-colors cursor-pointer ${
                          freshOnly
                            ? "border-[#9AE056]/45 bg-[#9AE056]/12 text-[#9AE056]"
                            : "border-white/10 bg-white/[0.03] text-[#8FA18B] hover:border-white/25 hover:text-[#F5F8F2]"
                        }`}
                      >
                        {freshOnly ? "فقط آگهی به‌روز امروز" : "همه تاریخ‌ها"}
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          setAutoLiveUpdate((v) => {
                            const next = !v;
                            if (!next) setRadarWatch(null);
                            return next;
                          });
                        }}
                        title="به‌روزرسانی خودکار مداوم آگهی‌های جدید هر ۱۵ ثانیه"
                        className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-light transition-colors cursor-pointer ${
                          autoLiveUpdate
                            ? "border-[#9AE056]/45 bg-[#9AE056]/12 text-[#9AE056]"
                            : "border-white/10 bg-white/[0.03] text-[#8FA18B] hover:border-white/25 hover:text-[#F5F8F2]"
                        }`}
                      >
                        <BellRing className="h-3 w-3" />
                        <span>{autoLiveUpdate ? "آپدیت دائم: روشن" : "آپدیت دائم: خاموش"}</span>
                      </button>
                    </div>

                    <button
                      type="submit"
                      disabled={isBusy || !input.trim()}
                      aria-label="ارسال پیام"
                      className="flex h-8 w-8 items-center justify-center rounded-xl bg-[#9AE056] text-[#0A140B] transition-all duration-200 hover:bg-[#ADEB6F] disabled:opacity-30 cursor-pointer"
                    >
                      {isBusy ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <ArrowUp className="h-4 w-4" />
                      )}
                    </button>
                  </div>
                </div>
              </form>
            </div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
