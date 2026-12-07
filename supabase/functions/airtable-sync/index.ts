// Edge Function: the Phase 3 QUOTE PUSH — one event of a quote / design contract → its
// Airtable CRM card, Quotes row and Payments rows. Called by the app's manual-confirm
// "Push to CRM" panel (staff session — verify_jwt ON): the panel first calls dryRun to
// show the plan, then calls again without dryRun to execute THE SAME plan.
//
//   POST { ref: "QT-0097" | "DC-0003", event, dryRun?: true, cardOverride?: "rec…" }
//     event ∈ sent · superseded · merged · accepted · declined · contract_generated · contract_sent · contract_signed
//           · figures (a Sent quote edited in place: row Value/Scope + card Quote Value only;
//             body.resent:true also sets the card's Quote Sent Date to today)
//
// Contract = C:\Dev\FirstLight\Airtable CRM\AIRTABLE_FIELD_MAP.md (never copied into this
// repo; field ids are inert without the base id, which is a secret). Rules honoured here:
//   * every push idempotent — Quotes rows upserted on Ref, Payments matched by name
//   * field IDS as keys, NEVER typecast, exact List strings (spaces around >)
//   * "Contract Sent or beyond" is an EXPLICIT 11-list set, never option order: values are
//     written there but the card NEVER moves
//   * Superseded: prior status comes from the AIRTABLE Quotes row (the CRM's last-pushed
//     state is the durable memory): no row → never pushed → no write at all; Sent or
//     Accepted → Amendments unless another row on the card is Accepted (options flow) or
//     the card is beyond the guard. No financial write on supersede.
//   * Merged (CRM + Neal, 14/09/26): an original COMBINED with another quote into one —
//     supersede minus the card move: row Status → Merged (its own option), its own
//     uninvoiced plan milestones deleted, NO Quote Value / List write, no stranding check,
//     no decision. The combined quote's own events move the card. Skip when no row.
//   * Supersedes (fldXmzVIJwGnmtDHC, multi link): supersedes_ref may be ONE ref (a revision)
//     or a COMMA LIST (a merge). Every push of a QT- row rewrites the link to every listed
//     original that HAS a row (absent ones noted, never created) — a late row self-heals.
//   * Accepted: Date Sent backfilled from the card's Quote Sent Date when the row has none;
//     card → Quote Accepted only if no other row on the card is still Sent
//   * Declined: row only; the stage is never touched (archiving is a human tick)
//   * Quote Value: Σ Accepted rows if any are Accepted, else Σ Sent rows ("follows the
//     accepted quote"); recomputed on sent / accepted / declined, never on supersede.
//     An OPTION SET (quotes.option_group) counts once, at its highest Sent option, and a
//     quote's own Supersedes refs are left out of every figure it pushes (CRM, 20/11/26).
//   * Quote relationships at Send (CRM + Neal, 20/11/26): a superseded Sent quote never goes
//     to Amendments while another quote on the card is still Sent, or once our database holds
//     its replacement as Sent/Accepted (order never matters); value recalculated there.
//     On declined an EMPTY pool leaves the card's figure alone (CRM, 20/09/26) — no
//     information is not zero, and pre-CRM cards hold a Trello value the push never owned
//   * Quoted By omitted (and logged) unless it matches an option exactly
//   * Payments on (re)generation: create missing; update Amount on a name match ONLY if
//     Invoice Sent and Completed are both unticked; never touch invoiced/completed rows,
//     never delete, list dropped milestones — never guess at money. Trigger Date untouched.
//     EXCEPT (CRM + Neal, 25/11/26) a row that is INVOICED BUT NOT PAID (Invoice Sent ticked,
//     no Date Paid, not Completed): a changed amount / a dropped line no longer blocks — one
//     patch un-invoices the row and fills "Invoice to void" (CHANGED|no|old amount, or
//     DROPPED|…) so the CRM asks the office to void the old invoice. Paid / Completed rows
//     block exactly as before.
//   * DC- contract_generated: Quotes row + Payments only (no Job Number / Project Value)
//   * QT- contract_generated also prefixes the Card Name with the ref ("QT-0080 Philippa
//     Barber") — only when the name carries no QT ref yet; an existing one is never touched
//   * contract_signed routes by prefix: QT- → Contract Signed, DC- → Design Contract Signed
//   * NEVER writes the four RAMS fields or the legacy RAMS checkboxes
//
// Secrets: AIRTABLE_SYNC_TOKEN (read+write, base-scoped), AIRTABLE_BASE_ID. Sandbox-only
// test redirects (MUST NOT exist on live): AIRTABLE_TEST_CARD (every card write goes to the
// CRM's nominated test card) and AIRTABLE_TEST_REF_PREFIX (Quotes-row Ref gets this prefix,
// e.g. "ZZZ-", so sandbox test rows never collide with the real refs at go-live).

const T = { cards: "tblhrLdyfVW8zQchA", quotes: "tblwyYldJOSmtIVFl", payments: "tblqY86XB3Y2DGoVX" };
const CARD = {
  name: "fld94ZrpnsYT0Bw9a", list: "fldqEdoSsR6whYUXd", quoteValue: "fld6I3tOHbq8DNG69",
  quoteSentDate: "fldUxILTHcPALSZax", projectValue: "fldlBfNkxOUZS7mvV", jobNumber: "fldTN5Sto5WIP9x8I",
  quoteBy: "fldxs0tD9u1WjxpHm",          // single select, same options as Quotes.Quoted By (CRM, 29/09)
  contractSigned: "fldKqw7Qgx0ae2Ala", designContractSigned: "fldl15deSE4g5eLPc",
  documents: "fldZCN98PNMG7TuGE",       // multipleAttachments — the signed contract PDF goes here (CRM, 08/10)
  designPackage: "fldIOpkqL2PkB1Mmx",   // single select — filled from a design contract's package CODE, only when empty (CRM, 12/10)
  quotesLink: "fld1NVqi5tSRBZMLV",        // reverse link → Quotes rows on this card
  paymentsLink: "fld8tUhJLwxpK11DM",      // reverse link → Payments rows on this card (CRM, 05/09)
};
const Q = {
  ref: "fldYOmdI0Sf59IVIv", type: "fldC007UYNlt2v7uR", card: "fldUAOSbWy1LP9jjK", value: "fldAt1fIqtuED67u1",
  scope: "flddiZWb1tAoiUqYe", status: "fldM3ovzmOliPJC63", dateSent: "fldsLDEQLn5OAOu5l", quotedBy: "flddo51TtLkOmGE2J",
  signingStatus: "fldz8wvktIqMF2Mb5", signed: "fldZYmQH5s4YiggpB", contractGenerated: "fldru1tIQZ8q02iGi",
  supersedes: "fldXmzVIJwGnmtDHC",
};
const P = {
  name: "fldoGJkWMYyZuHQeu", card: "fldiJjezHUzJ9Aael", amount: "fldQwX5mVfQcTUTD8", trigger: "fldZsRzUQgyR8Sjjf",
  triggerList: "fld4HqE9lpB6tBmPP", terms: "fldE0l2zKsDNyXBil", triggerDate: "fldKH5OaJWm6OBV59",
  invoiceSent: "fldiHkoBIlajLleVc", completed: "fldU9fUOIbmSXe4Gl", datePaid: "fldvzx8CPyuJjeZAq",
  // Which contract wrote the row = the Quotes row Ref exactly as pushed (wantRef, so sandbox rows
  // carry the ZZZ- prefix). Blank = pre-CRM Trello row or hand-added extra: never touched.
  // CRM fix #44 (29/09/26): design + build rows share one card, so every comparison is scoped
  // to same-ref rows — a build push no longer holds on the design rows, and a name shared across
  // contracts ("25% on completion") can no longer patch or delete the other contract's row.
  contractRef: "fldj2NVaoeUmifsVG",
  // Cash / other rows (30/09/26, CRM cases A+B): the exact Milestone Name of the invoice
  // figure on the same schedule line; blank when the line has no invoice part.
  pairedInvoice: "fldbo214fdExqdc82",
  invoiceNumber: "fldB61sGUQVKzh9rx",   // read — and BLANKED (with Invoice Sent) by the regenerate void hand-over below, nowhere else
  // Regenerate over an invoiced-not-paid row (CRM + Neal, 25/11/26): "CHANGED|<old invoice
  // number>|<old amount>" or "DROPPED|…". The CRM reads it, raises the office's "Void invoice"
  // task, then clears it (and deletes a DROPPED row itself). We only ever WRITE it.
  invoiceToVoid: "fldYOFe4YgCzk43V1",
};
const rowRef = (p: any) => String((p.fields || {})[P.contractRef] || "").trim();
// A milestone is a FACT (never updated, never deleted) once any of these is set.
const paymentLocked = (f: any) => !!f[P.invoiceSent] || !!f[P.completed] || !!f[P.datePaid];
// Invoiced but the money has not arrived: Invoice Sent ticked OR an Invoice Number on the row
// (CRM 25/11, 2nd round: a completion invoice raised in Xero carries its number before the
// office ticks Sent), no Date Paid, not Completed.
// On a REGENERATE these no longer block (25/11/26) — the row is handed to the CRM to void.
const invoicedNotPaid = (f: any) => (!!f[P.invoiceSent] || !!String(f[P.invoiceNumber] ?? "").trim()) && !f[P.datePaid] && !f[P.completed];
const money2 = (n: number) => round2(n).toFixed(2);   // the marker: plain 1200.00
const moneyGB = (n: number) => round2(n).toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 });   // wording: 1,200.00
const voidMarker = (f: any) => String(f[P.invoiceToVoid] || "").trim();
const droppedPending = (f: any) => voidMarker(f).startsWith("DROPPED|");
// ⚠ STAGE NAMES SHORTENED 19/09/26 (Airtable's kanban headers cut names over ~15 chars; Neal
// approved the short set): every List option on Cards was renamed by hand in Airtable. The
// strings below are the NEW exact names — case and spacing matter, never the old
// "SECTION > Name" forms. The old job-report and ready-to-present stages were deleted the
// same day and have no successor (the guard set went from 12 names to 11).
// "Contract Sent or beyond" — the explicit set (CRM, 05/09/26; 11 names since 19/09).
// Option order is NOT workflow order.
const BEYOND = new Set([
  "Contract Sent", "Jobs Scheduled", "Small Jobs", "Snags", "Planning",
  "In Progress", "On Hold", "Awaiting Plants", "Final Inv Due", "INV + Review", "Complete",
]);
// "Work started" (CRM + Neal, 05/09 — the SUPERSEDE boundary): Contract Sent and the four
// pre-start jobs columns still count as "before work starts" — a supersede there is a
// re-quote and the card goes back to Amendments regardless of signed/paid. From
// In Progress onward the push HOLDS and asks.
const PRE_START = new Set(["Contract Sent", "Jobs Scheduled", "Small Jobs", "Snags", "Planning"]);
const workStarted = (list: string | null) => !!list && BEYOND.has(list) && !PRE_START.has(list);
const LIST = { quoteSent: "Quote Sent", accepted: "Quote Accepted", amendments: "Amendments" };
const QUOTED_BY = new Set(["Neal Baker", "Liam Pickering"]);
const TYPE = { qt: "Quote (QT)", dc: "Design Contract (DC)" };
// Cards.Design Package by the contract line's package CODE (CRM, 12/10/26) — by code, not the
// snapshotted name: older contracts carry old names ("Garden Design Service — Standard Plus
// Package"). Any other code (GD03, SRV01-only, none) writes nothing; the office picks by hand.
const DESIGN_PACKAGE_BY_CODE: Record<string, string> = { GD01: "The Standard Package", GD02: "The 3D Plus Package" };
const EVENTS = new Set(["signed_doc", "figures", "sent", "superseded", "merged", "accepted", "declined", "contract_generated", "contract_sent", "contract_signed", "deleted"]);
// Event 7 (CRM, 07/09): a signing link going out moves the card into the contract stage —
// QT- → Contract Sent, DC- → Design Contract — unless it's already past the guard.
const LIST_CONTRACT_SENT = { qt: "Contract Sent", dc: "Design Contract" };
// A quote ref anywhere in a card name: "QT-0082", "FL3323/QT-0082", and the hyphen-less
// "QT0017" that pre-CRM cards carry. Used to decide whether a build contract may prefix it.
const HAS_QT_REF = /QT[-\s]?\d/i;

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, content-type, apikey, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (status: number, body: Record<string, unknown>) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });
const round2 = (n: number) => Math.round(n * 100) / 100;
const dateOnly = (iso: unknown) => (iso ? String(iso).slice(0, 10) : null);
const stripHtml = (h: unknown) => String(h || "").replace(/<br\s*\/?>/gi, "\n").replace(/<\/p>/gi, "\n").replace(/<[^>]+>/g, "")
  .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/\n{3,}/g, "\n\n").trim();

