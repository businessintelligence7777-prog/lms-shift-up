-- تتبع سلوك زوار صفحة /lms + ربط كل طلب برحلة صاحبه.
-- الكتابة من Edge Functions بس (lms-track و lms-lead). مافيش وصول لـ anon ولا authenticated.

-- 1) الطلبات: رقم ثابت لكل طلب (يمنع التكرار لما الصفحة تعيد الإرسال) + ربطه بالزائر
alter table public.lms_leads
  add column if not exists lead_id text,
  add column if not exists visitor_id text,
  add column if not exists session_id text,
  add column if not exists visit_no int,
  add column if not exists click_id text,
  add column if not exists page_referrer text,
  add column if not exists first_utm_source text,
  add column if not exists first_utm_campaign text,
  add column if not exists submitted_at timestamptz;
create unique index if not exists lms_leads_lead_id_key on public.lms_leads (lead_id);
create index if not exists lms_leads_visitor_idx on public.lms_leads (visitor_id);

-- 2) كل خطوة عملها الزائر في الصفحة (من غير اسم ولا موبايل)
create table if not exists public.lms_events (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  visitor_id text not null,
  session_id text,
  visit_no int,
  lead_id text,
  event text not null,
  detail text,
  value numeric,
  seconds int,                -- ثواني من فتح الصفحة لحد الخطوة دي
  utm_source text, utm_medium text, utm_campaign text, utm_content text, utm_term text,
  first_utm_source text, first_utm_campaign text,
  click_id text,
  referrer text,
  device text,
  screen_w int,
  lang text,
  is_bot boolean not null default false
);
create index if not exists lms_events_visitor_idx on public.lms_events (visitor_id, created_at);
create index if not exists lms_events_created_idx on public.lms_events (created_at);
create index if not exists lms_events_event_idx on public.lms_events (event, created_at);
alter table public.lms_events enable row level security;
revoke all on public.lms_events from anon, authenticated;
comment on table public.lms_events is 'خطوات زوار صفحة Shift Up LMS (/lms). الكتابة من Edge Function lms-track بس.';

-- 3) تقارير جاهزة (Table Editor > Views). كلها بتوقيت القاهرة ومن غير البوتات.

-- القمع اليومي: كام واحد دخل، وكام وصل لكل مرحلة
create or replace view public.lms_report_daily with (security_invoker = true) as
with e as (
  select (created_at at time zone 'Africa/Cairo')::date as day, visitor_id, event, detail, value
  from public.lms_events where not is_bot
)
select day as "اليوم",
  count(distinct visitor_id) as "زوار",
  count(distinct visitor_id) filter (where event = 'scroll_depth' and value >= 50) as "نزلوا لنص الصفحة",
  count(distinct visitor_id) filter (where event = 'section_view' and detail = 'gallery') as "شافوا الشاشات",
  count(distinct visitor_id) filter (where event like 'calculator%') as "جربوا الحاسبة",
  count(distinct visitor_id) filter (where event = 'section_view' and detail = 'book') as "وصلوا للفورم",
  count(distinct visitor_id) filter (where event = 'form_start') as "بدأوا يملوا",
  count(distinct visitor_id) filter (where event = 'generate_lead') as "بعتوا طلب",
  count(distinct visitor_id) filter (where event = 'whatsapp_click') as "داسوا واتساب",
  round(100.0 * count(distinct visitor_id) filter (where event = 'generate_lead')
        / nullif(count(distinct visitor_id), 0), 1) as "نسبة التحويل %"
from e group by day order by day desc;

-- مصادر الزوار: أنهي إعلان/حملة جايب طلبات
create or replace view public.lms_report_sources with (security_invoker = true) as
with v as (
  select visitor_id,
    coalesce(max(nullif(first_utm_source, '')), max(nullif(utm_source, '')),
             case when max(nullif(referrer, '')) is not null then 'referral' else 'direct' end) as source,
    coalesce(max(nullif(first_utm_campaign, '')), max(nullif(utm_campaign, '')), '') as campaign,
    coalesce(max(nullif(utm_content, '')), '') as ad,
    bool_or(event = 'form_start') as started,
    bool_or(event = 'generate_lead') as lead,
    max(value) filter (where event = 'engaged') as engaged
  from public.lms_events where not is_bot group by visitor_id
)
select source as "المصدر", campaign as "الحملة", ad as "الإعلان",
  count(*) as "زوار",
  count(*) filter (where started) as "بدأوا الفورم",
  count(*) filter (where lead) as "طلبات",
  round(100.0 * count(*) filter (where lead) / nullif(count(*), 0), 1) as "نسبة التحويل %",
  round(avg(engaged)) as "متوسط ثواني القراية"
