<script setup lang="ts">
import { computed, onMounted, ref } from "vue";
import { supabase } from "@/lib/supabase";
import { msgErro } from "@/lib/erro";
import { fmtDate } from "@/lib/format";
import { useAuthStore } from "@/stores/auth";
import {
  ausentesNoDia,
  diasCorridos,
  gradeDoMes,
  hojeIso,
  periodosDoMes,
  validarFerias,
  type PeriodoFerias,
} from "@/lib/ferias";

const auth = useAuthStore();

const MESES = [
  "Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho",
  "Julho", "Agosto", "Setembro", "Outubro", "Novembro", "Dezembro",
];
const SEMANA = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];
// uma cor por pessoa, estável enquanto a lista não muda
const CORES = [
  "bg-emerald-500", "bg-sky-500", "bg-amber-500", "bg-fuchsia-500",
  "bg-rose-500", "bg-indigo-500", "bg-teal-500", "bg-orange-500",
];

const lista = ref<PeriodoFerias[]>([]);
const campi = ref<{ id: number; nome: string }[]>([]);
const loading = ref(true);
const error = ref<string | null>(null);
const aviso = ref<string | null>(null);

const hoje = hojeIso();
const ano = ref(Number(hoje.slice(0, 4)));
const mes = ref(Number(hoje.slice(5, 7)));
const diaSelecionado = ref<string | null>(null);

const semanas = computed(() => gradeDoMes(ano.value, mes.value));
const doMes = computed(() => periodosDoMes(lista.value, ano.value, mes.value));
const ausentesHoje = computed(() => ausentesNoDia(lista.value, hoje));
const doDia = computed(() => (diaSelecionado.value ? ausentesNoDia(lista.value, diaSelecionado.value) : []));
const meus = computed(() =>
  lista.value.filter((p) => p.user_id === auth.user?.id).sort((a, b) => b.inicio.localeCompare(a.inicio))
);
const corDe = computed(() => {
  const ids = [...new Set(lista.value.map((p) => p.user_id))].sort();
  return (uid: string) => CORES[ids.indexOf(uid) % CORES.length];
});
const nomeCampus = (id: number | null) => (id == null ? "SANE" : campi.value.find((c) => c.id === id)?.nome ?? "—");
const meusCampi = computed(() =>
  auth.isSane ? campi.value : campi.value.filter((c) => auth.campiIds.includes(c.id))
);

function navegar(delta: number) {
  let m = mes.value + delta;
  let a = ano.value;
  if (m < 1) { m = 12; a--; }
  if (m > 12) { m = 1; a++; }
  mes.value = m;
  ano.value = a;
  diaSelecionado.value = null;
}
function irParaHoje() {
  ano.value = Number(hoje.slice(0, 4));
  mes.value = Number(hoje.slice(5, 7));
  diaSelecionado.value = hoje;
}

async function load() {
  loading.value = true;
  error.value = null;
  try {
    const [f, c] = await Promise.all([
      // janela de 2 anos para trás e para frente: o quadro é operacional
      supabase
        .from("ferias")
        .select("id, user_id, nome, campus_id, inicio, fim, substituto_nome, substituto_email, observacoes")
        .gte("fim", `${Number(hoje.slice(0, 4)) - 1}-01-01`)
        .order("inicio"),
      supabase.from("campi").select("id, nome").eq("status", "ativo").order("nome"),
    ]);
    if (f.error) throw f.error;
    lista.value = (f.data as PeriodoFerias[] | null) ?? [];
    campi.value = (c.data as { id: number; nome: string }[] | null) ?? [];
  } catch (e) {
    const msg = msgErro(e);
    error.value = /ferias|does not exist|relation|schema cache/i.test(msg)
      ? "O quadro de férias ainda não existe no banco. Aplique a migração 20261218_melhorias_sane_dez.sql no SQL Editor do Supabase e recarregue."
      : msg;
  } finally {
    loading.value = false;
  }
}

// --- formulário (cadastro e edição do próprio período) ---
const vazio = () => ({
  id: undefined as number | undefined,
  inicio: "",
  fim: "",
  campus_id: (auth.perfil?.campus_id ?? null) as number | null,
  substituto_nome: "",
  substituto_email: "",
  observacoes: "",
});
const form = ref(vazio());
const salvando = ref(false);
const editando = computed(() => form.value.id != null);
const erroForm = computed(() =>
  form.value.inicio || form.value.fim || form.value.substituto_email
    ? validarFerias(form.value, meus.value, form.value.id)
    : null
);

function editar(p: PeriodoFerias) {
  form.value = {
    id: p.id,
    inicio: p.inicio,
    fim: p.fim,
    campus_id: p.campus_id,
    substituto_nome: p.substituto_nome ?? "",
    substituto_email: p.substituto_email,
    observacoes: p.observacoes ?? "",
  };
  aviso.value = null;
  document.getElementById("form-ferias")?.scrollIntoView({ behavior: "smooth", block: "start" });
}
function cancelar() {
  form.value = vazio();
}

