-- =====================================================================
-- 38. Melhorias pedidas pela SANE em 12/2026
-- =====================================================================
-- 38.1) Valor de cada recibo (lista de Recibos e PDF consolidado)
-- 38.2) Acompanhamento de reposição nas ocorrências (base para PAR/PAAR)
-- 38.3) Férias das nutricionistas, com e-mail do substituto
--
-- Idempotente: pode ser colado no SQL Editor de uma instalação em produção.

-- ---------------------------------------------------------------------
-- 38.1) Valor total do recibo = soma de quantidade x preço vigente na data
-- do recebimento (mesma regra de vw_recibo_item_valor). security_invoker:
-- respeita a RLS de quem consulta.
-- ---------------------------------------------------------------------
create or replace view public.vw_recibo_total
with (security_invoker = on) as
select
  v.recibo_id,
  sum(v.quantidade * v.preco_unitario)::numeric(14,2) as valor_total
from public.vw_recibo_item_valor v
group by v.recibo_id;

-- ---------------------------------------------------------------------
-- 38.2) Reposição de itens não entregues ou devolvidos
-- ---------------------------------------------------------------------
-- O campus marca se pediu a reposição por e-mail e se ela foi atendida. Uma
-- reposição "solicitada e não atendida" instrui eventual PAR/PAAR contra o
-- fornecedor. Datas e autoria são gravadas pelo servidor, nunca pelo cliente.
alter table public.recibos_ocorrencias
  add column if not exists reposicao_solicitada      boolean not null default false,
  add column if not exists reposicao_solicitada_em   timestamptz,
  add column if not exists reposicao_solicitada_por  text,
  add column if not exists reposicao_atendida        boolean not null default false,
  add column if not exists reposicao_atendida_em     timestamptz,
  add column if not exists reposicao_atendida_por    text;

alter table public.recibos_ocorrencias
  drop constraint if exists recibos_ocorrencias_reposicao_chk;
alter table public.recibos_ocorrencias
  add constraint recibos_ocorrencias_reposicao_chk
  check (not reposicao_atendida or reposicao_solicitada);

-- Pelo caminho comum (tabela), o cliente não grava autoria/data da reposição:
-- o gatilho de guarda preserva esses campos fora de marcar_reposicao (abaixo).
create or replace function public.trg_ocorrencia_reposicao_guard()
returns trigger language plpgsql as $org$
begin
  -- current_user só é 'authenticated'/'anon' quando a escrita vem direto do
  -- cliente; dentro de marcar_reposicao (security definer) é o dono da função.
  if current_user in ('authenticated', 'anon') then
    if tg_op = 'INSERT' then
      new.reposicao_solicitada := false;  new.reposicao_solicitada_em := null;
      new.reposicao_solicitada_por := null;
      new.reposicao_atendida := false;    new.reposicao_atendida_em := null;
      new.reposicao_atendida_por := null;
    else
      new.reposicao_solicitada := old.reposicao_solicitada;
      new.reposicao_solicitada_em := old.reposicao_solicitada_em;
      new.reposicao_solicitada_por := old.reposicao_solicitada_por;
      new.reposicao_atendida := old.reposicao_atendida;
      new.reposicao_atendida_em := old.reposicao_atendida_em;
      new.reposicao_atendida_por := old.reposicao_atendida_por;
    end if;
  end if;
  return new;
end;
$org$;

drop trigger if exists trg_recibos_ocorrencias_reposicao on public.recibos_ocorrencias;
create trigger trg_recibos_ocorrencias_reposicao
  before insert or update on public.recibos_ocorrencias
  for each row execute function public.trg_ocorrencia_reposicao_guard();

