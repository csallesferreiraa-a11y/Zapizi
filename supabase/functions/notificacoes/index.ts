// Rotina Carol · Edge Function "notificacoes"
// Roda a cada 15 minutos (pg_cron) e manda os lembretes pro celular/computador.
// As chaves ficam no cofre (Vault) do Supabase e são lidas pela função public.rotina_push_config().
import webpush from "npm:web-push@3.6.7";
import { createClient } from "npm:@supabase/supabase-js@2";

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
let CFG: { pub: string; priv: string; cron: string } | null = null;
async function config() {
  if (CFG) return CFG;
  const { data, error } = await db.rpc("rotina_push_config");
  if (error || !data?.pub) throw new Error("config: " + (error?.message || "vazia"));
  CFG = data;
  webpush.setVapidDetails("mailto:avisos@rotina.app", data.pub, data.priv);
  return CFG!;
}

const TZ = "America/Sao_Paulo";
const WINDOW = 15; // minutos entre execuções
const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-cron-secret" };
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });

// ---------- datas no fuso de São Paulo ----------
function nowLocal() {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", weekday: "short", hour12: false }).formatToParts(new Date()).map(x => [x.type, x.value]));
  const date = `${p.year}-${p.month}-${p.day}`;
  const min = (Number(p.hour) % 24) * 60 + Number(p.minute);
  const dow = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(p.weekday);
  return { date, min, dow };
}
const toMin = (t: string) => { const [h, m] = String(t || "").split(":").map(Number); return (h || 0) * 60 + (m || 0); };
const addDays = (iso: string, n: number) => { const d = new Date(iso + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const weekStart = (iso: string) => { const d = new Date(iso + "T12:00:00Z"), w = d.getUTCDay(); return addDays(iso, -(w === 0 ? 6 : w - 1)); };
const inWindow = (nowMin: number, target: number) => nowMin >= target && nowMin < target + WINDOW;

// ---------- o que avisar, a partir do estado salvo do site ----------
type Msg = { key: string; title: string; body: string; url?: string };
function dueMessages(s: any, now: ReturnType<typeof nowLocal>): Msg[] {
  const out: Msg[] = [], t = now.date, life = s.life || {}, n = s.notify || {};
  const cfg = (k: string, def: string) => ({ on: n[k]?.on !== false, time: n[k]?.time || def });
  const ch = life.challenge, log = ch?.log || {};
  const xp = life.english?.xp || {}, goal = life.english?.goal || 50;
  const done = (it: any, d: string) => {
    if (it.auto === "water" && (life.water?.[d] || 0) >= (life.waterTarget || 8)) return true;
    if (it.auto === "treino" && (life.workouts || []).some((w: any) => w.date === d)) return true;
    if (it.auto === "ingles" && (xp[d] || 0) >= goal) return true;
    if (it.auto === "leitura" && (life.pagesLog?.[d] || 0) >= 10) return true;
    return !!log[d]?.[it.id];
  };
  const items = (ch?.items || []).filter((i: any) => !i.archived && !i.times);
  const inChallenge = ch && t >= ch.start && t <= ch.end;

  const manha = cfg("manha", "08:00");
  if (manha.on && inWindow(now.min, toMin(manha.time))) {
    const m = items.filter((i: any) => (i.when || "dia") === "manha").length;
    out.push({ key: "manha", title: "Bom dia, Carol ☀️", body: inChallenge ? `Dia ${Math.round((Date.parse(t) - Date.parse(ch.start)) / 864e5) + 1} do desafio. ${m ? m + (m === 1 ? " item" : " itens") + " na rotina da manhã." : "Faça seu check-in."}` : "Faça seu check-in e escolha uma prioridade só sua." });
  }
  const peso = cfg("peso", "07:30");
  if (peso.on && now.dow === Number(life.profile?.weighDay ?? 1) && inWindow(now.min, toMin(peso.time))) {
    const ws = weekStart(t), we = addDays(ws, 6);
    if (!(life.weights || []).some((w: any) => w.date >= ws && w.date <= we)) out.push({ key: "peso", title: "Dia de pesar ⚖️", body: "De manhã, antes do café. Registre na Saúde.", url: "./#vida-saude" });
  }
  const ingles = cfg("ingles", "20:00");
  if (ingles.on && inWindow(now.min, toMin(ingles.time)) && (xp[t] || 0) < goal) {
    let streak = 0, d = addDays(t, -1); while ((xp[d] || 0) >= goal && streak < 999) { streak++; d = addDays(d, -1); }
    out.push({ key: "ingles", title: streak ? `Sequência de ${streak} dias em risco 🔥` : "Inglês de hoje", body: streak ? "Uma lição de 8 minutos mantém a sequência viva." : "Que tal uma lição rápida de 8 minutos?", url: "./#vida-ingles" });
  }
  const noite = cfg("noite", "21:30");
  if (noite.on && inChallenge && inWindow(now.min, toMin(noite.time))) {
    const left = items.filter((i: any) => (i.when || "dia") === "noite" && !done(i, t)).length;
    if (left) out.push({ key: "noite", title: "Rotina da noite 🌙", body: `Faltam ${left} ${left === 1 ? "item" : "itens"}. Depois é descansar.` });
  }
  const rev = cfg("revisao", "19:00");
  if (rev.on && now.dow === 0 && inWindow(now.min, toMin(rev.time)) && !life.reviews?.[weekStart(t)]?.done) {
    out.push({ key: "revisao", title: "Revisão da semana", body: "10 minutos pra fechar a semana e começar a próxima leve." });
  }
  const sumiu = cfg("sumiu", "18:00");
  if (sumiu.on && inWindow(now.min, toMin(sumiu.time)) && (s.lastSeen || "") < t) {
    out.push({ key: "sumiu", title: "Passando pra lembrar 💜", body: "Você ainda não abriu sua rotina hoje. Dois minutos já ajudam." });
  }
  const ag = n.agenda || {};
  if (ag.on !== false) {
    const lead = Number(ag.lead ?? 10);
    (s.demands || []).filter((x: any) => !x.done && x.date === t && x.time).forEach((x: any) => {
      if (inWindow(now.min, toMin(x.time) - lead)) out.push({ key: "ag:" + x.id, title: x.time + " · " + String(x.title || "Compromisso").slice(0, 80), body: lead ? `Começa em ${lead} min.` : "Começa agora." });
    });
  }
  return out;
}

// ---------- envio ----------
async function sendTo(owner: string, msg: Omit<Msg, "key">) {
  const { data: subs } = await db.from("push_subs").select("id, sub").eq("owner", owner);
  let n = 0;
  for (const row of subs || []) {
    try { await webpush.sendNotification(row.sub, JSON.stringify(msg)); n++; }
    catch (e: any) { if (e?.statusCode === 404 || e?.statusCode === 410) await db.from("push_subs").delete().eq("id", row.id); }
  }
  return n;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const cfg = await config();
  let body: any = {};
  try { body = await req.json(); } catch (_) { /* sem corpo */ }

  // teste pelo botão das configurações (usuária logada)
  if (body.test) {
    const token = (req.headers.get("Authorization") || "").replace("Bearer ", "");
    const { data } = await db.auth.getUser(token);
    if (!data?.user) return json({ error: "unauthorized" }, 401);
    const sent = await sendTo(data.user.id, { title: "Rotina Carol", body: "Notificações funcionando ✨" });
    return json({ sent });
  }

  // execução agendada
  if (req.headers.get("x-cron-secret") !== cfg.cron) return json({ error: "forbidden" }, 403);
  const now = nowLocal();
  const { data: subs } = await db.from("push_subs").select("owner");
  const owners = [...new Set((subs || []).map((s: any) => s.owner))];
  let total = 0;
  for (const owner of owners) {
    const { data: row } = await db.from("rotina_state").select("data").eq("owner", owner).maybeSingle();
    if (!row?.data) continue;
    for (const m of dueMessages(row.data, now)) {
      const { error } = await db.from("push_log").insert({ owner, key: `${m.key}:${now.date}` });
      if (error) continue; // já enviado hoje
      total += await sendTo(owner, { title: m.title, body: m.body, url: m.url || "./" });
    }
  }
  return json({ ok: true, at: now, sent: total });
});
