// Calendario de ferias da equipe: grade do mes, quem esta ausente em cada dia
// e validacao do periodo. Modulo puro (sem Vue nem Supabase), com testes.
// Datas sempre como texto AAAA-MM-DD, para nao sofrer com fuso horario.

export interface PeriodoFerias {
  id: number;
  user_id: string;
  nome: string;
  campus_id: number | null;
  inicio: string;
  fim: string;
  // Contato que a SANE (Reitoria) procura durante as ferias, para questoes
  // administrativas de rotina. Nao e substituto: o nome "substituto_*" ficou
  // so nas colunas do banco, para nao exigir migracao.
  substituto_nome: string | null;
  substituto_email: string;
  observacoes: string | null;
}

export interface DiaGrade {
  iso: string;
  dia: number;
  doMes: boolean;
  fimDeSemana: boolean;
}

const pad = (n: number) => String(n).padStart(2, "0");
export const isoDe = (ano: number, mes: number, dia: number) => `${ano}-${pad(mes)}-${pad(dia)}`;

/** Hoje no fuso do navegador, como AAAA-MM-DD. */
export function hojeIso(d = new Date()): string {
  return isoDe(d.getFullYear(), d.getMonth() + 1, d.getDate());
}

/** Semanas (domingo a sabado) que cobrem o mes; mes de 1 a 12. */
export function gradeDoMes(ano: number, mes: number): DiaGrade[][] {
  const primeiro = new Date(Date.UTC(ano, mes - 1, 1));
  const inicio = new Date(primeiro);
  inicio.setUTCDate(1 - primeiro.getUTCDay());
  const semanas: DiaGrade[][] = [];
  const cursor = new Date(inicio);
  do {
    const semana: DiaGrade[] = [];
    for (let i = 0; i < 7; i++) {
      semana.push({
        iso: isoDe(cursor.getUTCFullYear(), cursor.getUTCMonth() + 1, cursor.getUTCDate()),
        dia: cursor.getUTCDate(),
        doMes: cursor.getUTCMonth() === mes - 1,
        fimDeSemana: i === 0 || i === 6,
      });
      cursor.setUTCDate(cursor.getUTCDate() + 1);
    }
    semanas.push(semana);
  } while (cursor.getUTCMonth() === mes - 1);
  return semanas;
}

/** Periodos que cobrem o dia. */
export function ausentesNoDia<T extends { inicio: string; fim: string }>(lista: T[], iso: string): T[] {
  return lista.filter((p) => p.inicio <= iso && iso <= p.fim);
}

/** Periodos que tocam o mes (para a lista abaixo do calendario). */
export function periodosDoMes<T extends { inicio: string; fim: string }>(lista: T[], ano: number, mes: number): T[] {
  const ini = isoDe(ano, mes, 1);
  const fim = isoDe(ano, mes, new Date(Date.UTC(ano, mes, 0)).getUTCDate());
  return lista
    .filter((p) => p.inicio <= fim && p.fim >= ini)
    .sort((a, b) => a.inicio.localeCompare(b.inicio));
}

/** Dias corridos do periodo, contando o primeiro e o ultimo. */
export function diasCorridos(inicio: string, fim: string): number {
  const a = Date.parse(inicio + "T00:00:00Z");
  const b = Date.parse(fim + "T00:00:00Z");
  return Math.round((b - a) / 86_400_000) + 1;
}

const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

/** Mensagem de erro do formulario, ou null se estiver valido (espelha o banco). */
export function validarFerias(
  f: { inicio: string; fim: string; substituto_email: string },
  outros: { id?: number; inicio: string; fim: string }[] = [],
  idAtual?: number
): string | null {
  if (!f.inicio || !f.fim) return "Informe o início e o fim das férias.";
  if (f.fim < f.inicio) return "O fim não pode ser antes do início.";
  if (diasCorridos(f.inicio, f.fim) > 121) return "Período muito longo: registre no máximo 120 dias por vez.";
  if (!EMAIL.test(f.substituto_email.trim())) return "Informe um e-mail de contato válido para a SANE durante as férias.";
  const choque = outros.find((o) => o.id !== idAtual && o.inicio <= f.fim && f.inicio <= o.fim);
  if (choque) return "Este período se sobrepõe a outro que você já cadastrou.";
  return null;
}
