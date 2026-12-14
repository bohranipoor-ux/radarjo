import crypto from "node:crypto";
import { LiveDivarListing } from "./divarLive.ts";

export interface DivarSession {
  sessionId: string;
  phone: string;
  divarToken?: string;
  frontToken?: string;
  cookies: string[];
  chatInitialized: boolean;
  chatUserId?: string;
  createdAt: number;
}

interface PendingOtpChallenge {
  deviceId: string;
  preAuthSessionId: string;
  phone: string;
  createdAt: number;
}

const sessions = new Map<string, DivarSession>();
const pendingChallenges = new Map<string, PendingOtpChallenge>();

const BASE_DIVAR_HEADERS: Record<string, string> = {
  "Content-Type": "application/json",
  Accept: "application/json, text/plain, */*",
  "Accept-Language": "fa-IR,fa;q=0.9,en;q=0.8",
  Origin: "https://divar.ir",
  Referer: "https://divar.ir/",
  "User-Agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
};

const SUPERTOKENS_AUTH_HEADERS: Record<string, string> = {
  ...BASE_DIVAR_HEADERS,
  rid: "passwordless",
  "st-auth-mode": "cookie",
};

export function normalizeDigits(text: string): string {
  const map: Record<string, string> = {
    "۰": "0", "۱": "1", "۲": "2", "۳": "3", "۴": "4",
    "۵": "5", "۶": "6", "۷": "7", "۸": "8", "۹": "9",
    "٠": "0", "١": "1", "٢": "2", "٣": "3", "٤": "4",
    "٥": "5", "٦": "6", "٧": "7", "٨": "8", "٩": "9",
  };
  return text.replace(/[۰-۹٠-٩]/g, (d) => map[d] || d);
}

export function normalizeIranPhone(raw: string): string | null {
  const cleaned = normalizeDigits(raw).replace(/[\s\-_().]/g, "");
  if (/^09\d{9}$/.test(cleaned)) return cleaned;
  if (/^\+989\d{9}$/.test(cleaned)) return `0${cleaned.slice(3)}`;
  if (/^00989\d{9}$/.test(cleaned)) return `0${cleaned.slice(4)}`;
  if (/^989\d{9}$/.test(cleaned)) return `0${cleaned.slice(2)}`;
  if (/^9\d{9}$/.test(cleaned)) return `0${cleaned}`;
  return null;
}

function toE164IranPhone(localPhone: string): string {
  return `+98${localPhone.slice(1)}`;
}

