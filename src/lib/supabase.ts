import { createClient } from "@supabase/supabase-js";

const url = import.meta.env.VITE_SUPABASE_URL;
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY;
const USE_API = import.meta.env.VITE_USE_API === "1";

if (!url || !anonKey) {
  console.error(
    "[supabase] Variáveis VITE_SUPABASE_URL e VITE_SUPABASE_ANON_KEY não estão definidas. " +
      "Crie um arquivo .env.local seguindo .env.example."
  );
}

const RESTV1 = url + "/rest/v1/";
const STORAGEV1 = url + "/storage/v1/";
// O Storage tambem pode passar pela camada de API (upload/download de PDFs),
// atras de uma flag separada (off por padrao). O download por URL assinada e
// anonimo e segue direto ao Supabase, entao nao depende disto.
const PROXY_STORAGE = import.meta.env.VITE_PROXY_STORAGE === "1";

// Quando a camada de API está ligada (build do Azure SWA), as chamadas REST/PostgREST
// do supabase-js (leituras, escritas e RPC) são roteadas para /api/rest/* — mesma
// RLS, com o token do usuário em x-sb-token (o SWA consome o header Authorization).
// Auth e Storage continuam falando direto com o Supabase.
//
// Se o token tiver expirado (aba aberta/ociosa por muito tempo), o PostgREST responde
// 401 "JWT expired". Nesse caso renovamos a sessão e repetimos a requisição uma vez —
// assim um salvamento nunca falha só porque o token venceu enquanto a tela estava aberta.
// Falha transitória do Azure SWA/Functions (instância reiniciando logo após um
// deploy, ou "cold start"): o SWA responde 500 "Backend call failure" ou 502/503/
// 504 antes de a função rodar. Só leituras (GET/HEAD) são repetidas, até duas
// vezes, com espera crescente — repetir uma escrita poderia gravar em dobro.
const TRANSITORIO = new Set([502, 503, 504]);
async function fetchComRetentativa(target: string, init: RequestInit): Promise<Response> {
  const metodo = (init.method ?? "GET").toUpperCase();
  const idempotente = metodo === "GET" || metodo === "HEAD";
  let res = await fetch(target, init);
  for (let tentativa = 1; idempotente && tentativa <= 2; tentativa++) {
    let transitorio = TRANSITORIO.has(res.status);
    if (!transitorio && res.status === 500) {
      const corpo = await res.clone().text().catch(() => "");
      transitorio = /backend call failure/i.test(corpo);
    }
    if (!transitorio) break;
    await new Promise((r) => setTimeout(r, 400 * 3 ** (tentativa - 1)));
    res = await fetch(target, init);
  }
  return res;
}

const apiFetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
  const u =
    typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  const isRest = USE_API && u.startsWith(RESTV1);
  const isStorage = USE_API && PROXY_STORAGE && u.startsWith(STORAGEV1);
  if (!isRest && !isStorage) return fetch(input, init);

  const target = isRest
    ? "/api/rest/" + u.slice(RESTV1.length)
    : "/api/storage/" + u.slice(STORAGEV1.length);
  const buildHeaders = (token: string | null): Headers => {
    const headers = new Headers(init?.headers);
    headers.delete("Authorization");
    headers.delete("apikey");
    if (token) headers.set("x-sb-token", token);
    return headers;
  };

  const authHeader = new Headers(init?.headers).get("Authorization");
  const token = authHeader ? authHeader.replace(/^Bearer\s+/i, "") : null;

  let res = await fetchComRetentativa(target, { ...init, headers: buildHeaders(token) });
  if (res.status === 401) {
    const { data } = await supabase.auth.refreshSession();
    const fresh = data.session?.access_token ?? null;
    if (fresh && fresh !== token) {
      res = await fetchComRetentativa(target, { ...init, headers: buildHeaders(fresh) });
    }
  }
  return res;
};

export const supabase = createClient(url, anonKey, {
  auth: {
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: true,
  },
  global: USE_API ? { fetch: apiFetch } : undefined,
});
