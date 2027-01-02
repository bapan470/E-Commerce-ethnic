create table if not exists public.price_change_log (
  id uuid primary key default gen_random_uuid(),
  offer_id text not null,
  product_id uuid not null references public.products(id) on delete cascade,
  label text not null default '',
  is_variant boolean not null default false,
  size text,
  old_price numeric,
  new_price numeric not null,
  applied_at timestamptz not null default now(),
  undone_at timestamptz
);
alter table public.price_change_log enable row level security;

-- Prices already applied before this log existed.
insert into public.price_change_log (offer_id, product_id, label, is_variant, size, old_price, new_price, applied_at)
select s.offer_id, s.product_id, s.label, s.variant_id is not null, s.size, s.old_price, floor(s.suggested_price), s.applied_at
from public.price_suggestions s
where s.applied_at is not null
  and not exists (select 1 from public.price_change_log l where l.offer_id = s.offer_id and l.applied_at = s.applied_at);
