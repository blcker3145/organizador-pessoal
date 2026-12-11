/* Cliente do Google Agenda: conversa com a função "google-calendar" do Supabase. */
import { FunctionsHttpError } from "@supabase/supabase-js";
import type { GCalendar, GEvent } from "./calendar";
import { createStore } from "./createStore";
import { appUrl, supabase } from "./supabase";
import { sessionStore } from "./sync";

const GCAL_FUNCTION = (import.meta.env.VITE_SUPABASE_GCAL_FUNCTION as string | undefined)?.trim() || "google-calendar";

export class GcalError extends Error {
  constructor(message: string, public code?: string) {
    super(message);
  }
}

type Backend = (body: Record<string, unknown>) => Promise<unknown>;

/** Em desenvolvimento dá para trocar o servidor por um simulado (window.__gcalMock). */
function devMock(): Backend | null {
  if (!import.meta.env.DEV) return null;
  const mock = (window as unknown as { __gcalMock?: Backend }).__gcalMock;
  return typeof mock === "function" ? mock : null;
}

async function call<T>(body: Record<string, unknown>): Promise<T> {
  const mock = devMock();
  if (mock) {
    try {
      return (await mock(body)) as T;
    } catch (e) {
      const err = e as { message?: string; code?: string };
      throw new GcalError(err.message || "Erro no Google Agenda.", err.code);
    }
  }
  if (!supabase) throw new GcalError("O servidor ainda não foi configurado.");
  const { data, error } = await supabase.functions.invoke(GCAL_FUNCTION, { body });
  if (error) {
    let message = "";
    let code: string | undefined;
    if (error instanceof FunctionsHttpError) {
      try {
        const payload = await error.context.json();
        message = payload?.error || "";
        code = payload?.code;
      } catch {
        /* resposta sem JSON */
      }
      if (!message && error.context.status === 404) message = "A função do Google Agenda ainda não foi publicada no Supabase.";
    }
    if (!message) message = "Não foi possível falar com o servidor do Google Agenda. Confira sua internet.";
    if (code === "NOT_CONNECTED") gcalStore.set((s) => ({ ...s, connected: false, email: null }));
    throw new GcalError(message, code);
  }
  return data as T;
}

/* ---------------- Estado da conexão ---------------- */

interface GcalState {
  checked: boolean;
  configured: boolean;
  connected: boolean;
  email: string | null;
  calendars: GCalendar[];
  error: string;
  /** muda a cada alteração para as telas recarregarem os eventos */
  version: number;
}

export const gcalStore = createStore<GcalState>({ checked: false, configured: true, connected: false, email: null, calendars: [], error: "", version: 0 });
export const useGcal = gcalStore.use;
const set = (p: Partial<GcalState>) => gcalStore.set((s) => ({ ...s, ...p }));
export const bumpGcal = () => gcalStore.set((s) => ({ ...s, version: s.version + 1 }));

let statusPromise: Promise<void> | null = null;

export function refreshGcalStatus(force = false): Promise<void> {
  // outra conta no mesmo navegador: começa do zero com a cópia dela
  if (snapKey() !== snapshotUser) {
    force = true;
    statusPromise = null;
    gcalStore.set((g) => ({ checked: false, configured: true, connected: false, email: null, calendars: [], error: "", version: g.version + 1 }));
    restoreSnapshot();
  }
  if (statusPromise && !force) return statusPromise;
  statusPromise = (async () => {
    try {
      const status = await call<{ configured: boolean; connected: boolean; email: string | null }>({ action: "status" });
      set({ checked: true, configured: status.configured, connected: status.connected, email: status.email, error: "" });
      if (status.connected) await loadCalendars();
      else set({ calendars: [] });
      saveSnapshot();
    } catch (e) {
      set({ checked: true, error: e instanceof Error ? e.message : "Erro ao verificar o Google Agenda." });
    }
  })();
  return statusPromise;
}

export async function loadCalendars() {
  const { items } = await call<{ items: GCalendar[] }>({ action: "calendars" });
  // agenda principal primeiro, depois as próprias, depois as assinadas
  const rank = (c: GCalendar) => (c.primary ? 0 : c.accessRole === "owner" ? 1 : c.accessRole === "writer" ? 2 : 3);
  const calendars = [...items].sort((a, b) => rank(a) - rank(b) || a.summary.localeCompare(b.summary));
  // lista igual à guardada: não força as telas a recarregar os eventos
  if (JSON.stringify(calendars) === JSON.stringify(gcalStore.get().calendars)) return;
  set({ calendars, version: gcalStore.get().version + 1 });
  saveSnapshot();
}

export async function connectGoogle() {
  const returnTo = `${appUrl()}${window.location.hash || "#/agenda"}`;
  const { url } = await call<{ url: string }>({ action: "connect", returnTo });
  window.location.assign(url);
}

export async function disconnectGoogle() {
  await call({ action: "disconnect" });
  set({ connected: false, email: null, calendars: [] });
  eventCache.clear();
  saveSnapshot();
  bumpGcal();
}

