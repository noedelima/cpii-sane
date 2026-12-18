// Relatório de reposições solicitadas e não atendidas, por grupo contratado:
// base documental para instruir eventual PAR/PAAR contra o fornecedor.
import { jsPDF } from "jspdf";
import autoTable from "jspdf-autotable";
import { fmtDate, fmtMoney, fmtQtd } from "@/lib/format";

export interface ReposicaoPendente {
  grupo_id: number;
  grupo: string | null;
  fornecedor: string | null;
  fornecedor_nome: string | null;
  data_recebimento: string;
  recibo_numero: string;
  campus: string;
  item: string;
  codigo_catmat: string | null;
  unidade: string;
  tipo: "nao_entregue" | "devolvido";
  quantidade: number;
  valor_estimado: number;
  observacoes: string | null;
  reposicao_solicitada_em: string | null;
  reposicao_solicitada_por: string | null;
}

export interface ReposicaoParams {
  linhas: ReposicaoPendente[];
  filtros: string; // descrição dos filtros aplicados, para o cabeçalho
  emitidoPor: string;
  logoDataUrl: string | null;
  cabecalho?: { orgao: string; setor1: string; setor2: string };
}

const M = 12;
const AZUL: [number, number, number] = [30, 58, 138];

export function montarPdfReposicaoPendente(p: ReposicaoParams): { doc: jsPDF; filename: string } {
  const doc = new jsPDF({ unit: "mm", format: "a4", orientation: "landscape" });
  const W = doc.internal.pageSize.getWidth();
  const H = doc.internal.pageSize.getHeight();
  const cab = p.cabecalho ?? {
    orgao: "COLÉGIO PEDRO II",
    setor1: "Pró-Reitoria de Administração — PROAD",
    setor2: "Seção de Alimentação e Nutrição — SANE",
  };
  const fim = () => (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY;

  if (p.logoDataUrl) doc.addImage(p.logoDataUrl, "PNG", M, 8, 18, 14.6, "logo", "FAST");
  doc.setFont("helvetica", "bold").setFontSize(12).setTextColor(0);
  doc.text(cab.orgao, W / 2, 12, { align: "center" });
  doc.setFont("helvetica", "normal").setFontSize(8.5);
  doc.text(`${cab.setor1} · ${cab.setor2}`, W / 2, 16.5, { align: "center" });
  doc.setDrawColor(...AZUL).setLineWidth(0.5);
  doc.line(M, 24, W - M, 24);
  doc.setFont("helvetica", "bold").setFontSize(11);
  doc.text("REPOSIÇÕES SOLICITADAS E NÃO ATENDIDAS", W / 2, 30, { align: "center" });
  doc.setFont("helvetica", "normal").setFontSize(8.5);
  doc.text("Subsídio para eventual Processo de Apuração de Responsabilidade (PAR/PAAR)", W / 2, 35, { align: "center" });
  doc.setFontSize(8).setTextColor(90);
  doc.text(doc.splitTextToSize(`Filtros: ${p.filtros || "nenhum"}`, W - 2 * M) as string[], M, 41);
  doc.setTextColor(0);

  let y = 46;
  const porGrupo = new Map<number, ReposicaoPendente[]>();
  for (const l of p.linhas) {
    const arr = porGrupo.get(l.grupo_id) ?? [];
    arr.push(l);
    porGrupo.set(l.grupo_id, arr);
  }

  if (!porGrupo.size) {
    doc.setFontSize(10);
    doc.text("Nenhuma reposição pendente para os filtros escolhidos.", M, y + 4);
  }

  for (const linhas of porGrupo.values()) {
    const g = linhas[0];
    const total = linhas.reduce((a, l) => a + l.valor_estimado, 0);
    if (y + 30 > H - 14) {
      doc.addPage();
      y = 14;
    }
    doc.setFont("helvetica", "bold").setFontSize(9.5);
    doc.text(
      `Grupo ${g.grupo ?? "—"} · ${g.fornecedor_nome ?? g.fornecedor ?? "fornecedor não informado"}`,
      M,
      y
    );
    autoTable(doc, {
      startY: y + 1.5,
      head: [["Data", "Recibo", "Campus", "Item", "Ocorrência", "Qtd", "Valor est.", "Solicitada em", "Por", "Observação"]],
      body: linhas.map((l) => [
        fmtDate(l.data_recebimento),
        l.recibo_numero,
        l.campus,
        `${l.codigo_catmat ? l.codigo_catmat + " — " : ""}${l.item}`,
        l.tipo === "nao_entregue" ? "Não entregue" : "Devolvido",
        `${fmtQtd(l.quantidade)} ${l.unidade}`,
        fmtMoney(l.valor_estimado),
        l.reposicao_solicitada_em ? new Date(l.reposicao_solicitada_em).toLocaleDateString("pt-BR") : "—",
        l.reposicao_solicitada_por ?? "—",
        l.observacoes ?? "",
      ]),
      foot: [[
        { content: `${linhas.length} ocorrência(s) pendente(s) · valor estimado`, colSpan: 6, styles: { halign: "right" } },
        { content: fmtMoney(total), styles: { halign: "right" } },
        { content: "", colSpan: 3 },
      ]],
      theme: "grid",
      styles: { font: "helvetica", fontSize: 7.2, cellPadding: 1, overflow: "linebreak" },
      headStyles: { fillColor: AZUL, textColor: 255, fontSize: 7.2 },
      footStyles: { fillColor: [226, 232, 240], textColor: 20, fontStyle: "bold" },
      columnStyles: {
        0: { cellWidth: 17 },
        1: { cellWidth: 18 },
        2: { cellWidth: 26 },
        4: { cellWidth: 19 },
        5: { cellWidth: 20, halign: "right" },
        6: { cellWidth: 21, halign: "right" },
        7: { cellWidth: 19 },
        8: { cellWidth: 28 },
        9: { cellWidth: 45 },
      },
      margin: { left: M, right: M, bottom: 14 },
    });
    y = fim() + 8;
  }

  const pages = doc.getNumberOfPages();
  for (let i = 1; i <= pages; i++) {
    doc.setPage(i);
    doc.setFont("helvetica", "normal").setFontSize(7).setTextColor(130);
    doc.text(
      `Gerado no Portal da Nutrição em ${new Date().toLocaleString("pt-BR")}` +
        (p.emitidoPor ? ` por ${p.emitidoPor}` : "") +
        " · valor estimado pelo preço vigente na data do recibo",
      M,
      H - 6
    );
    doc.text(`Página ${i} de ${pages}`, W - M, H - 6, { align: "right" });
    doc.setTextColor(0);
  }
  return { doc, filename: `reposicoes-pendentes-${new Date().toISOString().slice(0, 10)}.pdf` };
}
