import { describe, expect, it } from "vitest";
import { consolidarRecibos } from "../src/lib/consolidado-recibos";
import { gruposParaNF } from "../src/lib/grupos";

const campi = [
  { id: 1, nome: "Centro", sigla: "CCE" },
  { id: 2, nome: "Tijuca I", sigla: "CTI" },
  { id: 3, nome: "Niterói", sigla: "CNI" },
];

describe("consolidarRecibos", () => {
  const recibos = [
    { id: 10, numero: "R10", data_recebimento: "2026-12-02", campus_id: 1, grupo_id: 5 },
    { id: 11, numero: "R11", data_recebimento: "2026-12-09", campus_id: 2, grupo_id: 5 },
    { id: 12, numero: "R12", data_recebimento: "2026-12-03", campus_id: 1, grupo_id: 5 },
    { id: 20, numero: "R20", data_recebimento: "2026-12-05", campus_id: 3, grupo_id: 7 },
  ];
  const it_ = (recibo_id: number, item_id: number, quantidade: number, preco_unitario: number) => ({
    recibo_id, item_id, quantidade, preco_unitario,
    descricao: `Item ${item_id}`, codigo_catmat: null, unidade: "kg",
  });
  const itens = [
    it_(10, 100, 10.1, 4.37), it_(12, 100, 0.2, 4.37), it_(11, 100, 3, 4.37),
    it_(11, 101, 2, 12.5),
    it_(20, 300, 1, 99.99),
  ];
  const t = consolidarRecibos(recibos, itens, campi);

  it("gera uma tabela por grupo, em ordem", () => {
    expect(t.map((x) => x.grupo_id)).toEqual([5, 7]);
    expect(t[0].recibos.map((r) => r.numero)).toEqual(["R10", "R12", "R11"]);
    expect(t[0].periodo).toEqual({ inicio: "2026-12-02", fim: "2026-12-09" });
  });

  it("soma por campus nas colunas e no total, sem ruído de ponto flutuante", () => {
    const l = t[0].linhas[0];
    expect(l.porCampus).toEqual([10.3, 3, 0]);
    expect(l.total).toBe(13.3);
    expect(l.valor).toBe(58.12); // 13,3 x 4,37 = 58,121
  });

  it("total a pagar é a soma dos valores por item", () => {
    expect(t[0].totalPagar).toBe(58.12 + 25);
    expect(t[1].totalPagar).toBe(99.99);
  });

  it("preço diferente do mesmo item vira outra linha", () => {
    const x = consolidarRecibos(recibos.slice(0, 2), [it_(10, 100, 1, 4), it_(11, 100, 1, 5)], campi);
    expect(x[0].linhas.map((l) => l.preco_unitario)).toEqual([4, 5]);
  });

  it("recibo sem itens entra na lista com total zero", () => {
    const x = consolidarRecibos([recibos[0]], [], campi);
    expect(x[0].linhas).toEqual([]);
    expect(x[0].totalPagar).toBe(0);
  });
});

describe("gruposParaNF", () => {
  const g = [
    { id: 1, status: "vigente" },
    { id: 2, status: "encerrado" },
    { id: 3, status: "suspenso" },
  ];
  it("esconde encerrados", () => {
    expect(gruposParaNF(g, []).map((x) => x.id)).toEqual([1, 3]);
  });
  it("mantém o encerrado já vinculado à NF em edição", () => {
    expect(gruposParaNF(g, [2]).map((x) => x.id)).toEqual([1, 2, 3]);
  });
});