async function salvar() {
  const msg = validarFerias(form.value, meus.value, form.value.id);
  if (msg) {
    error.value = msg;
    return;
  }
  salvando.value = true;
  error.value = null;
  aviso.value = null;
  const payload = {
    inicio: form.value.inicio,
    fim: form.value.fim,
    campus_id: form.value.campus_id,
    substituto_nome: form.value.substituto_nome.trim() || null,
    substituto_email: form.value.substituto_email.trim(),
    observacoes: form.value.observacoes.trim() || null,
    // nome e dono são definidos pelo banco (gatilho), não pelo navegador
    nome: auth.perfil?.nome ?? "",
  };
  try {
    const q = editando.value
      ? supabase.from("ferias").update(payload).eq("id", form.value.id!)
      : supabase.from("ferias").insert(payload);
    const { error: err } = await q;
    if (err) throw err;
    aviso.value = editando.value ? "Período atualizado." : "Férias registradas.";
    const ini = form.value.inicio;
    form.value = vazio();
    await load();
    ano.value = Number(ini.slice(0, 4));
    mes.value = Number(ini.slice(5, 7));
  } catch (e) {
    error.value = msgErro(e);
  } finally {
    salvando.value = false;
  }
}

const excluindo = ref<number | null>(null);
async function excluir(p: PeriodoFerias) {
  if (excluindo.value !== p.id) {
    excluindo.value = p.id; // segundo clique confirma
    return;
  }
  error.value = null;
  const { error: err } = await supabase.from("ferias").delete().eq("id", p.id);
  excluindo.value = null;
  if (err) {
    error.value = msgErro(err);
    return;
  }
  if (form.value.id === p.id) form.value = vazio();
  await load();
}

const periodoTxt = (p: { inicio: string; fim: string }) =>
  p.inicio === p.fim ? fmtDate(p.inicio) : `${fmtDate(p.inicio)} a ${fmtDate(p.fim)}`;

onMounted(load);
</script>

