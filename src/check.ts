// Проверка x402-продавца: порт modules/x402_seller_scan.py (_probe + _score) для Cloudflare Worker.
// Только чтение: 2 неоплаченных GET, без редиректов, только https и публичные имена хостов.

export type Accept = { scheme?: string; network?: string; asset?: string; payTo?: string; amount?: string; maxAmountRequired?: string; extra?: Record<string, unknown> };
export type Issue = { severity: "CRITICAL" | "HIGH" | "MEDIUM" | "LOW" | "INFO"; code: string; message: string };
type Probe = { ok: true; status: number; ms: number; accepts: Accept[]; source: string; corsExpose: string; corsAllowOrigin: string | null } | { ok: false; error: string };

const UA = "BreakPointQALabs-x402Check/1.0 (paid seller check; read-only)";
const ORIGIN = "https://aldroid007.github.io";
export const USDC: Record<string, string> = {
  "eip155:8453": "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913",
  "eip155:84532": "0x036cbd53842c5426634e7929541ec2318f3dcf7e",
  "eip155:137": "0x3c499c542cef5e3811e1192ce70d8cc03d5c3359",
  "eip155:42161": "0xaf88d065e77c8cc2239327c5edb3a432268e5831",
  "eip155:10": "0x0b2c639c533813f4aa9d7837caf62653d097ff85",
  "eip155:1": "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48",
  "eip155:43114": "0xb97ef9ef8734c71904d8002f8b6bc66dd9c48a6e",
};
const VOLATILE = new Set(["xrp", "native", "eth", "sol", "btc", "xlm"]);
const n = (v: unknown) => String(v ?? "").trim().toLowerCase();
const amt = (a: Accept) => (a.amount ?? a.maxAmountRequired) != null ? String(a.amount ?? a.maxAmountRequired) : null;

export function normUrl(u: string): string {
  // тот же алгоритм, что norm_url() в build_index.py
  const p = new URL(u);
  const path = p.pathname.replace(/\/+$/, "");
  return `${p.protocol}//${p.host.toLowerCase()}${path}${p.search}`;
}

export function assertSafeTarget(raw: string): URL {
  let u: URL;
  try { u = new URL(raw); } catch { throw new Error("url is not a valid absolute URL"); }
  if (u.protocol !== "https:") throw new Error("only https:// URLs can be checked");
  const h = u.hostname.toLowerCase();
  if (!h.includes(".") || h === "localhost" || h.endsWith(".local") || h.endsWith(".internal") || /^[\d.]+$/.test(h) || h.includes(":") || h.startsWith("["))
    throw new Error("target must be a public host name (no IP literals or local names)");
  if (u.username || u.password) throw new Error("credentials in URL are not allowed");
  return u;
}

function decodeB64Json(raw: string): any {
  try {
    let s = raw.trim().replace(/-/g, "+").replace(/_/g, "/");
    s += "=".repeat((4 - (s.length % 4)) % 4);
    return JSON.parse(atob(s));
  } catch { return null; }
}

async function probe(url: string, origin?: string): Promise<Probe> {
  const t0 = Date.now();
  let r: Response;
  try {
    r = await fetch(url, { method: "GET", redirect: "manual", headers: { "User-Agent": UA, ...(origin ? { Origin: origin } : {}) }, signal: AbortSignal.timeout(12000) });
  } catch (e: any) {
    const m = String(e?.message || e);
    return { ok: false, error: /timeout|abort/i.test(m) ? "timeout" : /certificate|tls|ssl/i.test(m) ? "tls_invalid" : "connect_error" };
  }
  const ms = Date.now() - t0;
  let accepts: Accept[] = [], source = "none";
  const hdr = r.headers.get("payment-required");
  const fromHdr = hdr ? decodeB64Json(hdr) : null;
  if (fromHdr && Array.isArray(fromHdr.accepts)) { accepts = fromHdr.accepts; source = "header"; }
  else {
    const body = await r.text().catch(() => "");
    try { const j = JSON.parse(body.slice(0, 200000)); if (j && Array.isArray(j.accepts)) { accepts = j.accepts; source = "body"; } } catch { /* не JSON */ }
  }
  return { ok: true, status: r.status, ms, accepts, source, corsExpose: n(r.headers.get("access-control-expose-headers")), corsAllowOrigin: r.headers.get("access-control-allow-origin") };
}

function sameAmount(a: string | null, b: string | null, tol = 0.05): boolean {
  if (a === b) return true;
  const x = Number(a), y = Number(b);
  if (!isFinite(x) || !isFinite(y)) return false;
  if (y === 0) return x === 0;
  return Math.abs(x - y) / Math.abs(y) <= tol;
}
function ratio(live: string | null, listed: string | null): number | null {
  const x = Number(live), y = Number(listed);
  if (!isFinite(x) || !isFinite(y) || y === 0) return null;
  return Math.round((x / y) * 100) / 100;
}

