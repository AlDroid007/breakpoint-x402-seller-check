# BreakPoint x402 Seller Check

A paid x402 API, run as a Cloudflare Worker, that an AI agent can call **before it pays an x402 seller**.

```
GET https://breakpoint-x402-seller-check.breakpoint-x402-seller-check.workers.dev/v1/check?url=<https URL of the paid x402 resource>
```

- **Price:** $0.01 USDC on Base (eip155:8453), paid via x402 through the Coinbase CDP facilitator.
- **Free:** `GET /` (service description) and `GET /health`.
- Requests with a bad or unsafe `url` are rejected with `400` **before** any payment is taken.

## What it checks

1. A live, unpaid request to the target: HTTP 402 status and its payment requirements (from the `PAYMENT-REQUIRED` header or the body).
2. Price, pay-to address, network and asset compared with the seller's listing in the Coinbase x402 (Bazaar) directory.
3. Traps: zero pay-to address and non-USDC assets posing as USDC.
4. Stability: two requests must return the same requirements.
5. Response time, and CORS for browser agents (is `PAYMENT-REQUIRED` exposed?).
6. **Delivery record:** results of BreakPoint's own real paid purchases from that seller ("mystery shopper" runs), where we have them: was the answer delivered, and did it come with a `PAYMENT-RESPONSE` receipt?

## Response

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

## Run it yourself

```bash
npm install
npx wrangler dev --port 8787
```

Settings are in `wrangler.toml` (`NETWORK`, `PRICE`, `FACILITATOR_URL`, `PAY_TO`). For testnet use `NETWORK="eip155:84532"` and `FACILITATOR_URL="https://x402.org/facilitator"`. With `FACILITATOR_URL="cdp"`, set the Coinbase keys as Worker secrets: `wrangler secret put CDP_API_KEY_ID` and `CDP_API_KEY_SECRET`. No keys are stored in this repository.

The Worker reads a pre-built index from static assets (`out/`, not included here): the Bazaar directory split into small shards by `sha1(url)`, plus `delivery.json` with our purchase records. The index builder and the purchase history are kept private.

## For x402 sellers: BreakPoint Monitor

We make a small real purchase from your paid endpoints every day and check the 402, the delivery and the receipt. If a paid call fails, or an answer is delivered for free, you get an email the same day.
First month free. Contact: breakpoint.qa.labs@gmail.com · https://t.me/breakpointqalab

---
BreakPoint QA Labs