// ── Supabase (service role) ─────────────────────────────────────────────────────
function sbHeaders() {
  const KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  return { apikey: KEY, Authorization: "Bearer " + KEY, "Content-Type": "application/json" };
}
async function sbGet(path: string) {
  const r = await fetch(`${Deno.env.get("SUPABASE_URL")}/rest/v1/${path}`, { headers: sbHeaders() });
  if (!r.ok) throw new Error(`DB read failed (${path.split("?")[0]}): HTTP ${r.status}`);
  return await r.json();
}
// Mirrors sqTotals() in index.html: group headers re-derived from members, per-line VAT,
// optional extras / hidden options (quote_lines.optional, 28/09/26) outside the total.
function quoteValueInc(lines: any[]): number {
  const amt = (l: any) => l.group_id && !l.group_member
    ? lines.filter(x => x.group_member === l.group_id).reduce((s, x) => s + (x.qty || 0) * (x.unit_price || 0), 0)
    : (l.qty || 0) * (l.unit_price || 0);
  return round2(lines.filter(l => !l.group_member && !l.optional).reduce((s, l) => s + amt(l) * (1 + (l.vat || 0) / 100), 0));
}

// Walk quotes.supersedes_ref from `fromRef` looking for `targetRef` (the Card Name's lead ref).
// supersedes_ref is ONE ref for a revision and a COMMA LIST for a merge, so the walk covers
// both. Returns a plain-English reason ("QT-0094 was superseded by QT-0095", or the chain)
// when targetRef is an ancestor, else null. Breadth-first, cycle-safe, 25-node cap.
async function supersedesPath(fromRef: string, targetRef: string): Promise<string | null> {
  const parent = new Map<string, string>();
  const statusOf = new Map<string, string>();
  const queue = [fromRef]; const seen = new Set([fromRef]);
  while (queue.length && seen.size <= 25) {
    const cur = queue.shift()!;
    const row = (await sbGet(`quotes?ref=eq.${encodeURIComponent(cur)}&select=status,supersedes_ref`))[0];
    if (!row) continue;
    statusOf.set(cur, row.status || "");
    for (const p of String(row.supersedes_ref || "").split(",").map((s: string) => s.trim().toUpperCase()).filter(Boolean)) {
      if (seen.has(p)) continue;
      seen.add(p); parent.set(p, cur);
      if (p === targetRef) {
        const chain = [p]; let c = p;
        while (parent.has(c)) { c = parent.get(c)!; chain.push(c); }
        const t = (await sbGet(`quotes?ref=eq.${encodeURIComponent(p)}&select=status`))[0];
        const verb = t && t.status === "Merged" ? "merged into" : "superseded by";
        return chain.length === 2 ? `${p} was ${verb} ${chain[1]}` : `${p} was ${verb} ${chain[1]}, which led to ${chain.slice(2).join(" → ")}`;
      }
      queue.push(p);
    }
  }
  return null;
}

// The record the push is about, normalised across the two ref series.
async function loadRecord(ref: string) {
  const isDesign = ref.startsWith("DC-");
  if (isDesign) {
    const row = (await sbGet(`design_contracts?ref=eq.${encodeURIComponent(ref)}&select=ref,customer,airtable_card_id,contract_meta,lines,last_pushed_at,crm_pushed`))[0];
    if (!row) return null;
    const cm = row.contract_meta || {};
    const packageCodes = (Array.isArray(row.lines) ? row.lines : []).map((l: any) => String((l && l.code) || "").trim().toUpperCase()).filter(Boolean);
    return { ref, isDesign, customer: row.customer || "", cardId: row.airtable_card_id || null, cm, crmPushed: row.crm_pushed || {},
             valueInc: round2(Number(cm.total) || 0), status: cm.status || "Generated", scope: null, dateSent: null, quotedBy: null, supersedesRefs: [] as string[], packageCodes,
             optionGroup: null as string | null };
  }
  const q = (await sbGet(`quotes?ref=eq.${encodeURIComponent(ref)}&select=ref,customer,status,status_changed_at,date,sign,summary_html,sum,airtable_card_id,supersedes_ref,option_group,contract_meta,last_pushed_at,crm_pushed`))[0];
  if (!q) return null;
  const lines = await sbGet(`quote_lines?quote_ref=eq.${encodeURIComponent(ref)}&select=qty,unit_price,vat,group_id,group_member,is_note,is_discount,optional&limit=1000`);
  return { ref, isDesign, customer: q.customer || "", cardId: q.airtable_card_id || null, cm: q.contract_meta || null, crmPushed: q.crm_pushed || {},
           valueInc: quoteValueInc(lines), status: q.status || "Draft",
           scope: stripHtml(q.summary_html || q.sum || "") || null,
           dateSent: dateOnly(q.status_changed_at) || dateOnly(q.date), quotedBy: q.sign || null,
           // one ref (revision) or a comma list (merge) — mirrors sqSupersedesList() in index.html
           supersedesRefs: String(q.supersedes_ref || "").split(",").map((s: string) => s.trim()).filter(Boolean), packageCodes: [] as string[],
           // quote relationships at Send (CRM + Neal, 20/11/26) — see supabase/quote-options.sql
           optionGroup: (q.option_group || null) as string | null };
}

// ── Airtable ────────────────────────────────────────────────────────────────────
function at() {
  const token = Deno.env.get("AIRTABLE_SYNC_TOKEN"), base = Deno.env.get("AIRTABLE_BASE_ID");
  if (!token || !base) throw new Error("CRM push not configured (AIRTABLE_SYNC_TOKEN / AIRTABLE_BASE_ID)");
  const H = { Authorization: "Bearer " + token, "Content-Type": "application/json" };
  const url = (table: string, tail = "") => `https://api.airtable.com/v0/${base}/${table}${tail}`;
  return {
    async get(table: string, id: string) {
      const r = await fetch(url(table, `/${id}?returnFieldsByFieldId=true`), { headers: H });
      if (r.status === 404) return null;
      if (!r.ok) throw new Error(`Airtable read ${table}/${id}: HTTP ${r.status} ${(await r.text()).slice(0, 160)}`);
      return await r.json();
    },
    async list(table: string, params: Record<string, string>) {
      const out: any[] = []; let offset = "";
      do {
        const qs = new URLSearchParams({ ...params, returnFieldsByFieldId: "true" });
        if (offset) qs.set("offset", offset);
        const r = await fetch(url(table, `?${qs}`), { headers: H });
        if (!r.ok) throw new Error(`Airtable list ${table}: HTTP ${r.status} ${(await r.text()).slice(0, 160)}`);
        const d = await r.json(); out.push(...(d.records || [])); offset = d.offset || "";
      } while (offset);
      return out;
    },
    async patch(table: string, id: string, fields: Record<string, unknown>) {   // never typecast — by contract
      const r = await fetch(url(table, `/${id}`), { method: "PATCH", headers: H, body: JSON.stringify({ fields }) });
      if (!r.ok) throw new Error(`Airtable write ${table}/${id}: HTTP ${r.status} ${(await r.text()).slice(0, 200)}`);
      return await r.json();
    },
    async create(table: string, fields: Record<string, unknown>) {
      const r = await fetch(url(table), { method: "POST", headers: H, body: JSON.stringify({ fields }) });
      if (!r.ok) throw new Error(`Airtable create ${table}: HTTP ${r.status} ${(await r.text()).slice(0, 200)}`);
      return await r.json();
    },
    async remove(table: string, id: string) {   // only ever Payments rows that are plans, never facts (see paymentLocked)
      const r = await fetch(url(table, `/${id}`), { method: "DELETE", headers: H });
      if (!r.ok) throw new Error(`Airtable delete ${table}/${id}: HTTP ${r.status} ${(await r.text()).slice(0, 200)}`);
      return await r.json();
    },
  };
}

