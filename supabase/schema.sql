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

-- V5: business treasury, fiat cash-out orders and streaming salary lines. Same rule as above: only the server routes
-- read or write (service role); RLS on, no anon access. Beneficiary and invoice details are stored as ciphertext only.
create table if not exists public.v5_vendors (
  id                uuid primary key default gen_random_uuid(),
  vault_id          text not null check (vault_id ~ '^C[A-Z2-7]{55}$'),
  sponsor           text not null,
  vendor_name       text not null check (char_length(vendor_name) <= 80),
  rail_type         text not null check (rail_type in ('STELLAR', 'GAIAN_QR', 'INR_UPI', 'INR_BANK')),
  destination_hash  text not null check (destination_hash ~ '^[0-9a-f]{64}$'),  -- SHA-256 of the normalised destination
  destination_mask  text not null check (char_length(destination_mask) <= 80),  -- e.g. ra***@okaxis
  encrypted_details text not null check (char_length(encrypted_details) <= 4096),
  max_per_tx_usdc   numeric(18,7) not null check (max_per_tx_usdc > 0),
  category          text not null default 'Vendor' check (char_length(category) <= 40),
  active            boolean not null default true,
  created_at        timestamptz not null default now()
);

create table if not exists public.v5_invoices (
  id                uuid primary key default gen_random_uuid(),
  vault_id          text not null check (vault_id ~ '^C[A-Z2-7]{55}$'),
  vendor_id         uuid references public.v5_vendors (id),
  invoice_no        text not null check (char_length(invoice_no) <= 64),
  amount_usdc       numeric(18,7) not null check (amount_usdc > 0),
  rail_type         text not null check (rail_type in ('STELLAR', 'GAIAN_QR', 'INR_UPI', 'INR_BANK')),
  status            text not null check (status in ('PENDING', 'PAID', 'REJECTED')),
  memo_hash         text check (memo_hash ~ '^[0-9a-f]{64}$'),
  encrypted_invoice text not null check (char_length(encrypted_invoice) <= 8192),
  tx_hash           text unique check (tx_hash ~ '^[0-9a-f]{64}$'),
  created_at        timestamptz not null default now()
);

create table if not exists public.v5_cashout_orders (
  id                    uuid primary key default gen_random_uuid(),
  quote_id              text unique not null,
  rail_type             text not null check (rail_type in ('GAIAN_QR', 'INR_UPI', 'INR_BANK')),
  fiat_currency         text not null check (char_length(fiat_currency) <= 8),
  fiat_amount           numeric(18,2) not null check (fiat_amount > 0),
  fx_rate               numeric(18,6) not null check (fx_rate > 0),
  usdc_amount           numeric(18,7) not null check (usdc_amount > 0),
  settlement_address    text not null check (settlement_address ~ '^[GC][A-Z2-7]{55}$'),
  destination_mask      text not null check (char_length(destination_mask) <= 80),
  encrypted_beneficiary text check (char_length(encrypted_beneficiary) <= 4096),
  source_rail           text check (source_rail in ('V2_CREDIT', 'V3_CARD', 'V4_ZK', 'V5_STREAM')),
  payer_address         text check (payer_address ~ '^[GC][A-Z2-7]{55}$'),       -- receipt history per user
  vault_id              text check (vault_id ~ '^C[A-Z2-7]{55}$'),               -- CFO statement per vault
  tx_hash               text unique check (tx_hash ~ '^[0-9a-f]{64}$'),          -- one settlement claim per tx
  status                text not null check (status in ('QUOTED', 'SETTLED_LIVE', 'SETTLED_TESTNET_SANDBOX', 'EXPIRED')),
  payout_ref            text,                                                    -- Gaian order id or SIM-UTR-...
  expires_at            timestamptz not null,
  created_at            timestamptz not null default now()
);

create table if not exists public.v5_streaming_lines (
  vault_id text not null check (vault_id ~ '^C[A-Z2-7]{55}$'),
  sponsor  text not null,
  employee text not null check (employee ~ '^[GC][A-Z2-7]{55}$'),
  label    text check (char_length(label) <= 80),
  primary key (vault_id, employee)
);

create index if not exists v5_vendors_vault_idx on public.v5_vendors (vault_id);
create index if not exists v5_invoices_vault_idx on public.v5_invoices (vault_id, created_at desc);
create index if not exists v5_cashout_payer_idx on public.v5_cashout_orders (payer_address, created_at desc);
create index if not exists v5_cashout_vault_idx on public.v5_cashout_orders (vault_id, created_at desc);
create index if not exists v5_streaming_employee_idx on public.v5_streaming_lines (employee);
alter table public.v5_vendors enable row level security;
alter table public.v5_invoices enable row level security;
alter table public.v5_cashout_orders enable row level security;
alter table public.v5_streaming_lines enable row level security;
revoke all on public.v5_vendors, public.v5_invoices, public.v5_cashout_orders, public.v5_streaming_lines from anon, authenticated;
grant all on public.v5_vendors, public.v5_invoices, public.v5_cashout_orders, public.v5_streaming_lines to service_role;

-- 2026-12-20: user profiles, asked for during onboarding and shown on the profile page. One row per wallet, G- or
-- C-address (passkey wallets sign in with a passkey assertion, see apps/web/lib/wallet-auth.ts). Safe to run again.
create table if not exists public.profiles (
  wallet       text primary key check (wallet ~ '^[GC][A-Z2-7]{55}$'),
  display_name text not null check (char_length(display_name) between 2 and 40),
  email        text check (email is null or (char_length(email) <= 254 and email ~ '^[^\s@]+@[^\s@]+\.[^\s@]{2,}$')),
  country      text check (country is null or char_length(country) <= 60),
  goals        text[] not null default '{}' check (goals <@ array['send', 'borrow', 'cards', 'business', 'explore']::text[]),
  experience   text check (experience is null or experience in ('new', 'some', 'pro')),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
alter table public.profiles enable row level security;
revoke all on public.profiles from anon, authenticated;
grant all on public.profiles to service_role;
