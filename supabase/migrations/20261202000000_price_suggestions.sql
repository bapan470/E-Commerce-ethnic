-- Google Merchant Center sale price suggestions. Admin-only: RLS on, no policies (service_role only).
create table if not exists public.price_suggestions (
  offer_id text primary key,
  product_id uuid not null references public.products(id) on delete cascade,
  variant_id uuid,
  size text,
  label text not null default '',
  suggested_price numeric not null,
  click_uplift text,
  conversion_uplift text,
  effectiveness text,
  applied_at timestamptz,
  old_price numeric,
  imported_at timestamptz not null default now()
);
alter table public.price_suggestions enable row level security;