// Airtable single-select/text values may come back as strings; linked records as id arrays.
const str = (v: unknown) => (v == null ? null : String(v));
const num = (v: unknown) => (typeof v === "number" ? v : Number(v) || 0);

// ── The plan ────────────────────────────────────────────────────────────────────
type Write = { table: string; op: "patch" | "create" | "delete"; id?: string; label: string; fields: Record<string, unknown> };
type Plan = {
  ref: string; event: string; card: { id: string; name: string; list: string | null; beyond: boolean; redirectedFrom?: string | null };
  quotesRow: { id: string | null; status: string | null; found: boolean; ref: string };
  siblings: { ref: string; status: string | null; value: number }[];
  writes: Write[]; notes: string[]; warnings: string[]; skipped?: string;
  // Hold semantics (Neal, 05/09): clean plans execute automatically; anything below makes
  // the app HOLD (amber banner) until a person reviews. blocked = can never execute as is;
  // needsDecision = the person must pick an option; hold = every reason it isn't clean.
  blocked: string[]; needsDecision: { key: string; question: string; options: { value: string; label: string }[] } | null; hold: string[];
  // "figures" event only: what the CRM holds vs the saved quote, so the app can say so.
  figures?: { crmRow: number; crmCard: number; quote: number };
  // contract_generated only (25/11/26): every invoiced-not-paid row this push hands to the
  // CRM to void — the app says one plain line per payment in its after-push bar.
  voids?: { kind: "changed" | "dropped"; label: string; invoice: string; oldAmount: number; newAmount?: number }[];
};