export function maskPhone(phone: string): string {
  if (phone.length < 11) return phone;
  return `${phone.slice(0, 4)}***${phone.slice(7)}`;
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function collectCookies(res: Response, existing: string[] = []): string[] {
  const rawList =
    typeof res.headers.getSetCookie === "function"
      ? res.headers.getSetCookie()
      : [];
  const fallbackSingle = !rawList.length ? res.headers.get("set-cookie") : null;
  const combined = rawList.length
    ? rawList
    : fallbackSingle
      ? [fallbackSingle]
      : [];

  if (!combined.length) return existing;

  const map = new Map<string, string>();
  for (const entry of existing) {
    const eq = entry.indexOf("=");
    if (eq > 0) map.set(entry.slice(0, eq), entry);
  }
  for (const raw of combined) {
    const pair = raw.split(";")[0]?.trim();
    if (!pair) continue;
    const eq = pair.indexOf("=");
    if (eq > 0) map.set(pair.slice(0, eq), pair);
  }
  return Array.from(map.values());
}

function authHeaders(
  session: DivarSession,
  extra?: Record<string, string>
): Record<string, string> {
  const headers: Record<string, string> = {
    ...BASE_DIVAR_HEADERS,
    ...extra,
  };
  if (session.divarToken) {
    headers.Authorization = `Basic ${session.divarToken}`;
  }
  if (session.frontToken) {
    headers["front-token"] = session.frontToken;
  }
  if (session.cookies.length > 0) {
    headers.Cookie = session.cookies.join("; ");
  }
  return headers;
}

export function getDivarSession(sessionId?: string | null): DivarSession | null {
  if (!sessionId) return null;
  return sessions.get(sessionId) || null;
}

export function deleteDivarSession(sessionId?: string | null): void {
  if (sessionId) sessions.delete(sessionId);
}

export async function sendDivarOtp(
  rawPhone: string
): Promise<{ phone: string; message: string }> {
  const phone = normalizeIranPhone(rawPhone);
  if (!phone) {
    throw new Error("شماره موبایل معتبر نیست (مثال: 09123456789).");
  }

  const e164 = toE164IranPhone(phone);
  const res = await fetch(
    "https://api.divar.ir/v8/authenticate/signinup/code",
    {
      method: "POST",
      headers: SUPERTOKENS_AUTH_HEADERS,
      body: JSON.stringify({ phoneNumber: e164 }),
    }
  );

  const text = await res.text();
  let data: Record<string, unknown> = {};
  try {
    data = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    data = {};
  }

  if (!res.ok || data.status !== "OK") {
    const msg =
      typeof data.message === "string" && data.message.trim()
        ? data.message.trim()
        : `خطای دیوار (${res.status})`;
    if (res.status === 429) {
      throw new Error(
        "تعداد درخواست کد زیاد بوده است؛ لطفاً یکی دو دقیقه صبر کنید و دوباره امتحان کنید."
      );
    }
    throw new Error(msg);
  }

  const deviceId = typeof data.deviceId === "string" ? data.deviceId : "";
  const preAuthSessionId =
    typeof data.preAuthSessionId === "string" ? data.preAuthSessionId : "";

  if (!deviceId || !preAuthSessionId) {
    throw new Error("پاسخ ناقص از سامانه ورود دیوار دریافت شد.");
  }

  pendingChallenges.set(phone, {
    deviceId,
    preAuthSessionId,
    phone,
    createdAt: Date.now(),
  });

  return {
    phone,
    message: `کد تایید پیامکی دیوار به شماره ${phone} ارسال شد.`,
  };
}

export async function verifyDivarOtp(
  rawPhone: string,
  rawCode: string
): Promise<{ sessionId: string; phone: string; phoneMasked: string }> {
  const phone = normalizeIranPhone(rawPhone);
  if (!phone) {
    throw new Error("شماره موبایل معتبر نیست.");
  }

  const code = normalizeDigits(rawCode).replace(/\s+/g, "").trim();
  if (!/^\d{4,8}$/.test(code)) {
    throw new Error("کد تایید پیامکی باید ۴ تا ۶ رقم عددی باشد.");
  }

  const challenge = pendingChallenges.get(phone);
  if (!challenge || Date.now() - challenge.createdAt > 15 * 60 * 1000) {
    throw new Error("مهلت کد تایید به پایان رسیده است؛ لطفاً دوباره «دریافت کد تایید» را بزنید.");
  }

  const res = await fetch(
    "https://api.divar.ir/v8/authenticate/signinup/code/consume",
    {
      method: "POST",
      headers: SUPERTOKENS_AUTH_HEADERS,
      body: JSON.stringify({
        deviceId: challenge.deviceId,
        preAuthSessionId: challenge.preAuthSessionId,
        userInputCode: code,
      }),
    }
  );

  const text = await res.text();
  let data: Record<string, unknown> = {};
  try {
    data = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    data = {};
  }

  if (data.status === "INCORRECT_USER_INPUT_CODE_ERROR") {
    throw new Error("کد تایید واردشده اشتباه است؛ دوباره بررسی کنید.");
  }
  if (
    data.status === "EXPIRED_USER_INPUT_CODE_ERROR" ||
    data.status === "RESTART_FLOW_ERROR"
  ) {
    pendingChallenges.delete(phone);
    throw new Error("کد تایید منقضی شده است؛ لطفاً مجدداً کد جدید دریافت کنید.");
  }

  if (!res.ok || data.status !== "OK") {
    const msg =
      typeof data.message === "string" && data.message.trim()
        ? data.message.trim()
        : "تایید کد پیامکی دیوار ناموفق بود.";
    throw new Error(msg);
  }

  const cookies = collectCookies(res);
  const frontToken =
    res.headers.get("front-token") || res.headers.get("Front-Token") || undefined;
  const legacyToken =
    typeof data.token === "string" && data.token.trim()
      ? data.token.trim()
      : undefined;

  if (!cookies.length && !legacyToken && !frontToken) {
    throw new Error("کوکی نشست دیوار دریافت نشد؛ لطفاً دوباره تلاش کنید.");
  }

  pendingChallenges.delete(phone);

  const session: DivarSession = {
    sessionId: crypto.randomUUID(),
    phone,
    divarToken: legacyToken,
    frontToken,
    cookies,
    chatInitialized: false,
    createdAt: Date.now(),
  };

  try {
    await ensureDivarChatInit(session);
  } catch {
    // Non-fatal; will retry on actual chat send
  }

  sessions.set(session.sessionId, session);

  return {
    sessionId: session.sessionId,
    phone,
    phoneMasked: maskPhone(phone),
  };
}

async function refreshDivarSession(session: DivarSession): Promise<boolean> {
  try {
    const res = await fetch(
      "https://api.divar.ir/v8/authenticate/session/refresh",
      {
        method: "POST",
        headers: authHeaders(session, {
          rid: "passwordless",
          "st-auth-mode": "cookie",
        }),
        body: JSON.stringify({}),
      }
    );
    session.cookies = collectCookies(res, session.cookies);
    const ft = res.headers.get("front-token") || res.headers.get("Front-Token");
    if (ft && ft !== "remove") {
      session.frontToken = ft;
    }
    return res.ok;
  } catch {
    return false;
  }
}

async function ensureDivarChatInit(session: DivarSession): Promise<void> {
  if (session.chatInitialized) return;
  const res = await fetch("https://api.divar.ir/chat/api/init", {
    method: "POST",
    headers: authHeaders(session, { "X-Standard-Divar-Error": "true" }),
    body: JSON.stringify({
      ...(session.divarToken ? { token: session.divarToken } : {}),
      version: "1.0.0",
    }),
  });
  session.cookies = collectCookies(res, session.cookies);
  if (res.status === 401) {
    const refreshed = await refreshDivarSession(session);
    if (!refreshed) throw new Error("AUTH_EXPIRED");
    const retry = await fetch("https://api.divar.ir/chat/api/init", {
      method: "POST",
      headers: authHeaders(session, { "X-Standard-Divar-Error": "true" }),
      body: JSON.stringify({
        ...(session.divarToken ? { token: session.divarToken } : {}),
        version: "1.0.0",
      }),
    });
    session.cookies = collectCookies(retry, session.cookies);
    if (retry.status === 401) throw new Error("AUTH_EXPIRED");
    if (retry.ok) session.chatInitialized = true;
    return;
  }
  const text = await res.text();
  try {
    const parsed = JSON.parse(text) as { userId?: string; user_id?: string };
    session.chatUserId = parsed.userId || parsed.user_id;
  } catch {
    // ignore
  }
  if (res.ok) {
    session.chatInitialized = true;
  }
}

function findPhonesInObject(obj: unknown, collected: Set<string>): void {
  if (!obj) return;
  if (typeof obj === "string") {
    const cleaned = normalizeDigits(obj).replace(/[\s\-_().]/g, "");
    const mobileMatches = cleaned.match(
      /09(?:0[1-5]|1\d|2[0-3]|3\d|9[0-9])\d{7}/g
    );
    if (mobileMatches) {
      for (const m of mobileMatches) collected.add(m);
    }
    const plus98 = cleaned.match(
      /(?:\+98|0098)(9(?:0[1-5]|1\d|2[0-3]|3\d|9[0-9])\d{7})/g
    );
    if (plus98) {
      for (const m of plus98) {
        collected.add(m.replace(/^\+98|^0098/, "0"));
      }
    }
    const telMatch = cleaned.match(/tel:(0\d{9,10})/i);
    if (telMatch) collected.add(telMatch[1]);
    return;
  }
  if (Array.isArray(obj)) {
    for (const item of obj) findPhonesInObject(item, collected);
    return;
  }
  if (typeof obj === "object") {
    for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
      if (k === "phone_number" && typeof v === "string") {
        const norm =
          normalizeIranPhone(v) || normalizeDigits(v).replace(/[^\d]/g, "");
        if (norm.length >= 8) collected.add(norm);
      } else {
        findPhonesInObject(v, collected);
      }
    }
  }
}

