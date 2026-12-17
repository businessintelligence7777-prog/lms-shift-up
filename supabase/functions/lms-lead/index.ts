// يستقبل فورم "احجز عرضك التجريبي" من صفحة /lms ويحفظه في public.lms_leads.
// verify_jwt = false: الصفحة بتبعت الفورم من غير أي توكن.
// الصفحة ممكن تبعت نفس الطلب أكتر من مرة (لو النت فصل)، فـ lead_id بيمنع إنه يتسجل مرتين.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const FIELDS = [
  "name", "phone", "business_type", "students",
  "utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term",
  "lead_id", "visitor_id", "session_id", "click_id", "page_referrer",
  "first_utm_source", "first_utm_campaign", "interest",
] as const;
const MAX_LEN = 300;

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "content-type",
};

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, "Content-Type": "application/json" },
  });

const clip = (v: unknown) => {
  const s = typeof v === "string" ? v.trim().slice(0, MAX_LEN) : "";
  return s || null;
};

const supabase = createClient(
  Deno.env.get("SUPABASE_URL")!,
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  { auth: { persistSession: false } },
);

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
  if (req.method !== "POST") return json(405, { ok: false, error: "method_not_allowed" });

  const input: Record<string, unknown> = {};
  try {
    const type = req.headers.get("content-type") ?? "";
    if (type.includes("application/json")) {
      Object.assign(input, await req.json());
    } else {
      const fd = await req.formData();
      for (const [k, v] of fd.entries()) if (typeof v === "string") input[k] = v;
    }
  } catch {
    return json(400, { ok: false, error: "bad_body" });
  }

  const row: Record<string, string | number | null> = {};
  for (const k of FIELDS) row[k] = clip(input[k]);
  if (!row.name || !row.phone) return json(400, { ok: false, error: "missing_fields" });
  const visit = Number(input.visit_no);
  row.visit_no = Number.isInteger(visit) && visit > 0 && visit < 10_000 ? visit : null;
  const at = Date.parse(String(input.submitted_at ?? ""));
  row.submitted_at = Number.isFinite(at) ? new Date(at).toISOString() : null;
  row.user_agent = clip(req.headers.get("user-agent"));
  row.referer = clip(req.headers.get("referer"));

  // A lead_id that is already saved is a repeat of the same request: report success, write nothing.
  const query = row.lead_id
    ? supabase.from("lms_leads").upsert(row, { onConflict: "lead_id", ignoreDuplicates: true })
    : supabase.from("lms_leads").insert(row);
  const { error } = await query;
  if (error) {
    console.error("lms_leads insert failed", error.message);
    return json(500, { ok: false, error: "save_failed" });
  }
  return json(200, { ok: true });
});
