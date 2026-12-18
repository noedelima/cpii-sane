<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from "vue";
import { RouterLink, useRoute, useRouter } from "vue-router";
import { supabase } from "@/lib/supabase";
import { useAuthStore } from "@/stores/auth";
import { fmtDate, fmtMoney } from "@/lib/format";
import { getDiasRecibo } from "@/lib/config";
import { avisoDataRecibo, listarDias, semRestricao } from "@/lib/dias-semana";
import ArquivoUpload from "@/components/ArquivoUpload.vue";
import type { Campus, Grupo, Item, NotaFiscal, Recibo } from "@/types/database";

interface LinhaItem {
  id?: number;
  item_id: number;
  descricao: string;
  unidade: string;
  quantidade: number;
  preco_unitario: number;
}

/** Anexo adicional (alem do PDF principal do recibo). */
interface AnexoRow {
  id?: number;
  link_pdf: string;
  descricao: string | null;
}

/** Item nao entregue ou devolvido: base das notificacoes ao fornecedor. */
interface OcorrenciaRow {
  id?: number;
  item_id: number;
  tipo: "nao_entregue" | "devolvido";
  quantidade: number;
  unidade: string | null;
  observacoes: string | null;
  situacao: string;
  reposicao_solicitada?: boolean;
  reposicao_solicitada_em?: string | null;
  reposicao_solicitada_por?: string | null;
  reposicao_atendida?: boolean;
  reposicao_atendida_em?: string | null;
  reposicao_atendida_por?: string | null;
  _descricao?: string;
  _salvandoRepo?: boolean;
}

const route = useRoute();
const router = useRouter();
const auth = useAuthStore();

const reciboId = computed(() => (route.params.id ? Number(route.params.id) : null));
const editMode = computed(() => reciboId.value != null);

const campi = ref<Campus[]>([]);
const grupos = ref<Grupo[]>([]);
const itensDoGrupo = ref<Item[]>([]);

const numero = ref("");
const dataRecebimento = ref(new Date().toISOString().slice(0, 10));

// Dias da semana aceitos na data do pedido (configuravel). O bloqueio de
// verdade e o gatilho no banco; aqui a tela avisa antes de tentar salvar.
const diasPermitidos = ref<number[]>([0, 1, 2, 3, 4, 5, 6]);
/** SANE e admin resolvem excecoes: para eles o aviso e informativo. */
const diaBloqueia = computed(() => !auth.isSane);
const avisoData = computed(() =>
  avisoDataRecibo(dataRecebimento.value, diasPermitidos.value)
);
const campusId = ref<number | null>(null);
const grupoId = ref<number | null>(null);
const observacoes = ref("");
const linkPdf = ref<string | null>(null);
const status = ref<Recibo["status"]>("pendente");
const responsavelNome = ref<string | null>(null);
const criadoEm = ref<string | null>(null);
const atualizadoEm = ref<string | null>(null);
const dataHora = (ts: string | null) => (ts ? new Date(ts).toLocaleString("pt-BR") : "—");

const itemId = ref<number | null>(null);
const quantidade = ref<number | null>(null);
const linhas = ref<LinhaItem[]>([]);
// quantidades como vieram do banco, para gravar so o que o usuario alterou
const qtdOriginais = ref<Map<number, number>>(new Map());
// destaque da ultima linha incluida: confirmacao visual do fluxo com Enter
const destaqueIdx = ref<number | null>(null);
const itemSelectRef = ref<HTMLSelectElement | null>(null);

// anexos adicionais (o PDF principal continua em linkPdf)
const anexos = ref<AnexoRow[]>([]);
const novoAnexoDescricao = ref("");
const novoAnexoLink = ref<string | null>(null);

// ocorrencias: itens nao entregues ou devolvidos por ma qualidade
const ocorrencias = ref<OcorrenciaRow[]>([]);
const ocItemId = ref<number | null>(null);
const ocQtd = ref<number | null>(null);
const ocTipo = ref<"nao_entregue" | "devolvido">("nao_entregue");
const ocObs = ref("");

// vínculo com NF (SANE)
const nfId = ref<number | null>(null);
const nfAtual = ref<NotaFiscal | null>(null);
const nfBusca = ref("");
const nfCandidatas = ref<NotaFiscal[]>([]);
let nfTimer: ReturnType<typeof setTimeout> | null = null;

const loading = ref(false);
const saving = ref(false);
const excluindo = ref(false);
const error = ref<string | null>(null);
const aviso = ref<string | null>(null);

/** Campus dono do recibo (pode incluir itens, não edita o cabeçalho). */
const isCampusDono = computed(
  () =>
    auth.papel === "campus" &&
    campusId.value != null &&
    auth.campiIds.includes(campusId.value)
);
/** Pode editar cabeçalho/status/NF: SANE e admin. */
const podeEditarCabecalho = computed(() => !editMode.value || auth.isSane);
/** Recibo que ja virou pagamento (NF vinculada ou status alem de pendente): so a SANE altera. */
const reciboTravado = computed(
  () =>
    editMode.value &&
    (nfId.value != null || !["rascunho", "pendente"].includes(status.value))
);
/** Campus dono corrige o proprio recibo enquanto ele nao estiver travado. */
const podeCampusEditar = computed(() => isCampusDono.value && !reciboTravado.value);
/** Dados do recibo (numero, data, observacoes, PDF e itens): SANE sempre; campus enquanto editavel. */
const podeEditarDados = computed(
  () => !editMode.value || auth.isSane || podeCampusEditar.value
);
const podeAdicionarItens = computed(() => podeEditarDados.value);
// Campus so enxerga (e escolhe) os campi vinculados a ele; SANE/admin veem todos.
const campiDisponiveis = computed(() =>
  auth.papel === "campus" ? campi.value.filter((c) => auth.campiIds.includes(c.id)) : campi.value
);