-- A reposição costuma ser acompanhada DEPOIS que o recibo já tem NF, quando a
-- RLS não deixa mais o campus editar a ocorrência. Em vez de abrir a tabela,
-- esta função altera SÓ os dois checks, e só para quem é do campus do recibo
-- (ou SANE/admin). security definer + search_path fixo.
create or replace function public.marcar_reposicao(
  p_ocorrencia_id bigint,
  p_solicitada    boolean,
  p_atendida      boolean
) returns public.recibos_ocorrencias
language plpgsql security definer set search_path = public
as $mr$
declare
  v_papel text := public.current_papel();
  v_nome  text;
  v_old   public.recibos_ocorrencias;
  v_new   public.recibos_ocorrencias;
  v_sol   boolean := coalesce(p_solicitada, false);
  v_ate   boolean := coalesce(p_atendida, false);
begin
  if auth.uid() is null or v_papel is null or v_papel not in ('campus','sane','admin') then
    raise exception 'Sem permissão para acompanhar reposição.' using errcode = '42501';
  end if;

  select o.* into v_old
    from public.recibos_ocorrencias o
    join public.recibos r on r.id = o.recibo_id
   where o.id = p_ocorrencia_id
     and r.deleted_at is null
     and (v_papel in ('sane','admin') or r.campus_id in (select public.current_campi()))
   for update of o;
  if not found then
    raise exception 'Ocorrência não encontrada ou fora do seu campus.' using errcode = '42501';
  end if;

  if v_ate and not v_sol then
    raise exception 'Só é possível marcar a reposição como atendida depois de solicitada.';
  end if;

  select coalesce(nome, email) into v_nome from public.perfis where id = auth.uid();

  update public.recibos_ocorrencias o set
    reposicao_solicitada     = v_sol,
    reposicao_solicitada_em  = case when not v_sol then null
                                    when v_old.reposicao_solicitada then v_old.reposicao_solicitada_em
                                    else now() end,
    reposicao_solicitada_por = case when not v_sol then null
                                    when v_old.reposicao_solicitada then v_old.reposicao_solicitada_por
                                    else v_nome end,
    reposicao_atendida       = v_ate,
    reposicao_atendida_em    = case when not v_ate then null
                                    when v_old.reposicao_atendida then v_old.reposicao_atendida_em
                                    else now() end,
    reposicao_atendida_por   = case when not v_ate then null
                                    when v_old.reposicao_atendida then v_old.reposicao_atendida_por
                                    else v_nome end
  where o.id = p_ocorrencia_id
  returning o.* into v_new;

  return v_new;
end;
$mr$;

revoke all on function public.marcar_reposicao(bigint, boolean, boolean) from public, anon;
grant execute on function public.marcar_reposicao(bigint, boolean, boolean) to authenticated;

-- vw_ocorrencias ganha as colunas de reposição (acrescentadas ao final, como
-- exige o create or replace view).
create or replace view public.vw_ocorrencias
with (security_invoker = on) as
select
  o.id,
  o.recibo_id,
  r.numero            as recibo_numero,
  r.data_recebimento,
  r.campus_id,
  ca.nome             as campus,
  r.grupo_id,
  g.numero_romano     as grupo,
  g.fornecedor_id,
  f.codigo            as fornecedor,
  f.razao_social      as fornecedor_nome,
  o.item_id,
  i.descricao         as item,
  i.codigo_catmat,
  coalesce(o.unidade, i.unidade) as unidade,
  o.tipo,
  o.quantidade,
  (o.quantidade * coalesce(
    (select p.preco_unitario from public.itens_precos p
      where p.item_id = o.item_id and p.vigencia_inicio <= r.data_recebimento
      order by p.vigencia_inicio desc limit 1),
    (select p.preco_unitario from public.itens_precos p
      where p.item_id = o.item_id order by p.vigencia_inicio asc limit 1),
    i.preco_unitario
  ))::numeric(14,2)   as valor_estimado,
  o.observacoes,
  o.situacao,
  o.data_notificacao,
  o.referencia,
  o.created_at,
  o.created_by_nome,
  o.reposicao_solicitada,
  o.reposicao_solicitada_em,
  o.reposicao_solicitada_por,
  o.reposicao_atendida,
  o.reposicao_atendida_em,
  o.reposicao_atendida_por
