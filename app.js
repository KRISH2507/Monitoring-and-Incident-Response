'use strict';

const express = require('express');
const client = require('prom-client');
const logger = require('./logger');

const app = express();
const PORT = process.env.PORT || 3000;

// ── Prometheus metrics ────────────────────────────────────────────────────────

const register = new client.Registry();
client.collectDefaultMetrics({ register });

const httpRequestsTotal = new client.Counter({
  name: 'http_requests_total',
  help: 'Total number of HTTP requests',
  labelNames: ['method', 'route', 'status_code'],
  registers: [register],
});

const httpRequestDurationSeconds = new client.Histogram({
  name: 'http_request_duration_seconds',
  help: 'Duration of HTTP requests in seconds',
  labelNames: ['method', 'route', 'status_code'],
  buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5],
  registers: [register],
});

const httpErrorsTotal = new client.Counter({
  name: 'http_errors_total',
  help: 'Total number of HTTP errors (4xx and 5xx)',
  labelNames: ['method', 'route', 'status_code'],
  registers: [register],
});

const activeRequests = new client.Gauge({
  name: 'http_active_requests',
  help: 'Number of active in-flight HTTP requests',
  registers: [register],
});

// ── Middleware ─────────────────────────────────────────────────────────────────

app.use((req, res, next) => {
  const start = Date.now();
  activeRequests.inc();

  res.on('finish', () => {
    const durationSeconds = (Date.now() - start) / 1000;
    const route = req.route ? req.route.path : req.path;
    const labels = {
      method: req.method,
      route,
      status_code: res.statusCode,
    };

    httpRequestsTotal.inc(labels);
    httpRequestDurationSeconds.observe(labels, durationSeconds);
    activeRequests.dec();

    if (res.statusCode >= 400) {
      httpErrorsTotal.inc(labels);
    }

    logger.info('http_request', {
      method: req.method,
      route,
      status_code: res.statusCode,
      duration_ms: Math.round(durationSeconds * 1000),
      user_agent: req.get('User-Agent') || 'unknown',
    });
  });

  next();
});

// ── Routes ────────────────────────────────────────────────────────────────────

app.get('/health', (req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

app.get('/api/orders', (req, res) => {
  const orders = [
    { id: 1, product: 'Widget A', qty: 3, status: 'shipped' },
    { id: 2, product: 'Widget B', qty: 1, status: 'processing' },
    { id: 3, product: 'Gadget X', qty: 7, status: 'delivered' },
  ];
  logger.info('orders_listed', { count: orders.length });
  res.json({ orders });
});

app.get('/api/orders/:id', (req, res) => {
  const id = parseInt(req.params.id, 10);
  if (id > 100) {
    logger.warn('order_not_found', { order_id: id });
    return res.status(404).json({ error: 'Order not found', order_id: id });
  }
  logger.info('order_fetched', { order_id: id });
  res.json({ id, product: 'Widget A', qty: 3, status: 'shipped' });
});

// /fail endpoint — deliberately returns 500 to trigger the error-rate alert
app.get('/fail', (req, res) => {
  logger.error('simulated_failure', {
    message: 'Intentional 500 for alert testing',
    endpoint: '/fail',
  });
  res.status(500).json({ error: 'Simulated server failure' });
});

// /metrics — Prometheus scrape endpoint
app.get('/metrics', async (req, res) => {
  try {
    res.set('Content-Type', register.contentType);
    res.end(await register.metrics());
  } catch (err) {
    logger.error('metrics_scrape_failed', { error: err.message });
    res.status(500).end(err.message);
  }
});

// 404 catch-all
app.use((req, res) => {
  logger.warn('route_not_found', { path: req.path });
  res.status(404).json({ error: 'Not found' });
});

// ── Start ─────────────────────────────────────────────────────────────────────

app.listen(PORT, () => {
  logger.info('server_started', { port: PORT, env: process.env.NODE_ENV || 'development' });
});

module.exports = app;
