// Gera um "Consolidado de recibos" de exemplo, com dados ficticios, usando os
// MESMOS modulos do sistema. Serve para conferir o layout a olho (15 campi em
// A4 paisagem), o que teste unitario nao cobre.
//
//   npx vite-node scripts/gera-consolidado-exemplo.ts -- <arquivo-de-saida.pdf>
//
// Nao faz parte do app: nao e importado por nenhuma tela.
import fs from "node:fs";
import path from "node:path";
import { consolidarRecibos } from "@/lib/consolidado-recibos";
import { montarPdfConsolidadoRecibos } from "@/lib/pdf-consolidado-recibos";

const saida = process.argv[2] ?? "consolidado-exemplo.pdf";

const nomes: [string, string][] = [
  ["Centro", "CCE"], ["Duque de Caxias", "CDC"], ["Engenho Novo I", "CENI"], ["Engenho Novo II", "CENII"],
  ["Humaitá I", "CHUI"], ["Humaitá II", "CHUII"], ["Niterói", "CNI"], ["Realengo I", "CREI"],
  ["Realengo II", "CREII"], ["Realengo III", "CREIII"], ["São Cristóvão I", "CSCI"], ["São Cristóvão II", "CSCII"],
  ["São Cristóvão III", "CSCIII"], ["Tijuca I", "CTI"], ["Tijuca II", "CTII"],
];
const campi = nomes.map(([nome, sigla], i) => ({ id: i + 1, nome, sigla }));
const itensCat = [
  "Abobrinha italiana", "Alface crespa", "Banana prata", "Batata inglesa lavada", "Cebola branca",
  "Cenoura sem folhas", "Chuchu", "Laranja pera", "Maçã nacional", "Mamão formosa", "Melancia",
  "Repolho verde", "Tomate tipo salada", "Pimentão verde", "Aipim descascado e congelado",
];
const recibos = campi.flatMap((c, i) =>
  [0, 1].map((k) => ({
    id: i * 10 + k,
    numero: `${String(100 + i * 2 + k)}/2026`,
    data_recebimento: `2026-12-${String(2 + k * 7).padStart(2, "0")}`,
    campus_id: c.id,
    grupo_id: 1,
  }))
);
const itens = recibos.flatMap((r) =>
  itensCat.map((d, j) => ({
    recibo_id: r.id,
    item_id: j + 1,
    descricao: d,
    codigo_catmat: String(200000 + j),
    unidade: j % 3 ? "kg" : "un",
    quantidade: ((r.id * 7 + j * 13) % 40) + (j % 2 ? 0.5 : 0),
    preco_unitario: 2.5 + j * 0.85,
  }))
);

const tabelas = consolidarRecibos(recibos, itens, campi);
const { doc } = montarPdfConsolidadoRecibos({
  tabelas,
  grupos: new Map([[1, { nome: "Grupo I - Hortifruti A", numero_ata: "12/2026", numero_tc: "34/2026",
    fornecedor: { codigo: "EXEMPLO", razao_social: "Fornecedor Exemplo Ltda.", cnpj: "00.000.000/0001-00" } }]]),
  campi,
  campusNome: new Map(campi.map((c) => [c.id, c.nome])),
  emitidoPor: "Usuário de teste",
  logoDataUrl: null,
});
fs.writeFileSync(path.resolve(saida), Buffer.from(doc.output("arraybuffer")));
console.log("ok:", saida);
