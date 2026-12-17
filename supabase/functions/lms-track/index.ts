// يستقبل خطوات زوار صفحة /lms (دفعة كل كام ثانية) ويحفظها في public.lms_events.
// verify_jwt = false: الصفحة بتبعت من غير توكن. مافيش اسم ولا موبايل في البيانات دي.
// الجسم JSON بيتبعت كـ text/plain (sendBeacon) علشان المتصفح مايعملش preflight:
// { ctx: { visitor_id, session_id, visit_no, utm_*, first_utm_*, click_id, referrer, device, screen_w, lang, bot },
//   events: [ { e, d?, v?, t?, l? } ] }
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const EVENTS = new Set([
  "page_view", "section_view", "section_time", "scroll_depth", "engaged",
  "cta_click", "whatsapp_click", "footer_link_click", "rage_click",
  "gallery_view", "calculator_start", "calculator_result", "faq_open", "video_view",
  "form_start", "form_field", "form_invalid", "form_error", "form_abandon", "generate_lead",
  "teaser_click",
]);
const MAX_EVENTS = 60;

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "content-type",
};
const reply = (status: number) => new Response(null, { status, headers: cors });

const str = (v: unknown, max: number) => {
  const s = typeof v === "string" || typeof v === "number" ? String(v).replace(/[\r\n\t]+/g, " ").trim().slice(0, max) : "";
  return s || null;
};
const num = (v: unknown, min: number, max: number) => {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN;
  return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : null;
};

const supabase = createClient(
  Deno.env.get("SUPABASE_URL")!,
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  { auth: { persistSession: false } },
);

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return reply(204);
  if (req.method !== "POST") return reply(405);

  let body: { ctx?: Record<string, unknown>; events?: unknown[] };
  try {
    const text = await req.text();
    if (text.length > 64_000) return reply(413);
    body = JSON.parse(text);
  } catch {
    return reply(400);
  }
  const c = body?.ctx ?? {};
  const visitor = str(c.visitor_id, 64);
  if (!visitor || !Array.isArray(body.events) || body.events.length === 0) return reply(400);

  const ua = req.headers.get("user-agent") ?? "";
  const ctx = {
    visitor_id: visitor,
    session_id: str(c.session_id, 64),
    visit_no: num(c.visit_no, 1, 10_000),
    utm_source: str(c.utm_source, 100), utm_medium: str(c.utm_medium, 100),
    utm_campaign: str(c.utm_campaign, 100), utm_content: str(c.utm_content, 100), utm_term: str(c.utm_term, 100),
    first_utm_source: str(c.first_utm_source, 100), first_utm_campaign: str(c.first_utm_campaign, 100),
    click_id: str(c.click_id, 200),
    referrer: str(c.referrer, 200),
    device: str(c.device, 20),
    screen_w: num(c.screen_w, 0, 20_000),
    lang: str(c.lang, 20),
    is_bot: c.bot === true || /bot|crawl|spider|slurp|headless|lighthouse|preview/i.test(ua),
  };

  const rows = [];
  for (const raw of body.events.slice(0, MAX_EVENTS)) {
    const ev = (raw ?? {}) as Record<string, unknown>;
    const event = str(ev.e, 30);
    if (!event || !EVENTS.has(event)) continue;
    rows.push({
      ...ctx,
      event,
      detail: str(ev.d, 160),
      value: num(ev.v, -1e9, 1e9),
      seconds: num(ev.t, 0, 86_400),
      lead_id: str(ev.l, 64),
    });
  }
  if (rows.length === 0) return reply(400);

  const { error } = await supabase.from("lms_events").insert(rows);
  if (error) {
    console.error("lms_events insert failed", error.message);
    return reply(500);
  }
  return reply(204);
});
