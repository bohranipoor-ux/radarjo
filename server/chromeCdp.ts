import net from "node:net";
import crypto from "node:crypto";

const CHROME_DEBUG_URL = "http://127.0.0.1:9222";

export const CITY_SLUGS: Record<string, string> = {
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

function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}

interface PendingRpc {
  resolve: (value: unknown) => void;
  reject: (reason?: unknown) => void;
}

export class SimpleCdpClient {
  private wsUrl: URL;
  private socket: net.Socket | null = null;
  private msgId = 0;
  private pending = new Map<number, PendingRpc>();
  private buffer: Buffer<ArrayBufferLike> = Buffer.alloc(0);
  private fragChunks: Buffer<ArrayBufferLike>[] = [];
  private fragOpcode = 0;

  constructor(wsUrl: string) {
    this.wsUrl = new URL(wsUrl);
  }

  connect(): Promise<void> {
    return new Promise((resolve, reject) => {
      const key = crypto.randomBytes(16).toString("base64");
      const port = Number(this.wsUrl.port) || 9222;
      const host = this.wsUrl.hostname;
      const path = this.wsUrl.pathname + this.wsUrl.search;

      this.socket = net.createConnection({ host, port }, () => {
        const req = [
          `GET ${path} HTTP/1.1`,
          `Host: ${host}:${port}`,
          "Upgrade: websocket",
          "Connection: Upgrade",
          `Sec-WebSocket-Key: ${key}`,
          "Sec-WebSocket-Version: 13",
          "",
          "",
        ].join("\r\n");
        this.socket?.write(req);
      });

      let upgraded = false;
      this.socket.on("data", (chunk: Buffer) => {
        this.buffer = Buffer.concat([this.buffer, chunk]);
        if (!upgraded) {
          const headerEnd = this.buffer.indexOf("\r\n\r\n");
          if (headerEnd === -1) return;
          const headers = this.buffer.subarray(0, headerEnd).toString("utf8");
          if (!headers.includes("101")) {
            reject(new Error("CDP WebSocket handshake failed"));
            return;
          }
          upgraded = true;
          this.buffer = this.buffer.subarray(headerEnd + 4);
          resolve();
        }
        this.parseFrames();
      });

      this.socket.on("error", reject);
    });
  }

  private parseFrames() {
    while (this.buffer.length >= 2) {
      const b0 = this.buffer[0];
      const b1 = this.buffer[1];
      const fin = (b0 & 0x80) !== 0;
      const opcode = b0 & 0x0f;
      const masked = (b1 & 0x80) !== 0;
      let payloadLen = b1 & 0x7f;
      let offset = 2;

      if (payloadLen === 126) {
        if (this.buffer.length < 4) return;
        payloadLen = this.buffer.readUInt16BE(2);
        offset = 4;
      } else if (payloadLen === 127) {
        if (this.buffer.length < 10) return;
        payloadLen = Number(this.buffer.readBigUInt64BE(2));
        offset = 10;
      }

      const maskLen = masked ? 4 : 0;
      if (this.buffer.length < offset + maskLen + payloadLen) return;

      let payload = this.buffer.subarray(offset + maskLen, offset + maskLen + payloadLen);
      if (masked) {
        const mask = this.buffer.subarray(offset, offset + 4);
        const unmasked = Buffer.alloc(payloadLen);
        for (let i = 0; i < payloadLen; i++) {
          unmasked[i] = payload[i] ^ mask[i % 4];
        }
        payload = unmasked;
      }

      this.buffer = this.buffer.subarray(offset + maskLen + payloadLen);

      if (opcode === 0x8) {
        this.socket?.end();
        return;
      }
      if (opcode === 0x9) {
        this.sendFrame(payload, 0x8a);
        continue;
      }

      if (opcode === 0x1 || opcode === 0x2) {
        this.fragOpcode = opcode;
        this.fragChunks = [payload];
      } else if (opcode === 0x0) {
        this.fragChunks.push(payload);
      }

      if (fin && (this.fragOpcode === 0x1 || opcode === 0x0 || opcode === 0x1)) {
        const fullText = Buffer.concat(this.fragChunks).toString("utf8");
        this.fragChunks = [];
        try {
          const msg = JSON.parse(fullText) as {
            id?: number;
            error?: { message?: string };
            result?: unknown;
          };
          if (msg.id && this.pending.has(msg.id)) {
            const entry = this.pending.get(msg.id)!;
            this.pending.delete(msg.id);
            if (msg.error) entry.reject(new Error(msg.error.message || "CDP error"));
            else entry.resolve(msg.result);
          }
        } catch {
          // Ignore non-JSON frames
        }
      }
    }
  }

