// Shift Up LMS: the demo requests as CSV, for the sales Google Sheet.
// The sheet pulls it with =IMPORTDATA("<this function's URL>?key=<key>"), so nothing has to be deployed in Google.
// Only the SHA-256 of the key is kept here; the key itself lives only in the sheet's formula.
// To change the key: make a new random one, put its SHA-256 below, redeploy, and update the formula in the sheet.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const KEY_SHA256 = "babc173f4a0c01a17488fb39226330a89a40f36dacca0b8ea3151e5e28ace3b6";

const supabase = createClient(
  Deno.env.get("SUPABASE_URL")!,
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  { auth: { persistSession: false } },
);

const HEADERS = ["التاريخ والوقت", "الاسم", "الموبايل", "واتساب", "نوع النشاط", "عدد الطلاب",
  "جه منين", "الحملة", "الإعلان", "رقم الطلب"];

async function sha256(s: string) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

function sameText(a: string, b: string) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

// Egyptian mobile as 010 1234 5678 plus its wa.me number. Anything else: the digits in groups of three,
// and a WhatsApp link only when it was typed with a country code (+ or 00).
// Spaces keep the sheet from turning the number into a figure and dropping the leading 0.
function phoneParts(raw: string): [string, string] {
  const typed = (raw || "").replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d))).trim();
  const digits = typed.replace(/\D/g, "");
  let local = digits;
  if (/^20\d{10}$/.test(digits)) local = "0" + digits.slice(2);
  else if (/^0020\d{10}$/.test(digits)) local = "0" + digits.slice(4);
  else if (/^1\d{9}$/.test(digits)) local = "0" + digits;
  if (/^01\d{9}$/.test(local)) return [`${local.slice(0, 3)} ${local.slice(3, 7)} ${local.slice(7)}`, "20" + local.slice(1)];
  const intl = /^(\+|00)/.test(typed) && digits.length >= 10 ? digits.replace(/^00/, "") : "";
  return [digits.replace(/(\d{3})(?=\d)/g, "$1 ") || typed, intl];
}

function cairoTime(iso: string) {
  const p = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Africa/Cairo", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hour12: false,
  }).formatToParts(new Date(iso));
  const g = (t: string) => p.find((x) => x.type === t)?.value ?? "";
  // The middle dot keeps the sheet from turning it into a date serial number.
  return `${g("year")}-${g("month")}-${g("day")} · ${g("hour") === "24" ? "00" : g("hour")}:${g("minute")}`;
}

function hostOf(u: string | null) {
  try { return u ? new URL(u).hostname.replace(/^www\./, "") : ""; } catch { return ""; }
}

function cell(v: unknown) {
  let s = v == null ? "" : String(v).replace(/[\r\n]+/g, " ").trim().slice(0, 300);
  if (/^[=+\-@]/.test(s)) s = " " + s; // never let the sheet read a value as a formula
  return `"${s.replace(/"/g, '""')}"`;
}

Deno.serve(async (req) => {
  if (req.method !== "GET") return new Response("method_not_allowed", { status: 405 });
  const key = new URL(req.url).searchParams.get("key") || "";
  if (!key || !sameText(await sha256(key), KEY_SHA256)) return new Response("forbidden", { status: 403 });

  const { data, error } = await supabase.from("lms_leads")
    .select("created_at, submitted_at, name, phone, business_type, students, utm_source, utm_campaign, utm_content, first_utm_source, first_utm_campaign, page_referrer, referer, lead_id, id")
    .order("created_at", { ascending: true })
    .limit(5000);
  if (error) {
    console.error("lms_leads read failed", error.message);
    return new Response("error", { status: 500 });
  }

  const lines = [HEADERS.map(cell).join(",")];
  for (const r of data ?? []) {
    const [phone, intl] = phoneParts(r.phone);
    const source = r.utm_source || r.first_utm_source || hostOf(r.page_referrer) || "مباشر";
    lines.push([
      cairoTime(r.submitted_at || r.created_at),
      r.name,
      phone,
      intl ? `https://wa.me/${intl}` : "",
      r.business_type,
      r.students,
      source,
      r.utm_campaign || r.first_utm_campaign || "",
      r.utm_content || "",
      r.lead_id || String(r.id),
    ].map(cell).join(","));
  }

  return new Response(lines.join("\r\n") + "\r\n", {
    headers: { "Content-Type": "text/csv; charset=utf-8", "Cache-Control": "no-store" },
  });
});
