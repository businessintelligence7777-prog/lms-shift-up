-- جدول طلبات العرض التجريبي من صفحة /lms.
-- اتنفّذ مباشرة على مشروع Supabase (مش كـ migration) عشان ما يلخبطش تاريخ migrations بتاع shiftwise-hub.
create table if not exists public.lms_leads (
  id            bigint generated always as identity primary key,
  created_at    timestamptz not null default now(),
  name          text not null,
  phone         text not null,
  business_type text,
  students      text,
  utm_source    text,
  utm_medium    text,
  utm_campaign  text,
  utm_content   text,
  utm_term      text,
  user_agent    text,
  referer       text
);

alter table public.lms_leads enable row level security;
-- مفيش سياسات: الكتابة من Edge Function lms-lead بالـ service role بس، والقراءة من لوحة Supabase.
revoke all on public.lms_leads from anon, authenticated;

comment on table public.lms_leads is 'طلبات العرض التجريبي من صفحة هبوط Shift Up LMS (/lms). الكتابة من Edge Function lms-lead بس.';
