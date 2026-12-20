// بيكتب كل طلب من فورم صفحة /lms في شيت السيلز "Shift Up LMS - طلبات العرض التجريبي"، تاب "الطلبات".
// بيدخل الشيت بحساب خدمة من Google Cloud (lms-sheet@shiftup-lms-518312.iam.gserviceaccount.com)،
// ومفتاحه محفوظ في Supabase Secrets باسم GOOGLE_SA_JSON بس، ومش موجود في الصفحة ولا في الريبو.
// الحساب لازم يكون Editor على الشيت، ومضاف في حماية تاب "الطلبات".
//
// بيرد بنفس اللي سكربت الشيت القديم كان بيرد بيه، فالصفحة ما بتتغيرش غير في الرابط:
//   {result:'ok'} اتكتب، {result:'duplicate'} رقم الطلب موجود قبل كده، {result:'missing_fields'} مفيش اسم أو موبايل،
//   أي حاجة تانية = الصفحة تعيد المحاولة بعدين.
// verify_jwt = false: الصفحة بتبعت الفورم من غير أي توكن.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";

const SHEET_ID = "1CzMpHXCYqAPLbt3guCPBYy_nqevooTBgP8wSvez5P3Y";
const TAB = "الطلبات";
const API = `https://sheets.googleapis.com/v4/spreadsheets/${SHEET_ID}`;

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "content-type",
};
const out = (result: string, status = 200) =>
  new Response(JSON.stringify({ result }), { status, headers: { ...cors, "Content-Type": "application/json" } });

const clean = (v: unknown) => (v == null ? "" : String(v).replace(/[\r\n]+/g, " ").trim().slice(0, 300));

// ---- Google auth: JWT موقّع بمفتاح حساب الخدمة، وبيتبدل بتوكن صالح ساعة.
let token = { value: "", until: 0 };
const b64url = (b: Uint8Array | string) =>
  btoa(typeof b === "string" ? unescape(encodeURIComponent(b)) : String.fromCharCode(...b))
    .replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");

async function accessToken(): Promise<string> {
  if (token.value && Date.now() < token.until) return token.value;
  const sa = JSON.parse(Deno.env.get("GOOGLE_SA_JSON") ?? "{}");
  if (!sa.client_email || !sa.private_key) throw new Error("GOOGLE_SA_JSON missing or incomplete");
  const der = Uint8Array.from(
    atob(String(sa.private_key).replace(/-----[^-]+-----/g, "").replace(/\s+/g, "")),
    (c) => c.charCodeAt(0),
  );
  const key = await crypto.subtle.importKey("pkcs8", der, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
  const now = Math.floor(Date.now() / 1000);
  const body = b64url(JSON.stringify({ alg: "RS256", typ: "JWT" })) + "." + b64url(JSON.stringify({
    iss: sa.client_email,
    scope: "https://www.googleapis.com/auth/spreadsheets",
    aud: "https://oauth2.googleapis.com/token",
    iat: now,
    exp: now + 3600,
  }));
  const sig = new Uint8Array(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(body)));
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: body + "." + b64url(sig) }),
  });
  const j = await res.json();
  if (!res.ok || !j.access_token) throw new Error("token " + res.status + " " + (j.error_description || j.error || ""));
  token = { value: j.access_token, until: Date.now() + (Number(j.expires_in) || 3600) * 1000 - 120_000 };
  return token.value;
}

async function google(path: string, init: RequestInit = {}) {
  const res = await fetch(API + path, {
    ...init,
    headers: { Authorization: "Bearer " + await accessToken(), "Content-Type": "application/json" },
  });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`sheets ${res.status} ${j?.error?.message ?? ""}`);
  return j;
}

let tabId: number | null = null;
async function sheetTabId(): Promise<number> {
  if (tabId !== null) return tabId;
  const j = await google("?fields=sheets.properties(sheetId,title)");
  const tabs = (j.sheets ?? []).map((s: { properties: { sheetId: number; title: string } }) => s.properties);
  const tab = tabs.find((p: { title: string }) => p.title === TAB) ?? tabs[0];
  if (!tab) throw new Error("no tabs");
  tabId = tab.sheetId as number;
  return tabId;
}

