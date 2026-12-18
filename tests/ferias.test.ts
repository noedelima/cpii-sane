import { describe, expect, it } from "vitest";
import { ausentesNoDia, diasCorridos, gradeDoMes, periodosDoMes, validarFerias } from "../src/lib/ferias";

describe("gradeDoMes", () => {
  it("dezembro de 2026 comeca na terca e tem 5 semanas, como no SUAP", () => {
    const g = gradeDoMes(2026, 12);
    expect(g).toHaveLength(5);
    expect(g[0][2]).toMatchObject({ iso: "2026-12-01", doMes: true });
    expect(g[0][0]).toMatchObject({ iso: "2026-11-29", doMes: false, fimDeSemana: true });
    expect(g[4][4]).toMatchObject({ iso: "2026-12-31", doMes: true });
  });

  it("fevereiro de 2026 cabe em 4 semanas exatas", () => {
    const g = gradeDoMes(2026, 2);
    expect(g).toHaveLength(4);
    expect(g[0][0].iso).toBe("2026-02-01");
    expect(g[3][6].iso).toBe("2026-02-28");
  });
});

describe("ausencias", () => {
  const lista = [
    { id: 1, inicio: "2026-12-28", fim: "2027-01-15" },
    { id: 2, inicio: "2026-12-10", fim: "2026-12-12" },
  ];
  it("inclui o primeiro e o ultimo dia", () => {
    expect(ausentesNoDia(lista, "2026-12-28").map((p) => p.id)).toEqual([1]);
    expect(ausentesNoDia(lista, "2026-12-12").map((p) => p.id)).toEqual([2]);
    expect(ausentesNoDia(lista, "2026-12-13")).toEqual([]);
  });
  it("periodo que atravessa o ano aparece nos dois meses", () => {
    expect(periodosDoMes(lista, 2027, 1).map((p) => p.id)).toEqual([1]);
    expect(periodosDoMes(lista, 2026, 12).map((p) => p.id)).toEqual([2, 1]);
  });
  it("conta dias corridos", () => {
    expect(diasCorridos("2026-12-28", "2026-12-31")).toBe(4);
  });
});

describe("validarFerias", () => {
  const ok = { inicio: "2027-01-05", fim: "2027-01-24", substituto_email: "fulana@cp2.g12.br" };
  it("aceita um periodo valido", () => {
    expect(validarFerias(ok)).toBeNull();
  });
  it("recusa fim antes do inicio e e-mail invalido", () => {
    expect(validarFerias({ ...ok, fim: "2027-01-01" })).toMatch(/antes do início/);
    expect(validarFerias({ ...ok, substituto_email: "fulana" })).toMatch(/e-mail/);
  });
  it("avisa sobreposicao com outro periodo da mesma pessoa, exceto ele mesmo", () => {
    const meus = [{ id: 7, inicio: "2027-01-20", fim: "2027-02-05" }];
    expect(validarFerias(ok, meus)).toMatch(/sobrepõe/);
    expect(validarFerias(ok, meus, 7)).toBeNull();
  });
});
