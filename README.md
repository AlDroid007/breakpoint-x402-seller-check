# BreakPoint x402 Seller Check & Pre-Release Conformance

A live x402 verification service and paid API on Cloudflare Workers (`https://check.breakpointqalabs.com`) that AI agents and payment teams use **before sending real USDC**.

```
GET https://check.breakpointqalabs.com/v1/check?url=<https URL of the paid x402 resource>
```

- **Price:** $0.01 USDC on Base (`eip155:8453`), paid via x402 through the Coinbase CDP facilitator.
- **Public & Free endpoints:**
  - `GET /` (HTML overview / JSON service descriptor)
  - `GET /health`
  - `GET /index` - public **x402 Delivery Index** (sellers that passed every real paid purchase)
  - `GET /report` - **x402 Reliability Report** (latest: [December 2026](https://check.breakpointqalabs.com/report/2026-12))
  - `GET /acceptance` - **x402 Gateway & Facilitator Acceptance Test ($450)** + [Sample PDF Report](https://check.breakpointqalabs.com/sample-gateway-acceptance.pdf)
  - `GET /pay` - plans and USDC payment page
  - `GET /verify/<client>` - public verification record for Pre-Release Conformance CI clients
  - `GET /badge/<host>.svg` and `GET /seller/<host>` - live **BreakPoint tested** badges
  - `GET /api/guard/feed` and `GET /api/guard/check?host=<host>` - live reputation feed for `@breakpointqalabs/x402-guard`
- Requests with a bad or unsafe `url` are rejected with `400` **before** any payment is taken.

## What `/v1/check` checks

1. Live unpaid request: HTTP 402 status and payment requirements (`PAYMENT-REQUIRED` header or body).
2. Price, `payTo`, network, and asset compared against the fresh Coinbase x402 (Bazaar) directory snapshot.
3. Traps: zero `payTo` address (`0x000...000`) and non-USDC tokens posing as USDC.
4. Stability across two requests, response time, and CORS (`Access-Control-Expose-Headers: PAYMENT-REQUIRED`).
5. **Delivery record:** results of BreakPoint's real paid purchases (Mystery Shopper on Base): where we have them: was the answer delivered, and did it come with a `PAYMENT-RESPONSE` receipt?

### Response

```json
{
  "url": "https://api.example.com/x402/data",
  "grade": "B", "score": 80, "verdict": "pay",
  "issues": [{ "severity": "LOW", "code": "cors_price_hidden",
               "message": "Browsers are allowed in (CORS) but the PAYMENT-REQUIRED header is not exposed." }],
  "live": { "http_status": 402, "response_ms": 412, "requirements_source": "header", "accepts": [ ... ] },
  "directory": { "listed": true, "accepts": [ ... ] },
  "delivery_record": { "purchases": 3, "clean_deliveries": 3, "median_round_trip_ms": 2200 }
}
```

Verdicts: `pay` (no serious issues), `caution` (a HIGH issue: verify before paying), `do_not_pay` (a CRITICAL issue: payment would fail or go to the wrong place).

The check is read-only and automated. It is not financial advice and not a guarantee of seller behaviour.

## Agent firewall: `@breakpointqalabs/x402-guard`

Zero-dependency local guard that checks a payment **before your wallet signs it**: spend caps, zero-address and `payTo == asset` traps, receiver swaps, cross-origin redirects, parallel overspends and poisoned MCP tools. MIT licensed.

```bash
npm install @breakpointqalabs/x402-guard
```

Docs: [npm](https://www.npmjs.com/package/@breakpointqalabs/x402-guard) · [Guard page](https://breakpointqalabs.com/guard). Guard bugs and questions are welcome in this repository's [issues](https://github.com/AlDroid007/breakpoint-x402-seller-check/issues).

## For Gateways, Facilitators & Payment Teams

- **Gateway & Facilitator Acceptance Test ($450, 48h, written-only):** 17 adversarial payment, replay, upstream-failure, and silent settle-before-execute (`ORD-01`) checks on Base Sepolia (GET & POST), standardized SHA-256 Delivery Evidence Bundle, plus 1 free retest. Details & sample PDF: `https://check.breakpointqalabs.com/acceptance`
- **Pre-Release Conformance CI ($149/mo):** automated CI regression gate on every release + public verifiable certificate at `/verify/<client>`.
- **BreakPoint Monitor ($49/$99/$199/mo):** daily real paid checks with same-day failure alerts. First month free (covers daily paid checks up to $0.01/purchase).
- **Free agent sandbox:** 12 Base Sepolia + MCP checks at https://breakpointqalabs.com and 5 Solana Devnet checks at https://breakpointqalabs.com/solana.

## Run it yourself

```bash
npm install
npx wrangler dev --port 8787
```

Settings are in `wrangler.toml` (`NETWORK`, `PRICE`, `FACILITATOR_URL`, `PAY_TO`). For testnet use `NETWORK="eip155:84532"` and `FACILITATOR_URL="https://x402.org/facilitator"`. With `FACILITATOR_URL="cdp"`, set Coinbase keys as Worker secrets (`wrangler secret put CDP_API_KEY_ID` and `CDP_API_KEY_SECRET`). No keys are stored in this repository.

The Worker reads a pre-built index from static assets (`out/`, not included here). The index builder and the purchase history are kept private.

Contact: `breakpoint.qa.labs@gmail.com` · Telegram: `https://t.me/breakpointqalab` · X: `@breakpointqalab`

---
BreakPoint QA Labs