async function buildPlan(ref: string, event: string, cardOverride?: string, decision?: string, resent = false): Promise<Plan | { skipped: string; ref: string; event: string } | { orphan: true; ref: string; event: string; warning: string }> {
  const rec = await loadRecord(ref);
  if (!rec) throw new Error("Record not found: " + ref);
  const forcedCard = Deno.env.get("AIRTABLE_TEST_CARD") || "";
  const refPrefix = Deno.env.get("AIRTABLE_TEST_REF_PREFIX") || "";
  // Orphan test on the REAL link even when the sandbox redirect is on — the redirect only
  // changes the destination, never whether a push is allowed.
  if (!rec.cardId && !cardOverride) return { orphan: true, ref, event, warning: "No CRM card linked to " + ref + " — pick the client first (📇), then push." };
  const cardId = cardOverride || forcedCard || rec.cardId;
  const A = at();
  const card = await A.get(T.cards, cardId);
  if (!card) throw new Error("Card " + cardId + " not found in the CRM");
  const cf = card.fields || {};
  const list = str(cf[CARD.list]);
  const beyond = !!list && BEYOND.has(list);
  const plan: Plan = {
    ref, event,
    card: { id: cardId, name: str(cf[CARD.name]) || "", list, beyond, ...(forcedCard && !cardOverride ? { redirectedFrom: rec.cardId } : {}) },
    quotesRow: { id: null, status: null, found: false, ref: refPrefix + ref },
    siblings: [], writes: [], notes: [], warnings: [], blocked: [], needsDecision: null, hold: [],
  };
  // Quotes rows on this card (the CRM's durable memory) + this ref's own row (by Ref, which
  // may live on a different card if the link was changed — still the upsert target).
  const linkedIds: string[] = Array.isArray(cf[CARD.quotesLink]) ? cf[CARD.quotesLink] : [];
  const rows: any[] = [];
  for (const id of linkedIds) { const r = await A.get(T.quotes, id); if (r) rows.push(r); }
  const wantRef = refPrefix + ref;
  let own = rows.find(r => str((r.fields || {})[Q.ref]) === wantRef) || null;
  if (!own) {
    const byRef = await A.list(T.quotes, { filterByFormula: `{Ref}=${JSON.stringify(wantRef)}`, maxRecords: "1" });
    own = byRef[0] || null;
    if (own) rows.push(own);
  }
  plan.quotesRow = { id: own ? own.id : null, status: own ? str(own.fields[Q.status]) : null, found: !!own, ref: wantRef };
  plan.siblings = rows.filter(r => r !== own).map(r => ({ ref: str(r.fields[Q.ref]) || "", status: str(r.fields[Q.status]), value: num(r.fields[Q.value]) }));

  // Quote relationships (CRM + Neal, 20/11/26). Our database says which sibling quotes are
  // ALTERNATIVE OPTIONS of one job (quotes.option_group) — Airtable has no such field — and
  // which quote REPLACES this one (another quote's supersedes_ref lists this ref). Sibling refs
  // carry the sandbox test prefix, so it is stripped before looking them up.
  const plainRef = (r: string) => (refPrefix && r.startsWith(refPrefix) ? r.slice(refPrefix.length) : r).toUpperCase();
  const optionGroupOf = new Map<string, string>();
  {
    const sibRefs = [...new Set(plan.siblings.map(s => plainRef(s.ref)).filter(r => /^QT-\d+$/.test(r)))];
    if (sibRefs.length) {
      const db = await sbGet(`quotes?ref=in.(${sibRefs.map(encodeURIComponent).join(",")})&select=ref,option_group`);
      for (const d of db) if (d.option_group) optionGroupOf.set(String(d.ref).toUpperCase(), String(d.option_group));
    }
    if (rec.optionGroup) optionGroupOf.set(ref.toUpperCase(), rec.optionGroup);
  }
  // Quotes THIS quote replaces drop out of every figure it pushes (CRM b, 20/11): with
  // "Replacing" the new quote's Sent push lands while the old row is still Sent in Airtable.
  const replacedByThis = new Set(rec.supersedesRefs.map(r => r.toUpperCase()));
  // This quote's replacement, if our database already holds it as Sent or Accepted (CRM d).
  let replacement: { ref: string; status: string } | null = null;
  if (!rec.isDesign) {
    const cands = await sbGet(`quotes?supersedes_ref=ilike.*${encodeURIComponent(ref)}*&status=in.(Sent,Accepted)&select=ref,status,supersedes_ref`);
    const hit = cands.find((c: any) => String(c.supersedes_ref || "").split(",").map((s: string) => s.trim().toUpperCase()).includes(ref.toUpperCase()));
    if (hit) replacement = { ref: hit.ref, status: hit.status };
  }

  // Supersedes link (multi): every original this quote replaces or combines that HAS a
  // Quotes row (by Ref). Resolved once, written on every write of this row — a revision's
  // single pointer and a merge's list both flow through here. Absent originals are noted,
  // never created (the day-one backlog is cleared, so some never get rows); an empty
  // result writes nothing (keeps whatever the row holds).
  const supersedesLinks: string[] = [];
  for (const sref of rec.supersedesRefs) {
    const prev = await A.list(T.quotes, { filterByFormula: `{Ref}=${JSON.stringify(refPrefix + sref)}`, maxRecords: "1" });
    if (prev[0]) supersedesLinks.push(prev[0].id); else plan.notes.push(`Supersedes ${sref}, but that quote has no CRM row — link not written`);
  }
  const rowFieldsFull = (status: string) => {
    const f: Record<string, unknown> = {
      [Q.ref]: wantRef, [Q.type]: rec.isDesign ? TYPE.dc : TYPE.qt, [Q.card]: [cardId], [Q.value]: rec.valueInc, [Q.status]: status,
    };
    if (rec.scope) f[Q.scope] = rec.scope;
    if (!rec.isDesign && rec.dateSent) f[Q.dateSent] = rec.dateSent;
    if (rec.quotedBy) {
      if (QUOTED_BY.has(rec.quotedBy)) f[Q.quotedBy] = rec.quotedBy;
      else plan.notes.push(`Quoted By "${rec.quotedBy}" is not an Airtable option — omitted`);
    }
    return f;
  };
  const upsertRow = (fields: Record<string, unknown>, label: string) => {
    const f = { ...fields };
    if (supersedesLinks.length) {
      const cur: string[] = own && Array.isArray(own.fields[Q.supersedes]) ? own.fields[Q.supersedes] : [];
      const same = cur.length === supersedesLinks.length && supersedesLinks.every(id => cur.includes(id));
      if (!same) f[Q.supersedes] = supersedesLinks;   // rewritten on every push so a late-appearing original self-heals
    }
    if (own) plan.writes.push({ table: T.quotes, op: "patch", id: own.id, label, fields: f });
    else plan.writes.push({ table: T.quotes, op: "create", label, fields: { ...rowFieldsFull(String(f[Q.status] || rec.status)), ...f } });
  };
  // Payments on supersede / merge (CRM + Neal, 05/09 + 14/09): DELETE this quote's own
  // milestones that are still just plans — uninvoiced, uncompleted, unpaid, name-matched to
  // THIS quote's schedule. Facts (Invoice Sent / Completed / Date Paid) are never deleted;
  // hand-added rows survive because the scope is this schedule's names only — and, since fix
  // #44, only rows whose Contract Ref is THIS quote's ref (another contract's row of the same
  // name, or a blank-ref hand-added row, is never deleted).
  const deleteOwnPlanMilestones = async (why: string) => {
    const sched: any[] = rec.cm && Array.isArray(rec.cm.scheduleStructured) ? rec.cm.scheduleStructured : [];
    if (!sched.length) return;
    const names = new Set(sched.map(e => String(e.label || "").trim().toLowerCase()).filter(Boolean));
    const payIds: string[] = Array.isArray(cf[CARD.paymentsLink]) ? cf[CARD.paymentsLink] : [];
    let otherRows = 0;
    for (const id of payIds) {
      const p = await A.get(T.payments, id);
      if (!p) continue;
      if (rowRef(p) !== wantRef) { otherRows++; continue; }
      const nm = String(p.fields[P.name] || "").trim();
      if (!names.has(nm.toLowerCase())) continue;
      if (paymentLocked(p.fields)) { plan.notes.push(`Payment "${nm}" is ${p.fields[P.datePaid] ? "paid" : p.fields[P.completed] ? "completed" : "invoiced"} — kept (a fact)`); continue; }
      // A void request the CRM has not picked up yet (25/11/26): never delete it unprocessed.
      if (voidMarker(p.fields)) { plan.notes.push(`Payment "${nm}" is waiting for the office to void its invoice — kept`); continue; }
      plan.writes.push({ table: T.payments, op: "delete", id: p.id, label: `Delete payment "${nm}" £${num(p.fields[P.amount])} (${why})`, fields: {} });
    }
    if (otherRows) plan.notes.push(`${otherRows} payment row${otherRows === 1 ? "" : "s"} not written by ${wantRef} (other contracts or hand-added) left alone`);
  };
  // ALL-OR-NOTHING cleanup of THIS contract's Payments rows — the design-contract delete
  // (04/10) and a build quote's Declined (04/10), both CRM + Neal. Every row whose Contract Ref
  // is this contract goes, but only if NONE of them is invoiced / completed / paid / carries an
  // invoice number; otherwise BLOCK the whole push and remove nothing (stricter than supersede,
  // which keeps the facts and deletes the rest: a dead contract must not leave half a schedule
  // behind). Other contracts' rows and blank-ref hand-added rows are never touched (fix #44).
  // Returns false when blocked (the caller stops adding writes).
  const removeOwnRowsOrHold = async (why: string, againVerb: string): Promise<boolean> => {
    const payIds: string[] = Array.isArray(cf[CARD.paymentsLink]) ? cf[CARD.paymentsLink] : [];
    const mine: any[] = [];
    let otherRows = 0;
    for (const id of payIds) {
      const p = await A.get(T.payments, id);
      if (!p) continue;
      if (rowRef(p) !== wantRef) { otherRows++; continue; }
      mine.push(p);
    }
    // A void request the CRM has not picked up yet (25/11/26) locks the contract's rows too:
    // deleting the row would delete the request. Its own wording — nothing is left to void by hand.
    const voidWaiting = mine.filter(p => !!voidMarker(p.fields) && !(paymentLocked(p.fields) || !!str(p.fields[P.invoiceNumber])));
    const lockedRows = mine.filter(p => paymentLocked(p.fields) || !!str(p.fields[P.invoiceNumber]));
    if (voidWaiting.length && !lockedRows.length) {
      voidWaiting.forEach(p => plan.notes.push(`Payment "${str(p.fields[P.name])}" £${num(p.fields[P.amount])} is waiting for the office to void its invoice`));
      plan.blocked.push(`The CRM is still dealing with an invoice to void on this contract ("${str(voidWaiting[0].fields[P.name])}"). Give it a minute, then ${againVerb} again — if this keeps coming up, tell the office.`);
      return false;
    }
    if (lockedRows.length) {
      lockedRows.forEach(p => {
        const f = p.fields;
        const what = f[P.datePaid] ? "paid" : f[P.completed] ? "completed" : str(f[P.invoiceNumber]) ? "invoice " + str(f[P.invoiceNumber]) : "invoiced";
        plan.notes.push(`Payment "${str(f[P.name])}" £${num(f[P.amount])} is ${what}`);
      });
      plan.blocked.push(`An invoice for this contract has already gone out. Void it in Xero and clear the invoice number on the CRM card first, then ${againVerb} again.`);
      return false;
    }
    for (const p of mine) {
      plan.writes.push({ table: T.payments, op: "delete", id: p.id, label: `Delete payment "${str(p.fields[P.name])}" £${num(p.fields[P.amount])} (${why})`, fields: {} });
    }
    if (!mine.length) plan.notes.push(`No payment rows written by ${wantRef} on this card`);
    if (otherRows) plan.notes.push(`${otherRows} payment row${otherRows === 1 ? "" : "s"} not written by ${wantRef} (other contracts or hand-added) left alone`);
    return true;
  };
  // Signing Status on a dead contract (CRM, 04/10): a link that was out (sent / viewed) has been
  // revoked, so say so — else the row reads Cancelled/Declined + "sent", as if still out. Signed
  // stays signed (it really happened); never linked (blank) stays blank. Adds to `f`; returns a
  // label suffix.
  const markSigningRevoked = (f: Record<string, unknown>): string => {
    if (!own) return "";
    // (null-guarded 04/10: a contract never sent has NO Signing Status — str() returns null, and
    // .toLowerCase() on it failed the whole push: "Cannot read properties of null")
    const ss = String(own.fields[Q.signingStatus] || "").toLowerCase();
    if (ss !== "sent" && ss !== "viewed") return "";
    f[Q.signingStatus] = "revoked";
    return `, Signing Status ${ss} → revoked`;
  };
  // Aggregates AFTER this event, from the Airtable rows + this row's new state.
  // Rows this quote replaces are left out (CRM b, 20/11) — they are on their way to Superseded.
  type Agg = { ref: string; status: string | null; value: number; dateSent?: string | null };
  const siblingAggs = (): Agg[] => plan.siblings
    .filter(s => !replacedByThis.has(plainRef(s.ref)))
    .map(s => ({ ref: plainRef(s.ref), status: s.status, value: s.value, dateSent: null }));
  const statusAfter = (newStatus: string | null): Agg[] => {
    const all = siblingAggs();
    if (newStatus) all.push({ ref: ref.toUpperCase(), status: newStatus, value: rec.valueInc, dateSent: rec.dateSent });
    else if (own) all.push({ ref: ref.toUpperCase(), status: str(own.fields[Q.status]), value: num(own.fields[Q.value]), dateSent: null });
    return all;
  };
  // Σ Accepted if any is Accepted, else Σ Sent — where an OPTION SET (quotes.option_group)
  // counts ONCE, at its highest open option (Neal + CRM a, 20/11: not the sum, no "likely").
  const quoteValueFrom = (all: { ref?: string; status: string | null; value: number }[]) => {
    const acc = all.filter(a => a.status === "Accepted");
    if (acc.length) return round2(acc.reduce((s, a) => s + a.value, 0));
    const best = new Map<string, number>();
    all.filter(a => a.status === "Sent").forEach((a, i) => {
      const key = (a.ref && optionGroupOf.get(a.ref)) ? "set:" + optionGroupOf.get(a.ref) : "one:" + (a.ref || i);
      best.set(key, Math.max(best.get(key) ?? -Infinity, a.value));
    });
    return round2([...best.values()].reduce((s, v) => s + v, 0));
  };
  const poolHasValue = (all: { status: string | null }[]) => all.some(a => a.status === "Accepted" || a.status === "Sent");
  const cardPatch: Record<string, unknown> = {};
  // ignoreGuard: the supersede re-quote rule moves the card even from Contract Sent / the
  // pre-start JOBS columns (Neal + CRM, 05/09) — every other move respects the 12-list guard.
  const move = (to: string, why: string, ignoreGuard = false) => {
    if (beyond && !ignoreGuard) { plan.notes.push(`Card is at "${list}" (Contract Sent or beyond) — values written, stage NOT moved (${why})`); return; }
    if (list === to) { plan.notes.push(`Card already at "${to}"`); return; }
    cardPatch[CARD.list] = to;
    plan.notes.push(`Card "${list || "(no list)"}" → "${to}" (${why})`);
  };
  // Stranding fix (CRM, 05/09): after a supersede or decline, if an Accepted row exists,
  // no Sent rows remain, and the card isn't past the guard → Quote Accepted. Without it the
  // options flow leaves a won job in Quote Sent forever (proven at walk-through steps 3–4).
  const strandingCheck = (all: { status: string | null }[]) => {
    if (!all.some(a => a.status === "Accepted") || all.some(a => a.status === "Sent")) return false;
    if (beyond) { plan.notes.push("Accepted quote remains but the card is past the guard — not moved"); return false; }
    move(LIST.accepted, "an accepted quote remains and nothing is still out — the job is won");
    return true;
  };
  const otherAccepted = plan.siblings.some(s => s.status === "Accepted");
  const otherSent = plan.siblings.some(s => s.status === "Sent");
  // Card.Quote By from the quote's "Signed off by" (CRM, 29/09 — QT-0113 pushed with it blank).
  // Written on SENT and ACCEPTED (CRM, 29/09: a combined quote goes straight to Accepted
  // without passing through Sent). Overwrite is fine — the quoter can change on a revision.
  // Same option check as Quotes.Quoted By; the changed-fields filter below means a card
  // already holding the name gets no write. Nothing on declined / superseded / contracts.
  const cardQuoteBy = () => {
    if (rec.isDesign || !rec.quotedBy) return;
    if (QUOTED_BY.has(rec.quotedBy)) cardPatch[CARD.quoteBy] = rec.quotedBy;
    else plan.notes.push(`Card Quote By not written — "${rec.quotedBy}" is not an Airtable option`);
  };

  // Cards.Design Package (CRM, 12/10/26): on any DC- push, fill it from the first GD01/GD02 line
  // IF THE BOX IS EMPTY. A value already there — whatever it is — is never overwritten, and an
  // unmapped code never writes (no new option is ever created: this field is not typecast).
  const cardDesignPackage = () => {
    if (!rec.isDesign) return;
    const cur = str(cf[CARD.designPackage]);
    if (cur) { plan.notes.push(`Design Package already "${cur}" — left as it is`); return; }
    const code = rec.packageCodes.find((c: string) => c in DESIGN_PACKAGE_BY_CODE);
    if (!code) { plan.notes.push(`Design Package not set — no GD01/GD02 line (codes: ${rec.packageCodes.join(", ") || "none"}); pick it by hand`); return; }
    cardPatch[CARD.designPackage] = DESIGN_PACKAGE_BY_CODE[code];
    plan.notes.push(`Design Package "${DESIGN_PACKAGE_BY_CODE[code]}" from line ${code} (box was empty)`);
  };
  switch (event) {
    case "figures": {
      // A SENT quote edited in place (Neal, 25/09: "forgot the tree" / "can you just change
      // that one thing" — same quote, not a revision). FIGURES ONLY: the existing Quotes row's
      // Value + Scope, and the card's Quote Value by the usual rule. Never a new row, never a
      // List move, never tasks / payments / other card fields — even when the card sits
      // elsewhere (an options flow with an Accepted sibling). resent = the quote went back to
      // the client, so Quote Sent Date = today and the CRM's chase restarts from it.
      if (rec.isDesign) throw new Error("A design contract has no quote figures to update");
      if (rec.status !== "Sent") return { skipped: `${ref} is ${rec.status}, not Sent — figures are only updated in place on a sent quote`, ref, event };
      if (!own) return { skipped: `${ref} has no CRM row yet (never pushed as Sent) — nothing to update`, ref, event };
      plan.figures = { crmRow: num(own.fields[Q.value]), crmCard: num(cf[CARD.quoteValue]), quote: rec.valueInc };
      const rowF: Record<string, unknown> = {};
      if (Math.abs(num(own.fields[Q.value]) - rec.valueInc) >= 0.005) rowF[Q.value] = rec.valueInc;
      if (rec.scope && str(own.fields[Q.scope]) !== rec.scope) rowF[Q.scope] = rec.scope;
      if (Object.keys(rowF).length) plan.writes.push({ table: T.quotes, op: "patch", id: own.id, label: `Quotes row figures (£${num(own.fields[Q.value])} → £${rec.valueInc})`, fields: rowF });
      else plan.notes.push("Quotes row figures already match");
      // Quote Value from the Airtable rows, with THIS row at its new value and its own status.
      const all = [...siblingAggs(), { ref: ref.toUpperCase(), status: str(own.fields[Q.status]), value: rec.valueInc }];
      cardPatch[CARD.quoteValue] = quoteValueFrom(all);
      if (resent) {
        cardPatch[CARD.quoteSentDate] = new Date().toLocaleDateString("en-CA", { timeZone: "Europe/London" });
        plan.notes.push("Re-sent to the client — Quote Sent Date → today (the quote chase restarts from it)");
      }
      plan.notes.push("Figures only — stage not moved, no tasks or payments touched");
      break;
    }
    case "sent": {
      if (rec.isDesign) throw new Error("A design contract is not marked Sent through this event");
      upsertRow(rowFieldsFull("Sent"), "Quotes row → Sent");   // Supersedes link added by upsertRow
      const all = statusAfter("Sent");
      cardPatch[CARD.quoteValue] = quoteValueFrom(all);
      cardPatch[CARD.quoteSentDate] = rec.dateSent;
      cardQuoteBy();
      move(LIST.quoteSent, "quote sent");
      break;
    }
    case "superseded": {
      if (!own) return { skipped: `${ref} was never pushed to the CRM (no Quotes row) — an unsent option, nothing to do`, ref, event };
      const prior = str(own.fields[Q.status]);
      upsertRow({ [Q.status]: "Superseded" }, `Quotes row ${prior} → Superseded`);
      const afterSup = statusAfter("Superseded");
      let valueWritten = false;
      const recalcValue = () => { if (poolHasValue(afterSup)) { cardPatch[CARD.quoteValue] = quoteValueFrom(afterSup); valueWritten = true; } };
      if (prior === "Sent" || prior === "Accepted") {
        if (otherAccepted) {
          // Options flow: the losing option goes; the re-check below concludes the story.
          plan.notes.push("Another quote on this card is Accepted — the job is won");
          strandingCheck(afterSup);
        } else if (replacement && !workStarted(list)) {
          // ORDER NEVER MATTERS (CRM d, 20/11): our database already holds this quote's
          // replacement as Sent or Accepted, so this is not a revision still owed — never
          // Amendments, even when the replacement's own push hasn't landed yet. A replaced SENT
          // quote leaves the card where the replacement put it; a replaced ACCEPTED quote (a
          // re-quote after acceptance) moves to where the replacement stands, past the guard as
          // the re-quote rule does, so either push order ends in the same column.
          if (prior === "Sent") plan.notes.push(`Replaced by ${replacement.ref} (${replacement.status}) — card not moved to Amendments`);
          else move(replacement.status === "Accepted" ? LIST.accepted : LIST.quoteSent, `accepted quote replaced by ${replacement.ref}, which is ${replacement.status}`, true);
          recalcValue();
        } else if (prior === "Sent" && otherSent) {
          // Safety net (CRM Q5 + c, 20/11): another quote on this card is still out with the
          // client, so the card stays put (not Amendments); the superseded figure drops out.
          plan.notes.push("Another quote on this card is still Sent — card stays where it is (not Amendments)");
          recalcValue();
        } else if (!workStarted(list)) {
          // Re-quote rule (Neal, 05/09): signed or paid makes no difference before work starts.
          move(LIST.amendments, prior === "Sent" ? "sent quote superseded — revision owed" : "accepted quote superseded — re-quote", true);
        } else if (decision === "amendments") {
          move(LIST.amendments, "superseded after work started — you chose to re-quote", true);
        } else if (decision === "leave") {
          plan.notes.push(`Card left at "${list}" — you chose to treat this as a variation`);
        } else {
          plan.needsDecision = {
            key: "inProgressSupersede",
            question: `This job is at "${list}" — work has started. Move the card back to Amendments (re-quote) or leave it in place (variation)?`,
            options: [{ value: "amendments", label: "Back to Amendments — we are re-quoting" }, { value: "leave", label: "Leave in place — it's a variation" }],
          };
        }
      } else if (prior === "Declined" && !rec.isDesign) {
        // A lost client came back (CRM + Neal, 07/12/26 — Neetu Jain): a DECLINED quote
        // duplicated as "Replacing it". Our database then holds a DRAFT whose supersedes_ref
        // names this quote — the revision being worked on — so the card goes to Amendments
        // ("revision owed") until that Draft is sent. The CRM puts a hidden card back on the
        // Board itself (#175) and clears the rejection reason on the column move (#157).
        // Unlike the Sent/Accepted re-quote this respects the Contract Sent guard (a card that
        // far on is running another job). No Draft replacement (a hand supersede from the
        // status list) = nothing owed, card not moved, exactly as before.
        const succs = await sbGet(`quotes?supersedes_ref=ilike.*${encodeURIComponent(ref)}*&select=ref,status,supersedes_ref`);
        const draft = succs.find((c: any) => (c.status || "Draft") === "Draft" &&
          String(c.supersedes_ref || "").split(",").map((s: string) => s.trim().toUpperCase()).includes(ref.toUpperCase()));
        if (replacement) plan.notes.push(`Declined quote replaced by ${replacement.ref} (${replacement.status}) — card not moved`);
        else if (!draft) plan.notes.push("Prior status Declined, no replacement quote being worked on — card not moved");
        else if (otherAccepted) plan.notes.push("Another quote on this card is Accepted — card not moved");
        else if (otherSent) plan.notes.push("Another quote on this card is still Sent — card stays where it is (not Amendments)");
        else move(LIST.amendments, `declined quote is being re-quoted as ${draft.ref} — revision owed`);
      } else plan.notes.push(`Prior status ${prior} — card not moved`);
      if (!valueWritten) plan.notes.push("No financial write on supersede (figure stays until a replacement is sent)");
      await deleteOwnPlanMilestones("superseded schedule, never invoiced");
      break;
    }
    case "merged": {
      // Supersede MINUS the card move (CRM + Neal, 14/09): the original was accepted as it
      // stood and combined into one quote — nothing was revised, so the card must NOT go to
      // Amendments. Row → Merged; plan milestones of its own schedule deleted (a combined
      // contract recreates its own); no Quote Value (the combined quote's first push
      // recomputes it); no List, no stranding check, no decision.
      if (rec.isDesign) throw new Error("A design contract is not merged through this event");
      if (!own) return { skipped: `${ref} was never pushed to the CRM (no Quotes row) — nothing to do; the combined quote's own events carry the card`, ref, event };
      const prior = str(own.fields[Q.status]);
      upsertRow({ [Q.status]: "Merged" }, `Quotes row ${prior} → Merged`);
      plan.notes.push("Card stage not moved — the combined quote's own events move it");
      plan.notes.push("No financial write on merge (figure stays until the combined quote is pushed)");
      await deleteOwnPlanMilestones("merged schedule, never invoiced");
      break;
    }
    case "deleted": {
      // A DESIGN contract deleted in the app (CRM + Neal, 04/10). Sent BEFORE the app deletes
      // its row (this fn reads the contract from the database). Rules:
      //   - its OWN Payments rows (Contract Ref = this contract) go, but only if NONE of them is
      //     invoiced / completed / paid / carries an invoice number — otherwise BLOCK and remove
      //     nothing (stricter than supersede, which keeps the facts and deletes the rest: a
      //     deleted contract must not leave half a schedule behind);
      //   - its Quotes row → Status "Cancelled" (exact option name, CRM 04/10);
      //   - the card is NEVER moved (the office sets the outcome; the card archives itself).
      // Other contracts' rows and blank-ref hand-added rows are never touched (fix #44 scope).
      if (!rec.isDesign) throw new Error("Only a design contract is deleted through this event");
      if (!(await removeOwnRowsOrHold("contract deleted, never invoiced", "delete"))) break;
      if (own) {
        const f: Record<string, unknown> = { [Q.status]: "Cancelled" };
        const sig = markSigningRevoked(f);
        upsertRow(f, `Quotes row ${str(own.fields[Q.status])} → Cancelled` + sig);
      } else plan.notes.push(`${ref} has no Quotes row in the CRM — nothing to mark Cancelled`);
      plan.notes.push("Card not moved — the office sets the outcome");
      break;
    }
    case "accepted": {
      if (rec.isDesign) throw new Error("A design contract is not marked Accepted through this event");
      const f: Record<string, unknown> = { [Q.status]: "Accepted" };
      if (own && !own.fields[Q.dateSent]) {
        const backfill = str(cf[CARD.quoteSentDate]);
        if (backfill) { f[Q.dateSent] = backfill; plan.notes.push(`Date Sent backfilled from the card's Quote Sent Date (${backfill}) — accepted without ever being marked Sent`); }
      }
      if (!own) {
        const backfill = str(cf[CARD.quoteSentDate]);
        if (backfill) { f[Q.dateSent] = backfill; plan.notes.push(`New row for a quote the CRM never saw — Date Sent backfilled from the card (${backfill})`); }
      }
      upsertRow(f, "Quotes row → Accepted");
      cardPatch[CARD.quoteValue] = quoteValueFrom(statusAfter("Accepted"));
      cardQuoteBy();
      if (otherSent) plan.notes.push("Another quote on this card is still Sent — card stays put, chase continues");
      else move(LIST.accepted, "quote accepted");
      break;
    }
    case "declined": {
      if (rec.isDesign) throw new Error("A design contract is not marked Declined through this event");
      // A declined quote's contract is dead (CRM + Neal, 04/10): remove its own unbilled Payments
      // rows — or BLOCK the whole push, nothing removed, when any is invoiced / completed / paid /
      // has an invoice number. A quote with no contract has no rows of its own, so nothing
      // changes for it.
      // (the app dry-runs this BEFORE changing the status and refuses on a block — so the
      // wording names that action; CRM 04/10)
      if (!(await removeOwnRowsOrHold("quote declined, contract never invoiced", "mark it Declined"))) break;
      const decF: Record<string, unknown> = { [Q.status]: "Declined" };
      upsertRow(decF, "Quotes row → Declined" + markSigningRevoked(decF));
      // Quote Value only when the pool still has something in it (CRM, 20/09/26): an empty
      // pool means the CRM has no information, not zero — pre-CRM cards carry a Trello figure
      // the push never owned, and 12 retro-linked declines would have wiped them to £0.
      const after = statusAfter("Declined");
      if (after.some(a => a.status === "Accepted" || a.status === "Sent")) cardPatch[CARD.quoteValue] = quoteValueFrom(after);
      else plan.notes.push("No Sent or Accepted quote remains on this card — Quote Value left as it is");
      if (!strandingCheck(after)) plan.notes.push("Stage left alone — archiving is a human tick (Quote Rejected - Approved to Archive)");
      break;
    }
    case "contract_generated": {
      const cm = rec.cm;
      if (!cm || !cm.generatedAt) throw new Error("No contract has been generated for " + ref);
      const f: Record<string, unknown> = { [Q.contractGenerated]: dateOnly(cm.generatedAt) };
      if (rec.isDesign) { f[Q.status] = rec.status; f[Q.value] = rec.valueInc; }
      // A regenerate after the quote's price changed (CRM 08/10, ZZZ-QT-0102 case 2): the Quotes
      // row Value and the card's Quote Value follow the quote's current total. Before, only the
      // design path wrote Value here, so an Accepted quote re-priced + regenerated kept its OLD
      // figures in the CRM (Project Value moved, Quote Value didn't).
      else f[Q.value] = rec.valueInc;
      upsertRow(f, "Quotes row → Contract Generated" + (rec.isDesign ? ` (design, ${rec.status})` : ` (Value £${rec.valueInc})`));
      if (!rec.isDesign) {
        cardPatch[CARD.jobNumber] = ref;
        cardPatch[CARD.projectValue] = round2(Number(cm.total) || rec.valueInc);
        cardPatch[CARD.quoteValue] = quoteValueFrom(statusAfter(rec.status));   // Σ Accepted (else Σ Sent) with THIS row at its new value
        // Card Name gets the QT ref in front (CRM, 24/09/26): Airtable shows a linked card only
        // by its name, so staff read the job number off the board and every linked chip. Only
        // when the name carries NO quote ref yet — an existing ref is never rewritten or
        // replaced. "QT0017"-style refs (no hyphen, typed in Trello days) count as a ref too,
        // or they would be double-prefixed.
        // Revised / combined quote (CRM, 30/09 — Mr Test 26d: card stayed "QT-0094 …" after
        // QT-0095's contract): when the name STARTS with the ref of a quote that THIS quote
        // replaced — followed down the Supersedes chain (A→B→C renames an "A…" name to C), and a
        // merge's comma list counts the same way (its originals hand the name on) — the prefix
        // is swapped for this ref. An unrelated quote on the same card never renames it, and
        // any other existing ref (Trello-era, mid-name like "FL3323/QT-0082") is never touched.
        const curName = str(cf[CARD.name]) || "";
        const lead = curName.match(/^\s*QT[-\s]?(\d+)\b/i);
        const leadRef = lead ? "QT-" + lead[1] : null;
        const via = leadRef && leadRef !== ref ? await supersedesPath(ref, leadRef) : null;
        if (via) {
          const renamed = ref + curName.slice(lead![0].length);
          cardPatch[CARD.name] = renamed;
          plan.notes.push(`Card Name "${curName}" → "${renamed}" (${via})`);
        }
        else if (HAS_QT_REF.test(curName)) plan.notes.push(`Card Name "${curName}" already carries a QT ref — left as it is`);
        else cardPatch[CARD.name] = curName.trim() ? `${ref} ${curName.trim()}` : ref;
      } else {
        plan.notes.push("Design contract — Job Number / Project Value / Card Name are build-contract facts, not written");
        cardDesignPackage();
      }
      // Payments: existing rows on this card via the card's reverse link (ids — a formula over
      // {Card} would see names, not ids), matched by milestone name WITHIN THIS CONTRACT'S ROWS
      // (Contract Ref = wantRef). Other contracts' rows (the design rows on a build push) and
      // blank-ref rows (hand-added / pre-CRM) are never matched, patched or warned about — one
      // note each at most, and a note never holds (CRM fix #44, 29/09/26: Mr Test step 23 held
      // four times on ZZZ-DC-0007's rows; every design client going on to a build would have).
      const payIds: string[] = Array.isArray(cf[CARD.paymentsLink]) ? cf[CARD.paymentsLink] : [];
      const existing: any[] = [];
      const allRows: any[] = [];   // every row on the card, for the paid-deposit safety net
      const otherByRef = new Map<string, number>();
      let blankRows = 0;
      for (const id of payIds) {
        const p = await A.get(T.payments, id);
        if (!p) continue;
        allRows.push(p);
        const r = rowRef(p);
        if (r === wantRef) existing.push(p);
        else if (r) otherByRef.set(r, (otherByRef.get(r) || 0) + 1);
        else blankRows++;
      }
      if (otherByRef.size) {
        const total = [...otherByRef.values()].reduce((s, n) => s + n, 0);
        plan.notes.push(`${total} payment row${total === 1 ? "" : "s"} from other contracts (${[...otherByRef.keys()].join(", ")}) left alone`);
      }
      if (blankRows) plan.notes.push(`${blankRows} payment row${blankRows === 1 ? "" : "s"} with no Contract Ref (hand-added or pre-CRM) left alone`);
      const byName = new Map<string, any>();
      // A row already handed over as DROPPED (waiting for the CRM to void + delete it) is the
      // CRM's: a line of the same name gets a fresh row, and the sweep below leaves it alone.
      existing.forEach(p => { if (!droppedPending(p.fields)) byName.set(String(p.fields[P.name] || "").trim().toLowerCase(), p); });
      // Safety net (CRM, 30/09): a deposit already PAID under another contract on this card
      // (a superseded contract's deposit). If this schedule would CREATE an invoiced deposit
      // row, hold and say so — the line should be marked "Already paid" instead.
      const paidDepositElsewhere = allRows.find(p => rowRef(p) !== wantRef && /deposit/i.test(String(p.fields[P.name] || "")) && !!p.fields[P.datePaid]);
      const sched: any[] = Array.isArray(cm.scheduleStructured) ? cm.scheduleStructured : [];
      if (!sched.length) plan.warnings.push("Contract has no structured payment schedule — no Payments written");
      const seen = new Set<string>();
      const keepPaid = new Set<string>();   // lines marked "Already paid": their existing row stays (see the removal sweep below)
      for (const e of sched) {
        const key = String(e.label || "").trim().toLowerCase();
        if (!key) continue;
        // Schedule figures that never reach the CRM (30/09): Ignore = a stray £ in the wording;
        // Already paid = money already banked (a second deposit row would raise an invoice task
        // for it and leave the card's "contract ready" at 0).
        if (e.trigger === "ignore") continue;
        if (e.trigger === "paid") { keepPaid.add(key); plan.notes.push(`${e.label} £${round2(Number(e.amount) || 0)} (paid): already received, not pushed`); continue; }
        seen.add(key);
        const isCash = e.trigger === "cash";   // checked FIRST — a cash row carries its invoice sibling's Trigger List for information only
        const trigger = isCash ? "Cash / other" : e.triggerList ? "On Card Move" : e.trigger === "weekly" ? "On Date" : e.trigger === "onCompletion" ? "On Completion" : "Manual";
        const fields: Record<string, unknown> = {
          [P.name]: e.label, [P.card]: [cardId], [P.amount]: round2(Number(e.amount) || 0), [P.trigger]: trigger, [P.terms]: isCash ? "Immediate" : (e.terms || "Standard"),
          [P.contractRef]: wantRef,   // stamps which contract wrote the row (created rows only; a matched row already carries it)
        };
        if (e.triggerList) fields[P.triggerList] = e.triggerList;
        if (isCash && e.pairedLabel) fields[P.pairedInvoice] = e.pairedLabel;   // the invoice row's exact Milestone Name; blank when the line has no invoice part
        const ex = byName.get(key);
        if (!ex) {
          if (!isCash && paidDepositElsewhere && /deposit/i.test(String(e.label))) {
            const pd = paidDepositElsewhere.fields;
            const invNo = str(pd[P.invoiceNumber]);
            plan.warnings.push(`This card already has a paid deposit (£${num(pd[P.amount])}${invNo ? `, invoice ${invNo}` : ""}, paid ${str(pd[P.datePaid])}, from ${rowRef(paidDepositElsewhere)}). If it carries over, set this line to Already paid.`);
          }
          plan.writes.push({ table: T.payments, op: "create", label: `Payment "${e.label}" £${fields[P.amount]} (${trigger})`, fields }); continue;
        }
        const locked = paymentLocked(ex.fields) || invoicedNotPaid(ex.fields);   // a number with Sent unticked is invoiced too (25/11)
        const curAmt = num(ex.fields[P.amount]);
        if (locked) {
          const what = ex.fields[P.datePaid] ? "paid" : ex.fields[P.completed] ? "completed" : "invoiced";
          if (Math.abs(curAmt - Number(fields[P.amount])) < 0.005) { plan.notes.push(`Payment "${e.label}" already ${what} at £${curAmt} — unchanged`); continue; }
          // Invoiced, NOT paid (CRM + Neal, 25/11/26): no longer a block. ONE patch takes the
          // row to the new amount and back to "not invoiced", and names the old invoice in
          // "Invoice to void" — the CRM asks the office to void it in Xero and raise the new
          // one. The milestones still sum to the contract (the 05/09 reason for blocking).
          // Invoice Date / Xero Invoice ID are the CRM's to clear. Paid / Completed: block, below.
          if (invoicedNotPaid(ex.fields)) {
            const oldNo = String(ex.fields[P.invoiceNumber] ?? "").trim();
            plan.writes.push({ table: T.payments, op: "patch", id: ex.id, label: `Payment "${e.label}" £${money2(curAmt)} → £${money2(Number(fields[P.amount]))} — was invoiced${oldNo ? " (invoice " + oldNo + ")" : ""}, office to void`,
              fields: { [P.amount]: fields[P.amount], [P.invoiceNumber]: null, [P.invoiceSent]: false, [P.invoiceToVoid]: `CHANGED|${oldNo}|${money2(curAmt)}` } });
            (plan.voids ||= []).push({ kind: "changed", label: String(e.label), invoice: oldNo, oldAmount: round2(curAmt), newAmount: Number(fields[P.amount]) });
            plan.notes.push(`"${e.label}" was invoiced at £${moneyGB(curAmt)}${oldNo ? " (invoice " + oldNo + ")" : ""}. The office will be asked to void that invoice in Xero and raise a new one at £${moneyGB(Number(fields[P.amount]))}.`);
            continue;
          }
          // BLOCK, not warn (Neal, 05/09): pushing past this always leaves the milestones not
          // summing to the contract. The way through is to make the fact untrue first.
          plan.blocked.push(`"${e.label}" is already ${what} at £${curAmt} but the regenerated schedule says £${fields[P.amount]}. If that invoice was voided in Xero, untick Invoice Sent on the milestone in the CRM, then push again. Otherwise keep the deposit as invoiced and regenerate without changing it.`);
          continue;
        }
        if (curAmt !== fields[P.amount]) plan.writes.push({ table: T.payments, op: "patch", id: ex.id, label: `Payment "${e.label}" £${curAmt} → £${fields[P.amount]}`, fields: { [P.amount]: fields[P.amount] } });
        else plan.notes.push(`Payment "${e.label}" unchanged at £${curAmt}`);
      }
      // Rows THIS contract wrote earlier that the regenerated schedule no longer has — a line
      // removed or renamed, or wholly switched to Cash / other (its cash row, created above,
      // replaces it). CRM 08/10 (ZZZ-QT-0102): this used to be a WARNING that held the whole
      // push "for a person to decide", so a regenerate added the cash row beside the old invoice
      // row (both full amount), and the next regenerate's patches never landed at all. Now a
      // clean row is DELETED; a locked one (invoiced / completed / paid / invoice number) BLOCKS,
      // nothing written — never remove a fact; a line now marked "Already paid" keeps its row
      // (the money it records is real).
      for (const p of existing) {
        const nm = String(p.fields[P.name] || "").trim();
        const key = nm.toLowerCase();
        if (droppedPending(p.fields)) { plan.notes.push(`Payment "${nm}" is waiting for the office to void its invoice — left for the CRM to remove`); continue; }
        if (!key || seen.has(key) || keepPaid.has(key)) continue;
        // Invoiced, NOT paid, and gone from the schedule (removed or renamed) — 25/11/26: not a
        // block and NOT deleted here. ONE patch un-invoices the row and marks it DROPPED; the
        // CRM raises the void task and deletes the row itself. A renamed line got its new row above.
        if (invoicedNotPaid(p.fields)) {
          const f = p.fields;
          const oldNo = String(f[P.invoiceNumber] ?? "").trim();
          plan.writes.push({ table: T.payments, op: "patch", id: p.id, label: `Payment "${nm}" £${money2(num(f[P.amount]))} no longer in the schedule — was invoiced${oldNo ? " (invoice " + oldNo + ")" : ""}, office to void`,
            fields: { [P.invoiceNumber]: null, [P.invoiceSent]: false, [P.invoiceToVoid]: `DROPPED|${oldNo}|${money2(num(f[P.amount]))}` } });
          (plan.voids ||= []).push({ kind: "dropped", label: nm, invoice: oldNo, oldAmount: round2(num(f[P.amount])) });
          plan.notes.push(`"${nm}" £${moneyGB(num(f[P.amount]))}${oldNo ? " (invoice " + oldNo + ")" : ""} is no longer in the schedule. The office will be asked to void that invoice in Xero.`);
          continue;
        }
        if (paymentLocked(p.fields) || !!str(p.fields[P.invoiceNumber])) {
          const f = p.fields;
          const what = f[P.datePaid] ? "paid" : f[P.completed] ? "completed" : str(f[P.invoiceNumber]) ? "invoiced (invoice " + str(f[P.invoiceNumber]) + ")" : "invoiced";
          plan.blocked.push(`"${nm}" £${num(f[P.amount])} is already ${what} but is no longer in the regenerated schedule. Void it in Xero and clear the invoice number on the CRM card first, then push again — or keep that line in the schedule.`);
          continue;
        }
        plan.writes.push({ table: T.payments, op: "delete", id: p.id, label: `Delete payment "${nm}" £${num(p.fields[P.amount])} (no longer in the regenerated schedule)`, fields: {} });
      }
      break;
    }
    case "contract_sent": {
      const sig = (await sbGet(`contract_signing?quote_ref=eq.${encodeURIComponent(ref)}&select=status,signed_at,sent_at&order=id.desc&limit=1`))[0];
      if (!sig) throw new Error("No signing record for " + ref);
      if (sig.status === "revoked") { plan.notes.push("Latest signing link is revoked — nothing to move"); break; }
      const f: Record<string, unknown> = { [Q.signingStatus]: sig.status };
      if (rec.isDesign) f[Q.status] = rec.status;          // DC rows mirror contract_meta.status (Generated → Sent)
      // A NEW version going out after a regenerate over a SIGNED contract (CRM option A,
      // 20/11/26): the row still says "signed" from the old version, so the CRM would never
      // chase the new signature. Untick the card's Contract Signed (Design Contract Signed for
      // DC-) and clear the row's Signed date — the CRM then chases it like any first send, and
      // contract_signed ticks it again when the new version is signed. Only when the latest
      // signing row is NOT itself signed, so a re-push after signing never unticks.
      const priorSigned = !!own && String(own.fields[Q.signingStatus] || "").toLowerCase() === "signed";
      let resign = "";
      if (priorSigned && sig.status !== "signed") {
        f[Q.signed] = null;
        cardPatch[rec.isDesign ? CARD.designContractSigned : CARD.contractSigned] = false;
        resign = " — new version out after a signed one: Signed date cleared";
        plan.notes.push(`Was signed — the new version needs a new signature: ${rec.isDesign ? "Design Contract Signed" : "Contract Signed"} unticked, Signed date cleared`);
      }
      upsertRow(f, `Quotes row → signing ${sig.status}${resign}`);
      move(rec.isDesign ? LIST_CONTRACT_SENT.dc : LIST_CONTRACT_SENT.qt, "signing link sent");
      cardDesignPackage();
      break;
    }
    case "contract_signed": {
      const sig = (await sbGet(`contract_signing?quote_ref=eq.${encodeURIComponent(ref)}&select=status,signed_at,sent_at&order=id.desc&limit=1`))[0];
      if (!sig) throw new Error("No signing record for " + ref);
      const f: Record<string, unknown> = { [Q.signingStatus]: sig.status };
      if (sig.signed_at) f[Q.signed] = dateOnly(sig.signed_at);
      // DC rows mirror the contract lifecycle. When this fires server-side at signing time the
      // app hasn't yet derived contract_meta.status = Signed, so use the signing truth directly.
      if (rec.isDesign) f[Q.status] = sig.status === "signed" ? "Signed" : rec.status;
      upsertRow(f, `Quotes row → signing ${sig.status}`);
      if (sig.status === "signed") {
        cardPatch[rec.isDesign ? CARD.designContractSigned : CARD.contractSigned] = true;
        plan.notes.push(rec.isDesign ? "DC- ref → Design Contract Signed ticked (signal, never a mover)" : "QT- ref → Contract Signed ticked (signal, never a mover)");
      } else plan.notes.push(`Signing status ${sig.status} — checkbox untouched`);
      cardDesignPackage();
      break;
    }
  }
  // Card write = only what changed.
  const changed: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(cardPatch)) {
    const cur = cf[k];
    const same = (typeof v === "number" && typeof cur === "number") ? Math.abs(v - cur) < 0.005 : (typeof v === "boolean" ? !!cur === v : str(cur) === str(v));
    if (!same) changed[k] = v;
  }
  if (Object.keys(changed).length) plan.writes.unshift({ table: T.cards, op: "patch", id: cardId, label: "Card", fields: changed });
  else plan.notes.push("Card fields already up to date");
  // Everything that stops this plan executing on its own — hardest reason FIRST, because
  // the app's banner shows hold[0] (Neal, 07/09: a soft note was hiding the real block).
  plan.hold = [...plan.blocked.map(b => "BLOCKED: " + b)];
  if (plan.needsDecision) plan.hold.push("DECISION NEEDED: " + plan.needsDecision.question);
  plan.hold.push(...plan.warnings);
  return plan;
}