  private sendFrame(dataBuf: Buffer, firstByte = 0x81) {
    const mask = crypto.randomBytes(4);
    const len = dataBuf.length;
    let header: Buffer;
    if (len < 126) {
      header = Buffer.alloc(6);
      header[0] = firstByte;
      header[1] = 0x80 | len;
      mask.copy(header, 2);
    } else if (len < 65536) {
      header = Buffer.alloc(8);
      header[0] = firstByte;
      header[1] = 0x80 | 126;
      header.writeUInt16BE(len, 2);
      mask.copy(header, 4);
    } else {
      header = Buffer.alloc(14);
      header[0] = firstByte;
      header[1] = 0x80 | 127;
      header.writeBigUInt64BE(BigInt(len), 2);
      mask.copy(header, 10);
    }

    const masked = Buffer.alloc(len);
    for (let i = 0; i < len; i++) {
      masked[i] = dataBuf[i] ^ mask[i % 4];
    }
    this.socket?.write(Buffer.concat([header, masked]));
  }

  send(method: string, params: Record<string, unknown> = {}): Promise<unknown> {
    return new Promise((resolve, reject) => {
      const id = ++this.msgId;
      this.pending.set(id, { resolve, reject });
      const payload = Buffer.from(JSON.stringify({ id, method, params }), "utf8");
      this.sendFrame(payload, 0x81);
      setTimeout(() => {
        if (this.pending.has(id)) {
          this.pending.delete(id);
          reject(new Error(`CDP timeout: ${method}`));
        }
      }, 25000);
    });
  }

  async evalJs<T = unknown>(expression: string): Promise<T> {
    const res = (await this.send("Runtime.evaluate", {
      expression,
      returnByValue: true,
      awaitPromise: true,
    })) as { exceptionDetails?: { text?: string }; result?: { value?: T } };
    if (res?.exceptionDetails) {
      throw new Error(res.exceptionDetails.text || "JS evaluation failed");
    }
    return res?.result?.value as T;
  }

  close() {
    try {
      this.socket?.end();
    } catch {
      // ignore
    }
  }
}

export async function getLocalChromeStatus() {
  const controller = new AbortController();
  const t = setTimeout(() => controller.abort(), 1200);
  try {
    const res = await fetch(`${CHROME_DEBUG_URL}/json/version`, {
      signal: controller.signal,
    });
    if (!res.ok) return { chromeConnected: false };
    const data = (await res.json()) as { Browser?: string };
    return { chromeConnected: true, browser: data.Browser || "Chrome" };
  } catch {
    return { chromeConnected: false };
  } finally {
    clearTimeout(t);
  }
}

async function openOrReuseDivarTab(targetUrl: string) {
  const listRes = await fetch(`${CHROME_DEBUG_URL}/json/list`);
  const tabs = (await listRes.json()) as Array<{
    type: string;
    url: string;
    webSocketDebuggerUrl?: string;
  }>;
  let page = tabs.find((t) => t.type === "page" && t.url.includes("divar.ir"));
  if (!page) {
    try {
      const newRes = await fetch(
        `${CHROME_DEBUG_URL}/json/new?${encodeURIComponent(targetUrl)}`,
        { method: "PUT" }
      );
      if (newRes.ok) {
        page = (await newRes.json()) as typeof page;
      }
    } catch {
      // fallback to existing tab
    }
  }
  if (!page) {
    page = tabs.find((t) => t.type === "page");
  }
  if (!page?.webSocketDebuggerUrl) {
    throw new Error("هیچ تب باز در کروم پیدا نشد.");
  }

  const client = new SimpleCdpClient(page.webSocketDebuggerUrl);
  await client.connect();
  await client.send("Page.enable");
  await client.send("Runtime.enable");
  await client.send("Page.bringToFront");
  await client.send("Page.navigate", { url: targetUrl });
  return client;
}

function parsePriceToNumber(text: string) {
  if (!text) return 0;
  const persianMap: Record<string, string> = {
    "۰": "0", "۱": "1", "۲": "2", "۳": "3", "۴": "4",
    "۵": "5", "۶": "6", "۷": "7", "۸": "8", "۹": "9",
  };
  const ascii = text
    .replace(/[۰-۹]/g, (d) => persianMap[d] || d)
    .replace(/[^\d]/g, "");
  return Number(ascii) || 0;
}