const itemAtual = computed(() => itensDoGrupo.value.find((i) => i.id === itemId.value));
const totalEstimado = computed(() =>
  linhas.value.reduce((a, l) => a + l.quantidade * (l.preco_unitario ?? 0), 0)
);

async function loadReferenceData() {
  const [c, g] = await Promise.all([
    supabase.from("campi").select("*").eq("status", "ativo").order("nome"),
    supabase.from("grupos").select("*").eq("status", "vigente").order("numero_arabico"),
  ]);
  campi.value = (c.data as Campus[] | null) ?? [];
  grupos.value = (g.data as Grupo[] | null) ?? [];
  if (!editMode.value && auth.papel === "campus" && !campusId.value) {
    campusId.value = auth.campiIds[0] ?? auth.perfil?.campus_id ?? null;
  }
}

async function loadItensDoGrupo() {
  itensDoGrupo.value = [];
  itemId.value = null;
  if (!grupoId.value) return;
  const { data } = await supabase
    .from("itens")
    .select("*")
    .eq("grupo_id", grupoId.value)
    .eq("status", "ativo")
    .order("descricao");
  itensDoGrupo.value = (data as Item[] | null) ?? [];
}

async function loadRecibo() {
  if (!reciboId.value) return;
  loading.value = true;
  const [r, ri] = await Promise.all([
    supabase.from("recibos").select("*").eq("id", reciboId.value).single(),
    // preco vigente na DATA do recibo (view resolve o historico de apostilamentos)
    supabase
      .from("vw_recibo_item_valor")
      .select("*")
      .eq("recibo_id", reciboId.value)
      .order("recibo_item_id"),
  ]);
  if (r.error) {
    error.value = r.error.message;
    loading.value = false;
    return;
  }
  const rec = r.data as Recibo;
  numero.value = rec.numero;
  dataRecebimento.value = rec.data_recebimento;
  campusId.value = rec.campus_id;
  grupoId.value = rec.grupo_id;
  observacoes.value = rec.observacoes ?? "";
  linkPdf.value = rec.link_pdf;
  status.value = rec.status;
  nfId.value = rec.nf_id;
  responsavelNome.value = rec.responsavel_nome;
  criadoEm.value = rec.created_at;
  atualizadoEm.value = rec.updated_at;

  type RIRow = {
    recibo_item_id: number; item_id: number; quantidade: number;
    unidade: string | null; descricao: string | null; preco_unitario: number | null;
  };
  linhas.value = ((ri.data as unknown as (RIRow[] | null)) ?? []).map((x) => ({
    id: x.recibo_item_id,
    item_id: x.item_id,
    descricao: x.descricao ?? "—",
    unidade: x.unidade ?? "",
    quantidade: Number(x.quantidade),
    preco_unitario: Number(x.preco_unitario ?? 0),
  }));
  qtdOriginais.value = new Map(
    linhas.value.filter((l) => l.id != null).map((l) => [l.id as number, l.quantidade])
  );

  await Promise.all([
    loadItensDoGrupo(),
    loadNFAtual(),
    loadNFCandidatas(),
    loadAnexos(),
    loadOcorrencias(),
  ]);
  loading.value = false;
}

async function loadAnexos() {
  if (!reciboId.value) return;
  const { data } = await supabase
    .from("recibos_anexos")
    .select("*")
    .eq("recibo_id", reciboId.value)
    .order("id");
  anexos.value = (data as AnexoRow[] | null) ?? [];
}

async function loadOcorrencias() {
  if (!reciboId.value) return;
  const { data } = await supabase
    .from("recibos_ocorrencias")
    .select("*, itens (descricao, unidade)")
    .eq("recibo_id", reciboId.value)
    .order("id");
  type Row = OcorrenciaRow & { itens: { descricao: string; unidade: string } | null };
  ocorrencias.value = ((data as unknown as Row[] | null) ?? []).map((o) => ({
    id: o.id,
    item_id: o.item_id,
    tipo: o.tipo,
    quantidade: Number(o.quantidade),
    unidade: o.unidade,
    observacoes: o.observacoes,
    situacao: o.situacao,
    reposicao_solicitada: !!o.reposicao_solicitada,
    reposicao_solicitada_em: o.reposicao_solicitada_em ?? null,
    reposicao_solicitada_por: o.reposicao_solicitada_por ?? null,
    reposicao_atendida: !!o.reposicao_atendida,
    reposicao_atendida_em: o.reposicao_atendida_em ?? null,
    reposicao_atendida_por: o.reposicao_atendida_por ?? null,
    _descricao: o.itens?.descricao ?? "—",
  }));
}

async function loadNFAtual() {
  nfAtual.value = null;
  if (!nfId.value) return;
  const { data } = await supabase
    .from("notas_fiscais")
    .select("*")
    .eq("id", nfId.value)
    .maybeSingle();
  nfAtual.value = (data as NotaFiscal | null) ?? null;
}

async function loadNFCandidatas() {
  nfCandidatas.value = [];
  if (!grupoId.value || !campusId.value) return;
  let q = supabase
    .from("notas_fiscais")
    .select("*")
    .eq("grupo_id", grupoId.value)
    .or(`campus_id.is.null,campus_id.eq.${campusId.value}`)
    .order("data_entrega", { ascending: false })
    .limit(30);
  if (nfBusca.value.trim()) q = q.ilike("numero", `%${nfBusca.value.trim()}%`);
  const { data } = await q;
  nfCandidatas.value = (data as NotaFiscal[] | null) ?? [];
}

