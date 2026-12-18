import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// Migração 38 (12/2026): valor do recibo, reposição nas ocorrências e férias.
// Usa a DDL real de recibos_ocorrencias e vw_recibo_item_valor do schema e
// simula só a identidade do Supabase (auth.uid, papel e campi do usuário).

const U_CAMPUS = "00000000-0000-0000-0000-00000000000a";
const U_OUTRO = "00000000-0000-0000-0000-00000000000b";
const U_SANE = "00000000-0000-0000-0000-00000000000c";

let db: PGlite;

async function como(uid: string, papel: string) {
  await db.exec(`reset role; set test.uid = '${uid}'; set test.papel = '${papel}'; set role authenticated;`);
}

beforeAll(async () => {
  db = new PGlite();
  const schema = readFileSync("supabase/schema.sql", "utf8");
  const pegar = (re: RegExp) => schema.match(re)![0];
  const ocorrencias = pegar(/create table if not exists public\.recibos_ocorrencias \([\s\S]*?\n\);/);
  const viewItemValor = pegar(/create or replace view public\.vw_recibo_item_valor[\s\S]*?join public\.itens i\s+on i\.id = ri\.item_id;/);

  await db.exec(`
    create role authenticated; create role anon;
    create schema auth;
    create table auth.users (id uuid primary key);
    create function auth.uid() returns uuid language sql stable as
      $$ select nullif(current_setting('test.uid', true), '')::uuid $$;
    create function public.current_papel() returns text language sql stable as
      $$ select nullif(current_setting('test.papel', true), '') $$;
    create table public.campi (id bigserial primary key, nome text);
    create table public.fornecedores (id bigserial primary key, codigo text, razao_social text);
    create table public.grupos (id bigserial primary key, nome text, numero_romano text, fornecedor_id bigint);
    create table public.itens (id bigserial primary key, grupo_id bigint, descricao text,
      codigo_catmat text, unidade text, preco_unitario numeric(14,4));
    create table public.itens_precos (id bigserial primary key, item_id bigint,
      preco_unitario numeric(14,4), vigencia_inicio date);
    create table public.recibos (id bigserial primary key, numero text, data_recebimento date,
      campus_id bigint, grupo_id bigint, deleted_at timestamptz);
    create table public.recibos_itens (id bigserial primary key, recibo_id bigint, item_id bigint,
      quantidade numeric(14,3), unidade text);
    create table public.perfis (id uuid primary key, nome text, email text, campus_id bigint);
    create function public.current_campi() returns setof bigint language sql stable as
      $$ select campus_id from public.perfis where id = auth.uid() $$;
    create function public.fn_audit() returns trigger language plpgsql as $$ begin return null; end $$;
    ${ocorrencias}
    ${viewItemValor}

    insert into auth.users values ('${U_CAMPUS}'), ('${U_OUTRO}'), ('${U_SANE}');
    insert into campi (nome) values ('Centro'), ('Tijuca I');
    insert into perfis values ('${U_CAMPUS}', 'Nutri Centro', null, 1),
                              ('${U_OUTRO}', 'Nutri Tijuca', null, 2),
                              ('${U_SANE}', 'Diogo', null, null);
    insert into grupos (nome, numero_romano) values ('Grupo I', 'I');
    insert into itens (grupo_id, descricao, unidade, preco_unitario) values (1, 'Arroz', 'kg', 5), (1, 'Feijão', 'kg', 8);
    insert into itens_precos (item_id, preco_unitario, vigencia_inicio) values (1, 5, '2026-01-01'), (2, 8, '2026-01-01');
    insert into recibos (numero, data_recebimento, campus_id, grupo_id) values ('R1', '2026-12-01', 1, 1);
    insert into recibos_itens (recibo_id, item_id, quantidade) values (1, 1, 10), (1, 2, 2.5);
    insert into recibos_ocorrencias (recibo_id, item_id, tipo, quantidade) values (1, 2, 'nao_entregue', 3);
  `);

  const mig = readFileSync("supabase/migrations/20261218_melhorias_sane_dez.sql", "utf8");
  await db.exec(mig);
  await db.exec(mig); // reaplicação idempotente
  await db.exec(`
    grant usage on schema public, auth to authenticated;
    grant select on all tables in schema public to authenticated;
    grant insert, update, delete on public.ferias, public.recibos_ocorrencias to authenticated;
    grant usage, select on all sequences in schema public to authenticated;
    alter table public.recibos_ocorrencias enable row level security;
    create policy p_sel on public.recibos_ocorrencias for select to authenticated using (true);
    create policy p_upd on public.recibos_ocorrencias for update to authenticated using (true) with check (true);
  `);
}, 30000);

afterAll(async () => {
  await db?.close();
});

describe("valor do recibo", () => {
  it("soma quantidade x preço vigente", async () => {
    const r = await db.query<{ valor_total: string }>("select valor_total from vw_recibo_total where recibo_id = 1");
    expect(Number(r.rows[0].valor_total)).toBe(70); // 10 x 5 + 2,5 x 8
  });
});