export type CheckResult = {
  url: string; checked_at: string; grade: string; score: number; verdict: "pay" | "caution" | "do_not_pay";
  issues: Issue[];
  live: { http_status: number | null; response_ms: number | null; requirements_source: string; accepts: Accept[] };
  directory: { listed: boolean; accepts: Accept[] };
};

export type Delivery = { purchases: number; clean_deliveries: number; last_purchase?: string; recent?: { at?: string; outcome: string; tx?: string }[] } | null;

export async function checkSeller(url: string, listed: Accept[] | null, delivery: Delivery = null): Promise<CheckResult> {
  const p1 = await probe(url, ORIGIN);
  await new Promise((r) => setTimeout(r, 1500));
  const p2 = await probe(url);
  const issues: Issue[] = [];
  const add = (severity: Issue["severity"], code: string, message: string) => issues.push({ severity, code, message });
  let score = 0;
  const base = { url, checked_at: new Date().toISOString(), directory: { listed: !!listed, accepts: listed ?? [] } };

  if (!p1.ok) {
    if (p1.error === "tls_invalid") add("CRITICAL", "tls_invalid", "Invalid TLS certificate: agents cannot connect securely.");
    else add("CRITICAL", "unreachable", `Endpoint unreachable (${p1.error}).`);
    return { ...base, grade: "F", score: 0, verdict: "do_not_pay", issues, live: { http_status: null, response_ms: null, requirements_source: "none", accepts: [] } };
  }
  score += 15;
  const status = p1.status, accepts = p1.accepts;
  if (status >= 300 && status < 400) add("HIGH", "redirect", `Redirects (HTTP ${status}) instead of answering 402: many x402 clients do not follow redirects before paying.`);
  else if (status === 402) score += 25;
  else if (status >= 200 && status < 300) add("HIGH", "unprotected", "Returns HTTP 200 without payment: the paid resource is not protected, or the listing is wrong.");
  else add("HIGH", "no_402", `Returns HTTP ${status} without payment instead of 402: agents see an error, not a price.`);

  if (status === 402) {
    if (!accepts.length) add("HIGH", "no_requirements", "HTTP 402 without machine-readable payment requirements (no PAYMENT-REQUIRED header or JSON body).");
    else {
      const missing = new Set<string>();
      for (const a of accepts) { for (const f of ["scheme", "network", "asset", "payTo"] as const) if (!a[f]) missing.add(f); if (amt(a) == null) missing.add("amount"); }
      if (missing.size) { score += 10; add("MEDIUM", "missing_fields", `Payment requirements miss fields: ${[...missing].sort().join(", ")}.`); }
      else score += 20;
    }
  }

  if (accepts.length && listed && listed.length) {
    let matched = 0, directoryBad = false, drift = false;
    for (const la of listed) {
      const sameNet = accepts.filter((a) => n(a.network) === n(la.network));
      if (!sameNet.length) continue;
      matched++;
      const sameAsset = sameNet.filter((a) => n(a.asset) === n(la.asset));
      const samePay = sameAsset.filter((a) => n(a.payTo) === n(la.payTo));
      if (samePay.some((a) => sameAmount(amt(a), amt(la)))) continue;
      if (!sameAsset.length) { drift = true; add("MEDIUM", "listed_option_missing", `A payment option listed in the directory (${la.network}) is not offered live.`); }
      else if (!samePay.length) { directoryBad = true; add("HIGH", "payto_mismatch", `Pay-to address on ${la.network} differs from the Coinbase x402 directory: verify the recipient before paying.`); }
      else if (VOLATILE.has(n(la.asset))) add("INFO", "volatile_asset", `Priced in a volatile native asset on ${la.network}: the amount follows the market.`);
      else {
        const live = amt(samePay[0]); const r = ratio(live, amt(la));
        if (r != null && r < 1) { add("LOW", "price_below_listing", `Live price (${live}) is lower than the directory (${amt(la)}) on ${la.network}.`); continue; }
        if (r != null && r >= 2) { directoryBad = true; add("HIGH", "price_above_listing", `Live price is ${r}x the directory price on ${la.network} (${live} vs ${amt(la)}): budgets based on the directory will be exceeded.`); continue; }
        drift = true; add("MEDIUM", "price_drift", `Live price (${live}) differs from the directory (${amt(la)}) on ${la.network}.`);
      }
    }
    if (matched === 0) { directoryBad = true; add("HIGH", "networks_mismatch", "None of the networks listed in the directory are offered live."); }
    if (!directoryBad) score += drift ? 10 : 20;
  } else if (accepts.length && !listed) {
    add("INFO", "not_in_directory", "This URL is not listed in the Coinbase x402 (Bazaar) directory, so price and recipient could not be cross-checked.");
  }

  for (const a of accepts) {
    const pt = n(a.payTo);
    if (/^0x0*$/.test(pt) && pt.length > 2) add("CRITICAL", "zero_payto", `Pay-to is the zero address on ${a.network}: the endpoint cannot be paid.`);
    const canon = USDC[a.network ?? ""]; const name = n((a.extra as any)?.name);
    if (canon && (name === "usd coin" || name === "usdc") && n(a.asset) !== canon) add("CRITICAL", "fake_usdc", `Asset is named USDC on ${a.network} but is not the canonical USDC contract.`);
  }

  if (p2.ok && p2.status === status) {
    const sig = (xs: Accept[]) => xs.map((a) => [n(a.network), n(a.asset), n(a.payTo), amt(a) ?? ""]).sort((x, y) => x.join().localeCompare(y.join()));
    const s1 = sig(accepts), s2 = sig(p2.accepts);
    const stable = s1.length === s2.length && s1.every((x, i) => x[0] === s2[i][0] && x[1] === s2[i][1] && x[2] === s2[i][2] && sameAmount(x[3], s2[i][3]));
    if (stable) score += 10; else add("MEDIUM", "unstable_requirements", "Payment requirements changed between two identical requests seconds apart.");
  } else add("MEDIUM", "inconsistent", "Inconsistent answer on a repeated identical request.");

  const ms = Math.min(p1.ms, p2.ok ? p2.ms : 99999);
  if (ms <= 1000) score += 10; else if (ms <= 2500) score += 5;
  else add("LOW", "slow", `Slow 402 response (${ms} ms): agents with short timeouts may give up before paying.`);

  if (p1.source === "header" && !p1.corsExpose.includes("payment-required") && p1.corsExpose !== "*") {
    if (p1.corsAllowOrigin) add("LOW", "cors_price_hidden", "Browsers are allowed in (CORS) but the PAYMENT-REQUIRED header is not exposed: browser-based agents cannot read the price.");
    else add("INFO", "no_cors", "No CORS: server-to-server only, browser-based agents cannot call it.");
  }

  // Реальные оплаченные покупки BreakPoint у этого продавца (то, чего не видно без оплаты)
  const last = delivery?.recent?.[delivery.recent.length - 1];
  if (last) {
    const day = (last.at ?? "").slice(0, 10);
    const tx = last.tx ? ` (tx ${last.tx})` : "";
    if (last.outcome === "paid_not_delivered") add("HIGH", "paid_call_failed", `BreakPoint's most recent real paid purchase from this seller (${day}) did not deliver: the paid call failed at settlement${tx}. An unpaid check cannot see this.`);
    else if (last.outcome === "delivered_not_as_described") add("MEDIUM", "not_as_described", `BreakPoint's most recent paid purchase from this seller (${day}) delivered data that did not match the directory description.`);
    else if (last.outcome === "delivered_late_receipt") add("INFO", "late_receipt", `BreakPoint bought from this seller with real USDC (${day}): delivered, and the payment settled on-chain, but after the response, so the paid response carried no PAYMENT-RESPONSE receipt (${delivery!.clean_deliveries}/${delivery!.purchases} clean).`);
    else if (last.outcome === "delivered_no_receipt") add("LOW", "no_receipt", `BreakPoint's most recent paid purchase from this seller (${day}) delivered, but without a payment receipt (PAYMENT-RESPONSE header).`);
    else if (last.outcome === "delivered") add("INFO", "verified_delivery", `BreakPoint bought from this seller with real USDC and got a clean delivery (most recent ${day}, ${delivery!.clean_deliveries}/${delivery!.purchases} clean).`);
  }

  if (issues.some((i) => i.severity === "CRITICAL")) score = Math.min(score, 39);
  else if (issues.some((i) => i.severity === "HIGH")) score = Math.min(score, 70);
  score = Math.max(0, Math.min(100, score));
  const grade = score >= 90 ? "A" : score >= 75 ? "B" : score >= 60 ? "C" : score >= 40 ? "D" : "F";
  const verdict = issues.some((i) => i.severity === "CRITICAL") || !accepts.length ? "do_not_pay" : issues.some((i) => i.severity === "HIGH") ? "caution" : "pay";
  return { ...base, grade, score, verdict, issues, live: { http_status: status, response_ms: p1.ms, requirements_source: p1.source, accepts } };
}
