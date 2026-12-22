-- One private conversation per pair of profiles, across all their projects.
begin;

create table if not exists public.chat_messages (
  id bigint generated always as identity primary key,
  sender_id bigint not null references public.profiles(id) on delete cascade,
  recipient_id bigint not null references public.profiles(id) on delete cascade,
  body text not null check (char_length(btrim(body)) between 1 and 2000),
  created_at timestamptz not null default now(),
  read_at timestamptz,
  check (sender_id <> recipient_id)
);

create index if not exists ix_chat_sender on public.chat_messages (sender_id, recipient_id, id desc);
create index if not exists ix_chat_recipient on public.chat_messages (recipient_id, sender_id, id desc);
alter table public.chat_messages enable row level security;
revoke all on public.chat_messages from public, anon, authenticated;
revoke all on sequence public.chat_messages_id_seq from public, anon, authenticated;
grant select, insert, update (read_at) on public.chat_messages to service_role;
grant usage on sequence public.chat_messages_id_seq to service_role;

-- The API always filters viewer_id by the authenticated session.
create or replace view public.chat_inbox with (security_invoker = true) as
with sides as (
  select sender_id as viewer_id, recipient_id as peer_id, id, body, created_at,
         true as mine, false as unread
  from public.chat_messages
  union all
  select recipient_id, sender_id, id, body, created_at, false, read_at is null
  from public.chat_messages
), ranked as (
  select *, row_number() over (partition by viewer_id, peer_id order by id desc) as pos,
         count(*) filter (where unread) over (partition by viewer_id, peer_id) as unread_count
  from sides
)
select r.viewer_id, r.id as last_id, r.mine, r.created_at, left(r.body, 140) as preview,
       r.unread_count, p.id, p.company_name, p.photo_path, p.photo_updated_at
from ranked r join public.profiles p on p.id = r.peer_id
where r.pos = 1;

revoke all on public.chat_inbox from public, anon, authenticated;
grant select on public.chat_inbox to service_role;
commit;