async function fetchContactUuidForAd(
  adCode: string,
  session?: DivarSession | null
): Promise<{ contactUuid: string; chatEnabled: boolean; description: string }> {
  const res = await fetch(
    `https://api.divar.ir/v8/posts-v2/web/${encodeURIComponent(adCode)}`,
    {
      headers: session ? authHeaders(session) : { ...BASE_DIVAR_HEADERS },
    }
  );
  if (!res.ok) {
    return { contactUuid: "", chatEnabled: true, description: "" };
  }
  const data = (await res.json()) as {
    contact?: {
      contact_uuid?: string;
      chat_enabled?: boolean;
      action_log?: { server_side_info?: { info?: { contact_uuid?: string } } };
    };
    sections?: Array<{
      widgets?: Array<{
        widget_type?: string;
        data?: { text?: string };
      }>;
    }>;
  };

  const contactUuid =
    data?.contact?.contact_uuid ||
    data?.contact?.action_log?.server_side_info?.info?.contact_uuid ||
    "";
  const chatEnabled = data?.contact?.chat_enabled !== false;

  let description = "";
  if (Array.isArray(data.sections)) {
    for (const sec of data.sections) {
      if (!Array.isArray(sec.widgets)) continue;
      for (const w of sec.widgets) {
        if (
          w.widget_type === "DESCRIPTION_ROW" &&
          typeof w.data?.text === "string"
        ) {
          description = w.data.text;
          break;
        }
      }
      if (description) break;
    }
  }

  return { contactUuid, chatEnabled, description };
}

