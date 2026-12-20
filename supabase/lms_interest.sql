-- قسم "حاجات مش هتصدقها غير لما تشوفها" (id=demo): العميل بيدوس على ميزة عاوز يشوفها في الديمو.
-- اتنفّذ بعد lms_leads.sql و lms_tracking.sql.
--   lms_leads.interest: الميزات اللي داس عليها قبل ما يبعت الطلب (من الفورم نفسه).
--   lms_events: كل دوسة بتتسجل كـ teaser_click والتفصيلة اسم الميزة.
-- ترتيب الأقسام في lms_report_sections بعد ما الفورم اتنقل بعد "شوف السيستم من جوه" وبقى في الآخر قسم end بيرجّع للفورم.
-- الأعمدة الجديدة في lms_report_leads في الآخر، عشان create or replace ما يقبلش تغيير ترتيب الأعمدة.
alter table public.lms_leads add column if not exists interest text;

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
  array_position(array['hero','pain','gallery','book','features','demo','calc','who','start','specs','trust','faq','end'], s.section) as "الترتيب",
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
    string_agg(distinct e.detail, '، ') filter (where e.event = 'teaser_click') as teasers,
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
  l.lead_id,
  nullif(l.interest, '') as "مهتم بـ",
  ev.teasers as "ميزات داس عليها"
from public.lms_leads l
left join ev on ev.visitor_id = l.visitor_id
left join secs s on s.visitor_id = l.visitor_id
order by l.created_at desc;

revoke all on public.lms_report_sections, public.lms_report_leads from anon, authenticated;
