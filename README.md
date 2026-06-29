# NovaSaaS — Monitoring & Incident Response

> Full-stack observability for the `orders-service` microservice:
> structured logging, Prometheus metrics, a 4-panel Grafana dashboard,
> and alert rules that fire when the error rate exceeds 2%.

---

## Architecture

```
┌──────────────────────────────────────────────────────────────────┐
│                        Docker Compose Stack                       │
│                                                                   │
│  ┌──────────────┐    /metrics    ┌─────────────────┐             │
│  │ orders-      │◄──────────────│   Prometheus    │             │
│  │ service      │               │   :9090         │             │
│  │ :3000        │               └────────┬────────┘             │
│  │              │                        │ alert rules           │
│  │ Express API  │               ┌────────▼────────┐             │
│  │ Winston logs │               │  Alertmanager   │             │
│  │ prom-client  │               │  :9093          │             │
│  └──────────────┘               └─────────────────┘             │
│                                          ▲                        │
│                                          │ datasource             │
│                                 ┌────────┴────────┐              │
│                                 │    Grafana      │              │
│                                 │    :3001        │              │
│                                 └─────────────────┘              │
└──────────────────────────────────────────────────────────────────┘
```

---

## Prerequisites

- [Docker Desktop](https://www.docker.com/products/docker-desktop/) (v24+)
- Docker Compose v2 (`docker compose version`)
- Node.js >= 18 (only for local dev without Docker)

---

## Quick Start

```bash
# 1. Clone the repo
git clone https://github.com/KRISH2507/Monitoring-and-Incident-Response.git
cd Monitoring-and-Incident-Response

# 2. Spin up the full stack
docker compose up --build -d

# 3. Verify all services are healthy
docker compose ps
```

---

## Generating Traffic

### Normal traffic

```bash
for i in $(seq 1 50); do
  curl -s http://localhost:3000/api/orders > /dev/null
  curl -s http://localhost:3000/api/orders/42 > /dev/null
done
```

### Trigger the HighErrorRate alert

```bash
# Drives error rate above 2%, alert fires within ~30s
for i in $(seq 1 200); do
  curl -s http://localhost:3000/fail > /dev/null
done
```

---

## Accessing the UIs

| Service | URL | Credentials |
|---------|-----|-------------|
| Grafana | http://localhost:3001 | admin / admin |
| Prometheus | http://localhost:9090 | — |
| Alertmanager | http://localhost:9093 | — |
| Orders API | http://localhost:3000 | — |

---

## Grafana Dashboard

Auto-provisioned on first start. Navigate to:
**Grafana → Dashboards → NovaSaaS → NovaSaaS — Orders Service Observability**

### 4 Panels

| # | Panel | Query |
|---|-------|-------|
| 1 | Request Rate (req/s) | `sum(rate(http_requests_total[1m])) by (route)` |
| 2 | 5xx Error Rate (%) | `(sum(rate(http_errors_total{status_code=~"5.."}[1m])) / sum(rate(http_requests_total[1m]))) * 100` |
| 3 | p50/p95 Latency | `histogram_quantile(0.95, sum(rate(http_request_duration_seconds_bucket[5m])) by (le, route))` |
| 4 | Active In-Flight Requests | `http_active_requests` |

---

## Alert Rules

| Alert | Condition | Severity |
|-------|-----------|----------|
| `HighErrorRate` | 5xx rate > 2% for 30s | critical |
| `HighRequestLatency` | p95 > 1s for 1m | warning |
| `OrdersServiceDown` | unreachable for 15s | critical |

---

## Key Files

```
.
├── app.js                        # Express app — metrics, logging, /fail
├── logger.js                     # Winston JSON logger
├── Dockerfile
├── docker-compose.yml
├── prometheus.yml
├── alert_rules.yml
├── alertmanager.yml
├── runbook.md                    # Incident response (3 failure modes)
└── grafana/
    ├── provisioning/
    │   ├── datasources/prometheus.yml
    │   └── dashboards/dashboards.yml
    └── dashboards/orders-service.json
```

---

## Tear Down

```bash
docker compose down        # stop containers
docker compose down -v     # also wipe volumes
```

---

## PromQL: Why sum() Matters

```promql
sum(rate(http_errors_total{status_code=~"5.."}[1m]))
/
sum(rate(http_requests_total[1m]))
```

Without `sum()`, Prometheus matches label sets one-to-one. If a route has errors
but no matching total-requests series (e.g. due to label differences), the
division returns NaN. `sum()` collapses all series into a single value first,
ensuring a correct and stable percentage.

See [runbook.md](./runbook.md) for full incident response procedures.