/** Lê o retorno do login do Google (?gcal=...) e limpa o endereço. */
export function consumeGcalReturn(): { ok: boolean; reason?: string } | null {
  const params = new URLSearchParams(window.location.search);
  const status = params.get("gcal");
  if (!status) return null;
  const reason = params.get("motivo") || undefined;
  params.delete("gcal");
  params.delete("motivo");
  const query = params.toString();
  window.history.replaceState(null, "", `${window.location.pathname}${query ? `?${query}` : ""}${window.location.hash}`);
  return { ok: status === "conectado", reason };
}

export const GCAL_RETURN_MESSAGES: Record<string, string> = {
  negado: "Você cancelou a autorização no Google. Nada foi conectado.",
  permissao: "O Google não liberou o acesso à agenda. Conecte de novo e marque a permissão do Google Agenda.",
  troca: "O Google não confirmou a conexão. Confira o ID e a chave do cliente OAuth no Supabase e o endereço de retorno no Google Cloud.",
  sem_refresh: "O Google não enviou a autorização de longo prazo. Remova o acesso do Organizador em myaccount.google.com/permissions e conecte de novo.",
  banco: "Não foi possível salvar a conexão. Confira se o SQL da agenda foi aplicado no Supabase.",
  google: "O Google recusou a conexão. Tente de novo.",
};

/* ---------------- Eventos ---------------- */

export async function listEvents(calendarIds: string[], timeMin: Date, timeMax: Date, q?: string) {
  if (!calendarIds.length) return { items: [] as GEvent[], errors: [] as { calendarId: string; message: string }[] };
  return call<{ items: GEvent[]; errors: { calendarId: string; message: string }[] }>({
    action: "events",
    calendarIds,
    timeMin: timeMin.toISOString(),
    timeMax: timeMax.toISOString(),
    q: q || undefined,
  });
}

export async function getEvent(calendarId: string, eventId: string) {
  return (await call<{ event: GEvent }>({ action: "event", calendarId, eventId })).event;
}

export async function createEvent(calendarId: string, event: Record<string, unknown>, sendUpdates?: "all" | "none", bump = true) {
  const res = await call<{ event: GEvent }>({ action: "create", calendarId, event, sendUpdates });
  if (bump) bumpGcal();
  return res.event;
}

export async function updateEvent(calendarId: string, eventId: string, event: Record<string, unknown>, sendUpdates?: "all" | "none", bump = true) {
  const res = await call<{ event: GEvent }>({ action: "update", calendarId, eventId, event, sendUpdates });
  if (bump) bumpGcal();
  return res.event;
}

export async function moveEvent(calendarId: string, eventId: string, destination: string, bump = true) {
  const res = await call<{ event: GEvent }>({ action: "move", calendarId, eventId, destination });
  if (bump) bumpGcal();
  return res.event;
}

export async function deleteEvent(calendarId: string, eventId: string, sendUpdates?: "all" | "none", bump = true) {
  await call({ action: "delete", calendarId, eventId, sendUpdates });
  if (bump) bumpGcal();
}

export async function respondEvent(calendarId: string, eventId: string, status: "accepted" | "declined" | "tentative") {
  const res = await call<{ event: GEvent }>({ action: "respond", calendarId, eventId, status });
  bumpGcal();
  return res.event;
}

export function writableCalendars(calendars: GCalendar[]) {
  return calendars.filter((c) => c.accessRole === "owner" || c.accessRole === "writer");
}

/* ---------------- Cópia guardada (abre a agenda sem esperar o servidor) ---------------- */

const snapKey = () => {
  const id = sessionStore.get().user?.id;
  return id ? `organizador:gcal:${id}` : null;
};

interface RangeEntry {
  from: number;
  to: number;
  items: GEvent[];
  at: number;
}

/** Eventos já lidos por período, para trocar de semana ou mês sem esperar. */
const eventCache = new Map<string, RangeEntry>();
let snapshotUser: string | null = null;

function restoreSnapshot() {
  const key = snapKey();
  snapshotUser = key;
  eventCache.clear();
  if (!key) return;
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return;
    const snap = JSON.parse(raw) as { configured: boolean; connected: boolean; email: string | null; calendars: GCalendar[]; ranges?: [string, RangeEntry][] };
    (snap.ranges || []).forEach(([k, v]) => eventCache.set(k, v));
    set({ checked: true, configured: snap.configured, connected: snap.connected, email: snap.email, calendars: snap.calendars || [] });
  } catch {
    /* cópia estragada: espera o servidor */
  }
}

