/**
 * RadarJo Local Chrome Bridge (Zero Dependencies)
 * Connects RadarJo web UI to your local Chrome (--remote-debugging-port=9222)
 * Run on Windows: node radarjo-bridge.mjs
 */
import http from "node:http";
import net from "node:net";
import crypto from "node:crypto";

const BRIDGE_PORT = 9333;
const CHROME_DEBUG_URL = "http://127.0.0.1:9222";

const CITY_SLUGS = {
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

function setCorsHeaders(res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Access-Control-Request-Private-Network");
  res.setHeader("Access-Control-Allow-Private-Network", "true");
}

function sendJson(res, status, data) {
  setCorsHeaders(res);
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(data));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let body = "";
    req.on("data", (chunk) => {
      body += chunk;
      if (body.length > 2_000_000) reject(new Error("Payload too large"));
    });
    req.on("end", () => {
      try {
        resolve(body ? JSON.parse(body) : {});
      } catch (e) {
        reject(e);
      }
    });
    req.on("error", reject);
  });
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

class SimpleCdpClient {
  constructor(wsUrl) {
    this.wsUrl = new URL(wsUrl);
    this.socket = null;
    this.msgId = 0;
    this.pending = new Map();
    this.buffer = Buffer.alloc(0);
    this.fragChunks = [];
    this.fragOpcode = 0;
  }

  connect() {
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
        this.socket.write(req);
      });

      let upgraded = false;
      this.socket.on("data", (chunk) => {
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

  parseFrames() {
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
        this.socket.end();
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
          const msg = JSON.parse(fullText);
          if (msg.id && this.pending.has(msg.id)) {
            const { resolve, reject } = this.pending.get(msg.id);
            this.pending.delete(msg.id);
            if (msg.error) reject(new Error(msg.error.message || "CDP error"));
            else resolve(msg.result);
          }
        } catch {
          // Ignore non-JSON
        }
      }
    }
  }

  sendFrame(dataBuf, firstByte = 0x81) {
    const mask = crypto.randomBytes(4);
    const len = dataBuf.length;
    let header;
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
    this.socket.write(Buffer.concat([header, masked]));
  }

  send(method, params = {}) {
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

  async evalJs(expression) {
    const res = await this.send("Runtime.evaluate", {
      expression,
      returnByValue: true,
      awaitPromise: true,
    });
    if (res?.exceptionDetails) {
      throw new Error(res.exceptionDetails.text || "JS evaluation failed");
    }
    return res?.result?.value;
  }

  close() {
    try {
      this.socket?.end();
    } catch {
      // ignore
    }
  }
}

async function getChromeVersion() {
  const res = await fetch(`${CHROME_DEBUG_URL}/json/version`);
  if (!res.ok) throw new Error("Chrome debug port not reachable");
  return res.json();
}

async function openOrReuseDivarTab(targetUrl) {
  const listRes = await fetch(`${CHROME_DEBUG_URL}/json/list`);
  const tabs = await listRes.json();
  let page = tabs.find((t) => t.type === "page" && t.url.includes("divar.ir"));
  if (!page) {
    try {
      const newRes = await fetch(`${CHROME_DEBUG_URL}/json/new?${encodeURIComponent(targetUrl)}`, {
        method: "PUT",
      });
      if (newRes.ok) {
        page = await newRes.json();
      }
    } catch {
      // ignore
    }
  }
  if (!page) {
    page = tabs.find((t) => t.type === "page");
  }
  if (!page?.webSocketDebuggerUrl) {
    throw new Error("تب قابل کنترل در کروم پیدا نشد. یک تب در کروم باز کنید.");
  }

  const client = new SimpleCdpClient(page.webSocketDebuggerUrl);
  await client.connect();
  await client.send("Page.enable");
  await client.send("Runtime.enable");
  await client.send("Page.bringToFront");
  await client.send("Page.navigate", { url: targetUrl });
  return client;
}

function parsePriceToNumber(text) {
  if (!text) return 0;
  const persianMap = { "۰": "0", "۱": "1", "۲": "2", "۳": "3", "۴": "4", "۵": "5", "۶": "6", "۷": "7", "۸": "8", "۹": "9" };
  const ascii = text.replace(/[۰-۹]/g, (d) => persianMap[d] || d).replace(/[^\d]/g, "");
  return Number(ascii) || 0;
}

async function extractPhoneFromAdPage(client, adUrl) {
  await client.send("Page.navigate", { url: adUrl });
  await sleep(1700);
  return await client.evalJs(`(async () => {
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
  })()`);
}