watch(nfBusca, () => {
  if (nfTimer) clearTimeout(nfTimer);
  nfTimer = setTimeout(loadNFCandidatas, 350);
});

async function vincularNF(nf: NotaFiscal | null) {
  if (!reciboId.value) return;
  error.value = null;
  const { error: err } = await supabase
    .from("recibos")
    .update({ nf_id: nf?.id ?? null })
    .eq("id", reciboId.value);
  if (err) {
    error.value = err.message;
    return;
  }
  nfId.value = nf?.id ?? null;
  nfAtual.value = nf;
  aviso.value = nf ? `NF ${nf.numero} vinculada ao recibo.` : "NF desvinculada.";
  setTimeout(() => (aviso.value = null), 2500);
}

function adicionarItemLocal() {
  if (!itemAtual.value || !quantidade.value || quantidade.value <= 0) return;
  linhas.value.push({
    item_id: itemAtual.value.id,
    descricao: itemAtual.value.descricao,
    unidade: itemAtual.value.unidade,
    quantidade: quantidade.value,
    preco_unitario: Number(itemAtual.value.preco_unitario),
  });
  posAdicionar();
}

/** Limpa os campos, destaca a linha incluida e devolve o foco ao item. */
function posAdicionar() {
  itemId.value = null;
  quantidade.value = null;
  const idx = linhas.value.length - 1;
  destaqueIdx.value = idx;
  setTimeout(() => {
    if (destaqueIdx.value === idx) destaqueIdx.value = null;
  }, 1600);
  void nextTick(() => itemSelectRef.value?.focus());
}

async function adicionarItem() {
  if (!editMode.value) {
    adicionarItemLocal();
    return;
  }
  // em edição o item é gravado imediatamente (campus dono pode, pela RLS)
  if (!itemAtual.value || !quantidade.value || quantidade.value <= 0 || !reciboId.value) return;
  error.value = null;
  const { data, error: err } = await supabase
    .from("recibos_itens")
    .insert({
      recibo_id: reciboId.value,
      item_id: itemAtual.value.id,
      quantidade: quantidade.value,
      unidade: itemAtual.value.unidade,
    })
    .select("id")
    .single();
  if (err) {
    error.value = err.message;
    return;
  }
  linhas.value.push({
    id: (data as { id: number }).id,
    item_id: itemAtual.value.id,
    descricao: itemAtual.value.descricao,
    unidade: itemAtual.value.unidade,
    quantidade: quantidade.value,
    preco_unitario: Number(itemAtual.value.preco_unitario),
  });
  posAdicionar();
}

// --- anexos adicionais ---
// O upload ja devolve o caminho no storage; ao chegar, vira uma linha de anexo.
watch(novoAnexoLink, async (v) => {
  if (!v) return;
  const registro: AnexoRow = {
    link_pdf: v,
    descricao: novoAnexoDescricao.value.trim() || null,
  };
  if (editMode.value && reciboId.value) {
    const { data, error: err } = await supabase
      .from("recibos_anexos")
      .insert({
        recibo_id: reciboId.value,
        link_pdf: registro.link_pdf,
        descricao: registro.descricao,
        created_by: auth.user?.id ?? null,
        created_by_nome: auth.perfil?.nome ?? null,
      })
      .select("id")
      .single();
    if (err) {
      error.value = err.message;
      novoAnexoLink.value = null;
      return;
    }
    registro.id = (data as { id: number }).id;
  }
  anexos.value.push(registro);
  novoAnexoDescricao.value = "";
  novoAnexoLink.value = null;
});

async function removerAnexo(idx: number) {
  const a = anexos.value[idx];
  if (a.id) {
    const { error: err } = await supabase.from("recibos_anexos").delete().eq("id", a.id);
    if (err) {
      error.value = err.message;
      return;
    }
  }
  anexos.value.splice(idx, 1);
}

// --- ocorrencias: itens nao entregues ou devolvidos ---
const itemOcorrencia = computed(() => itensDoGrupo.value.find((i) => i.id === ocItemId.value));

async function adicionarOcorrencia() {
  if (!itemOcorrencia.value || !ocQtd.value || ocQtd.value <= 0) return;
  error.value = null;
  const nova: OcorrenciaRow = {
    item_id: itemOcorrencia.value.id,
    tipo: ocTipo.value,
    quantidade: ocQtd.value,
    unidade: itemOcorrencia.value.unidade,
    observacoes: ocObs.value.trim() || null,
    situacao: "registrada",
    _descricao: itemOcorrencia.value.descricao,
  };
  if (editMode.value && reciboId.value) {
    const { data, error: err } = await supabase
      .from("recibos_ocorrencias")
      .insert({
        recibo_id: reciboId.value,
        item_id: nova.item_id,
        tipo: nova.tipo,
        quantidade: nova.quantidade,
        unidade: nova.unidade,
        observacoes: nova.observacoes,
        created_by: auth.user?.id ?? null,
        created_by_nome: auth.perfil?.nome ?? null,
      })
      .select("id")
      .single();
    if (err) {
      error.value = err.message;
      return;
    }
    nova.id = (data as { id: number }).id;
  }
  ocorrencias.value.push(nova);
  ocItemId.value = null;
  ocQtd.value = null;
  ocObs.value = "";
}

