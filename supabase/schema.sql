-- SWITCH: Supabase schema. Applied once with scripts/db-apply (see README). No secrets in this file.
-- Only the Next.js server routes (service role key, server-side) read or write. RLS is on with no policies,
-- so the public anon key cannot touch these tables.

create table if not exists public.activity (
  hash       text primary key check (hash ~ '^[0-9a-f]{64}$'),   -- Stellar tx hash, verified on chain before insert
  wallet     text not null check (wallet ~ '^G[A-Z2-7]{55}$'),   -- tx source account, taken from the chain, not from the client
  kind       text not null check (kind in ('open', 'repay', 'switch', 'pay')),
  note       text not null default '' check (char_length(note) <= 300),
  ledger     bigint,
  at         timestamptz not null default now(),
  created_at timestamptz not null default now()
);
create index if not exists activity_wallet_at_idx on public.activity (wallet, at desc);

alter table public.activity enable row level security;
revoke all on public.activity from anon, authenticated;
grant all on public.activity to service_role;