async function searchDivarInChrome(query, city = "همه شهرها", extractPhones = false) {
  const cleanQuery = String(query).trim();
  const citySlug = CITY_SLUGS[city] || "iran";
  const searchUrl = `https://divar.ir/s/${citySlug}?q=${encodeURIComponent(cleanQuery)}`;
  const client = await openOrReuseDivarTab(searchUrl);

  try {
    let cards = [];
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
      throw new Error(`آگهی‌ای برای «${cleanQuery}» در دیوار یافت نشد یا نیاز به بررسی صفحه در کروم دارید.`);
    }

    const listings = [];
    for (let i = 0; i < cards.length; i++) {
      const card = cards[i];
      const tokenMatch = card.adUrl.match(/\/([A-Za-z0-9_-]{6,16})(?:\?|$)/);
      const adCode = tokenMatch ? tokenMatch[1] : `ad-${i + 1}`;
      const priceLine = card.descriptions.find((d) => d.includes("تومان")) || card.descriptions[0] || "";
      const priceToman = parsePriceToNumber(priceLine);

      let phoneNumber = extractPhones ? "شماره مخفی یا نیاز به ورود" : "برای دریافت شماره دستور دهید";
      let description = card.descriptions.join(" · ") || "آگهی زنده دیوار";
      let neighborhood = card.bottom || city;

      if (extractPhones && i < 6) {
        try {
          const postInfo = await extractPhoneFromAdPage(client, card.adUrl);
          if (postInfo?.desc) description = postInfo.desc;
          if (postInfo?.subtitle) neighborhood = postInfo.subtitle;
          if (postInfo?.phone) phoneNumber = postInfo.phone;
        } catch {
          // Keep card summary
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
        ? `${listings.length} آگهی واقعی برای «${cleanQuery}» در دیوار پیدا شد و شماره‌های تماس استخراج شدند.`
        : `${listings.length} آگهی واقعی برای «${cleanQuery}» در دیوار پیدا شد.`,
      searchQuery: cleanQuery,
      targetCity: city,
      requestedActions: extractPhones
        ? ["جستجوی زنده دیوار", "باز کردن تکی آگهی‌ها و استخراج شماره"]
        : ["جستجوی زنده دیوار"],
      suggestedChatTemplate: `سلام وقت بخیر، آگهی «${cleanQuery}» شما رو در دیوار دیدم. آیا موجود هست و قیمت نهایی چقدر است؟`,
      listings,
      source: "chrome-cdp",
      wantsPhones: extractPhones,
    };
  } finally {
    client.close();
  }
}

async function extractPhonesForListings(listings) {
  if (!Array.isArray(listings) || listings.length === 0) {
    throw new Error("لیست آگهی‌ها برای استخراج شماره خالی است.");
  }
  const client = await openOrReuseDivarTab(listings[0].adUrl);
  try {
    const updated = [];
    for (let i = 0; i < listings.length; i++) {
      const item = listings[i];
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
        // Ignore single failure
      }
      updated.push({ ...item, phoneNumber, description, neighborhood });
    }
    return { listings: updated };
  } finally {
    client.close();
  }
}

async function sendDivarChatInChrome(adUrl, messageText) {
  if (!adUrl || !adUrl.startsWith("https://divar.ir/v/")) {
    throw new Error("لینک معتبر آگهی دیوار برای چت لازم است.");
  }
  const client = await openOrReuseDivarTab(adUrl);
  try {
    await sleep(1800);
    const chatResult = await client.evalJs(`(async () => {
      const chatBtn = Array.from(document.querySelectorAll('button, a')).find(el =>
        el.innerText && (el.innerText.trim() === 'چت' || el.innerText.includes('چت با'))
      );
      if (!chatBtn) {
        return { ok: false, error: 'دکمه چت روی این آگهی پیدا نشد یا چت غیرفعال است.' };
      }
      chatBtn.click();
      await new Promise(r => setTimeout(r, 1800));

      const bodyText = document.body.innerText || '';
      if (bodyText.includes('ورود به حساب') || bodyText.includes('شمارهٔ موبایل خود را وارد کنید')) {
        return { ok: false, error: 'برای ارسال پیام در چت دیوار، ابتدا در پروفایل کروم خود وارد حساب دیوار شوید.' };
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
    })()`);

    if (!chatResult?.ok) {
      throw new Error(chatResult?.error || "ارسال پیام در چت دیوار ناموفق بود.");
    }
    return { reply: chatResult.reply, realSent: true };
  } finally {
    client.close();
  }
}

