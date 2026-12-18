// PDF "Consolidado de recibos": uma página (ou mais) por grupo contratado, em
// A4 paisagem, com as quantidades de cada item por campus, o total, o valor
// unitário, o valor a pagar por item e uma linha mesclada com o total a pagar.
import { jsPDF } from "jspdf";
import autoTable, { type CellDef, type RowInput } from "jspdf-autotable";
import { fmtDate, fmtMoney, fmtQtd } from "@/lib/format";
import type { CampusColuna, TabelaGrupo } from "@/lib/consolidado-recibos";

export interface GrupoInfo {
  nome: string;
  numero_ata: string | null;
  numero_tc: string | null;
  fornecedor: { codigo: string; razao_social: string; cnpj: string | null } | null;
}

export interface ConsolidadoParams {
  tabelas: TabelaGrupo[];
  grupos: Map<number, GrupoInfo>;
  campi: CampusColuna[];
  campusNome: Map<number, string>;
  emitidoPor: string;
  logoDataUrl: string | null;
  cabecalho?: { orgao: string; setor1: string; setor2: string };
}

const M = 10;
const AZUL: [number, number, number] = [30, 58, 138];

export function montarPdfConsolidadoRecibos(p: ConsolidadoParams): { doc: jsPDF; filename: string } {
  const doc = new jsPDF({ unit: "mm", format: "a4", orientation: "landscape" });
  const W = doc.internal.pageSize.getWidth();
  const H = doc.internal.pageSize.getHeight();
  const cab = p.cabecalho ?? {
    orgao: "COLÉGIO PEDRO II",
    setor1: "Pró-Reitoria de Administração — PROAD",
    setor2: "Seção de Alimentação e Nutrição — SANE",
  };
  const fimTabela = () => (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY;

  // larguras: item + campi + total + unitário + valor = área útil
  const nCampi = p.campi.length;
  const wTotal = 15;
  const wUnit = 17;
  const wValor = 22;
  const wCampus = Math.min(12, Math.max(9, (W - 2 * M - 58 - wTotal - wUnit - wValor) / Math.max(1, nCampi)));
  const wItem = W - 2 * M - nCampi * wCampus - wTotal - wUnit - wValor;
  const nCols = 1 + nCampi + 3;

  p.tabelas.forEach((t, idx) => {
    if (idx > 0) doc.addPage();
    const g = p.grupos.get(t.grupo_id);

    if (p.logoDataUrl) doc.addImage(p.logoDataUrl, "PNG", M, 8, 18, 14.6, "logo", "FAST");
    doc.setFont("helvetica", "bold").setFontSize(12).setTextColor(0);
    doc.text(cab.orgao, W / 2, 12, { align: "center" });
    doc.setFont("helvetica", "normal").setFontSize(8.5);
    doc.text(`${cab.setor1} · ${cab.setor2}`, W / 2, 16.5, { align: "center" });
    doc.setDrawColor(...AZUL).setLineWidth(0.5);
    doc.line(M, 24, W - M, 24);
    doc.setFont("helvetica", "bold").setFontSize(11);
    doc.text("CONSOLIDADO DE RECIBOS PARA PAGAMENTO", W / 2, 30, { align: "center" });

    const periodo = t.periodo
      ? t.periodo.inicio === t.periodo.fim
        ? fmtDate(t.periodo.inicio)
        : `${fmtDate(t.periodo.inicio)} a ${fmtDate(t.periodo.fim)}`
      : "—";
    const contrato = [g?.numero_ata ? `Ata ${g.numero_ata}` : "", g?.numero_tc ? `TC ${g.numero_tc}` : ""]
      .filter(Boolean)
      .join(" · ");
    autoTable(doc, {
      startY: 33,
      theme: "plain",
      styles: { font: "helvetica", fontSize: 8.5, cellPadding: 0.8 },
      columnStyles: { 0: { fontStyle: "bold", cellWidth: 26 }, 2: { fontStyle: "bold", cellWidth: 36 } },
      margin: { left: M, right: M },
      body: [
        [
          "Grupo:",
          g?.nome ?? `#${t.grupo_id}`,
          "Período dos recibos:",
          periodo,
        ],
        [
          "Fornecedor:",
          g?.fornecedor ? `${g.fornecedor.razao_social} (${g.fornecedor.codigo})` : "—",
          "CNPJ:",
          g?.fornecedor?.cnpj ?? "—",
        ],
        ["Contrato:", contrato || "—", "Recibos:", String(t.recibos.length)],
      ],
    });

    const qtdCel = (v: number) => (v ? fmtQtd(v) : "");
    const body: RowInput[] = t.linhas.map((l) => [
      `${l.descricao}${l.unidade ? ` (${l.unidade})` : ""}`,
      ...l.porCampus.map(qtdCel),
      fmtQtd(l.total),
      fmtMoney(l.preco_unitario),
      fmtMoney(l.valor),
    ]);
    if (!body.length) {
      body.push([{ content: "Os recibos selecionados não têm itens lançados.", colSpan: nCols, styles: { halign: "center" } }]);
    }
    const linhaTotal: CellDef = {
      content: `TOTAL A PAGAR: ${fmtMoney(t.totalPagar)}`,
      colSpan: nCols,
      styles: { halign: "right", fontStyle: "bold", fontSize: 9.5, fillColor: [226, 232, 240], textColor: 20 },
    };
    body.push([linhaTotal]);

    const colunas: Record<number, { cellWidth: number; halign?: "left" | "center" | "right" }> = {
      0: { cellWidth: wItem },
    };
    for (let i = 0; i < nCampi; i++) colunas[1 + i] = { cellWidth: wCampus, halign: "right" };
    colunas[1 + nCampi] = { cellWidth: wTotal, halign: "right" };
    colunas[2 + nCampi] = { cellWidth: wUnit, halign: "right" };
    colunas[3 + nCampi] = { cellWidth: wValor, halign: "right" };

    autoTable(doc, {
      startY: fimTabela() + 2,
      head: [["Item", ...p.campi.map((c) => c.sigla), "Total", "Valor unit.", "Valor total"]],
      body,
      theme: "grid",
      styles: { font: "helvetica", fontSize: 6.8, cellPadding: 0.9, overflow: "linebreak", lineColor: [203, 213, 225] },
      headStyles: { fillColor: AZUL, textColor: 255, fontSize: 6.8, halign: "center", valign: "middle" },
      alternateRowStyles: { fillColor: [248, 250, 252] },
      columnStyles: colunas,
      margin: { left: M, right: M, bottom: 14 },
      didParseCell: (d) => {
        // destaca a coluna "Total" (soma dos campi)
        if (d.section === "body" && d.column.index === 1 + nCampi && d.row.index < t.linhas.length) {
          d.cell.styles.fontStyle = "bold";
        }
      },
    });

    // legenda das siglas
    let y = fimTabela() + 4;
    doc.setFont("helvetica", "normal").setFontSize(6.8).setTextColor(90);
    const legenda = doc.splitTextToSize(
      "Campi: " + p.campi.map((c) => `${c.sigla} = ${c.nome}`).join(" · "),
      W - 2 * M
    ) as string[];
    if (y + legenda.length * 3 > H - 14) {
      doc.addPage();
      y = 14;
    }
    doc.text(legenda, M, y);
    y += legenda.length * 3 + 3;
    doc.setTextColor(0);

    // recibos incluídos
    if (y + 16 > H - 14) {
      doc.addPage();
      y = 14;
    }
    doc.setFont("helvetica", "bold").setFontSize(8.5);
    doc.text(`Recibos incluídos (${t.recibos.length})`, M, y);
    autoTable(doc, {
      startY: y + 1.5,
      head: [["Recibo", "Campus", "Data", "Recibo", "Campus", "Data"]],
      body: pares(t.recibos.map((r) => [r.numero, p.campusNome.get(r.campus_id) ?? "—", fmtDate(r.data_recebimento)])),
      theme: "grid",
      styles: { font: "helvetica", fontSize: 7, cellPadding: 0.8 },
      headStyles: { fillColor: AZUL, textColor: 255, fontSize: 7 },
      margin: { left: M, right: M, bottom: 14 },
    });
  });

  const pages = doc.getNumberOfPages();
  for (let i = 1; i <= pages; i++) {
    doc.setPage(i);
    doc.setFont("helvetica", "normal").setFontSize(7).setTextColor(130);
    doc.text(
      `Consolidado gerado no Portal da Nutrição em ${new Date().toLocaleString("pt-BR")}` +
        (p.emitidoPor ? ` por ${p.emitidoPor}` : "") +
        " · valores pelo preço vigente na data de cada recibo",
      M,
      H - 6
    );
    doc.text(`Página ${i} de ${pages}`, W - M, H - 6, { align: "right" });
    doc.setTextColor(0);
  }

  const hoje = new Date().toISOString().slice(0, 10);
  const sufixo =
    p.tabelas.length === 1
      ? (p.grupos.get(p.tabelas[0].grupo_id)?.nome ?? "grupo").normalize("NFD").replace(/[^a-zA-Z0-9]+/g, "_")
      : `${p.tabelas.length}_grupos`;
  return { doc, filename: `consolidado-recibos-${sufixo}-${hoje}.pdf` };
}

// duas colunas de recibos lado a lado, para a lista ocupar metade das páginas
function pares(linhas: string[][]): string[][] {
  const out: string[][] = [];
  const meio = Math.ceil(linhas.length / 2);
  for (let i = 0; i < meio; i++) {
    out.push([...linhas[i], ...(linhas[i + meio] ?? ["", "", ""])]);
  }
  return out.length ? out : [["—", "—", "—", "", "", ""]];
}