async function extractPhoneFromAdPage(client: SimpleCdpClient, adUrl: string) {
  await client.send("Page.navigate", { url: adUrl });
  await sleep(1700);
  return await client.evalJs<{ desc?: string; subtitle?: string; phone?: string }>(
    `(async () => {
      const desc = document.querySelector('.kt-description-row__text, [class*="description"] p')?.innerText?.trim() || '';
      const subtitle = document.querySelector('.kt-page-title__subtitle')?.innerText?.trim() || '';
      const contactBtn = Array.from(document.querySelectorAll('button')).find(b => b.innerText && b.innerText.includes('اطلاعات تماس'));
      if (contactBtn) {
        contactBtn.click();
        await new Promise(r => setTimeout(r, 1300));
      }
      const bodyText = document.body.innerText || '';
      const persianMap = { '۰':'0','۱':'1','۲':'2','۳':'3','۴':'4','۵':'5','۶':'6','۷':'7','۸':'8','۹':'9','٠':'0','١':'1','٢':'2','٣':'3','٤':'4','٥':'5','٦':'6','٧':'7','٨':'8','٩':'9' };
      const normText = bodyText.replace(/[۰-۹٠-٩]/g, d => persianMap[d] || d);
      const phoneMatch = normText.match(/09\\d{9}/);
      const telAnchor = document.querySelector('a[href^="tel:"]');
      const telPhone = telAnchor ? telAnchor.getAttribute('href').replace('tel:', '').trim() : '';
      return {
        desc,
        subtitle,
        phone: telPhone || (phoneMatch ? phoneMatch[0] : '')
      };
    })()`
  );
}

export async function searchDivarViaCdp(
  query: string,
  city = "همه شهرها",
  extractPhones = false
) {
  const cleanQuery = query.trim();
  const citySlug = CITY_SLUGS[city] || "iran";
  const searchUrl = `https://divar.ir/s/${citySlug}?q=${encodeURIComponent(cleanQuery)}`;
  const client = await openOrReuseDivarTab(searchUrl);

  try {
    let cards: Array<{
      adUrl: string;
      title: string;
      descriptions: string[];
      bottom: string;
    }> = [];

    for (let i = 0; i < 24; i++) {
      await sleep(500);
      cards = await client.evalJs(`(() => {
        const anchors = Array.from(document.querySelectorAll('a[href*="/v/"]'));
        const seen = new Set();
        const items = [];
        for (const a of anchors) {
          const href = a.href;
          if (!href || seen.has(href)) continue;
          seen.add(href);
          const titleEl = a.querySelector('h2, .kt-post-card__title');
          const descEls = Array.from(a.querySelectorAll('.kt-post-card__description, [class*="post-card__description"]'));
          const bottomEl = a.querySelector('.kt-post-card__bottom-description, [class*="bottom-description"]');
          const title = (titleEl?.innerText || a.innerText || '').split('\\n')[0].trim();
          if (!title) continue;
          items.push({
            adUrl: href,
            title,
            descriptions: descEls.map(d => d.innerText.trim()).filter(Boolean),
            bottom: bottomEl?.innerText?.trim() || ''
          });
          if (items.length >= 6) break;
        }
        return items;
      })()`);
      if (Array.isArray(cards) && cards.length > 0) break;
    }

    if (!cards || cards.length === 0) {
      throw new Error(`آگهی‌ای برای «${cleanQuery}» در صفحه دیوار دیده نشد.`);
    }

    const listings = [];
    for (let i = 0; i < cards.length; i++) {
      const card = cards[i];
      const tokenMatch = card.adUrl.match(/\/([A-Za-z0-9_-]{6,16})(?:\?|$)/);
      const adCode = tokenMatch ? tokenMatch[1] : `ad-${i + 1}`;
      const priceLine =
        card.descriptions.find((d) => d.includes("تومان")) ||
        card.descriptions[0] ||
        "";
      const priceToman = parsePriceToNumber(priceLine);

      let phoneNumber = extractPhones
        ? "شماره مخفی یا نیاز به ورود"
        : "برای دریافت شماره دستور دهید";
      let description = card.descriptions.join(" · ") || "آگهی زنده دیوار";
      let neighborhood = card.bottom || city;

      if (extractPhones && i < 6) {
        try {
          const postInfo = await extractPhoneFromAdPage(client, card.adUrl);
          if (postInfo?.desc) description = postInfo.desc;
          if (postInfo?.subtitle) neighborhood = postInfo.subtitle;
          if (postInfo?.phone) phoneNumber = postInfo.phone;
        } catch {
          // keep summary
        }
      }

      listings.push({
        id: `real-${i + 1}-${adCode}`,
        adCode,
        adUrl: card.adUrl,
        title: card.title,
        priceToman,
        unitLabel: priceToman > 0 ? "قیمت آگهی" : "توافقی",
        city: city === "همه شهرها" ? "دیوار ایران" : city,
        neighborhood,
        postedAt: card.bottom || "آگهی فعال",
        sellerName: "آگهی‌دهنده دیوار",
        phoneNumber,
        category: cleanQuery,
        description,
        chatEnabled: true,
        verifiedSeller: true,
        isLiveUrl: true,
      });
    }

    return {
      summary: extractPhones
        ? `${listings.length} آگهی واقعی برای «${cleanQuery}» از دیوار استخراج و شماره‌ها دریافت شدند.`
        : `${listings.length} آگهی واقعی برای «${cleanQuery}» در دیوار پیدا شد.`,
      searchQuery: cleanQuery,
      targetCity: city,
      requestedActions: extractPhones
        ? ["جستجوی زنده دیوار", "استخراج شماره تماس"]
        : ["جستجوی زنده دیوار"],
      suggestedChatTemplate: `سلام وقت بخیر، آگهی «${cleanQuery}» شما رو در دیوار دیدم. موجود هست؟`,
      listings,
      source: "chrome-cdp",
      wantsPhones: extractPhones,
    };
  } finally {
    client.close();
  }
}