<template>
  <div class="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 py-8 space-y-6">
    <div>
      <h1 class="text-2xl font-semibold">Férias da equipe</h1>
      <p class="text-sm text-slate-500 dark:text-slate-400 mt-1 max-w-3xl">
        Registre aqui o seu período de férias e um contato que a SANE (Reitoria) possa procurar enquanto
        você estiver fora, para resolver questões administrativas de rotina. O contato não é substituto
        e não assume as suas atribuições. O quadro é informativo: todos da equipe veem, e só quem
        cadastrou altera ou exclui.
      </p>
    </div>

    <div v-if="error" role="alert" class="rounded-md bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 p-3 text-sm text-red-700 dark:text-red-300">
      {{ error }}
    </div>
    <div v-if="aviso" role="status" class="rounded-md bg-green-50 dark:bg-green-950/40 border border-green-200 dark:border-green-900 p-3 text-sm text-green-700 dark:text-green-300">
      {{ aviso }}
    </div>

    <!-- Ausentes hoje -->
    <div v-if="!loading && ausentesHoje.length" class="card p-4 border-l-4 border-l-amber-500">
      <div class="text-xs uppercase tracking-wide text-amber-700 dark:text-amber-300 font-medium">Em férias hoje</div>
      <ul class="mt-2 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
        <li v-for="p in ausentesHoje" :key="p.id" class="text-sm">
          <span class="font-medium">{{ p.nome }}</span>
          <span class="text-slate-500 dark:text-slate-400"> · {{ nomeCampus(p.campus_id) }} · até {{ fmtDate(p.fim) }}</span>
          <div class="text-xs">
            Contato nas férias:
            <a :href="`mailto:${p.substituto_email}`" class="text-cpii-600 dark:text-cpii-300 hover:underline">
              {{ p.substituto_nome ? `${p.substituto_nome} <${p.substituto_email}>` : p.substituto_email }}
            </a>
          </div>
        </li>
      </ul>
    </div>

    <div class="grid gap-6 lg:grid-cols-[minmax(0,26rem)_minmax(0,1fr)]">
      <!-- Calendário -->
      <section class="card p-5" aria-labelledby="cal-titulo">
        <div class="flex items-center justify-between mb-3">
          <button type="button" class="btn-ghost px-2" aria-label="Mês anterior" @click="navegar(-1)">‹</button>
          <h2 id="cal-titulo" class="font-semibold text-slate-700 dark:text-slate-200" aria-live="polite">
            {{ MESES[mes - 1] }} de {{ ano }}
          </h2>
          <button type="button" class="btn-ghost px-2" aria-label="Próximo mês" @click="navegar(1)">›</button>
        </div>

        <table class="w-full table-fixed border-collapse text-sm select-none">
          <thead>
            <tr>
              <th
                v-for="(d, i) in SEMANA"
                :key="d"
                scope="col"
                class="py-1.5 text-xs font-semibold border border-slate-200 dark:border-slate-700"
                :class="i === 0 || i === 6 ? 'bg-slate-100 dark:bg-slate-700/60 text-slate-500' : 'text-slate-600 dark:text-slate-300'"
              >{{ d }}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="(sem, si) in semanas" :key="si">
              <td
                v-for="d in sem"
                :key="d.iso"
                class="p-0 border border-slate-200 dark:border-slate-700 align-top"
                :class="[
                  d.fimDeSemana ? 'bg-slate-50 dark:bg-slate-800/60' : '',
                  ausentesNoDia(lista, d.iso).length && d.doMes ? '!bg-emerald-50 dark:!bg-emerald-950/30' : '',
                ]"
              >
                <button
                  type="button"
                  class="w-full h-12 flex flex-col items-center justify-start pt-1 focus:outline-none focus-visible:ring-2 focus-visible:ring-cpii-500"
                  :class="[
                    d.doMes ? '' : 'opacity-35',
                    diaSelecionado === d.iso ? 'ring-2 ring-inset ring-cpii-500' : '',
                  ]"
                  :aria-label="`${fmtDate(d.iso)}: ${ausentesNoDia(lista, d.iso).length} pessoa(s) em férias`"
                  :aria-pressed="diaSelecionado === d.iso"
                  @click="diaSelecionado = diaSelecionado === d.iso ? null : d.iso"
                >
                  <span :class="d.iso === hoje ? 'font-bold text-cpii-700 dark:text-cpii-200 underline underline-offset-2' : ''">{{ d.dia }}</span>
                  <span class="mt-1 flex gap-0.5" aria-hidden="true">
                    <span
                      v-for="p in ausentesNoDia(lista, d.iso).slice(0, 4)"
                      :key="p.id"
                      class="h-1.5 w-1.5 rounded-full"
                      :class="corDe(p.user_id)"
                    ></span>
                  </span>
                </button>
              </td>
            </tr>
          </tbody>
        </table>

        <div class="mt-3 flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
          <span class="inline-flex items-center gap-1.5">
            <span class="inline-block h-3 w-3 rounded-sm bg-emerald-100 dark:bg-emerald-900/50 border border-emerald-300 dark:border-emerald-800"></span>
            Alguém em férias
          </span>
          <button type="button" class="hover:underline" @click="irParaHoje">Hoje</button>
        </div>

        <div v-if="diaSelecionado" class="mt-4 rounded-md bg-slate-50 dark:bg-slate-800/60 p-3 text-sm">
          <div class="font-medium mb-1">{{ fmtDate(diaSelecionado) }}</div>
          <p v-if="!doDia.length" class="text-slate-500 dark:text-slate-400">Ninguém em férias neste dia.</p>
          <ul v-else class="space-y-1">
            <li v-for="p in doDia" :key="p.id">
              <span class="inline-block h-2 w-2 rounded-full mr-1.5 align-middle" :class="corDe(p.user_id)"></span>
              {{ p.nome }} ({{ nomeCampus(p.campus_id) }}) · contato nas férias:
              <a :href="`mailto:${p.substituto_email}`" class="text-cpii-600 dark:text-cpii-300 hover:underline">{{ p.substituto_email }}</a>
            </li>
          </ul>
        </div>
      </section>

      <!-- Lista do mês -->
      <section class="card overflow-hidden" aria-labelledby="lista-titulo">
        <div class="px-5 py-3 border-b border-slate-200 dark:border-slate-700">
          <h2 id="lista-titulo" class="font-medium text-slate-700 dark:text-slate-200">
            Férias em {{ MESES[mes - 1].toLowerCase() }}
          </h2>
        </div>
        <div v-if="loading" class="p-6 text-center text-slate-500 dark:text-slate-400">Carregando…</div>
        <div v-else-if="!doMes.length" class="p-6 text-center text-slate-500 dark:text-slate-400">
          Nenhum período de férias registrado neste mês.
        </div>
        <ul v-else class="divide-y divide-slate-200 dark:divide-slate-700">
          <li v-for="p in doMes" :key="p.id" class="px-5 py-3 flex flex-wrap items-start gap-x-4 gap-y-1">
            <span class="mt-1.5 h-2.5 w-2.5 rounded-full shrink-0" :class="corDe(p.user_id)" aria-hidden="true"></span>
            <div class="min-w-0 flex-1">
              <div class="font-medium">
                {{ p.nome }}
                <span class="font-normal text-slate-500 dark:text-slate-400">· {{ nomeCampus(p.campus_id) }}</span>
              </div>
              <div class="text-sm text-slate-600 dark:text-slate-300">
                {{ periodoTxt(p) }}
                <span class="text-slate-400">({{ diasCorridos(p.inicio, p.fim) }} dias)</span>
              </div>
              <div class="text-sm">
                Contato nas férias:
                <a :href="`mailto:${p.substituto_email}`" class="text-cpii-600 dark:text-cpii-300 hover:underline break-all">
                  {{ p.substituto_nome ? `${p.substituto_nome} <${p.substituto_email}>` : p.substituto_email }}
                </a>
              </div>
              <div v-if="p.observacoes" class="text-xs text-slate-500 dark:text-slate-400 italic whitespace-pre-line">{{ p.observacoes }}</div>
            </div>
            <div v-if="p.user_id === auth.user?.id || auth.isAdmin" class="flex gap-3 text-xs">
              <button type="button" class="text-cpii-600 dark:text-cpii-300 hover:underline" @click="editar(p)">editar</button>
              <button type="button" class="text-red-600 dark:text-red-400 hover:underline" @click="excluir(p)">
                {{ excluindo === p.id ? "confirmar exclusão" : "excluir" }}
              </button>
            </div>
          </li>
        </ul>
      </section>
    </div>

    <!-- Formulário -->
    <section id="form-ferias" class="card p-5 space-y-4" aria-labelledby="form-titulo">
      <div class="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="form-titulo" class="font-medium text-slate-700 dark:text-slate-200">
          {{ editando ? "Editar meu período" : "Registrar minhas férias" }}
        </h2>
        <span v-if="meus.length" class="text-xs text-slate-500 dark:text-slate-400">
          Você tem {{ meus.length }} período(s) registrado(s).
        </span>
      </div>
      <form class="grid gap-4 sm:grid-cols-2 lg:grid-cols-4" @submit.prevent="salvar">
        <div>
          <label class="label" for="f-inicio">Início</label>
          <input id="f-inicio" v-model="form.inicio" type="date" class="input" required />
        </div>
        <div>
          <label class="label" for="f-fim">Fim</label>
          <input id="f-fim" v-model="form.fim" type="date" class="input" required :min="form.inicio || undefined" />
        </div>
        <div>
          <label class="label" for="f-campus">Campus</label>
          <select id="f-campus" v-model="form.campus_id" class="input">
            <option v-if="auth.isSane" :value="null">SANE (sem campus)</option>
            <option v-for="c in meusCampi" :key="c.id" :value="c.id">{{ c.nome }}</option>
          </select>
        </div>
        <div class="flex items-end text-sm text-slate-500 dark:text-slate-400">
          <span v-if="form.inicio && form.fim && form.fim >= form.inicio">
            {{ diasCorridos(form.inicio, form.fim) }} dias corridos
          </span>
        </div>
        <div class="sm:col-span-2">
          <label class="label" for="f-sub-email">E-mail de contato para a SANE durante as férias</label>
          <input
            id="f-sub-email"
            v-model="form.substituto_email"
            aria-describedby="f-sub-ajuda"
            type="email"
            inputmode="email"
            autocomplete="off"
            maxlength="254"
            class="input"
            placeholder="nome.sobrenome@cp2.g12.br"
            required
          />
        </div>
        <div class="sm:col-span-2">
          <label class="label" for="f-sub-nome">Nome do contato ou do setor (opcional)</label>
          <input id="f-sub-nome" v-model="form.substituto_nome" type="text" maxlength="160" class="input" />
        </div>
        <p id="f-sub-ajuda" class="sm:col-span-2 lg:col-span-4 -mt-2 text-xs text-slate-500 dark:text-slate-400">
          Indique um servidor, setor ou e-mail (da Direção, da Prefeitura do campus ou outro) que a SANE
          (Reitoria) possa contatar para resolver questões administrativas de rotina durante as suas férias,
          como confirmações de entrega, ajustes de planejamento e contato com fornecedores. Esta indicação
          não designa substituto nem transfere atribuições da nutricionista.
        </p>
        <div class="sm:col-span-2 lg:col-span-4">
          <label class="label" for="f-obs">Observações (opcional)</label>
          <textarea id="f-obs" v-model="form.observacoes" rows="2" maxlength="1000" class="input resize-y"></textarea>
        </div>
        <p v-if="erroForm" class="sm:col-span-2 lg:col-span-4 text-sm text-amber-700 dark:text-amber-300">{{ erroForm }}</p>
        <div class="sm:col-span-2 lg:col-span-4 flex justify-end gap-2">
          <button v-if="editando" type="button" class="btn-ghost" @click="cancelar">Cancelar edição</button>
          <button type="submit" class="btn-primary" :disabled="salvando || !!erroForm">
            {{ salvando ? "Salvando…" : editando ? "Salvar alterações" : "Registrar férias" }}
          </button>
        </div>
      </form>
    </section>
  </div>
</template>
