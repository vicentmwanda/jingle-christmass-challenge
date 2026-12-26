import { isUnsafe } from "./censor.js";
import { SAFETY_SETTINGS, THINKING_LEVEL, getBrief, validateToy } from "./prompt.js";

const COOKIE_NAME = "jingle_q";
const REFUSED_MSG = "Oops, I didn't get that, try again.";
const enc = new TextEncoder();
const toyCache = new Map();
const normWish = (w) => String(w || "").toLowerCase().trim().replace(/\s+/g, " ");

function json(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      ...extraHeaders,
    },
  });
}

function getLimit(env) {
  const n = Number.parseInt(env.FREE_WISH_LIMIT || "5", 10);
  return Number.isFinite(n) && n > 0 ? n : 5;
}

function getMaxParts(env) {
  const n = Number.parseInt(env.MAX_PARTS || "80", 10);
  return Number.isFinite(n) && n > 0 ? Math.min(200, n) : 80;
}

async function hmacHex(secret, message) {
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(message));
  return [...new Uint8Array(sig)]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function parseCookie(header, name) {
  if (!header) return null;
  for (const part of header.split(";")) {
    const [k, ...rest] = part.trim().split("=");
    if (k === name) return decodeURIComponent(rest.join("="));
  }
  return null;
}

function getQuotaVersion(env) {
  return String(env.QUOTA_VERSION || "1").trim() || "1";
}

async function readCookieCount(request, secret, version) {
  const raw = parseCookie(request.headers.get("Cookie"), COOKIE_NAME);
  if (!raw || !secret) return 0;
  const [valStr, sig] = raw.split(".");
  if (!valStr || !sig) return 0;
  const expected = await hmacHex(secret, `count:${version}:${valStr}`);
  if (sig.length !== expected.length) return 0;
  let diff = 0;
  for (let i = 0; i < sig.length; i++) {
    diff |= sig.charCodeAt(i) ^ expected.charCodeAt(i);
  }
  if (diff !== 0) return 0;
  const n = Number.parseInt(valStr, 10);
  return Number.isFinite(n) && n >= 0 ? n : 0;
}

async function makeQuotaCookie(count, secret, version, request) {
  const valStr = String(count);
  const sig = await hmacHex(secret, `count:${version}:${valStr}`);
  const secure = new URL(request.url).protocol === "https:" ? "; Secure" : "";
  return `${COOKIE_NAME}=${valStr}.${sig}; Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000${secure}`;
}

async function ipKey(request, secret, version) {
  const ip = request.headers.get("CF-Connecting-IP") || "local";
  const day = new Date().toISOString().slice(0, 10);
  const hash = await hmacHex(secret, `ip:${day}:${ip}`);
  return `q:${version}:${day}:${hash.slice(0, 24)}`;
}

async function getUsedCount(request, env, secret) {
  const version = getQuotaVersion(env);
  const cookieCount = await readCookieCount(request, secret, version);
  if (!env.WISH_KV) return cookieCount;
  const key = await ipKey(request, secret, version);
  const kvRaw = await env.WISH_KV.get(key);
  const kvCount = kvRaw ? Number.parseInt(kvRaw, 10) || 0 : 0;
  return Math.max(cookieCount, kvCount);
}

async function saveUsedCount(request, env, secret, count) {
  const version = getQuotaVersion(env);
  if (env.WISH_KV) {
    const key = await ipKey(request, secret, version);
    // Expire after 48 hours so free KV stays tidy
    await env.WISH_KV.put(key, String(count), { expirationTtl: 172800 });
  }
  return makeQuotaCookie(count, secret, version, request);
}

function isSameOrigin(request) {
  const origin = request.headers.get("Origin");
  if (!origin) return true;
  try {
    return new URL(origin).host === new URL(request.url).host;
  } catch {
    return false;
  }
}

