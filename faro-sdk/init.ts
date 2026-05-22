/**
 * Grafana Faro Web SDK initialisation snippet for the Angular SPA.
 *
 * What this captures:
 *  - Core Web Vitals: LCP, FID, CLS, INP, TTFB
 *  - Unhandled JS errors (with sourcemap support if uploaded)
 *  - Console logs (warn / error tier by default)
 *  - Distributed traces — propagated to backend via W3C traceparent header
 *
 * Where the data goes:
 *  - POSTed to the Observability ALB at the Alloy /collect endpoint
 *  - Alloy forwards: logs -> Loki, traces -> Tempo, metrics -> Prometheus
 *
 * Drop into src/main.ts BEFORE Angular bootstrap.
 */

import { initializeFaro, getWebInstrumentations } from '@grafana/faro-web-sdk';
import { TracingInstrumentation } from '@grafana/faro-web-tracing';

const FARO_COLLECTOR_URL = window.location.origin.includes('app.internal.example')
  ? 'https://faro.internal.example/collect'
  : 'http://localhost:12347/collect';

initializeFaro({
  url: FARO_COLLECTOR_URL,
  app: {
    name: 'angular-frontend',
    version: process.env['NG_APP_VERSION'] ?? '0.0.0',
    environment: process.env['NG_APP_ENV'] ?? 'dev',
  },
  instrumentations: [
    // Web Vitals + page load + errors + console
    ...getWebInstrumentations({
      captureConsole: true,
      captureConsoleDisabledLevels: ['log', 'info'],
    }),

    // Distributed tracing — generates client-side spans and propagates
    // traceparent headers on every fetch / XHR, so backend traces in
    // Tempo can be linked back to the originating user session.
    new TracingInstrumentation({
      instrumentationOptions: {
        propagateTraceHeaderCorsUrls: [
          new RegExp('https://app.internal.example/api/.*'),
        ],
      },
    }),
  ],

  // Sample 100% in non-prod; tune in prod to control cost
  sessionTracking: {
    enabled: true,
    samplingRate: process.env['NG_APP_ENV'] === 'prod' ? 0.25 : 1.0,
  },

  // Disable Faro's own metrics shipping — Alloy receives all telemetry
  // including Faro's, so this avoids double-counting.
  isolate: true,
});

// Mark Faro as ready before Angular bootstrap so early errors
// (e.g. from constructor injection) are still captured.
console.info('[Faro] initialised — events flowing to', FARO_COLLECTOR_URL);