// Acompanhamento da reposicao: vale mesmo depois de o recibo ter NF (a
// reposicao costuma chegar depois). Vai pela funcao marcar_reposicao, que so
// altera estes dois campos e confere o campus no servidor.
const podeAcompanharReposicao = computed(
  () => auth.isSane || (auth.papel === "campus" && isCampusDono.value)
);
function tituloReposicao(quando: string | null | undefined, quem: string | null | undefined) {
  return quando ? `Marcado em ${dataHora(quando)}${quem ? " por " + quem : ""}` : "";
}
async function marcarReposicao(idx: number, campo: "solicitada" | "atendida", valor: boolean) {
  const o = ocorrencias.value[idx];
  if (!o.id) return;
  let sol = !!o.reposicao_solicitada;
  let ate = !!o.reposicao_atendida;
  if (campo === "solicitada") {
    sol = valor;
    if (!valor) ate = false; // desmarcar a solicitacao desfaz o atendimento
  } else {
    ate = valor;
    if (valor) sol = true;
  }
  o._salvandoRepo = true;
  error.value = null;
  const { data, error: err } = await supabase.rpc("marcar_reposicao", {
    p_ocorrencia_id: o.id,
    p_solicitada: sol,
    p_atendida: ate,
  });
  o._salvandoRepo = false;
  if (err) {
    error.value = err.message;
    return;
  }
  const r = data as Partial<OcorrenciaRow> | null;
  if (r) {
    o.reposicao_solicitada = !!r.reposicao_solicitada;
    o.reposicao_solicitada_em = r.reposicao_solicitada_em ?? null;
    o.reposicao_solicitada_por = r.reposicao_solicitada_por ?? null;
    o.reposicao_atendida = !!r.reposicao_atendida;
    o.reposicao_atendida_em = r.reposicao_atendida_em ?? null;
    o.reposicao_atendida_por = r.reposicao_atendida_por ?? null;
  }
}

async function removerOcorrencia(idx: number) {
  const o = ocorrencias.value[idx];
  if (o.id) {
    const { error: err } = await supabase.from("recibos_ocorrencias").delete().eq("id", o.id);
    if (err) {
      error.value = err.message;
      return;
    }
  }
  ocorrencias.value.splice(idx, 1);
}

async function removerLinha(idx: number) {
  const l = linhas.value[idx];
  if (l.id) {
    if (!auth.isSane && !podeCampusEditar.value) {
      error.value =
        "Este recibo já foi processado pela SANE (NF vinculada ou pagamento) — fale com a SANE para corrigir.";
      return;
    }
    if (!confirm(`Remover ${l.descricao}?`)) return;
    const { error: err } = await supabase.from("recibos_itens").delete().eq("id", l.id);
    if (err) {
      error.value = err.message;
      return;
    }
  }
  linhas.value.splice(idx, 1);
}

async function excluirRecibo() {
  if (!reciboId.value) return;
  if (!confirm(`Excluir o recibo ${numero.value}?\n\nOs itens do recibo serão removidos junto. Esta ação não pode ser desfeita.`)) return;
  excluindo.value = true;
  error.value = null;
  const { error: err } = await supabase.from("recibos").delete().eq("id", reciboId.value);
  excluindo.value = false;
  if (err) {
    error.value = err.message;
    return;
  }
  router.push("/recibos");
}

async function salvar() {
  error.value = null;
  if (!numero.value || !campusId.value || !grupoId.value || (!editMode.value && linhas.value.length === 0)) {
    error.value = "Preencha número, campus, grupo e pelo menos 1 item.";
    return;
  }
  if (avisoData.value && diaBloqueia.value) {
    error.value = `${avisoData.value} Ajuste a data ou peça à SANE para lançar a exceção.`;
    return;
  }
  saving.value = true;
  try {
    if (editMode.value && reciboId.value) {
      const payload: Record<string, unknown> = {
        numero: numero.value,
        data_recebimento: dataRecebimento.value,
        campus_id: campusId.value,
        grupo_id: grupoId.value,
        observacoes: observacoes.value || null,
        link_pdf: linkPdf.value,
      };
      // status e da SANE (o gatilho no banco tambem reverte se vier de campus)
      if (auth.isSane) payload.status = status.value;
      const { error: e1 } = await supabase
        .from("recibos")
        .update(payload)
        .eq("id", reciboId.value);
      if (e1) throw e1;
      // quantidades corrigidas nos itens ja gravados
      for (const l of linhas.value) {
        if (l.id == null) continue;
        if (qtdOriginais.value.get(l.id) === l.quantidade) continue;
        const { error: e2 } = await supabase
          .from("recibos_itens")
          .update({ quantidade: l.quantidade })
          .eq("id", l.id);
        if (e2) throw e2;
      }
      router.push("/recibos");
    } else {
      const { data: rec, error: e1 } = await supabase
        .from("recibos")
        .insert({
          numero: numero.value,
          data_recebimento: dataRecebimento.value,
          campus_id: campusId.value,
          grupo_id: grupoId.value,
          observacoes: observacoes.value || null,
          link_pdf: linkPdf.value,
          responsavel_user_id: auth.user?.id ?? null,
          responsavel_nome: auth.perfil?.nome ?? null,
          status: "pendente",
        })
        .select("id")
        .single();
      if (e1 || !rec) throw e1 ?? new Error("Falha ao gravar recibo.");

      const novoId = (rec as { id: number }).id;
      // Daqui em diante o recibo JA existe: falha em itens, anexos ou
      // ocorrencias e parcial, nunca motivo para voltar ao formulario de
      // cadastro — um segundo "Salvar" criaria um recibo duplicado. Em vez
      // disso, abrimos o recibo gravado com o aviso do que faltou.
      const falhas: string[] = [];

      const inserts = linhas.value.map((l) => ({
        recibo_id: novoId,
        item_id: l.item_id,
        quantidade: l.quantidade,
        unidade: l.unidade,
      }));
      const { error: e2 } = await supabase.from("recibos_itens").insert(inserts);
      if (e2) falhas.push(`os itens entregues (${e2.message})`);

      // anexos e ocorrencias ficam em memoria ate existir o id do recibo
      if (anexos.value.length) {
        const { error: e3 } = await supabase.from("recibos_anexos").insert(
          anexos.value.map((a) => ({
            recibo_id: novoId,
            link_pdf: a.link_pdf,
            descricao: a.descricao,
            created_by: auth.user?.id ?? null,
            created_by_nome: auth.perfil?.nome ?? null,
          }))
        );
        if (e3) falhas.push(`os outros anexos (${e3.message})`);
      }
      if (ocorrencias.value.length) {
        const { error: e4 } = await supabase.from("recibos_ocorrencias").insert(
          ocorrencias.value.map((o) => ({
            recibo_id: novoId,
            item_id: o.item_id,
            tipo: o.tipo,
            quantidade: o.quantidade,
            unidade: o.unidade,
            observacoes: o.observacoes,
            created_by: auth.user?.id ?? null,
            created_by_nome: auth.perfil?.nome ?? null,
          }))
        );
        if (e4) falhas.push(`as ocorrências (${e4.message})`);
      }

      if (falhas.length) {
        error.value =
          `O recibo ${numero.value} foi gravado, mas falhou ao salvar ${falhas.join(" e ")}. ` +
          "Complete o que faltou nesta tela — não cadastre o recibo de novo.";
        await router.push(`/recibos/${novoId}`);
        return;
      }
      router.push("/recibos");
    }
  } catch (e) {
    error.value = e instanceof Error ? e.message : "Erro ao salvar.";
  } finally {
    saving.value = false;
  }
}