from v group by 1, 2, 3 order by "طلبات" desc, "زوار" desc;

-- الأقسام: الناس بتقف فين وبتقرا إيه أكتر
create or replace view public.lms_report_sections with (security_invoker = true) as
with seen as (
  select detail as section, count(distinct visitor_id) as visitors
  from public.lms_events where not is_bot and event = 'section_view' group by detail
), dwell as (
  select detail as section, avg(value) as secs
  from (select visitor_id, detail, sum(value) as value from public.lms_events
        where not is_bot and event = 'section_time' group by visitor_id, detail) t
  group by detail
), total as (select count(distinct visitor_id) as n from public.lms_events where not is_bot)
select s.section as "القسم",
  array_position(array['hero','pain','gallery','features','calc','who','start','specs','trust','faq','book'], s.section) as "الترتيب",
  s.visitors as "شافوه",
  round(100.0 * s.visitors / nullif((select n from total), 0), 1) as "% من الزوار",
  round(d.secs) as "متوسط الثواني عليه"
from seen s left join dwell d using (section)
order by 2 nulls last;

-- رحلة كل عميل بعت طلب: للسيلز قبل ما يكلموه
create or replace view public.lms_report_leads with (security_invoker = true) as
with ev as (
  select e.visitor_id,
    count(distinct e.session_id) as visits,
    max(e.value) filter (where e.event = 'engaged') as engaged_last,
    string_agg(distinct e.detail, '، ') filter (where e.event = 'section_view') as sections,
    max(e.value) filter (where e.event = 'calculator_result') as calc_hours,
    string_agg(distinct e.detail, ' | ') filter (where e.event = 'faq_open') as faqs,
    string_agg(distinct e.detail, '، ') filter (where e.event = 'gallery_view') as screens,
    bool_or(e.event = 'whatsapp_click') as wa,
    max(e.device) as device
  from public.lms_events e
  where e.visitor_id in (select visitor_id from public.lms_leads where visitor_id is not null)
  group by e.visitor_id
), secs as (
  select visitor_id, sum(v) as total from (
    select visitor_id, session_id, max(value) as v from public.lms_events
    where event = 'engaged' group by visitor_id, session_id) t group by visitor_id
)
select (l.created_at at time zone 'Africa/Cairo')::timestamp(0) as "وقت الطلب",
  l.name as "الاسم", l.phone as "الموبايل", l.business_type as "النشاط", l.students as "عدد الطلاب",
  coalesce(nullif(l.utm_source, ''), 'direct') as "المصدر", l.utm_campaign as "الحملة",
  nullif(l.first_utm_source, '') as "أول مصدر جابه",
  coalesce(ev.visits, 1) as "عدد الزيارات",
  round(s.total) as "إجمالي ثواني القراية",
  ev.calc_hours as "ساعات الحاسبة",
  ev.faqs as "أسئلة فتحها",
  ev.screens as "شاشات اتفرج عليها",
  ev.sections as "أقسام شافها",
  coalesce(ev.wa, false) as "داس واتساب",
  ev.device as "الجهاز",
  l.lead_id
from public.lms_leads l
left join ev on ev.visitor_id = l.visitor_id
left join secs s on s.visitor_id = l.visitor_id
order by l.created_at desc;

-- اللي بدأوا يملوا الفورم ومشيوا من غير ما يبعتوا
create or replace view public.lms_report_abandoned with (security_invoker = true) as
select (min(created_at) at time zone 'Africa/Cairo')::timestamp(0) as "أول زيارة",
  (max(created_at) at time zone 'Africa/Cairo')::timestamp(0) as "آخر نشاط",
  visitor_id,
  coalesce(max(nullif(first_utm_source, '')), max(nullif(utm_source, '')), 'direct') as "المصدر",
  coalesce(max(nullif(first_utm_campaign, '')), max(nullif(utm_campaign, ''))) as "الحملة",
  string_agg(distinct detail, '، ') filter (where event = 'form_field') as "خانات ملاها",
  (array_agg(detail order by created_at desc) filter (where event = 'form_abandon'))[1] as "آخر خانة",
  max(device) as "الجهاز"
from public.lms_events
where not is_bot
group by visitor_id
having bool_or(event = 'form_start') and not bool_or(event = 'generate_lead')
order by max(created_at) desc;

revoke all on public.lms_report_daily, public.lms_report_sources, public.lms_report_sections,
  public.lms_report_leads, public.lms_report_abandoned from anon, authenticated;
