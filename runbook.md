# Runbook: NovaSaaS Orders Service Observability

## Overview

This runbook helps on-call engineers respond to alerts fired by the `orders-service`
observability stack. It covers the three most common failure modes and the steps
to diagnose and resolve each.

---

## Alert: `HighErrorRate`

**Severity:** Critical  
**Condition:** 5xx error rate exceeds **2%** over a 1-minute rolling window for
more than **30 seconds**.

**PromQL query explained:**

```promql
(
  sum(rate(http_errors_total{status_code=~"5.."}[1m]))
  /
  sum(rate(http_requests_total[1m]))
) * 100 > 2
```

- `rate(...[1m])` computes the per-second rate over the last minute, smoothing
  out spikes from single bursts.
- `sum(...)` aggregates across all label combinations (routes, instances). Without
  `sum()`, a single high-cardinality label set could cause label mismatches in the
  division, producing `NaN` or incorrect results.
- Multiplying by `100` converts the ratio to a percentage for human readability.
- The `> 2` threshold fires when more than 2 in every 100 requests are returning
  5xx responses.

---

## Failure Mode 1 — Application Crash / Panic

**Symptoms:**
- `OrdersServiceDown` alert fires alongside `HighErrorRate`.
- Prometheus scrape target shows `UP = 0` for `orders-service`.
- No recent metrics in Grafana (flat/null lines).

**Diagnosis steps:**

```bash
# 1. Check container state
docker compose ps

# 2. Inspect the last 100 lines of app logs
docker compose logs --tail=100 orders-service

# 3. Look for OOM kills or unhandled exceptions in structured logs
docker compose logs orders-service | grep '"level":"error"'
```

**Resolution:**

```bash
# Restart the service
docker compose restart orders-service

# If the crash repeats, check for recent code changes
git log --oneline -10
```

**Escalate if:** The service crashes more than 3 times within 10 minutes — this
indicates a persistent code or environment bug requiring a developer.

---

## Failure Mode 2 — Upstream Dependency Failure (Database / External API)

**Symptoms:**
- `HighErrorRate` fires but `OrdersServiceDown` does not (service is up).
- Error logs contain messages like `ECONNREFUSED`, `timeout`, `ENOTFOUND`.
- A specific route (e.g. `/api/orders`) returns 500 while `/health` stays 200.

**Diagnosis steps:**

```bash
# 1. Check structured logs for connection errors
docker compose logs orders-service | grep '"level":"error"' | tail -30

# 2. Attempt to manually hit the failing endpoint
curl -v http://localhost:3000/api/orders

# 3. Inspect active request gauge in Grafana (Panel 4).
#    A stuck high value suggests requests are piling up waiting for the dependency.
```

**Resolution:**

- If the database is down: verify DB container/service is running and restart if
  needed.
- If an external API is unreachable: check network connectivity and API status
  pages. Consider enabling a circuit-breaker or returning cached data.
- If root cause is unknown, enable DEBUG logging temporarily:

```bash
docker compose stop orders-service
LOG_LEVEL=debug docker compose up -d orders-service
```

**Escalate if:** The dependency is an external service outside your control —
open an incident with the vendor and notify the product team.

---

## Failure Mode 3 — Traffic Spike / Overload

**Symptoms:**
- `HighRequestLatency` and/or `HighErrorRate` fire together.
- Grafana Panel 3 (p95 latency) climbs above 1 s.
- Panel 4 (active in-flight requests) shows a sustained spike.
- CPU/memory usage elevated (check host-level metrics).

**Diagnosis steps:**

```bash
# 1. Check request rate per route to find the hot endpoint
# In Grafana Panel 1, look for a route with an abnormally high req/s

# 2. Inspect process CPU usage
docker stats orders-service

# 3. Check for any load-testing or bot traffic in access logs
docker compose logs orders-service | grep '"route":"/api/orders"' | wc -l
```

**Resolution:**

- If the spike is legitimate (e.g. campaign launch): scale horizontally.
  ```bash
  docker compose up -d --scale orders-service=3
  ```
  *(Requires a load balancer in front — update Prometheus scrape targets accordingly.)*
- If the spike is a bot or DDoS: add rate-limiting middleware to Express and block
  the offending IPs at the network level.
- If the spike is an internal runaway process: identify and kill the offending job.

**Escalate if:** The service cannot handle legitimate load and horizontal scaling is
not sufficient — this is a capacity planning issue for engineering leadership.

---

## Quick-Reference: Useful Commands

| Action | Command |
|--------|---------|
| Start the full stack | `docker compose up --build -d` |
| View all service logs | `docker compose logs -f` |
| Generate normal traffic | `for i in $(seq 1 50); do curl -s http://localhost:3000/api/orders > /dev/null; done` |
| Trigger error-rate alert | `for i in $(seq 1 200); do curl -s http://localhost:3000/fail > /dev/null; done` |
| Open Grafana | http://localhost:3001 (admin / admin) |
| Open Prometheus | http://localhost:9090 |
| Open Alertmanager | http://localhost:9093 |
| Restart single service | `docker compose restart orders-service` |
| Stop everything | `docker compose down` |
| Wipe volumes | `docker compose down -v` |

---

## SLOs

| Metric | Target |
|--------|--------|
| Error rate (5xx) | < 2% |
| p95 response time | < 1 s |
| Availability | > 99.5% |

Breaching any of these thresholds for more than 5 minutes constitutes an **incident**
and must be logged in the incident tracker with a post-mortem scheduled within 48 hours.