async function execute(plan: Plan) {
  const A = at();
  const done: string[] = [];
  let createdRowId: string | null = null;
  for (const w of plan.writes) {
    if (w.op === "patch") { await A.patch(w.table, w.id!, w.fields); done.push(w.label); }
    else if (w.op === "delete") { await A.remove(w.table, w.id!); done.push(w.label); }
    else {
      const r = await A.create(w.table, w.fields);
      if (w.table === T.quotes) createdRowId = r.id;
      done.push(w.label + (w.table === T.quotes ? ` (new row ${r.id})` : ""));
    }
  }
  return { done, createdRowId };
}

// Our-side push record (supabase/crm-push.sql): last_pushed_at / last_push_event for the
// CRM's nightly diff, crm_pushed[event] for the app's per-event pending badge. Stamped after
// a successful execute AND after a deliberate skip (a never-pushed option being superseded is
// a completed decision — the badge must clear). Never on orphan (still needs linking).
// kind: undefined = a real send; "cleared" / "parked" / "skipped" = acknowledged, nothing sent.
// The kind is kept beside the timestamp as crm_pushed["~<event>"] so the app's Recently
// pushed list can show only real sends (Neal, 08/09: 46 cleared records looked "pushed").
async function stamp(ref: string, event: string, kind?: string): Promise<string | null> {
  try {
    const table = ref.startsWith("DC-") ? "design_contracts" : "quotes";
    const cur = (await sbGet(`${table}?ref=eq.${encodeURIComponent(ref)}&select=crm_pushed`))[0] || {};
    const now = new Date().toISOString();
    const pushed: Record<string, unknown> = { ...(cur.crm_pushed || {}), [event]: now };
    if (kind) pushed["~" + event] = kind; else delete pushed["~" + event];
    const r = await fetch(`${Deno.env.get("SUPABASE_URL")}/rest/v1/${table}?ref=eq.${encodeURIComponent(ref)}`, {
      method: "PATCH", headers: { ...sbHeaders(), Prefer: "return=minimal" },
      body: JSON.stringify({ last_pushed_at: now, last_push_event: (kind ? kind + ":" : "") + event, crm_pushed: pushed }),
    });
    if (!r.ok) throw new Error("HTTP " + r.status);
    return null;
  } catch (e) { return "Pushed, but the push record was not saved on our side: " + (e as Error).message; }
}

