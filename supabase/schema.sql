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

-- V4 private cards: encrypted spend records, vault repayments and used x402 receipts. Ciphertext only; the server
-- never holds a view key. Every row is checked against the chain before it is written.
create table if not exists public.v4_spends (
  tx_hash    text primary key check (tx_hash ~ '^[0-9a-f]{64}$'),
  vault_id   text not null check (vault_id ~ '^C[A-Z2-7]{55}$'),
  memo_hash  text not null check (memo_hash ~ '^[0-9a-f]{64}$'),
  ciphertext text check (char_length(ciphertext) <= 4096),
  ledger     bigint,
  new_debt   text,
  stressed_hf text,
  borrow_apy text,
  d_rate     text,
  created_at timestamptz not null default now()
);
create table if not exists public.v4_repays (
  tx_hash    text primary key check (tx_hash ~ '^[0-9a-f]{64}$'),
  vault_id   text not null check (vault_id ~ '^C[A-Z2-7]{55}$'),
  payer      text not null,
  amount     text not null,
  ledger     bigint,
  d_rate     text,
  created_at timestamptz not null default now()
);
create table if not exists public.v4_receipts (
  tx_hash    text primary key check (tx_hash ~ '^[0-9a-f]{64}$'),
  resource   text not null,
  created_at timestamptz not null default now()
);
create index if not exists v4_spends_vault_idx on public.v4_spends (vault_id, ledger desc);
create index if not exists v4_repays_vault_idx on public.v4_repays (vault_id, ledger desc);
alter table public.v4_spends enable row level security;
alter table public.v4_repays enable row level security;
alter table public.v4_receipts enable row level security;
revoke all on public.v4_spends, public.v4_repays, public.v4_receipts from anon, authenticated;
grant all on public.v4_spends, public.v4_repays, public.v4_receipts to service_role;

-- 2026-12-19: nothing the user saves stays only in the browser. Safe to run again.
alter table public.activity add column if not exists counterparty text;                      -- payee, read from the chain
alter table public.activity drop constraint if exists activity_wallet_check;                 -- passkey wallets are C-addresses
alter table public.activity add constraint activity_wallet_check check (wallet ~ '^[GC][A-Z2-7]{55}$');

-- Private settings (rescue rules, tracked credit lines, encrypted card file). Only the wallet that signed in can read or write.
create table if not exists public.user_data (
  wallet     text not null check (wallet ~ '^G[A-Z2-7]{55}$'),
  key        text not null check (key ~ '^(policy|vaults|card|lines:C[A-Z2-7]{55})$'),
  value      text not null check (char_length(value) <= 16000),
  updated_at timestamptz not null default now(),
  primary key (wallet, key)
);
alter table public.user_data enable row level security;
revoke all on public.user_data from anon, authenticated;
grant all on public.user_data to service_role;
