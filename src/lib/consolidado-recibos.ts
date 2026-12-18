// Consolidação de recibos para pagamento: uma tabela por grupo contratado,
// com uma linha por item e uma coluna por campus.
//
//   A: item | B..: quantidade por campus | Total | Valor unitário | Total x unitário
//
// Módulo puro (sem Vue nem Supabase) para ser testado. O preço é o vigente na
// data de cada recibo (vw_recibo_item_valor). Pela regra da SANE o reajuste só
// vale para entregas posteriores, então os recibos de um mesmo pagamento têm um
// preço por item; se ainda assim aparecerem dois, o item vira duas linhas (uma
// por preço) para o total não esconder a diferença.

export interface ReciboConsolidar {
  id: number;
  numero: string;
  data_recebimento: string;
  campus_id: number;
  grupo_id: number;
}

export interface ItemValorConsolidar {
  recibo_id: number;
  item_id: number;
  descricao: string;
  codigo_catmat: string | null;
  unidade: string | null;
  quantidade: number;
  preco_unitario: number;
}

export interface CampusColuna {
  id: number;
  nome: string;
  sigla: string;
}

export interface LinhaConsolidada {
  item_id: number;
  descricao: string;
  codigo_catmat: string | null;
  unidade: string;
  porCampus: number[]; // na ordem de `campi`
  total: number;
  preco_unitario: number;
  valor: number; // total x preço, arredondado ao centavo
}

export interface TabelaGrupo {
  grupo_id: number;
  recibos: ReciboConsolidar[];
  linhas: LinhaConsolidada[];
  totalPagar: number;
  periodo: { inicio: string; fim: string } | null;
}

const centavos = (v: number) => Math.round(v * 100) / 100;
// soma de quantidades sem o ruído de ponto flutuante (até 4 casas)
const qtd = (v: number) => Math.round(v * 10000) / 10000;

export function consolidarRecibos(
  recibos: ReciboConsolidar[],
  itens: ItemValorConsolidar[],
  campi: CampusColuna[]
): TabelaGrupo[] {
  const colunaDoCampus = new Map(campi.map((c, i) => [c.id, i]));
  const reciboPorId = new Map(recibos.map((r) => [r.id, r]));
  const grupos = new Map<number, { recibos: ReciboConsolidar[]; linhas: Map<string, LinhaConsolidada> }>();

  for (const r of recibos) {
    let g = grupos.get(r.grupo_id);
    if (!g) {
      g = { recibos: [], linhas: new Map() };
      grupos.set(r.grupo_id, g);
    }
    g.recibos.push(r);
  }

  for (const it of itens) {
    const r = reciboPorId.get(it.recibo_id);
    if (!r) continue;
    const col = colunaDoCampus.get(r.campus_id);
    if (col === undefined) {
      throw new Error(`O recibo ${r.numero} é de um campus fora da lista de colunas.`);
    }
    const g = grupos.get(r.grupo_id)!;
    const preco = Number(it.preco_unitario) || 0;
    const chave = `${it.item_id}|${preco.toFixed(4)}`;
    let l = g.linhas.get(chave);
    if (!l) {
      l = {
        item_id: it.item_id,
        descricao: it.descricao,
        codigo_catmat: it.codigo_catmat,
        unidade: it.unidade ?? "",
        porCampus: campi.map(() => 0),
        total: 0,
        preco_unitario: preco,
        valor: 0,
      };
      g.linhas.set(chave, l);
    }
    const q = Number(it.quantidade) || 0;
    l.porCampus[col] = qtd(l.porCampus[col] + q);
    l.total = qtd(l.total + q);
  }

  const out: TabelaGrupo[] = [];
  for (const [grupo_id, g] of grupos) {
    const linhas = [...g.linhas.values()]
      .map((l) => ({ ...l, valor: centavos(l.total * l.preco_unitario) }))
      .sort((a, b) => a.item_id - b.item_id || a.preco_unitario - b.preco_unitario);
    const datas = g.recibos.map((r) => r.data_recebimento.slice(0, 10)).sort();
    out.push({
      grupo_id,
      recibos: [...g.recibos].sort(
        (a, b) => a.data_recebimento.localeCompare(b.data_recebimento) || a.numero.localeCompare(b.numero)
      ),
      linhas,
      totalPagar: centavos(linhas.reduce((a, l) => a + l.valor, 0)),
      periodo: datas.length ? { inicio: datas[0], fim: datas[datas.length - 1] } : null,
    });
  }
  return out.sort((a, b) => a.grupo_id - b.grupo_id);
}