export async function extractPhonesViaCdp(
  listings: Array<{ id: string; adUrl: string; phoneNumber: string; description: string; neighborhood: string }>
) {
  if (!Array.isArray(listings) || listings.length === 0) {
    throw new Error("لیست آگهی‌ها خالی است.");
  }
  const client = await openOrReuseDivarTab(listings[0].adUrl);
  try {
    const updated = [];
    for (const item of listings) {
      let phoneNumber = item.phoneNumber;
      let description = item.description;
      let neighborhood = item.neighborhood;
      try {
        const postInfo = await extractPhoneFromAdPage(client, item.adUrl);
        if (postInfo?.desc) description = postInfo.desc;
        if (postInfo?.subtitle) neighborhood = postInfo.subtitle;
        if (postInfo?.phone) phoneNumber = postInfo.phone;
        else phoneNumber = "شماره مخفی یا نیاز به ورود در دیوار";
      } catch {
        // continue
      }
      updated.push({ ...item, phoneNumber, description, neighborhood });
    }
    return { listings: updated };
  } finally {
    client.close();
  }
}

export async function sendDivarChatViaCdp(adUrl: string, messageText: string) {
  if (!adUrl || !adUrl.startsWith("https://divar.ir/v/")) {
    throw new Error("لینک معتبر آگهی دیوار لازم است.");
  }
  const client = await openOrReuseDivarTab(adUrl);
  try {
    await sleep(1800);
    const chatResult = await client.evalJs<{ ok?: boolean; error?: string; reply?: string }>(
      `(async () => {
        const chatBtn = Array.from(document.querySelectorAll('button, a')).find(el =>
          el.innerText && (el.innerText.trim() === 'چت' || el.innerText.includes('چت با'))
        );
        if (!chatBtn) {
          return { ok: false, error: 'دکمه چت روی این آگهی پیدا نشد یا غیرفعال است.' };
        }
        chatBtn.click();
        await new Promise(r => setTimeout(r, 1800));

        const bodyText = document.body.innerText || '';
        if (bodyText.includes('ورود به حساب') || bodyText.includes('شمارهٔ موبایل خود را وارد کنید')) {
          return { ok: false, error: 'لطفاً ابتدا در پروفایل کروم خود وارد حساب دیوار شوید.' };
        }

        const input = document.querySelector('textarea, input[placeholder*="پیام"], [contenteditable="true"]');
        if (!input) {
          return { ok: false, error: 'کادر تایپ پیام در چت دیوار باز نشد.' };
        }

        input.focus();
        const msg = ${JSON.stringify(messageText)};
        if (input.tagName === 'TEXTAREA' || input.tagName === 'INPUT') {
          const proto = input.tagName === 'TEXTAREA' ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype;
          const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
          if (setter) setter.call(input, msg);
          input.dispatchEvent(new Event('input', { bubbles: true }));
        } else {
          document.execCommand('insertText', false, msg);
        }

        await new Promise(r => setTimeout(r, 500));
        const sendBtn = Array.from(document.querySelectorAll('button')).find(b =>
          b.getAttribute('aria-label')?.includes('ارسال') || b.innerText.includes('ارسال')
        );
        if (sendBtn) {
          sendBtn.click();
        } else {
          input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true }));
        }

        return { ok: true, reply: 'پیام با موفقیت در چت واقعی دیوار ارسال شد.' };
      })()`
    );

    if (!chatResult?.ok) {
      throw new Error(chatResult?.error || "ارسال پیام در چت دیوار ناموفق بود.");
    }
    return { reply: chatResult.reply, realSent: true };
  } finally {
    client.close();
  }
}