async function handleWish(request, env) {
  if (request.method !== "POST") {
    return json({ error: "Method not allowed" }, 405);
  }
  if (!isSameOrigin(request)) {
    return json({ error: "Forbidden origin" }, 403);
  }
  if (!env.GEMINI_API_KEY) {
    return json({ error: "Server API key is not configured." }, 500);
  }

  const secret = env.QUOTA_SECRET || env.GEMINI_API_KEY;
  const limit = getLimit(env);
  const maxParts = getMaxParts(env);
  const used = await getUsedCount(request, env, secret);
  const remaining = Math.max(0, limit - used);

  let body;
  try {
    body = await request.json();
  } catch {
    return json({ error: "Invalid JSON body" }, 400);
  }

  const wish = typeof body?.wish === "string" ? body.wish.trim() : "";
  if (!wish || wish.length > 200) {
    return json({ refused: true, message: REFUSED_MSG, remaining, limit }, 200);
  }

  // Layer 1: Censor library check before consuming quota or calling Gemini
  if (isUnsafe(wish)) {
    return json({ refused: true, message: REFUSED_MSG, remaining, limit }, 200);
  }

  if (used >= limit) {
    return json(
      {
        limitReached: true,
        remaining: 0,
        limit,
        message: `You've used your ${limit} free wishes! Add your own Gemini key in the gear settings to continue.`,
      },
      429
    );
  }

  const retry = body?.retry === true;
  const promptMode = body?.promptMode === "detailed" ? "detailed" : "fast";
  const cacheKey = `toy:${promptMode}:${maxParts}:${normWish(wish)}`;
  if (!retry) {
    let cached = toyCache.get(cacheKey);
    if (!cached && env.WISH_KV) {
      const raw = await env.WISH_KV.get(cacheKey);
      if (raw) { try { cached = JSON.parse(raw); toyCache.set(cacheKey, cached); } catch {} }
    }
    if (cached) {
      console.log(`Cache hit for "${wish}"`);
      return json({ ...cached, cached: true, remaining, limit, maxParts }, 200);
    }
  }

  const model = retry ? "gemini-helium" : (env.GEMINI_MODEL || "gemini-helium");
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
  const allowedLevels = new Set(["minimal", "low", "medium", "high"]);
  const level = allowedLevels.has(body?.thinkingLevel) ? body.thinkingLevel : THINKING_LEVEL;
  const generationConfig = {
    responseMimeType: "application/json",
    ...(model === "gemini-helium" ? { thinkingConfig: { thinkingLevel: level } } : {}),
  };

  let apiRes;
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(new Error("Request timed out after 120s")), 120000);
  const t0 = Date.now();
  try {
    apiRes = await fetch(endpoint, {
      method: "POST",
      signal: ac.signal,
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": env.GEMINI_API_KEY,
      },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: `${getBrief(promptMode)}\nLIMIT: Return at most ${maxParts} parts in total.` }] },
        contents: [{ role: "user", parts: [{ text: wish }] }],
        safetySettings: SAFETY_SETTINGS,
        generationConfig,
      }),
    });
  } catch (err) {
    const secs = ((Date.now() - t0) / 1000).toFixed(2);
    const detail = `${err?.name || "Error"}: ${err?.message || String(err)}`.slice(0, 180);
    console.error(`Gemini request failed in ${secs}s (${model}):`, detail);
    return json(
      { error: `The elves couldn't reach Gemini (${detail}).`, remaining },
      504
    );
  } finally {
    clearTimeout(timer);
  }
  console.log(`Gemini request (${model}) took ${((Date.now() - t0) / 1000).toFixed(2)}s [status ${apiRes.status}]`);

  if (!apiRes.ok) {
    let detail = "";
    try {
      const errJson = await apiRes.json();
      detail = errJson?.error?.message ? `: ${String(errJson.error.message).slice(0, 140)}` : "";
    } catch {}
    if (apiRes.status === 429) {
      return json(
        { busy: true, error: `Gemini error (429)${detail}`, remaining },
        503
      );
    }
    return json(
      { error: `Gemini error (${apiRes.status})${detail}`, remaining },
      502
    );
  }

  let data;
  try {
    data = await apiRes.json();
  } catch {
    return json({ refused: true, message: REFUSED_MSG, remaining }, 200);
  }

  const candidate = data?.candidates?.[0];
  const blockReason = data?.promptFeedback?.blockReason;
  const finishReason = candidate?.finishReason;

  // Layer 2: Gemini safety block / refusal
  if (
    blockReason ||
    finishReason === "SAFETY" ||
    finishReason === "RECITATION" ||
    finishReason === "BLOCKLIST"
  ) {
    return json({ refused: true, message: REFUSED_MSG, remaining }, 200);
  }

  const text = candidate?.content?.parts?.map((p) => p.text || "").join("") || "";
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    return json({ refused: true, message: REFUSED_MSG, remaining }, 200);
  }

  // Layer 3: Validate schema & censor output text
  const toy = validateToy(parsed, maxParts);
  if (toy.refused || isUnsafe(toy.name) || isUnsafe(toy.reason)) {
    return json({ refused: true, message: REFUSED_MSG, remaining }, 200);
  }

  // Save good result for instant repeat wishes (memory + optional KV)
  toyCache.set(cacheKey, toy);
  if (toyCache.size > 150) toyCache.delete(toyCache.keys().next().value);
  if (env.WISH_KV) {
    await env.WISH_KV.put(cacheKey, JSON.stringify(toy), { expirationTtl: 604800 });
  }

  // Only valid toy generations consume a free try
  const nextUsed = used + 1;
  const cookie = await saveUsedCount(request, env, secret, nextUsed);
  return json(
    { ...toy, remaining: Math.max(0, limit - nextUsed), limit, maxParts },
    200,
    { "Set-Cookie": cookie }
  );
}

async function handleQuota(request, env) {
  const secret = env.QUOTA_SECRET || env.GEMINI_API_KEY || "dev-fallback";
  const limit = getLimit(env);
  const maxParts = getMaxParts(env);
  const used = await getUsedCount(request, env, secret);
  return json({ limit, used, remaining: Math.max(0, limit - used), maxParts });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/api/wish") {
      return handleWish(request, env);
    }
    if (url.pathname === "/api/quota") {
      return handleQuota(request, env);
    }
    if (url.pathname === "/debug" || url.pathname === "/debug/") {
      return env.ASSETS.fetch(new Request(new URL("/", request.url), request));
    }
    return env.ASSETS.fetch(request);
  },
};