// لو الكتابة اترفضت بسبب الحماية: بيكتب في اللوج (مش في الرد) مين مسموح له يعدّل في كل حماية على الشيت،
// عشان يبان الحساب ناقص فين.
async function logProtection() {
  const sa = JSON.parse(Deno.env.get("GOOGLE_SA_JSON") ?? "{}").client_email;
  const j = await google("?fields=sheets(properties(sheetId,title),protectedRanges(protectedRangeId,range,warningOnly,editors))");
  for (const sh of j.sheets ?? []) {
    for (const r of sh.protectedRanges ?? []) {
      const users: string[] = r.editors?.users ?? [];
      console.error("protection", JSON.stringify({
        tab: sh.properties.title, id: r.protectedRangeId, range: r.range, warningOnly: !!r.warningOnly,
        editors: users.length, hasServiceAccount: users.includes(sa), domain: !!r.editors?.domainUsersCanEdit,
      }));
    }
  }
}

// ---- نفس قواعد سكربت الشيت القديم.
// موبايل مصري: 010 1234 5678 ومعاه رقم الواتساب. غير كده: الأرقام في مجموعات من 3،
// ولينك واتساب بس لو اتكتب بكود الدولة (+ أو 00).
function phone(raw: unknown) {
  const typed = clean(raw).replace(/[٠-٩]/g, (c) => String("٠١٢٣٤٥٦٧٨٩".indexOf(c)));
  const digits = typed.replace(/\D/g, "");
  let local = digits;
  if (/^20\d{10}$/.test(digits)) local = "0" + digits.slice(2);
  else if (/^0020\d{10}$/.test(digits)) local = "0" + digits.slice(4);
  else if (/^1\d{9}$/.test(digits)) local = "0" + digits;
  if (/^01\d{9}$/.test(local)) {
    return { text: local.slice(0, 3) + " " + local.slice(3, 7) + " " + local.slice(7), wa: "20" + local.slice(1) };
  }
  const wa = /^(\+|00)/.test(typed) && digits.length >= 10 ? digits.replace(/^00/, "") : "";
  return { text: digits.replace(/(\d{3})(?=\d)/g, "$1 ") || typed, wa };
}

const host = (u: unknown) => String(u || "").match(/^https?:\/\/(?:www\.)?([^\/?#:]+)/i)?.[1] ?? "";

function cairoTime(iso: unknown) {
  const t = Date.parse(String(iso ?? ""));
  const d = new Date(Number.isFinite(t) ? t : Date.now());
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-GB", {
    timeZone: "Africa/Cairo", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(d).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day} · ${p.hour}:${p.minute}`;
}

// stringValue بيتكتب نص زي ما هو، حتى لو بادئ بـ = فمش هيتحسب معادلة.
const text = (s: string) => ({ userEnteredValue: { stringValue: s } });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
  if (req.method !== "POST") return out("method_not_allowed", 405);

  const d: Record<string, unknown> = {};
  try {
    const type = req.headers.get("content-type") ?? "";
    if (type.includes("application/json")) Object.assign(d, await req.json());
    else for (const [k, v] of (await req.formData()).entries()) if (typeof v === "string") d[k] = v;
  } catch {
    return out("missing_fields", 400);
  }
  if (!clean(d.name) || !clean(d.phone)) return out("missing_fields", 400);

  try {
    const id = clean(d.lead_id).slice(0, 64) || crypto.randomUUID();
    const range = encodeURIComponent(`'${TAB}'!J2:J`);
    const have = await google(`/values/${range}?majorDimension=COLUMNS`);
    if ((have.values?.[0] ?? []).some((v: string) => String(v) === id)) return out("duplicate");

    const p = phone(d.phone);
    const cells = [
      text(cairoTime(d.submitted_at)),
      text(clean(d.name)),
      text(p.text),
      p.wa
        ? { ...text("فتح واتساب"), textFormatRuns: [{ startIndex: 0, format: { link: { uri: "https://wa.me/" + p.wa } } }] }
        : text(""),
      text(clean(d.business_type)),
      text(clean(d.students)),
      text(clean(d.utm_source) || clean(d.first_utm_source) || host(d.page_referrer) || "مباشر"),
      text(clean(d.utm_campaign) || clean(d.first_utm_campaign)),
      text(clean(d.utm_content)),
      text(id),
      text("جديد"),
      text(""),
      text(""),
      text(clean(d.interest)),
    ];
    await google(":batchUpdate", {
      method: "POST",
      body: JSON.stringify({
        requests: [{
          appendCells: {
            sheetId: await sheetTabId(),
            rows: [{ values: cells }],
            fields: "userEnteredValue,textFormatRuns",
          },
        }],
      }),
    });
    return out("ok");
  } catch (e) {
    console.error("lms-sheet failed", (e as Error).message);
    if (/protected/.test((e as Error).message)) await logProtection().catch(() => {});
    return out("error", 500);
  }
});
