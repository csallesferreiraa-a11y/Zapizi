-- ============================================================
-- Rotina Carol · Passo 2: notificações com o site fechado
-- Rode no Supabase: SQL Editor > New query > cole tudo > Run
-- Já aplicado no projeto em 01/12/2026. As chaves (VAPID e segredo do agendamento)
-- ficam no Vault do Supabase e são lidas pela função public.rotina_push_config().
-- ============================================================

-- 1) Aparelhos inscritos pra receber notificação (um por navegador)
create table if not exists public.push_subs (
  id uuid primary key default gen_random_uuid(),
  owner uuid not null default auth.uid() references auth.users(id) on delete cascade,
  endpoint text unique not null,
  sub jsonb not null,
  device text,
  created_at timestamptz default now()
);
alter table public.push_subs enable row level security;
drop policy if exists "dona ve"    on public.push_subs;
drop policy if exists "dona cria"  on public.push_subs;
drop policy if exists "dona altera" on public.push_subs;
drop policy if exists "dona apaga" on public.push_subs;
create policy "dona ve"     on public.push_subs for select to authenticated using (owner = auth.uid());
create policy "dona cria"   on public.push_subs for insert to authenticated with check (owner = auth.uid());
create policy "dona altera" on public.push_subs for update to authenticated using (owner = auth.uid()) with check (owner = auth.uid());
create policy "dona apaga"  on public.push_subs for delete to authenticated using (owner = auth.uid());
revoke all on public.push_subs from anon;

-- 2) Registro do que já foi enviado (evita mandar o mesmo aviso duas vezes)
create table if not exists public.push_log (
  owner uuid not null,
  key text not null,
  sent_at timestamptz default now(),
  primary key (owner, key)
);
alter table public.push_log enable row level security;   -- só a função (service role) mexe aqui
revoke all on public.push_log from anon, authenticated;

-- 3) Rodar a função a cada 15 minutos
create extension if not exists pg_cron;
create extension if not exists pg_net;
select cron.unschedule('rotina-notificacoes') where exists (select 1 from cron.job where jobname = 'rotina-notificacoes');
select cron.schedule(
  'rotina-notificacoes',
  '*/15 * * * *',
  $$
  select net.http_post(
    url := 'https://tiacvjgzazozooonxjoy.supabase.co/functions/v1/notificacoes',
    headers := jsonb_build_object('Content-Type','application/json','x-cron-secret','COLE-O-CRON-SECRET-AQUI'),
    body := '{}'::jsonb
  );
  $$
);

-- 4) Limpeza: apaga registros de envio com mais de 30 dias (todo dia às 4h)
select cron.unschedule('rotina-push-log-limpeza') where exists (select 1 from cron.job where jobname = 'rotina-push-log-limpeza');
select cron.schedule('rotina-push-log-limpeza', '0 7 * * *', $$ delete from public.push_log where sent_at < now() - interval '30 days' $$);