describe("reposição das ocorrências", () => {
  it("o campus do recibo marca solicitada e atendida, com autoria do servidor", async () => {
    await como(U_CAMPUS, "campus");
    await db.query("select marcar_reposicao(1, true, false)");
    await db.query("select marcar_reposicao(1, true, true)");
    await db.exec("reset role;");
    const r = await db.query<Record<string, unknown>>("select * from recibos_ocorrencias where id = 1");
    expect(r.rows[0].reposicao_solicitada).toBe(true);
    expect(r.rows[0].reposicao_atendida).toBe(true);
    expect(r.rows[0].reposicao_solicitada_por).toBe("Nutri Centro");
    expect(r.rows[0].reposicao_atendida_em).not.toBeNull();
  });

  it("não aceita atendida sem solicitada", async () => {
    await como(U_CAMPUS, "campus");
    await expect(db.query("select marcar_reposicao(1, false, true)")).rejects.toThrow(/depois de solicitada/);
    await db.exec("reset role;");
  });

  it("outro campus e o papel 'outros' não alteram", async () => {
    await como(U_OUTRO, "campus");
    await expect(db.query("select marcar_reposicao(1, false, false)")).rejects.toThrow(/fora do seu campus/);
    await como(U_OUTRO, "outros");
    await expect(db.query("select marcar_reposicao(1, false, false)")).rejects.toThrow(/Sem permissão/);
    await db.exec("reset role;");
  });

  it("escrita direta na tabela não forja a reposição", async () => {
    await como(U_SANE, "sane");
    await db.query("update recibos_ocorrencias set reposicao_atendida = false, reposicao_atendida_por = 'x' where id = 1");
    await db.exec("reset role;");
    const r = await db.query<Record<string, unknown>>("select reposicao_atendida, reposicao_atendida_por from recibos_ocorrencias where id = 1");
    expect(r.rows[0].reposicao_atendida).toBe(true);
    expect(r.rows[0].reposicao_atendida_por).toBe("Nutri Centro");
  });

  it("a SANE desmarca pela função", async () => {
    await como(U_SANE, "sane");
    await db.query("select marcar_reposicao(1, true, false)");
    await db.exec("reset role;");
    const r = await db.query<Record<string, unknown>>("select reposicao_atendida, reposicao_atendida_em from vw_ocorrencias where id = 1");
    expect(r.rows[0].reposicao_atendida).toBe(false);
    expect(r.rows[0].reposicao_atendida_em).toBeNull();
  });
});

describe("férias", () => {
  it("dono e nome vêm do servidor; só o dono edita e exclui", async () => {
    await como(U_CAMPUS, "campus");
    const ins = await db.query<{ id: number; user_id: string; nome: string }>(
      `insert into ferias (user_id, nome, campus_id, inicio, fim, substituto_email)
       values ('${U_OUTRO}', 'Forjado', 1, '2027-01-05', '2027-01-24', ' Sub@CP2.g12.br ')
       returning id, user_id, nome, substituto_email`
    );
    expect(ins.rows[0].user_id).toBe(U_CAMPUS);
    expect(ins.rows[0].nome).toBe("Nutri Centro");
    expect((ins.rows[0] as unknown as { substituto_email: string }).substituto_email).toBe("sub@cp2.g12.br");

    await como(U_OUTRO, "campus");
    expect((await db.query("select id from ferias")).rows).toHaveLength(1); // informativo para todos
    expect((await db.query("update ferias set fim = '2027-02-01' returning id")).rows).toHaveLength(0);
    expect((await db.query("delete from ferias returning id")).rows).toHaveLength(0);

    await como(U_CAMPUS, "campus");
    expect((await db.query("update ferias set fim = '2027-01-30' returning id")).rows).toHaveLength(1);
    await db.exec("reset role;");
  });

  it("rejeita campus alheio, período invertido e e-mail inválido", async () => {
    await como(U_CAMPUS, "campus");
    await expect(db.query(
      "insert into ferias (nome, campus_id, inicio, fim, substituto_email) values ('x', 2, '2027-03-01', '2027-03-10', 'a@b.br')"
    )).rejects.toThrow(/Campus fora/);
    await expect(db.query(
      "insert into ferias (nome, inicio, fim, substituto_email) values ('x', '2027-03-10', '2027-03-01', 'a@b.br')"
    )).rejects.toThrow();
    await expect(db.query(
      "insert into ferias (nome, inicio, fim, substituto_email) values ('x', '2027-03-01', '2027-03-10', 'nao-email')"
    )).rejects.toThrow();
    await db.exec("reset role;");
  });

  it("o papel 'outros' não vê nem cadastra", async () => {
    await como(U_OUTRO, "outros");
    expect((await db.query("select id from ferias")).rows).toHaveLength(0);
    await expect(db.query(
      "insert into ferias (nome, inicio, fim, substituto_email) values ('x', '2027-03-01', '2027-03-10', 'a@b.br')"
    )).rejects.toThrow();
    await db.exec("reset role;");
  });
});