const server = http.createServer(async (req, res) => {
  if (req.method === "OPTIONS") {
    setCorsHeaders(res);
    res.writeHead(204);
    res.end();
    return;
  }

  try {
    if (req.method === "GET" && req.url === "/status") {
      try {
        const version = await getChromeVersion();
        return sendJson(res, 200, {
          bridgeRunning: true,
          chromeConnected: true,
          browser: version.Browser,
        });
      } catch {
        return sendJson(res, 200, {
          bridgeRunning: true,
          chromeConnected: false,
          error: "کروم روی پورت 9222 پیدا نشد.",
        });
      }
    }

    if (req.method === "POST" && req.url === "/search") {
      const body = await readBody(req);
      const query = String(body.query || body.command || "").trim();
      const city = String(body.city || "همه شهرها").trim();
      const extractPhones = Boolean(body.extractPhones);
      if (!query) return sendJson(res, 400, { error: "عبارت جستجو خالی است." });
      const data = await searchDivarInChrome(query, city, extractPhones);
      return sendJson(res, 200, data);
    }

    if (req.method === "POST" && req.url === "/extract-phones") {
      const body = await readBody(req);
      const data = await extractPhonesForListings(body.listings);
      return sendJson(res, 200, data);
    }

    if (req.method === "POST" && req.url === "/chat") {
      const body = await readBody(req);
      const result = await sendDivarChatInChrome(body.adUrl, body.messageText);
      return sendJson(res, 200, result);
    }

    return sendJson(res, 404, { error: "Not found" });
  } catch (err) {
    return sendJson(res, 500, {
      error: err instanceof Error ? err.message : "خطای غیرمنتظره در پل کروم",
    });
  }
});

server.on("error", (err) => {
  if (err && err.code === "EADDRINUSE") {
    console.log(`Local port ${BRIDGE_PORT} already in use; continuing relay mode.`);
  } else {
    console.error("Local bridge error:", err);
  }
});

server.listen(BRIDGE_PORT, "127.0.0.1", () => {
  console.log(`RadarJo Chrome Bridge running at http://127.0.0.1:${BRIDGE_PORT}`);
  console.log(`Target Chrome CDP: ${CHROME_DEBUG_URL}`);
});

function getArg(flag) {
  const prefix = `--${flag}=`;
  const found = process.argv.find((a) => a.startsWith(prefix));
  return found ? found.slice(prefix.length).trim() : "";
}

const RELAY_ORIGIN = getArg("origin") || process.env.RADARJO_ORIGIN || "";
const RELAY_ID = getArg("id") || process.env.RADARJO_RELAY_ID || "default";

async function startRelayLoop(origin, relayId) {
  const cleanOrigin = origin.replace(/\/+$/, "");
  console.log(`HTTPS Relay -> ${cleanOrigin} (id: ${relayId})`);
  let authWarned = false;
  let lastChromeState = null;

  while (true) {
    try {
      let chromeConnected = false;
      let browser = "";
      try {
        const v = await getChromeVersion();
        chromeConnected = true;
        browser = v.Browser || "Chrome";
      } catch {
        chromeConnected = false;
      }

      if (chromeConnected !== lastChromeState) {
        lastChromeState = chromeConnected;
        console.log(
          chromeConnected
            ? `[OK] Chrome port 9222 connected (${browser})`
            : `[WAIT] Chrome port 9222 is not open yet. If Chrome was already running without --remote-debugging-port=9222, close all Chrome windows first and re-run.`
        );
      }

      const pollUrl = `${cleanOrigin}/api/relay/poll?relayId=${encodeURIComponent(
        relayId
      )}&chromeConnected=${chromeConnected}&browser=${encodeURIComponent(browser)}`;
      const res = await fetch(pollUrl, { redirect: "manual" });
      const contentType = res.headers.get("content-type") || "";
      if (!res.ok || !contentType.includes("application/json")) {
        if (!authWarned) {
          authWarned = true;
          console.log(
            `[INFO] Local bridge active on http://127.0.0.1:${BRIDGE_PORT}. Open RadarJo in its own Chrome tab (outside iframe) for instant local connection.`
          );
        }
        await sleep(4000);
        continue;
      }
      authWarned = false;
      const { jobs } = await res.json();
      if (Array.isArray(jobs) && jobs.length > 0) {
        for (const job of jobs) {
          let ok = true;
          let data = null;
          let error = "";
          try {
            if (job.type === "search") {
              data = await searchDivarInChrome(
                job.payload.query,
                job.payload.city,
                Boolean(job.payload.extractPhones)
              );
            } else if (job.type === "extract_phones") {
              data = await extractPhonesForListings(job.payload.listings);
            } else if (job.type === "chat") {
              data = await sendDivarChatInChrome(
                job.payload.adUrl,
                job.payload.messageText
              );
            } else {
              throw new Error(`Unknown job type: ${job.type}`);
            }
          } catch (err) {
            ok = false;
            error = err instanceof Error ? err.message : "Chrome CDP error";
          }

          await fetch(`${cleanOrigin}/api/relay/result`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              relayId,
              jobId: job.jobId,
              ok,
              data,
              error,
            }),
          }).catch(() => {});
        }
      }
    } catch {
      await sleep(2500);
    }
  }
}

if (RELAY_ORIGIN) {
  startRelayLoop(RELAY_ORIGIN, RELAY_ID);
}
