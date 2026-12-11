-- iPhone linking uses Plaid Hosted Link: the app never sees a public token. The server keeps a
-- hash of the link token it issued with each consent, so only the same user can redeem it.
alter table public.linking_consents add column link_token_sha256 text
  check (link_token_sha256 ~ '^[0-9a-f]{64}$');