export async function extractContactPhonesAuthenticated(
  listings: LiveDivarListing[],
  session: DivarSession
): Promise<{
  listings: LiveDivarListing[];
  foundCount: number;
  authExpired: boolean;
  captchaBlocked: boolean;
  statusNote?: string;
}> {
  const updated: LiveDivarListing[] = [...listings];
  let foundCount = 0;
  let authExpired = false;
  let captchaBlocked = false;

  for (let i = 0; i < updated.length; i++) {
    const item = updated[i];
    if (!item.adCode) continue;

    if (/^09\d{9}$/.test(item.phoneNumber)) {
      foundCount++;
      continue;
    }

    if (authExpired || captchaBlocked) {
      break;
    }

    try {
      const meta = await fetchContactUuidForAd(item.adCode, session);
      const description = meta.description || item.description;

      if (!meta.contactUuid) {
        const descPhones = new Set<string>();
        findPhonesInObject(description, descPhones);
        const firstDesc = Array.from(descPhones)[0];
        if (firstDesc) foundCount++;
        updated[i] = {
          ...item,
          description,
          chatEnabled: meta.chatEnabled,
          phoneNumber: firstDesc || "فروشنده نمایش شماره را بسته است",
        };
        continue;
      }

      const callContact = async () =>
        fetch(
          `https://api.divar.ir/v8/postcontact/web/contact_info_v2/${encodeURIComponent(item.adCode)}`,
          {
            method: "POST",
            headers: authHeaders(session),
            body: JSON.stringify({ contact_uuid: meta.contactUuid }),
          }
        );

      let contactRes = await callContact();
      session.cookies = collectCookies(contactRes, session.cookies);

      if (contactRes.status === 401) {
        const refreshed = await refreshDivarSession(session);
        if (refreshed) {
          contactRes = await callContact();
          session.cookies = collectCookies(contactRes, session.cookies);
        }
      }

      const payloadText = await contactRes.text();
      let payload: Record<string, unknown> = {};
      try {
        payload = payloadText
          ? (JSON.parse(payloadText) as Record<string, unknown>)
          : {};
      } catch {
        payload = {};
      }

      if (contactRes.status === 401 || payload.type === "LOGIN_REQUIRED") {
        authExpired = true;
        deleteDivarSession(session.sessionId);
        break;
      }

      if (payload.hip_action) {
        captchaBlocked = true;
        break;
      }

      const phones = new Set<string>();
      findPhonesInObject(payload.widget_list, phones);
      if (phones.size === 0) {
        findPhonesInObject(payload, phones);
      }
      if (phones.size === 0) {
        findPhonesInObject(description, phones);
      }

      const extracted = Array.from(phones)[0];
      if (extracted) {
        foundCount++;
        updated[i] = {
          ...item,
          description,
          chatEnabled: meta.chatEnabled,
          phoneNumber: extracted,
        };
      } else {
        const contactHidden =
          JSON.stringify(payload).includes("چت") || !contactRes.ok;
        updated[i] = {
          ...item,
          description,
          chatEnabled: meta.chatEnabled,
          phoneNumber: contactHidden
            ? "فقط چت دیوار (شماره مخفی)"
            : "در اطلاعات تماس ثبت نشده",
        };
      }

      if (i < updated.length - 1) {
        await sleep(380);
      }
    } catch {
      // Keep item on transient failure
    }
  }

  let statusNote: string | undefined;
  if (authExpired) {
    statusNote =
      "نشست دیوار منقضی شده است؛ لطفاً دوباره با کد پیامکی وارد شوید.";
  } else if (captchaBlocked) {
    statusNote =
      "دیوار به دلیل تعداد درخواست بالا، تایید امنیتی (کپچا) فعال کرد. شماره‌هایی که تا الان دریافت شدند نمایش داده می‌شوند؛ برای بقیه می‌توانید در چت دیوار پیام بدهید.";
  }

  return {
    listings: updated,
    foundCount,
    authExpired,
    captchaBlocked,
    statusNote,
  };
}

