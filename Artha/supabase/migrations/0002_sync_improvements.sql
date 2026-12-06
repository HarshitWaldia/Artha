-- Additive migration for deterministic sync cursors and idempotent mutations

create sequence if not exists public.items_sync_seq;

alter table public.items
  add column if not exists sync_seq bigint not null default nextval('public.items_sync_seq'),
  add column if not exists last_mutation_id text;

create or replace function public.bump_item_sync_seq()
returns trigger
language plpgsql
as $$
begin
  new.sync_seq := nextval('public.items_sync_seq');
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists items_sync_seq_trigger on public.items;
create trigger items_sync_seq_trigger
  before insert or update on public.items
  for each row
  execute function public.bump_item_sync_seq();

create index if not exists items_user_sync_seq_idx
  on public.items(user_id, sync_seq);

alter table public.sync_state
  add column if not exists cursor_seq bigint;
