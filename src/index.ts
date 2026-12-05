// BreakPoint x402 Seller Check - платный API для AI-агентов (Cloudflare Worker).
// GET /v1/check?url=<https URL платного x402-ресурса>  -> отчёт: можно ли платить этому продавцу.
import { Hono } from "hono";
import { paymentMiddleware, x402ResourceServer } from "@x402/hono";
import { ExactEvmScheme } from "@x402/evm/exact/server";
import { HTTPFacilitatorClient } from "@x402/core/server";
import { createFacilitatorConfig } from "@coinbase/x402";
import { bazaarResourceServerExtension, declareDiscoveryExtension } from "@x402/extensions/bazaar";
import { assertSafeTarget, checkSeller, normUrl, type Accept, type Delivery } from "./check";

type Env = {
  ASSETS: Fetcher;
  PAY_TO: string;            // адрес кошелька BreakPoint для приёма USDC (только адрес, ключей тут нет)
  NETWORK: string;           // eip155:84532 (тест Base Sepolia) или eip155:8453 (Base)
  PRICE: string;             // например "$0.01"
  FACILITATOR_URL: string;   // https://x402.org/facilitator (тест) или "cdp" (фасилитатор Coinbase, Base mainnet)
  CDP_API_KEY_ID?: string;     // секреты Cloudflare (wrangler secret put), в коде и в чате их нет
  CDP_API_KEY_SECRET?: string;
};

const SERVICE = "BreakPoint x402 Seller Check";
const app = new Hono<{ Bindings: Env }>();
let mw: ReturnType<typeof paymentMiddleware> | null = null;

const EXAMPLE = {
  url: "https://api.example.com/x402/data", checked_at: "2026-12-05T10:00:00.000Z", grade: "B", score: 80, verdict: "pay",
  issues: [{ severity: "LOW", code: "cors_price_hidden", message: "Browsers are allowed in (CORS) but the PAYMENT-REQUIRED header is not exposed." }],
  live: { http_status: 402, response_ms: 412, requirements_source: "header", accepts: [{ scheme: "exact", network: "eip155:8453", amount: "10000", payTo: "0x..." }] },
  directory: { listed: true, accepts: [{ scheme: "exact", network: "eip155:8453", amount: "10000", payTo: "0x..." }] },
  delivery_record: { purchases: 3, clean_deliveries: 3, median_round_trip_ms: 2200 },
};

function middleware(env: Env) {
  if (mw) return mw;
  const fac = env.FACILITATOR_URL === "cdp"
    ? createFacilitatorConfig(env.CDP_API_KEY_ID, env.CDP_API_KEY_SECRET)
    : { url: env.FACILITATOR_URL };
  const server = new x402ResourceServer(new HTTPFacilitatorClient(fac))
    .register(env.NETWORK as `${string}:${string}`, new ExactEvmScheme());
  server.registerExtension(bazaarResourceServerExtension);
  mw = paymentMiddleware({
    "GET /v1/check": {
      accepts: [{ scheme: "exact", price: env.PRICE, network: env.NETWORK as `${string}:${string}`, payTo: env.PAY_TO }],
      description: "Check an x402 seller before paying: live 402 vs the Coinbase directory (price, pay-to, network, asset), zero-address and fake-USDC traps, stability, CORS, plus BreakPoint's record of real paid purchases from that seller.",
      mimeType: "application/json",
      extensions: declareDiscoveryExtension({
        input: { url: "https://api.example.com/x402/data" },
        inputSchema: { type: "object", properties: { url: { type: "string", description: "https URL of the paid x402 resource you are about to pay" } }, required: ["url"] },
        output: { example: EXAMPLE },
      }),
    },
  }, server);
  return mw;
}

async function sha1hex(s: string): Promise<string> {
  const d = await crypto.subtle.digest("SHA-1", new TextEncoder().encode(s));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
async function asset<T>(env: Env, path: string): Promise<T | null> {
  const r = await env.ASSETS.fetch(new Request(`https://assets.local/${path}`));
  return r.ok ? ((await r.json()) as T) : null;
}

app.get("/", async (c) => {
  const meta = await asset<Record<string, unknown>>(c.env, "meta.json");
  return c.json({
    service: SERVICE,
    what: "Pay-per-call check of an x402 seller before your agent pays it.",
    endpoint: "GET /v1/check?url=<https URL of the paid x402 resource>",
    price: `${c.env.PRICE} USDC (${c.env.NETWORK}), paid via x402`,
    checks: ["live HTTP 402 and payment requirements", "price, pay-to, network and asset vs the Coinbase x402 (Bazaar) directory", "zero-address and fake-USDC traps", "stability across two requests", "response time", "CORS for browser agents", "BreakPoint's record of real paid purchases from that seller (where we have one)"],
    verdicts: { pay: "no serious issues found", caution: "a HIGH issue: verify before paying", do_not_pay: "a CRITICAL issue: payment would fail or go to the wrong place" },
    index: meta, by: "BreakPoint QA Labs", contact: "breakpoint.qa.labs@gmail.com",
    disclaimer: "Automated read-only check at the time of the request. Not financial advice and not a guarantee of seller behaviour.",
  });
});
app.get("/health", (c) => c.json({ ok: true }));

// валидация до оплаты: агент не платит за заведомо плохой запрос
app.use("/v1/check", async (c, next) => {
  const raw = c.req.query("url");
  if (!raw) return c.json({ error: "missing ?url= (https URL of the paid x402 resource)" }, 400);
  try { assertSafeTarget(raw); } catch (e: any) { return c.json({ error: e.message }, 400); }
  return next();
});
app.use("/v1/check", (c, next) => middleware(c.env)(c, next));

app.get("/v1/check", async (c) => {
  const url = assertSafeTarget(c.req.query("url")!).toString();
  const key = normUrl(url);
  const shard = await asset<Record<string, Accept[]>>(c.env, `index/${(await sha1hex(key)).slice(0, 3)}.json`);
  const listed = shard?.[key] ?? null;
  const delivery = ((await asset<Record<string, Delivery>>(c.env, "delivery.json"))?.[new URL(url).hostname.toLowerCase()] ?? null) as Delivery;
  const res = await checkSeller(url, listed, delivery);
  return c.json({ ...res, delivery_record: delivery, by: "BreakPoint QA Labs", disclaimer: "Automated read-only check at the time of the request. Not financial advice." });
});

export default app;