export interface ChatSendTarget {
  adCode: string;
  title?: string;
  adUrl?: string;
}

export interface ChatSendResultItem {
  adCode: string;
  title: string;
  status: "sent" | "failed" | "auth_expired";
  conversationId?: string;
  error?: string;
}

export async function sendDivarChatBatch(
  targets: ChatSendTarget[],
  messageText: string,
  session: DivarSession
): Promise<{
  results: ChatSendResultItem[];
  sentCount: number;
  authExpired: boolean;
}> {
  const cleanMessage = messageText.trim();
  if (!cleanMessage) {
    throw new Error("متن پیام نمی‌تواند خالی باشد.");
  }

  try {
    await ensureDivarChatInit(session);
  } catch (err) {
    if (err instanceof Error && err.message === "AUTH_EXPIRED") {
      deleteDivarSession(session.sessionId);
      return {
        results: targets.map((t) => ({
          adCode: t.adCode,
          title: t.title || t.adCode,
          status: "auth_expired",
          error: "نشست دیوار منقضی شده است.",
        })),
        sentCount: 0,
        authExpired: true,
      };
    }
  }

  const results: ChatSendResultItem[] = [];
  let sentCount = 0;
  let authExpired = false;

  for (let i = 0; i < targets.length; i++) {
    const target = targets[i];
    const title = target.title || target.adCode;

    if (authExpired) {
      results.push({
        adCode: target.adCode,
        title,
        status: "auth_expired",
        error: "نیاز به ورود مجدد به دیوار",
      });
      continue;
    }

    try {
      const callInitConv = async () =>
        fetch("https://api.divar.ir/chat/api/get-or-init-conversation", {
          method: "POST",
          headers: authHeaders(session, { "X-Standard-Divar-Error": "true" }),
          body: JSON.stringify({ conversation_id: target.adCode }),
        });

      let initRes = await callInitConv();
      session.cookies = collectCookies(initRes, session.cookies);
      if (initRes.status === 401) {
        const refreshed = await refreshDivarSession(session);
        if (refreshed) {
          initRes = await callInitConv();
          session.cookies = collectCookies(initRes, session.cookies);
        }
      }

      const initText = await initRes.text();
      let initData: Record<string, unknown> = {};
      try {
        initData = initText
          ? (JSON.parse(initText) as Record<string, unknown>)
          : {};
      } catch {
        initData = {};
      }

      if (
        initRes.status === 401 ||
        initData.code === 16 ||
        initData.code === 9 ||
        initData.message === "login required"
      ) {
        authExpired = true;
        deleteDivarSession(session.sessionId);
        results.push({
          adCode: target.adCode,
          title,
          status: "auth_expired",
          error: "نشست دیوار منقضی شد؛ لطفاً دوباره وارد شوید.",
        });
        continue;
      }

      if (!initRes.ok) {
        const errMsg =
          typeof initData.message === "string" && initData.message.trim()
            ? initData.message
            : `امکان شروع چت برای این آگهی نبود (${initRes.status})`;
        results.push({
          adCode: target.adCode,
          title,
          status: "failed",
          error: errMsg,
        });
        continue;
      }

      const conversation = initData.conversation as
        | { id?: string; status?: { is_blocked?: boolean } }
        | undefined;
      const resolvedConversationId = conversation?.id || target.adCode;

      const personalizedMessage = cleanMessage.replace(
        /\{عنوان\}/g,
        target.title || ""
      );

      const sendRes = await fetch(
        "https://api.divar.ir/chat/api/send-message",
        {
          method: "POST",
          headers: authHeaders(session, { "X-Standard-Divar-Error": "true" }),
          body: JSON.stringify({
            conversation_id: resolvedConversationId,
            client_reference: crypto.randomUUID(),
            is_suggested: false,
            text: { text: personalizedMessage },
          }),
        }
      );

      session.cookies = collectCookies(sendRes, session.cookies);
      const sendText = await sendRes.text();
      let sendData: Record<string, unknown> = {};
      try {
        sendData = sendText
          ? (JSON.parse(sendText) as Record<string, unknown>)
          : {};
      } catch {
        sendData = {};
      }

      if (sendRes.status === 401 || sendData.code === 16) {
        authExpired = true;
        deleteDivarSession(session.sessionId);
        results.push({
          adCode: target.adCode,
          title,
          status: "auth_expired",
          error: "نشست دیوار منقضی شد.",
        });
        continue;
      }

      if (!sendRes.ok || sendData.status === "error") {
        const errMsg =
          typeof sendData.message === "string" && sendData.message.trim()
            ? sendData.message
            : `خطا در ارسال پیام (${sendRes.status})`;
        results.push({
          adCode: target.adCode,
          title,
          status: "failed",
          conversationId: resolvedConversationId,
          error: errMsg,
        });
        continue;
      }

      sentCount++;
      results.push({
        adCode: target.adCode,
        title,
        status: "sent",
        conversationId: resolvedConversationId,
      });

      if (i < targets.length - 1) {
        await sleep(450);
      }
    } catch (err) {
      results.push({
        adCode: target.adCode,
        title,
        status: "failed",
        error:
          err instanceof Error ? err.message : "خطا در ارتباط با چت دیوار",
      });
    }
  }

  return { results, sentCount, authExpired };
}
