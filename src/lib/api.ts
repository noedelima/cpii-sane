// Cliente da camada de API (Azure Functions servidas em /api/* pelo Static Web App).
//
// Estrangulamento por flag de build: quando VITE_USE_API="1" (ligado no build do
// Azure SWA; desligado no GitHub Pages), as views passam a usar estes métodos em
// vez de chamar o supabase-js direto. Cada chamada manda o JWT do Supabase no
// header Authorization; a Function valida e consulta o banco sob a RLS do usuário.
import { supabase } from "@/lib/supabase";

export const USE_API = import.meta.env.VITE_USE_API === "1";

const BASE = "/api";

async function authHeaders(): Promise<Record<string, string>> {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  // O Azure SWA consome o header Authorization para a própria auth, então o token
  // do Supabase vai num header próprio (x-sb-token), que o SWA repassa intacto.
  return token ? { "x-sb-token": token } : {};
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const doFetch = async () => {
    const headers: Record<string, string> = { ...(await authHeaders()) };
    if (body !== undefined) headers["Content-Type"] = "application/json";
    return fetch(`${BASE}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  };
  let res = await doFetch();
  // Token expirado (aba ociosa por muito tempo): renova a sessão e repete uma vez.
  if (res.status === 401) {
    await supabase.auth.refreshSession();
    res = await doFetch();
  }
  if (!res.ok) {
    let msg = `Erro ${res.status}`;
    try {
      const b = await res.json();
      if (b && b.error) msg = b.error;
    } catch {
      /* corpo não-JSON */
    }
    throw new Error(msg);
  }
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

export interface DashboardResp {
  resumo: Record<string, unknown>[];
  recibosPendentes: number;
  nfsPendentes: number;
}

export interface AnalyticsResp {
  mensal: Record<string, unknown>[];
  itens: Record<string, unknown>[];
  abc: Record<string, unknown>[];
  campus: Record<string, unknown>[];
  fornecedor: Record<string, unknown>[];
}

export interface ListResp<T> {
  data: T[];
  total: number;
}

function qs(params: Record<string, string | number | null | undefined>): string {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== null && v !== undefined && v !== "") p.set(k, String(v));
  }
  const s = p.toString();
  return s ? `?${s}` : "";
}

export interface RecibosParams {
  page?: number;
  busca?: string;
  campus?: string | number;
  grupo?: string | number;
  status?: string;
  excluidos?: number;
  de?: string; // data de recebimento, AAAA-MM-DD
  ate?: string;
}
export interface NFParams {
  page?: number;
  busca?: string;
  grupo?: string | number;
  status?: string;
  excluidos?: number;
}

type Row = Record<string, unknown>;

export const api = {
  me: () => request<{ user: { id: string; email?: string }; perfil: Row | null }>("GET", "/me"),
  dashboard: () => request<DashboardResp>("GET", "/dashboard"),
  analytics: () => request<AnalyticsResp>("GET", "/analytics"),
  estimativa: () => request<{ data: Row[] }>("GET", "/estimativa"),
  recibos: (params: RecibosParams) =>
    request<ListResp<Row>>("GET", "/recibos" + qs(params as Record<string, string | number | null | undefined>)),
  notasFiscais: (params: NFParams) =>
    request<ListResp<Row>>("GET", "/notas-fiscais" + qs(params as Record<string, string | number | null | undefined>)),
  empenhos: (p?: { excluidos?: number }) =>
    request<{ data: Row[] }>("GET", "/empenhos" + qs((p ?? {}) as Record<string, string | number | null | undefined>)),
  grupos: () => request<{ data: Row[] }>("GET", "/grupos"),
};
