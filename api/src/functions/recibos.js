const { app } = require("@azure/functions");
const { json, withAuth, qInt, qStr } = require("../shared/http");

const PAGE = 50;

// Lista paginada de recibos (espelha o RecibosView): filtros por número (ilike),
// campus, grupo, status e intervalo de data; ordenada por data e id desc; com
// total exato e o valor de cada recibo (vw_recibo_total). RLS do usuário.
const DATA = /^\d{4}-\d{2}-\d{2}$/;
app.http("recibos", {
  methods: ["GET"],
  authLevel: "anonymous",
  route: "recibos",
  handler: withAuth(async ({ request, db }) => {
    const page = qInt(request, "page", 0);
    const busca = qStr(request, "busca");
    const campus = qStr(request, "campus");
    const grupo = qStr(request, "grupo");
    const status = qStr(request, "status");
    const excluidos = qStr(request, "excluidos");
    const de = qStr(request, "de");
    const ate = qStr(request, "ate");
    if ((de && !DATA.test(de)) || (ate && !DATA.test(ate))) {
      return json(400, { error: "Data inválida (use AAAA-MM-DD)." });
    }

    let q = "recibos?select=*,campi(nome),grupos(nome)&order=data_recebimento.desc,id.desc";
    q += `&limit=${PAGE}&offset=${page * PAGE}`;
    if (busca) q += `&numero=ilike.*${encodeURIComponent(busca)}*`;
    if (campus) q += `&campus_id=eq.${encodeURIComponent(campus)}`;
    if (grupo) q += `&grupo_id=eq.${encodeURIComponent(grupo)}`;
    if (status) q += `&status=eq.${encodeURIComponent(status)}`;
    if (de) q += `&data_recebimento=gte.${de}`;
    if (ate) q += `&data_recebimento=lte.${ate}`;
    q += excluidos ? "&deleted_at=not.is.null" : "&deleted_at=is.null";

    const r = await db(q, { count: true });
    if (!r.ok) return json(500, { error: r.error });
    const rows = r.data || [];

    // Valor de cada recibo da página. Se a view ainda não existir no banco
    // (migração 38 pendente), a lista segue sem o valor em vez de falhar.
    const valores = new Map();
    let comValor = false;
    const ids = rows.map((x) => Number(x.id)).filter(Number.isFinite);
    if (ids.length) {
      const v = await db(`vw_recibo_total?select=recibo_id,valor_total&recibo_id=in.(${ids.join(",")})`);
      comValor = v.ok;
      if (v.ok) for (const x of v.data || []) valores.set(Number(x.recibo_id), Number(x.valor_total));
    }
    const data = rows.map((x) => ({
      ...x,
      // recibo sem itens não aparece na view: vale 0
      valor_total: comValor ? valores.get(Number(x.id)) ?? 0 : null,
    }));
    return json(200, { data, total: r.count || 0 });
  }),
});