from public.recibos_ocorrencias o
join public.recibos r      on r.id = o.recibo_id and r.deleted_at is null
join public.campi ca       on ca.id = r.campus_id
join public.grupos g       on g.id = r.grupo_id
left join public.fornecedores f on f.id = g.fornecedor_id
join public.itens i        on i.id = o.item_id;

-- ---------------------------------------------------------------------
-- 38.3) Férias das nutricionistas
-- ---------------------------------------------------------------------
-- Quadro informativo para a SANE saber quando a nutricionista não estará
-- disponível e quem responde em seu lugar. Só quem cadastrou altera ou exclui
-- (admin também, para correções). LGPD: guarda o mínimo — nome, campus,
-- período e o contato do substituto.
create table if not exists public.ferias (
  id               bigserial primary key,
  user_id          uuid not null default auth.uid() references auth.users(id) on delete cascade,
  nome             text not null,
  campus_id        bigint references public.campi(id) on delete set null,
  inicio           date not null,
  fim              date not null,
  substituto_nome  text,
  substituto_email text not null,
  observacoes      text,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  constraint ferias_periodo_chk check (fim >= inicio and fim - inicio <= 120),
  constraint ferias_email_chk check (substituto_email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  constraint ferias_tamanhos_chk check (
    length(nome) <= 160 and length(coalesce(substituto_nome, '')) <= 160
    and length(substituto_email) <= 254 and length(coalesce(observacoes, '')) <= 1000)
);
create index if not exists idx_ferias_periodo on public.ferias(inicio, fim);
create index if not exists idx_ferias_user on public.ferias(user_id);
alter table public.ferias enable row level security;

-- Dono e nome vêm do servidor; campus precisa ser um dos campi do usuário
-- (SANE/admin podem registrar sem campus).
create or replace function public.trg_ferias_guard()
returns trigger language plpgsql security definer set search_path = public
as $fg$
declare v_papel text := public.current_papel();
begin
  if auth.uid() is not null then
    if tg_op = 'INSERT' then
      new.user_id := auth.uid();
    else
      new.user_id := old.user_id;
      new.created_at := old.created_at;
    end if;
    select coalesce(nome, email) into new.nome from public.perfis where id = new.user_id;
    if new.nome is null then
      raise exception 'Perfil não encontrado.' using errcode = '42501';
    end if;
    if new.campus_id is not null and v_papel not in ('sane','admin')
       and new.campus_id not in (select public.current_campi()) then
      raise exception 'Campus fora dos seus vínculos.' using errcode = '42501';
    end if;
  end if;
  new.substituto_email := lower(trim(new.substituto_email));
  new.updated_at := now();
  return new;
end;
$fg$;

drop trigger if exists trg_ferias_guard on public.ferias;
create trigger trg_ferias_guard
  before insert or update on public.ferias
  for each row execute function public.trg_ferias_guard();

drop policy if exists p_ferias_select on public.ferias;
create policy p_ferias_select on public.ferias for select to authenticated
  using (public.current_papel() in ('campus','sane','admin'));

drop policy if exists p_ferias_insert on public.ferias;
create policy p_ferias_insert on public.ferias for insert to authenticated
  with check (user_id = auth.uid() and public.current_papel() in ('campus','sane','admin'));

drop policy if exists p_ferias_update on public.ferias;
create policy p_ferias_update on public.ferias for update to authenticated
  using (user_id = auth.uid() or public.current_papel() = 'admin')
  with check (user_id = auth.uid() or public.current_papel() = 'admin');

drop policy if exists p_ferias_delete on public.ferias;
create policy p_ferias_delete on public.ferias for delete to authenticated
  using (user_id = auth.uid() or public.current_papel() = 'admin');

-- Auditoria (mesmo gatilho das tabelas operacionais)
drop trigger if exists trg_audit on public.recibos_ocorrencias;
create trigger trg_audit after insert or update or delete on public.recibos_ocorrencias
  for each row execute function public.fn_audit();
drop trigger if exists trg_audit on public.ferias;
create trigger trg_audit after insert or update or delete on public.ferias
  for each row execute function public.fn_audit();