let snapTimer: number | undefined;
function saveSnapshot() {
  window.clearTimeout(snapTimer);
  snapTimer = window.setTimeout(() => {
    const key = snapKey();
    if (!key) return;
    const g = gcalStore.get();
    // guarda só os períodos vistos por último (sem buscas)
    const ranges = [...eventCache.entries()].filter(([k]) => k.endsWith("|q:")).sort((a, b) => b[1].at - a[1].at).slice(0, 6);
    try {
      localStorage.setItem(key, JSON.stringify({ configured: g.configured, connected: g.connected, email: g.email, calendars: g.calendars, ranges }));
    } catch {
      /* navegador cheio: segue sem cópia */
    }
  }, 300);
}

export function rangeKey(calendarIds: string[], from: number, to: number, q = "") {
  return `${calendarIds.join(",")}|${from}|${to}|q:${q}`;
}

export function cachedRange(key: string): GEvent[] | null {
  return eventCache.get(key)?.items || null;
}

export function storeRange(key: string, from: number, to: number, items: GEvent[]) {
  eventCache.set(key, { from, to, items, at: Date.now() });
  if (eventCache.size > 40) {
    const oldest = [...eventCache.entries()].sort((a, b) => a[1].at - b[1].at)[0];
    if (oldest) eventCache.delete(oldest[0]);
  }
  if (!key.endsWith("|q:")) return;
  saveSnapshot();
}

/** Lê um período vizinho em segundo plano, para a próxima troca ser instantânea. */
export async function prefetchRange(calendarIds: string[], from: Date, to: Date) {
  const key = rangeKey(calendarIds, from.getTime(), to.getTime());
  if (eventCache.has(key)) return;
  try {
    const res = await listEvents(calendarIds, from, to);
    storeRange(key, from.getTime(), to.getTime(), res.items);
  } catch {
    /* tenta de novo quando a pessoa abrir esse período */
  }
}

/* ---------------- Mudanças otimistas ---------------- */

export const evKey = (calendarId: string, id: string) => `${calendarId}:${id}`;

interface PendingChange {
  op: number;
  /** calendário:id do evento afetado */
  key: string;
  /** null = some da tela */
  event: GEvent | null;
  settledAt?: number;
}

/** O que a tela mostra antes de o Google confirmar. */
export const pendingStore = createStore<PendingChange[]>([]);
export const usePending = pendingStore.use;
let opSeq = 0;

export const isTempEvent = (id: string) => id.startsWith("tmp-");

const overlaps = (ev: GEvent, from: number, to: number) => {
  const s = ev.start?.dateTime ? Date.parse(ev.start.dateTime) : ev.start?.date ? Date.parse(`${ev.start.date}T00:00`) : NaN;
  const e = ev.end?.dateTime ? Date.parse(ev.end.dateTime) : ev.end?.date ? Date.parse(`${ev.end.date}T00:00`) : s;
  return s < to && e > from;
};

/**
 * Mostra a mudança na hora. Devolve `done` (deu certo: troca pelo evento real
 * e recarrega em silêncio) e `fail` (desfaz o que a tela mostrou).
 */
export function optimistic(changes: { calendarId: string; id: string; event: GEvent | null }[]) {
  const op = ++opSeq;
  pendingStore.set((list) => [...list, ...changes.map((c) => ({ op, key: evKey(c.calendarId, c.id), event: c.event }))]);
  return {
    done(real?: { replace: string; event: GEvent | null }[]) {
      const now = Date.now();
      pendingStore.set((list) =>
        list.map((p) => {
          if (p.op !== op) return p;
          const r = real?.find((x) => x.replace === p.key);
          return r ? { ...p, key: r.event ? evKey(r.event.calendarId, r.event.id) : p.key, event: r.event, settledAt: now } : { ...p, settledAt: now };
        }),
      );
      // os períodos guardados já passam a ter a mudança (evita piscar ao voltar para eles)
      const settled = pendingStore.get().filter((p) => p.op === op);
      eventCache.forEach((entry) => {
        let items = entry.items;
        settled.forEach((p) => {
          items = items.filter((e) => evKey(e.calendarId, e.id) !== p.key);
          if (p.event && overlaps(p.event, entry.from, entry.to)) items = [...items, p.event];
        });
        entry.items = items;
      });
      bumpGcal();
    },
    fail() {
      pendingStore.set((list) => list.filter((p) => p.op !== op));
    },
  };
}

/** Uma leitura começada depois da confirmação já traz a mudança: o rascunho pode sair. */
export function clearSettled(fetchStartedAt: number) {
  const list = pendingStore.get();
  if (list.some((p) => p.settledAt && p.settledAt <= fetchStartedAt)) pendingStore.set(list.filter((p) => !p.settledAt || p.settledAt > fetchStartedAt));
}

/** Aplica os rascunhos sobre a lista vinda do Google. */
export function applyPending(items: GEvent[], pending: PendingChange[]): GEvent[] {
  if (!pending.length) return items;
  const byKey = new Map<string, GEvent | null>();
  pending.forEach((p) => byKey.set(p.key, p.event));
  const out = items.filter((e) => !byKey.has(evKey(e.calendarId, e.id)));
  byKey.forEach((ev) => ev && out.push(ev));
  return out;
}