import { isDesigner, loginCheck } from "../_shared/caller.ts";

// ── signed_doc (CRM, 08/10/26): the SIGNED contract as a PDF → Cards.Documents ────────────
// The PDF is made by the staff app in the browser (html2pdf, image pages — no third party)
// from the stored signed document, and sent here as base64. One call = ONE SIGNING RECORD
// (body.signingId — a contract regenerated and signed again on the same quote number is a
// new signing and is attached too; CRM correction 08/10):
//   * the signing row must belong to this ref and be signed;
//   * dedupe PER SIGNING: crm_pushed["signed_doc:<id>"] set = already sent, never again;
//   * filename carries the signed date (London): "Contract QT-0109 Katherine Gaunt signed 08-10-26.pdf";
//   * mode "backfill" (signed BEFORE go-live — Trello-era copies are already on cards) ALSO
//     skips when Documents holds ANY file whose name contains the ref (QT-0109 / QT 0109 /
//     QT0109); the skip is stamped so it isn't asked again. New signings never use that rule;
//   * upload via Airtable's uploadAttachment, which APPENDS — nothing on the card is ever
//     removed or replaced (the newest signed date is the live contract);
//   * dryRun = the check only: { sent, sentAt, matches[], filename, signedAt }.
// Sandbox: with AIRTABLE_TEST_CARD set, only contracts whose OWN card is the test card are
// handled (the sandbox holds copies of real contracts; the redirect would pile them all onto
// the test card).
async function signedDoc(ref: string, body: any) {
  const signingId = Number(body.signingId);
  if (!Number.isInteger(signingId) || signingId <= 0) return json(400, { ok: false, error: "Which signing? (signingId missing)" });
  const backfill = body.mode === "backfill";
  const rec = await loadRecord(ref);
  if (!rec) return json(404, { ok: false, error: "Record not found: " + ref });
  if (!rec.cardId) return json(200, { ok: true, orphan: true, ref, event: "signed_doc", warning: "No CRM card linked to " + ref + " — link the client first (📇)." });
  const forcedCard = Deno.env.get("AIRTABLE_TEST_CARD") || "";
  const refPrefix = Deno.env.get("AIRTABLE_TEST_REF_PREFIX") || "";
  if (forcedCard && rec.cardId !== forcedCard) return json(200, { ok: true, skipped: "Sandbox: only contracts linked to the test card are attached", ref, event: "signed_doc" });
  const sig = (await sbGet(`contract_signing?id=eq.${signingId}&quote_ref=eq.${encodeURIComponent(ref)}&select=id,status,signed_at`))[0];
  if (!sig || sig.status !== "signed" || !sig.signed_at) return json(409, { ok: false, error: "Signing " + signingId + " of " + ref + " isn't a signed contract — nothing to attach." });
  const key = "signed_doc:" + sig.id;
  const sentAt = (rec.crmPushed || {})[key] || null;
  const A = at();
  const card = await A.get(T.cards, forcedCard || rec.cardId);
  if (!card) throw new Error("Card not found in the CRM");
  const docs: any[] = Array.isArray((card.fields || {})[CARD.documents]) ? card.fields[CARD.documents] : [];
  const [pre, num] = ref.split("-");
  const refRe = new RegExp("(^|[^A-Za-z])" + pre + "[-\\s_]?" + num + "(?![0-9])", "i");
  const matches = docs.map(d => String(d.filename || "")).filter(n => refRe.test(n));
  const clean = (t: string) => t.replace(/[\\/:*?"<>|]+/g, " ").replace(/\s+/g, " ").trim();
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", day: "2-digit", month: "2-digit", year: "2-digit" })
    .formatToParts(new Date(sig.signed_at)).map(x => [x.type, x.value]));
  const filename = (rec.isDesign ? "Design contract " : "Contract ") + refPrefix + ref + (rec.customer ? " " + clean(rec.customer) : "") +
    " signed " + p.day + "-" + p.month + "-" + p.year + ".pdf";
  const cardInfo = { id: card.id, name: str((card.fields || {})[CARD.name]) || "" };
  const base = { ref, event: "signed_doc", signingId: sig.id, signedAt: sig.signed_at, filename, matches, card: cardInfo };
  if (body.dryRun === true) return json(200, { ok: true, dryRun: true, ...base, sent: !!sentAt, sentAt });
  if (sentAt) return json(200, { ok: true, ...base, skipped: "This signing was already sent to the card (" + String(sentAt).slice(0, 10) + ")" });
  if (backfill && matches.length) {
    const w = await stamp(ref, key, "skipped");
    return json(200, { ok: true, ...base, skipped: "Already on the card: " + matches.join(", "), ...(w ? { warning: w } : {}) });
  }
  const pdf = typeof body.pdf === "string" ? body.pdf : "";
  if (!pdf) return json(400, { ok: false, error: "No PDF sent." });
  if (!/^JVBER/.test(pdf)) return json(400, { ok: false, error: "That isn't a PDF." });
  if (pdf.length * 0.75 > 5 * 1024 * 1024) return json(413, { ok: false, error: "PDF is over Airtable's 5 MB limit." });
  const r = await fetch(`https://content.airtable.com/v0/${Deno.env.get("AIRTABLE_BASE_ID")}/${card.id}/${CARD.documents}/uploadAttachment`, {
    method: "POST",
    headers: { Authorization: "Bearer " + Deno.env.get("AIRTABLE_SYNC_TOKEN"), "Content-Type": "application/json" },
    body: JSON.stringify({ contentType: "application/pdf", file: pdf, filename }),
  });
  if (!r.ok) throw new Error(`Airtable upload: HTTP ${r.status} ${(await r.text()).slice(0, 200)}`);
  const w = await stamp(ref, key);
  return json(200, { ok: true, ...base, attached: true, ...(w ? { warning: w } : {}) });
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json(405, { error: "Method not allowed." });
  const denied = await loginCheck(req);   // a real login — verify_jwt alone let the public key in
  if (denied) return json(401, { ok: false, error: denied });
  try {
    let body: any;
    try { body = await req.json(); } catch (_e) { return json(400, { error: "Bad request." }); }
    const ref = String(body.ref || "").trim().toUpperCase();
    const event = String(body.event || "");
    if (!/^(QT|DC)-\d+$/.test(ref)) return json(400, { error: "Bad ref." });
    if (!EVENTS.has(event)) return json(400, { error: "Bad event." });
    // Designer logins (2026-10-02) push their own DESIGN contracts only — never a quote.
    if (isDesigner(req) && !ref.startsWith("DC-")) return json(403, { ok: false, error: "Design logins can only push design contracts." });
    if (event === "signed_doc") return await signedDoc(ref, body);
    // clear:true (Neal, 08/09): acknowledge an event WITHOUT writing to Airtable — the CRM
    // already has it (day-one backlog after the Trello import, or a hand-made change).
    // Stamps crm_pushed so the badge clears; nothing else happens.
    if (body.clear === true) {
      const w = await stamp(ref, event, "cleared");
      return w ? json(500, { ok: false, error: w }) : json(200, { ok: true, cleared: true, ref, event });
    }
    // PARKED MODE (CRM, 08/09): until the shadow-run switch-on, Trello owns card stages and
    // the CRM's final full sync overwrites List — so the app must not move cards before then.
    // With CRM_PUSH_PARKED set on LIVE, every real push is recorded as cleared (no Airtable
    // write); dry-runs still work. Unset the secret on switch-on day and normal service starts.
    // Never set on the sandbox (verification needs real writes to the test card).
    if (Deno.env.get("CRM_PUSH_PARKED") && body.dryRun !== true) {
      const w = await stamp(ref, event, "parked");
      return w ? json(500, { ok: false, error: w }) : json(200, { ok: true, cleared: true, parked: true, ref, event });
    }
    const cardOverride = typeof body.cardOverride === "string" && /^rec[A-Za-z0-9]{14}$/.test(body.cardOverride) ? body.cardOverride : undefined;
    const decision = typeof body.decision === "string" ? body.decision : undefined;
    const plan = await buildPlan(ref, event, cardOverride, decision, body.resent === true);
    if ("orphan" in plan) return json(200, { ok: true, orphan: true, ref, event, warning: plan.warning });
    if ("skipped" in plan && !("writes" in plan)) {
      if (body.dryRun !== true) await stamp(ref, event, "skipped");   // a decided no-op still clears the pending badge
      return json(200, { ok: true, skipped: (plan as any).skipped, ref, event, dryRun: body.dryRun === true });
    }
    const p = plan as Plan;
    if (body.dryRun === true) return json(200, { ok: true, dryRun: true, ...p });
    // Execute gates: a blocked plan never runs; a decision must be supplied; anything on
    // hold needs an explicit confirm from the review panel (the auto path never confirms).
    if (p.blocked.length) return json(409, { ok: false, held: true, reason: "blocked", ...p });
    if (p.needsDecision) return json(409, { ok: false, held: true, reason: "decision", ...p });
    if (p.hold.length && body.confirm !== true) return json(409, { ok: false, held: true, reason: "warnings", ...p });
    const result = await execute(p);
    const stampWarn = await stamp(ref, event);
    if (stampWarn) p.warnings.push(stampWarn);
    return json(200, { ok: true, ...p, executed: result.done, createdRowId: result.createdRowId });
  } catch (e) {
    console.error("airtable-sync error:", (e as Error).message);
    return json(502, { ok: false, error: (e as Error).message });
  }
});