// Ir de /recibos/novo para /recibos/:id (ou de um recibo para outro) reaproveita
// este mesmo componente, e o onMounted nao roda de novo: sem este watch a tela
// ficaria exibindo o estado do recibo anterior.
watch(reciboId, async (novo, antigo) => {
  if (novo == null || novo === antigo) return;
  await loadRecibo();
});

onMounted(async () => {
  diasPermitidos.value = await getDiasRecibo();
  await loadReferenceData();
  await loadRecibo();
});
</script>

<template>
  <div class="mx-auto max-w-3xl px-4 sm:px-6 lg:px-8 py-8 space-y-6">
    <div>
      <h1 class="text-2xl font-semibold">
        {{ editMode ? `Recibo ${numero || "…"}` : "Novo recibo" }}
      </h1>
      <p v-if="editMode" class="text-sm text-slate-500 dark:text-slate-400 mt-1">
        Cadastrado por <strong>{{ responsavelNome ?? "—" }}</strong> em {{ dataHora(criadoEm) }}<span v-if="atualizadoEm && atualizadoEm !== criadoEm"> · atualizado em {{ dataHora(atualizadoEm) }}</span>
      </p>
    </div>

    <div v-if="loading" class="card p-6 text-center text-slate-500 dark:text-slate-400">Carregando…</div>

    <template v-else>
      <div class="card p-5 space-y-4">
        <h2 class="font-medium text-slate-700 dark:text-slate-200">Cabeçalho</h2>
        <div class="grid sm:grid-cols-2 gap-4">
          <div>
            <label class="label">Nº do recibo</label>
            <input v-model="numero" type="text" class="input" required :disabled="!podeEditarDados" />
          </div>
          <div>
            <label class="label">Data do pedido</label>
            <input
              v-model="dataRecebimento"
              type="date"
              class="input"
              required
              :disabled="!podeEditarDados"
              :class="avisoData ? 'border-amber-400 dark:border-amber-600' : ''"
            />
            <p
              v-if="avisoData"
              class="mt-1 text-xs"
              :class="diaBloqueia
                ? 'text-red-600 dark:text-red-400'
                : 'text-amber-600 dark:text-amber-400'"
            >
              {{ avisoData }}
              <template v-if="diaBloqueia">
                Ajuste a data ou peça à SANE para lançar a exceção.
              </template>
              <template v-else>
                Você pode salvar assim mesmo, por ser SANE/admin.
              </template>
            </p>
            <p class="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Data do pedido a que o recibo se refere. Se a entrega ocorreu em outro dia, registre nas observações.
              <template v-if="!semRestricao(diasPermitidos)">
                Esta instituição aceita pedidos em {{ listarDias(diasPermitidos) }}.
              </template>
            </p>
          </div>
          <div>
            <label class="label">Campus</label>
            <select
              v-model="campusId"
              class="input"
              required
              :disabled="!podeEditarCabecalho || (auth.papel === 'campus' && campiDisponiveis.length <= 1)"
            >
              <option :value="null" disabled>Selecione…</option>
              <option v-for="c in campiDisponiveis" :key="c.id" :value="c.id">{{ c.nome }}</option>
            </select>
          </div>
          <div>
            <label class="label">Grupo</label>
            <select
              v-model="grupoId"
              class="input"
              required
              :disabled="!podeEditarCabecalho"
              @change="loadItensDoGrupo(); loadNFCandidatas();"
            >
              <option :value="null" disabled>Selecione…</option>
              <option v-for="g in grupos" :key="g.id" :value="g.id">{{ g.nome }}</option>
            </select>
          </div>
          <div v-if="editMode">
            <label class="label">Status</label>
            <select v-model="status" class="input" :disabled="!auth.isSane">
              <option value="rascunho">Rascunho</option>
              <option value="pendente">Pendente</option>
              <option value="confirmado">Confirmado</option>
              <option value="pago">Pago</option>
              <option value="glosado">Glosado</option>
              <option value="cancelado">Cancelado</option>
            </select>
          </div>
        </div>
        <div>
          <label class="label">Observações (opcional)</label>
          <textarea v-model="observacoes" rows="2" class="input" :disabled="!podeEditarDados"></textarea>
        </div>
        <ArquivoUpload
          v-model="linkPdf"
          bucket="pdfs-recibos"
          label="Recibo digitalizado (opcional)"
          imagens
          :disabled="!podeEditarDados"
        />
        <p
          v-if="editMode && isCampusDono && reciboTravado"
          class="text-xs text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900 rounded-md p-2"
        >
          Este recibo já foi processado pela SANE (nota fiscal vinculada ou pagamento registrado),
          por isso não pode mais ser alterado aqui. Para corrigir algo, fale com a SANE.
        </p>
      </div>

      <!-- Vínculo com NF (SANE) -->
      <div v-if="editMode && auth.isSane" class="card p-5 space-y-4">
        <h2 class="font-medium text-slate-700 dark:text-slate-200">Nota fiscal associada</h2>

        <div v-if="nfAtual" class="flex flex-wrap items-center gap-3 rounded-md border border-slate-200 dark:border-slate-700 px-3 py-2 text-sm">
          <span>
            NF <strong>{{ nfAtual.numero }}</strong> · entrega {{ fmtDate(nfAtual.data_entrega) }} ·
            {{ fmtMoney(nfAtual.valor_total) }} · <span class="capitalize">{{ nfAtual.status }}</span>
          </span>
          <RouterLink :to="`/nfs/${nfAtual.id}`" class="text-cpii-600 dark:text-cpii-300 text-xs hover:underline">abrir NF</RouterLink>
          <button class="text-red-600 dark:text-red-400 text-xs hover:underline" @click="vincularNF(null)">desvincular</button>
        </div>
        <p v-else class="text-sm text-slate-500 dark:text-slate-400">
          Nenhuma NF associada. Busque abaixo — já filtrado pelo grupo e campus deste recibo.
        </p>

        <div>
          <label class="label">Buscar NF (número)</label>
          <input v-model="nfBusca" type="search" class="input max-w-xs" placeholder="ex.: 70233" />
        </div>
        <div v-if="nfCandidatas.length" class="max-h-48 overflow-y-auto divide-y divide-slate-200 dark:divide-slate-700 border border-slate-200 dark:border-slate-700 rounded-md">
          <button
            v-for="nf in nfCandidatas"
            :key="nf.id"
            type="button"
            class="w-full text-left px-3 py-2 text-sm hover:bg-slate-50 dark:hover:bg-slate-700/40 flex items-center justify-between gap-2"
            :class="{ 'bg-cpii-50': nf.id === nfId }"
            @click="vincularNF(nf)"
          >
            <span>
              <strong>{{ nf.numero }}</strong> · {{ fmtDate(nf.data_entrega) }} ·
              {{ fmtMoney(nf.valor_total) }}
            </span>
            <span class="text-xs capitalize text-slate-500 dark:text-slate-400">{{ nf.status }}</span>
          </button>
        </div>
        <p v-else class="text-sm text-slate-500 dark:text-slate-400">Nenhuma NF encontrada para o filtro atual.</p>
      </div>

      <div class="card p-5 space-y-4">
        <h2 class="font-medium text-slate-700 dark:text-slate-200">Itens entregues</h2>
        <div v-if="podeAdicionarItens" class="grid sm:grid-cols-12 gap-3 items-end">
          <div class="sm:col-span-6">
            <label class="label">Item</label>
            <select ref="itemSelectRef" v-model="itemId" class="input" :disabled="!grupoId">
              <option :value="null" disabled>
                {{ grupoId ? "Selecione…" : "Selecione o Grupo primeiro" }}
              </option>
              <option v-for="i in itensDoGrupo" :key="i.id" :value="i.id">
                {{ i.codigo_catmat ? i.codigo_catmat + " — " : "" }}{{ i.descricao }}
              </option>
            </select>
          </div>
          <div class="sm:col-span-2">
            <label class="label">Unidade</label>
            <input :value="itemAtual?.unidade ?? ''" type="text" class="input bg-slate-50 dark:bg-slate-700/50" disabled />
          </div>
          <div class="sm:col-span-2">
            <label class="label">Quantidade</label>
            <input
              v-model.number="quantidade"
              type="number"
              step="0.001"
              min="0"
              class="input"
              @keyup.enter="adicionarItem"
            />
          </div>
          <div class="sm:col-span-2">
            <button @click="adicionarItem" type="button" class="btn-secondary w-full">Adicionar</button>
          </div>
        </div>
        <p v-if="itemAtual" class="text-xs text-slate-500 dark:text-slate-400">
          Preço unitário vigente:
          <strong>{{ fmtMoney(itemAtual.preco_unitario) }}</strong> por {{ itemAtual.unidade }}
        </p>
        <p v-if="podeAdicionarItens" class="text-xs text-slate-500 dark:text-slate-400">
          Escolha o item, digite a quantidade e tecle
          <kbd class="rounded border border-slate-300 dark:border-slate-600 px-1">Enter</kbd>
          para incluir — a linha entra destacada e o foco volta para o item.
        </p>

        <div v-if="linhas.length" class="border-t border-slate-200 dark:border-slate-700 pt-4">
          <table class="w-full text-sm">
            <thead class="text-xs text-slate-500 dark:text-slate-400 uppercase">
              <tr>
                <th class="text-left py-1">Item</th>
                <th class="text-right py-1">Qtd</th>
                <th class="text-left py-1 pl-3">Un.</th>
                <th class="text-right py-1">Vlr unit. (ref.)</th>
                <th class="text-right py-1">Subtotal (ref.)</th>
                <th class="py-1"></th>
              </tr>
            </thead>
            <tbody class="divide-y divide-slate-200 dark:divide-slate-700">
              <tr
                v-for="(l, idx) in linhas"
                :key="l.id ?? `n${idx}`"
                class="transition-colors"
                :class="destaqueIdx === idx ? 'bg-green-50 dark:bg-green-950/30' : ''"
              >
                <td class="py-2">{{ l.descricao }}</td>
                <td class="py-2 text-right tabular-nums w-28">
                  <input
                    v-if="podeEditarDados"
                    v-model.number="l.quantidade"
                    type="number"
                    step="0.001"
                    min="0"
                    class="input py-1 text-right tabular-nums"
                  />
                  <span v-else>{{ l.quantidade }}</span>
                </td>
                <td class="py-2 pl-3">{{ l.unidade }}</td>
                <td class="py-2 text-right tabular-nums">{{ fmtMoney(l.preco_unitario) }}</td>
                <td class="py-2 text-right tabular-nums">{{ fmtMoney(l.quantidade * (l.preco_unitario ?? 0)) }}</td>
                <td class="py-2 text-right">
                  <button
                    v-if="!l.id || auth.isSane || podeCampusEditar"
                    @click="removerLinha(idx)"
                    class="text-red-600 dark:text-red-400 text-xs hover:underline"
                  >remover</button>
                </td>
              </tr>
            </tbody>
            <tfoot>
              <tr class="border-t border-slate-300 dark:border-slate-600 font-medium">
                <td class="py-2" colspan="4">Valor total estimado do recibo</td>
                <td class="py-2 text-right tabular-nums">{{ fmtMoney(totalEstimado) }}</td>
                <td></td>
              </tr>
            </tfoot>
          </table>
          <p class="text-xs text-slate-500 dark:text-slate-400 mt-2">
            Valor de referência pelo preço <strong>vigente na data do recibo</strong> (considera os
            apostilamentos registrados no grupo); o valor faturado é definido na nota fiscal.
          </p>
        </div>
        <p v-else class="text-sm text-slate-500 dark:text-slate-400">Nenhum item adicionado.</p>
      </div>

      <!-- Itens não entregues / devolvidos -->
      <div class="card p-5 space-y-4">
        <h2 class="font-medium text-slate-700 dark:text-slate-200">
          Itens não entregues ou devolvidos
        </h2>
        <p class="text-xs text-slate-500 dark:text-slate-400">
          Registre o que <strong>não</strong> foi entregue ou foi devolvido por má qualidade. Não
          entra nas quantidades recebidas — serve para a SANE notificar o fornecedor e fica
          consolidado na aba <strong>Notificações</strong>. Depois de salvo, marque se a
          <strong>reposição foi solicitada</strong> ao fornecedor por e-mail e se foi
          <strong>atendida</strong> — vale mesmo depois de o recibo ter nota fiscal.
        </p>

        <div v-if="podeEditarDados" class="grid sm:grid-cols-12 gap-3 items-end">
          <div class="sm:col-span-4">
            <label class="label">Item</label>
            <select v-model="ocItemId" class="input" :disabled="!grupoId">
              <option :value="null" disabled>
                {{ grupoId ? "Selecione…" : "Selecione o Grupo primeiro" }}
              </option>
              <option v-for="i in itensDoGrupo" :key="i.id" :value="i.id">
                {{ i.codigo_catmat ? i.codigo_catmat + " — " : "" }}{{ i.descricao }}
              </option>
            </select>
          </div>
          <div class="sm:col-span-3">
            <label class="label">Ocorrência</label>
            <select v-model="ocTipo" class="input">
              <option value="nao_entregue">Não entregue</option>
              <option value="devolvido">Devolvido por má qualidade</option>
            </select>
          </div>
          <div class="sm:col-span-2">
            <label class="label">Qtd ({{ itemOcorrencia?.unidade ?? "un" }})</label>
            <input
              v-model.number="ocQtd"
              type="number"
              step="0.001"
              min="0"
              class="input"
              @keyup.enter="adicionarOcorrencia"
            />
          </div>
          <div class="sm:col-span-3">
            <button type="button" class="btn-secondary w-full" @click="adicionarOcorrencia">
              Adicionar ocorrência
            </button>
          </div>
          <div class="sm:col-span-12">
            <label class="label">Observação (opcional)</label>
            <input
              v-model="ocObs"
              type="text"
              class="input"
              placeholder="ex.: produto fora do padrão, embalagem violada"
              @keyup.enter="adicionarOcorrencia"
            />
          </div>
        </div>

        <div v-if="ocorrencias.length" class="overflow-x-auto">
        <table class="w-full text-sm">
          <thead class="text-xs text-slate-500 dark:text-slate-400 uppercase">
            <tr>
              <th class="text-left py-1">Item</th>
              <th class="text-right py-1">Qtd</th>
              <th class="text-left py-1 pl-3">Ocorrência</th>
              <th class="text-left py-1">Observação</th>
              <th class="text-left py-1">Situação</th>
              <th class="text-center py-1 px-2 normal-case" title="A reposição foi solicitada ao fornecedor por e-mail?">Reposição<br />solicitada?</th>
              <th class="text-center py-1 px-2 normal-case" title="O fornecedor atendeu à reposição solicitada?">Reposição<br />atendida?</th>
              <th class="py-1"></th>
            </tr>
          </thead>
          <tbody class="divide-y divide-slate-200 dark:divide-slate-700">
            <tr v-for="(o, idx) in ocorrencias" :key="o.id ?? `o${idx}`">
              <td class="py-2">{{ o._descricao }}</td>
              <td class="py-2 text-right tabular-nums">{{ o.quantidade }} {{ o.unidade }}</td>
              <td class="py-2 pl-3">
                <span
                  class="inline-block rounded px-1.5 py-0.5 text-[11px] font-medium"
                  :class="o.tipo === 'nao_entregue'
                    ? 'bg-red-100 text-red-800 dark:bg-red-950/50 dark:text-red-300'
                    : 'bg-amber-100 text-amber-800 dark:bg-amber-950/40 dark:text-amber-300'"
                >{{ o.tipo === "nao_entregue" ? "Não entregue" : "Devolvido" }}</span>
              </td>
              <td class="py-2 text-slate-600 dark:text-slate-300">{{ o.observacoes ?? "—" }}</td>
              <td class="py-2 capitalize text-slate-500 dark:text-slate-400">{{ o.situacao }}</td>
              <td class="py-2 px-2 text-center">
                <input
                  v-if="o.id"
                  type="checkbox"
                  class="h-4 w-4 accent-cpii-600"
                  :checked="o.reposicao_solicitada"
                  :disabled="!podeAcompanharReposicao || o._salvandoRepo"
                  :title="tituloReposicao(o.reposicao_solicitada_em, o.reposicao_solicitada_por)"
                  :aria-label="`Reposição solicitada por e-mail: ${o._descricao}`"
                  @change="marcarReposicao(idx, 'solicitada', ($event.target as HTMLInputElement).checked)"
                />
                <span v-else class="text-xs text-slate-400" title="Disponível depois de salvar o recibo">—</span>
              </td>
              <td class="py-2 px-2 text-center">
                <input
                  v-if="o.id"
                  type="checkbox"
                  class="h-4 w-4 accent-cpii-600"
                  :checked="o.reposicao_atendida"
                  :disabled="!podeAcompanharReposicao || o._salvandoRepo"
                  :title="tituloReposicao(o.reposicao_atendida_em, o.reposicao_atendida_por)"
                  :aria-label="`Reposição atendida: ${o._descricao}`"
                  @change="marcarReposicao(idx, 'atendida', ($event.target as HTMLInputElement).checked)"
                />
                <span v-else class="text-xs text-slate-400" title="Disponível depois de salvar o recibo">—</span>
              </td>
              <td class="py-2 text-right">
                <button
                  v-if="podeEditarDados"
                  type="button"
                  class="text-red-600 dark:text-red-400 text-xs hover:underline"
                  @click="removerOcorrencia(idx)"
                >remover</button>
              </td>
            </tr>
          </tbody>
        </table>
        </div>
        <p v-else class="text-sm text-slate-500 dark:text-slate-400">
          Nenhuma ocorrência registrada.
        </p>
      </div>

      <!-- Anexos adicionais -->
      <div class="card p-5 space-y-4">
        <h2 class="font-medium text-slate-700 dark:text-slate-200">Outros anexos</h2>
        <p class="text-xs text-slate-500 dark:text-slate-400">
          Além do recibo digitalizado, anexe quantos arquivos precisar — canhoto, segunda via,
          <strong>foto da impropriedade</strong>. Aceita PDF, JPG e PNG; todos entram no
          “Baixar PDFs unificados” da nota fiscal.
          <template v-if="!editMode">
            Os anexos são gravados junto com o recibo, ao salvar.
          </template>
        </p>

        <div
          v-if="anexos.length"
          class="divide-y divide-slate-200 dark:divide-slate-700 border border-slate-200 dark:border-slate-700 rounded-md"
        >
          <div
            v-for="(a, idx) in anexos"
            :key="a.id ?? `a${idx}`"
            class="flex items-end justify-between gap-3 px-3 py-2"
          >
            <ArquivoUpload
              :model-value="a.link_pdf"
              bucket="pdfs-recibos"
              :label="a.descricao || 'Anexo'"
              imagens
              disabled
            />
            <button
              v-if="podeEditarDados"
              type="button"
              class="text-red-600 dark:text-red-400 text-xs hover:underline shrink-0 pb-1"
              @click="removerAnexo(idx)"
            >remover</button>
          </div>
        </div>
        <p v-else class="text-sm text-slate-500 dark:text-slate-400">Nenhum anexo adicional.</p>

        <div
          v-if="podeEditarDados"
          class="grid sm:grid-cols-12 gap-3 items-end border-t border-slate-200 dark:border-slate-700 pt-4"
        >
          <div class="sm:col-span-7">
            <label class="label">Descrição do anexo (opcional)</label>
            <input
              v-model="novoAnexoDescricao"
              type="text"
              class="input"
              placeholder="ex.: canhoto assinado"
            />
          </div>
          <div class="sm:col-span-5">
            <ArquivoUpload
              v-model="novoAnexoLink"
              bucket="pdfs-recibos"
              label="Anexar mais um arquivo"
              imagens
            />
          </div>
        </div>
      </div>

      <div v-if="aviso" class="rounded-md bg-green-50 dark:bg-green-950/40 border border-green-200 dark:border-green-900 p-3 text-sm text-green-800 dark:text-green-200">
        {{ aviso }}
      </div>
      <div v-if="error" class="rounded-md bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 p-3 text-sm text-red-700 dark:text-red-300">{{ error }}</div>

      <div class="flex justify-between gap-2">
        <button
          v-if="editMode && auth.isSane"
          type="button"
          class="btn bg-red-600 text-white hover:bg-red-700"
          :disabled="excluindo"
          @click="excluirRecibo"
        >{{ excluindo ? "Excluindo…" : "Excluir recibo" }}</button>
        <span v-else></span>
        <div class="flex gap-2">
          <button @click="router.push('/recibos')" type="button" class="btn-ghost">Voltar</button>
          <button
            v-if="podeEditarDados"
            @click="salvar"
            :disabled="saving"
            type="button"
            class="btn-primary"
          >
            {{ saving ? "Salvando…" : editMode ? "Salvar alterações" : "Salvar recibo" }}
          </button>
        </div>
      </div>
    </template>
  </div>
</template>
