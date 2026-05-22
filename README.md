# Air-Gapped EKS Observability Stack

> Production-grade Kubernetes observability platform for a regulated government cloud — full telemetry pipeline (metrics + logs + traces + frontend RUM) running entirely air-gapped on AWS GovCloud EKS, with **dual-ALB isolation** so an observability rollout can never take down the production app.

![Stack](https://img.shields.io/badge/AWS-GovCloud-FF9900?logo=amazonaws&logoColor=white)
![EKS](https://img.shields.io/badge/Kubernetes-EKS-326CE5?logo=kubernetes&logoColor=white)
![Grafana](https://img.shields.io/badge/Grafana-Alloy%20%2B%20Faro-F46800?logo=grafana&logoColor=white)
![Helm](https://img.shields.io/badge/Helm-Charts-0F1689?logo=helm&logoColor=white)
![Vault](https://img.shields.io/badge/HashiCorp-Vault-FFEC6E?logo=vault&logoColor=black)

---

## Why this exists

Standard Grafana stacks assume the internet is available — pull images from Docker Hub, fetch dashboards from grafana.com, send telemetry to a SaaS backend. None of that works in a regulated air-gapped environment.

This repo captures the patterns I used to build a **fully self-contained** observability stack inside an air-gapped GovCloud cluster: every container image mirrored to a private registry, every Grafana dashboard pre-loaded, every secret read from Vault, every byte of network traffic constrained by NetworkPolicies. And critically — the observability stack lives on a **separate ALB** from the application, so a bad rollout in `observability` namespace cannot break the app.

---

## Architecture

```mermaid
flowchart TB
    subgraph App["Application Plane"]
        Browser[End User Browser<br/>Angular SPA] -->|Faro SDK<br/>Web Vitals + traces| ObsALB
        Browser -->|App traffic| AppALB
        AppALB[App ALB<br/>app namespace] --> AppPods[Angular pods<br/>+ API services]
    end

    subgraph Obs["Observability Plane — separate ALB on purpose"]
        ObsALB[Observability ALB<br/>observability namespace]
        ObsALB --> Alloy[Grafana Alloy<br/>DaemonSet — 1 per node]
        Alloy -->|metrics| Prom[(Prometheus)]
        Alloy -->|logs| Loki[(Loki)]
        Alloy -->|traces| Tempo[(Tempo)]
        Prom --> Grafana[Grafana Dashboards]
        Loki --> Grafana
        Tempo --> Grafana
    end

    subgraph Sec["Secrets & Storage"]
        Vault[HashiCorp Vault<br/>K8s auth, namespace-bound SAs] -.-> Grafana
        Vault -.-> Loki
        Vault -.-> Tempo
        EFS[(EFS ReadWriteMany<br/>DaemonSet WAL across nodes)] -.-> Alloy
    end

    subgraph Net["Network Policies"]
        NetPol[Default-deny egress<br/>+ explicit RDS / Vault exceptions]
    end

    AppPods -.->|Cluster-internal scrape| Alloy
    Node[cAdvisor + node-exporter<br/>on every node] -.-> Alloy
```

**Why two ALBs?** I learned the hard way: with a single ALB, a `group.name` annotation merge once nuked DNS routing for ~20 minutes. Separating app traffic from observability traffic means observability rollouts have zero blast radius on the application.

---

## Stack

| Layer | Component | Notes |
|---|---|---|
| Collection | **Grafana Alloy** (DaemonSet) | Replaced StatefulSet — per-node coverage, no blind spots when nodes scale |
| Metrics | **Prometheus** | Remote-write from Alloy |
| Logs | **Loki** | Pairs natively with Grafana; cheaper than ELK for this volume |
| Traces | **Tempo** | Native trace ↔ logs correlation in Grafana |
| Frontend RUM | **Grafana Faro Web SDK** | Captures Web Vitals (LCP, FID, CLS), JS errors, console logs, distributed traces from the Angular app |
| Secrets | **HashiCorp Vault** | K8s auth method with namespace-bound ServiceAccounts |
| Storage | **AWS EFS** | ReadWriteMany — DaemonSet WAL must be readable across pod rescheduling |
| Ingress | **AWS ALB Ingress Controller** | Per-namespace ALBs (app ALB ≠ observability ALB) |
| CI/CD | **GitLab CI** | Air-gap-compatible runner; mirrors images to internal registry |

---

## Repository layout

```
.
├── helm/
│   ├── alloy/             # DaemonSet + .alloy pipeline config templates
│   ├── grafana/           # Vault init container + dashboard provisioning
│   ├── prometheus/        # Remote-write config
│   ├── loki/              # Persistence + retention
│   └── tempo/             # Trace storage
├── kubernetes/
│   ├── ingress/           # Separate ALB configs (app vs telemetry)
│   ├── network-policies/  # Default-deny + RDS / Vault exceptions
│   ├── rbac/              # ClusterRoles for metric scraping
│   ├── storage/           # EFS PersistentVolumeClaims
│   └── vault/             # K8s auth role binding examples
├── faro-sdk/              # TypeScript init snippet for the Angular app
└── docs/
    ├── migration-guide.md  # Lift-and-shift from StatefulSet → DaemonSet
    └── troubleshooting.md  # Air-gap-specific gotchas
```

---

## Key engineering decisions

### 1. DaemonSet over StatefulSet for Alloy
- **Before:** StatefulSet → fixed replicas, blind spots when cluster autoscaled
- **After:** DaemonSet → one collector per node, no node escapes telemetry
- **Cost:** slightly higher CPU footprint, but covered by removing the need for separate cAdvisor

### 2. Separate ALBs for app vs observability
- One Application Load Balancer per namespace, controlled by `alb.ingress.kubernetes.io/group.name`
- A misconfigured observability rollout cannot affect the application ALB's listener rules
- *(This wasn't theoretical — I learned this after a single ALB took down DNS routing for ~20 min)*

### 3. Vault K8s auth with namespace-bound SAs
- Each Grafana / Loki / Tempo pod authenticates to Vault via its ServiceAccount JWT
- Roles in Vault are bound to specific `namespace+sa` pairs — a pod in `default` cannot impersonate one in `observability`
- All secrets injected at startup via init container; no secret material in container env or ConfigMap

### 4. Default-deny NetworkPolicies + targeted exceptions
- Cluster default = deny all egress
- Explicit allow rules for: RDS endpoints, Vault, in-cluster service mesh, container registry
- Pods cannot exfiltrate to the open internet even if compromised — air-gap enforced at the network layer

### 5. EFS for DaemonSet WAL
- DaemonSet pods get rescheduled across nodes — local PVC doesn't survive
- EFS RWX volume means WAL is durable across pod moves and node failures

---

## Skills demonstrated

- Production K8s observability platform engineering (Grafana stack end-to-end)
- Frontend Real User Monitoring instrumentation (Faro SDK, Web Vitals)
- Air-gap cloud security patterns (default-deny egress, image mirroring, Vault-backed secrets)
- AWS GovCloud (FedRAMP-adjacent) cluster operations
- Helm chart design for multi-environment values (dev / test / prod)
- Multi-ALB ingress design for blast-radius isolation
- HashiCorp Vault K8s integration with bounded RBAC

---

## License

MIT — see [LICENSE](LICENSE).

The configurations and patterns in this repo are abstracted from a real production engagement. No client identifiers, internal hostnames, image registries, or credentials are present.
