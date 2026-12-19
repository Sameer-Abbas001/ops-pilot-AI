# ⚡ Ops-Pilot — AI-Powered SRE Incident Response Platform

![Python](https://img.shields.io/badge/Python-3.12-3776AB?style=for-the-badge&logo=python&logoColor=white)
![Next.js](https://img.shields.io/badge/Next.js-15-000000?style=for-the-badge&logo=next.js&logoColor=white)
![FastAPI](https://img.shields.io/badge/FastAPI-0.115-009688?style=for-the-badge&logo=fastapi&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-5-3178C6?style=for-the-badge&logo=typescript&logoColor=white)
![Neo4j](https://img.shields.io/badge/Neo4j-5-008CC1?style=for-the-badge&logo=neo4j&logoColor=white)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-16-4169E1?style=for-the-badge&logo=postgresql&logoColor=white)
![Redis](https://img.shields.io/badge/Redis-7-DC382D?style=for-the-badge&logo=redis&logoColor=white)
![Docker](https://img.shields.io/badge/Docker-Compose-2496ED?style=for-the-badge&logo=docker&logoColor=white)
![LangGraph](https://img.shields.io/badge/LangGraph-Multi--Agent-FF6B35?style=for-the-badge&logo=langchain&logoColor=white)
![CrewAI](https://img.shields.io/badge/CrewAI-Intelligence-8B5CF6?style=for-the-badge&logo=robot&logoColor=white)
![License](https://img.shields.io/badge/License-Apache_2.0-22D3EE?style=for-the-badge)
![Author](https://img.shields.io/badge/Author-Sameer_Abbas-FF6B35?style=for-the-badge)
![SSE](https://img.shields.io/badge/Streaming-SSE-00FF88?style=for-the-badge&logo=lightning&logoColor=black)
![CI](https://img.shields.io/badge/CI-GitHub_Actions-2088FF?style=for-the-badge&logo=github-actions&logoColor=white)

Ops-Pilot is a multi-agent AI assistant for SRE incident response. A central orchestrator coordinates twelve specialist AI agents that classify incidents, traverse a service dependency knowledge graph, scan repositories and Terraform state, analyse telemetry, identify root causes, and generate actionable remediation plans — all streamed in real time to the operator via Server-Sent Events.

**Shared Oracle VM** — [Run Ops-Pilot with Qwen3 1.7B alongside AgentMatrix](deploy/oracle/qwen.md).

<img width="1918" height="921" alt="Opspilot 1" src="https://github.com/user-attachments/assets/a13e19cd-2e8f-4b64-8b00-ea41c9cd17a7" />

<img width="1914" height="912" alt="Opspilot 0" src="https://github.com/user-attachments/assets/a07f18cb-3499-4499-942b-5d70b290f8b5" />

---

## Table of Contents

- [Share AgentMatrix’s existing Oracle VM and Gemma 3 model](deploy/oracle/shared-instance.md)
- [Standalone Oracle Cloud deployment](deploy/oracle/README.md)
- [Next.js chat without FastAPI](#nextjs-chat-without-fastapi)
- [Try the hosted demo](#try-the-hosted-demo)
- [Layout](#layout)
- [Architecture Overview](#architecture-overview)
- [Tech Stack](#tech-stack)
- [Agent Pipeline](#agent-pipeline)
- [Manual AWS Deployment](#manual-aws-deployment)
- [Quick Start](#quick-start)
- [API Routes](#api-routes)
- [Authentication](#authentication)
- [Security Guardrails](#security-guardrails)
- [Streaming (SSE)](#streaming-sse)
- [Neo4j Knowledge Graph](#neo4j-knowledge-graph)
- [Model Configuration](#model-configuration)
- [Alembic Migrations](#alembic-migrations)
- [Celery Periodic Tasks](#celery-periodic-tasks)
- [MCP Integrations](#mcp-integrations)
- [Docker Targets](#docker-targets)
- [Environment Variables](#environment-variables)
- [Testing](#testing)
- [CI/CD](#cicd)

---

## Next.js chat without FastAPI

For the account-backed deployment with SQLite and Bonsai on one ARM VM, see the [Oracle Cloud setup](deploy/oracle/README.md).

This interview deployment runs typed Quick Reply and Analysis in Next.js with LFM3 1.7B. It needs no accounts, database, or FastAPI service. Each question is independent, and the current tab forgets the chat when reloaded.

Quick Reply gives a direct answer. Analysis enables the model's thinking mode and gives it a larger reply budget to explain likely causes, supporting evidence, and what each check would confirm. The specialist-agent timeline is available in the account-backed application.

In Vercel, import the repository as a Next.js project with frontend as the Root Directory. Set these project environment variables and deploy.

| Variable | Value |
| --- | --- |
| NEXT_PUBLIC_CHAT_ONLY | true |
| LLM_BASE_URL | The HTTPS origin of your llama.cpp server, optionally ending in /v1 |
| LLM_MODEL | The model ID reported by that server, such as lfm3:1.7b-q4_K_M |
| LLM_API_KEY | The matching server-side API key from your model endpoint |

Vercel must be able to reach the model server. Expose it through HTTPS with API-key authentication on the model server or proxy. Keep LLM_API_KEY private in Vercel and avoid the NEXT_PUBLIC_ prefix for it. The app does not write a transcript to disk or browser storage.

For local testing, set NEXT_PUBLIC_CHAT_ONLY=true, LLM_BASE_URL=http://127.0.0.1:18083, and LLM_MODEL=lfm3:1.7b-q4_K_M in frontend/.env.local, start LFM3, and run npm run dev from frontend. Open /chat and choose a response mode. Use /chat?example=tls for Quick Reply or /chat?example=memory for Analysis. Keep your existing FastAPI configuration for the account-backed application.

## Database-free chat

Use this deployment mode for an interview or a short public demo with typed questions. The backend opens no database connection, and accounts, saved chats, and document uploads are disabled. Replies are available in the current browser tab until it reloads or the chat is cleared.

Set these values in backend/.env, keeping your existing Bonsai configuration and setting ALLOWED_ORIGINS to the frontend origin.

    APP_ENV=production
    STATELESS_CHAT=true
    ALLOW_GUEST_ANALYSIS=false

Start Bonsai and run the FastAPI process directly from the backend directory.

    uv run uvicorn app.main:app --host 127.0.0.1 --port 8000

An HTTPS reverse proxy or tunnel can expose FastAPI for the deployed frontend. Use its public HTTPS URL as NEXT_PUBLIC_API_URL and redeploy the frontend. Open /chat?example=tls to run the sample or type a new question. Use the existing account-backed deployment to enable persistent history and Full Analysis.

## Try the hosted demo

1. Open `https://YOUR_APP_DOMAIN/chat?example=tls`. Create an account or sign in. The TLS sample stays in the composer after sign-in.
2. Select **Send**. A useful answer should identify the likely affected load balancer, suggest checking both certificates for the same hostname, and make the fix conditional.
3. Open `https://YOUR_APP_DOMAIN/chat?example=memory` and select **Analyze**. Watch the investigation and open **View structured analysis** when it finishes.
4. To check uploads, download the sample questions from the home page. Attach the file in Chat and select **Send** in Quick reply. Check for one answer per numbered question.

The examples use fictional incidents. For cloud setup and a clean-browser verification before sharing, follow the [AWS deployment guide](deploy/aws/README.md#4-verify-the-deployment).

## Layout

<details>
<summary>Home Page</summary>

**Dark Mode (Default):**

<img width="1918" height="921" alt="Opspilot 1" src="https://github.com/user-attachments/assets/1765f1e8-2a50-4168-921b-4a3e2843c669" />

**Light Mode:**

<img width="1915" height="917" alt="Opspilot 2" src="https://github.com/user-attachments/assets/9d837dae-72cc-4309-9bf6-69f8dadd69f1" />

</details>

<details>
<summary>Settings</summary>

<img width="1916" height="906" alt="Settings" src="https://github.com/user-attachments/assets/694e8b6b-fa2c-4675-aa9b-edef9116918d" />

</details>

<details>
<summary>Chat Interface</summary>

**Chat window:**

<img width="1917" height="915" alt="Opspilot 4" src="https://github.com/user-attachments/assets/cb8d7e47-cac8-40ca-a6f6-9a4b68c24392" />

**Query:**

<img width="1911" height="918" alt="Flow New" src="https://github.com/user-attachments/assets/fd3d4e0e-2828-41d7-80b6-89197ad70704" />

**Explainability Panel:**

<img width="1916" height="910" alt="Explainability" src="https://github.com/user-attachments/assets/97ea5c10-dd48-44cd-bcf5-204dad9126b2" />

<img width="1921" height="910" alt="Opspilot 9" src="https://github.com/user-attachments/assets/5758e418-46db-4d2e-b937-eef469642091" />

<img width="1915" height="919" alt="Opspilot 10" src="https://github.com/user-attachments/assets/dc6b3fa0-9bda-4ba0-a098-1f697d523cc8" />

**Cancel Operation:**

<img width="1918" height="903" alt="Cancel" src="https://github.com/user-attachments/assets/7c0863be-931d-43d6-bf69-98d7a82824ac" />

</details>

<details>
<summary>Authentication & Profile</summary>

**Login:**

<img width="1922" height="908" alt="Login" src="https://github.com/user-attachments/assets/4ec5e1c1-f906-4726-b6c6-a596b672670f" />

**Register:**

<img width="1918" height="909" alt="Register" src="https://github.com/user-attachments/assets/8c57ed85-c02a-4355-893e-10cad904468f" />

<img width="1920" height="910" alt="Register 2" src="https://github.com/user-attachments/assets/c184cf54-8e69-4cf7-9268-730693d41db5" />

**Profile:**

<img width="1920" height="914" alt="Profile Vierw" src="https://github.com/user-attachments/assets/b26f2210-947c-4886-8299-c31f610bc6aa" />

</details>

</details>

<details>
<summary>Help & Contact</summary>

**Help:**

<img width="1916" height="909" alt="Help Page" src="https://github.com/user-attachments/assets/afca9958-42d6-4e7d-9188-6611e238f780" />

**Contact:**

<img width="1919" height="925" alt="Contact Page" src="https://github.com/user-attachments/assets/7ae78aaa-bb15-4cfd-aea0-d262214dc315" />

</details>

---

## Architecture Overview

```
┌──────────────────────────────────────────────────────────────────────┐
│  Next.js 15  │  TypeScript  │  Tailwind CSS  │  Framer Motion        │
│  /  /chat  /login  /register  /help  /settings  /contact             │
└──────────────────────────┬───────────────────────────────────────────┘
                           │  SSE + REST  (JWT Bearer)
┌──────────────────────────▼───────────────────────────────────────────┐
│  FastAPI  /api/v1/{auth, incident, chat, stream, health}             │
│  JWT access + refresh tokens  │  bcrypt  │  Guardrails (Presidio)   │
└────────────────┬─────────────────────────────────────────────────────┘
                 │
┌────────────────▼─────────────────────────────────────────────────────┐
│  IncidentOrchestrator  (LangGraph async generator)                   │
│                                                                      │
│   1. Classifier            — severity, service, urgency, type        │
│   2. Entity Extractor      — services, deployments, owners, metrics  │
│   3. Document Processor    — PDF, DOCX, PPTX, CSV, Markdown          │
│   4. Repo Scanner          — GitHub commits, PRs, CI checks          │
│   5. Terraform Scanner     — IaC drift, plans, workspace state       │
│   6. Graph Analyzer        — Neo4j blast-radius + dependency map     │
│   7. Web Intelligence      — DuckDuckGo: CVEs, advisories, outages   │
│   8. Ops Analyst           — latency, error rate, saturation         │
│   9. Crew Intelligence     — CrewAI Researcher→Analyst→Writer        │
│  10. Root Cause Finder     — causal chain + deployment correlation   │
│  11. Remediator            — rollback, runbooks, escalation paths    │
│  12. Conversationalist     — operator-ready Markdown narrative       │
└────────┬──────────────────────┬───────────────────────┬─────────────┘
         │                      │                       │
┌────────▼──────┐  ┌────────────▼──────┐  ┌────────────▼────────────┐
│  Neo4j 5      │  │  PostgreSQL 16    │  │  Redis 7                │
│  Service graph│  │  Users / Chats /  │  │  Celery broker          │
│  knowledge    │  │  Messages /       │  │  + result backend       │
│  base         │  │  Executions       │  │  + periodic tasks       │
└───────────────┘  └───────────────────┘  └─────────────────────────┘
```

---

## Tech Stack

| Layer      | Technology                                                              |
| ---------- | ----------------------------------------------------------------------- |
| Frontend   | Next.js 15, TypeScript, Tailwind CSS, Framer Motion, anime.js, Jest     |
| Backend    | Python 3.11, FastAPI, LangGraph, CrewAI, LangChain                      |
| LLM        | Self-hosted Bonsai via llama.cpp or an Ollama model, shared by LangChain and CrewAI                      |
| Graph DB   | Neo4j 5 — service dependency knowledge graph + blast-radius traversal   |
| Relational | PostgreSQL 16 + SQLAlchemy 2 async + Alembic migrations                 |
| Queue      | Redis 7 + Celery (periodic graph maintenance tasks)                     |
| Auth       | JWT (access + refresh tokens), bcrypt password hashing, python-jose     |
| Guardrails | Prompt injection detection, PII scrubbing (Presidio + regex fallback)   |
| MCP        | GitHub MCP server, Terraform MCP server, custom Ops Inspector server    |
| IaC        | Docker Compose — dev and prod overlays                                  |
| CI/CD      | GitHub Actions — pytest, type-check, lint, migration check, MLflow eval |
| Streaming  | Server-Sent Events (SSE) via sse-starlette                              |

---

## Agent Pipeline

Every incident query travels through the orchestrator's async generator, which yields `StreamEvent` objects that are forwarded directly to the frontend via SSE. Each agent is independently enabled/disabled at runtime by the operator.

### 1. Classifier

Extracts service name, severity (P0–P3), incident type, affected components, trigger event, and confidence score from the raw query using structured LLM output (Pydantic model).

### 2. Entity Extractor

Parses the query for structured entities: service names, deployments, metrics, error codes, time ranges, and Cypher-ready search keywords for downstream graph and web queries.

### 3. Document Processor (optional)

Converts uploaded attachments (PDF, DOCX, PPTX, XLS/XLSX, HTML, Markdown, CSV, TXT) to Markdown and injects them into the pipeline context. All downstream agents receive the full document context.

### 4. Repo Scanner (optional)

Uses the GitHub MCP server to fetch recent commits, open pull requests, failing CI checks, and branch activity for the service repository. Requires `GITHUB_TOKEN`.

### 5. Terraform Scanner (optional)

Uses the Terraform MCP server to inspect workspace state, detect infrastructure drift, and summarise recent plan/apply runs that may correlate with the incident. Requires Terraform MCP configuration.

### 6. Graph Analyzer

Executes nine Cypher queries against the Neo4j knowledge graph: direct dependencies, upstream callers, full blast-radius (3-hop transitive closure), recent deployments, historical incidents, associated runbooks, team ownership, configuration change events, and cross-entity incidents.

### 7. Web Intelligence (optional)

Runs DuckDuckGo searches (Instant Answer API → HTML scrape fallback) for known provider issues, CVEs, post-mortems, and dependency advisories. Results are deduped by URL.

### 8. Ops Analyst (optional)

Uses the custom Ops Inspector MCP server to parse stack traces, calculate error rates, format incident briefs, and check service health from observability tool outputs.

### 9. Crew Intelligence (optional)

Runs a three-role CrewAI crew — Researcher → Analyst → Writer — that gathers, correlates, and synthesises external intelligence into a structured intelligence report injected into the analysis context.

### 10. Root Cause Finder

Synthesises all pipeline context (graph, web, telemetry, repo, IaC) using an LLM to identify the primary root cause, build a causal chain with confidence scores, detect deployment correlation, and reconstruct the incident timeline.

### 11. Remediator

Generates a full remediation plan: immediate kubectl/CLI actions, rollback steps, mitigation steps, escalation paths with Slack contacts, runbook references, and post-incident action items.

### 12. Conversationalist

Synthesises all structured pipeline outputs into a human-readable Markdown narrative including a conversation summary for chat history compaction.

---

## Manual AWS Deployment

Follow the [EC2 deployment guide](deploy/aws/README.md) for a single-host Docker Compose setup with HTTPS and a private Ollama service. The guide covers CPU and NVIDIA GPU deployments, verification, and backups.

## Quick Start

### Prerequisites

- Docker and Docker Compose
- Node.js 24.11+
- Python 3.11+ with `uv` (install: `pip install uv`)

### 1. Clone and configure

```
git clone https://github.com/Sameer-Abbas001/ops-pilot-AI.git
cd ops-pilot-AI
cp backend/.env.example backend/.env
```

Edit `backend/.env` and set at minimum:

- Set `SECRET_KEY` to the output of `openssl rand -hex 32`.
- For the host-run API, use `localhost` in `NEO4J_URI`, `POSTGRES_URL`, and the Redis and Celery URLs. Choose the AI runtime under [Model Configuration](#model-configuration).

### 2. Start infrastructure

```
cd backend
docker compose -f docker-compose.yml -f docker-compose.dev.yml up -d --wait postgres neo4j redis
```

If you selected Ollama, also start it and load its model.

```sh
docker compose -f docker-compose.yml -f docker-compose.dev.yml up -d --wait ollama
docker compose exec ollama ollama pull qwen2.5:7b
```

### 3. Run migrations and seed the knowledge graph

```
uv sync
uv run alembic upgrade head
uv run python -m app.db.neo4j_seed  # Demo only, requires an empty graph
```

### 4. Start the API server

```
uv run uvicorn app.main:app --reload --port 8000
# Verify: curl http://localhost:8000/health
```

### 5. Start Celery (two separate terminals)

```
uv run celery -A app.tasks.celery_app worker --loglevel=info
uv run celery -A app.tasks.celery_app beat   --loglevel=info
```

### 6. Start the frontend

```
cd ../frontend
npm ci
# The API URL defaults to http://localhost:8000
npm run dev
# Open http://localhost:3000
```

---

## API Routes

```
GET    /health                              Liveness + dependency check

POST   /api/v1/auth/register               Register new user
POST   /api/v1/auth/login                  Login, receive JWT tokens
POST   /api/v1/auth/refresh                Refresh access token
GET    /api/v1/auth/me                     Get current user profile

POST   /api/v1/incident/analyze            Full analysis (Bearer required)
POST   /api/v1/stream/incident             SSE stream (Bearer required by default)

POST   /api/v1/chat/                       Create chat session (Bearer)
GET    /api/v1/chat/                       List chat sessions (Bearer)
GET    /api/v1/chat/{id}                   Get chat by ID
GET    /api/v1/chat/{id}/messages          Get messages for chat
GET    /api/v1/chat/{id}/executions        Get agent execution log
DELETE /api/v1/chat/{id}                   Delete chat session

GET    /api/v1/settings                    Get LLM settings (Bearer)
PUT    /api/v1/settings                    Update LLM settings (Bearer)
```

---

## Authentication

Ops-Pilot uses a dual-token JWT strategy:

- **Access token** — short-lived (default 30 min), signed with `SECRET_KEY` using HS256. Sent as `Authorization: Bearer <token>`.
- **Refresh token** — long-lived (default 7 days). Used to obtain a new access token via `POST /api/v1/auth/refresh`.
- Passwords are hashed with **bcrypt** before storage in PostgreSQL.
- Analysis streams use a JSON POST body for incident text and attachments, with the Bearer token in the Authorization header. Chat history is accessible only to its owner.
- Set `APP_ENV=production` and a unique random `SECRET_KEY` of at least 32 characters for production. Local demos can opt in to anonymous, unsaved analysis with `ALLOW_GUEST_ANALYSIS=true`.
- Configure GitHub and Terraform credentials on the server. The browser settings page reports connection configuration without receiving secrets.

---

## Security Guardrails

Every user query (and document context) passes through `app/core/guardrails.py` before reaching any LLM or agent:

1. **Control character sanitisation** — strips null bytes and non-printable characters.
2. **Length enforcement** — caps input at 4,000 characters (`MAX_QUERY_LENGTH`).
3. **Prompt injection detection** — regex pattern matching against known attack phrases such as "ignore all previous instructions", "forget everything", "you are now", "pretend to be", and "act as".
4. **PII scrubbing** — uses Microsoft Presidio (if installed) to redact emails, phone numbers, credit card numbers, IP addresses, and names. Falls back to regex patterns when Presidio is unavailable.

Guardrail violations yield an SSE `error_event` with code `GUARDRAIL_VIOLATION` and terminate the stream immediately. The violation is never forwarded to any LLM.

---

## Streaming (SSE)

The `/api/v1/stream/incident` endpoint opens a Server-Sent Events connection and emits `StreamEvent` objects in real time as the orchestrator progresses through the pipeline.

Both modes answer numbered questions individually. Quick mode uses a short shared deadline, and Full analysis gives unfamiliar items more time and requests supporting and missing evidence. Any question that needs a retry is marked in place. Upload at most 30 questions and 24,000 characters per turn by default. Oversized inputs are rejected with a message.

Neo4j evidence is opt-in via `NEO4J_LIVE_EVIDENCE=true`. Use a read-only account against an operator-verified graph separate from demo data. Set `LIVE_EVIDENCE_USER_IDS` to the comma-separated account IDs approved to use live connectors. The app reports unavailable graph or health evidence when the corresponding source is unavailable. Service health checks require a separate monitoring source.

### Event types

| Event type  | Description                                                          |
| ----------- | -------------------------------------------------------------------- |
| `session`   | Emitted first — contains the `session_id` for this analysis turn     |
| `step`      | Agent lifecycle update (start, complete, error, skipped)             |
| `graph`     | Graph Analyzer result — blast-radius, dependencies, runbooks         |
| `reasoning` | Root Cause Finder result — causal chain, timeline, confidence        |
| `result`    | Final combined output — natural response, structured data, citations |
| `error`     | Stream-level error (guardrail violation, unexpected exception)       |
| `done`      | Stream closed — session_id echoed for confirmation                   |

### StreamEvent schema

Each event's `data` field is a JSON object that always includes:

- `description` — human-readable explanation of what this step does
- `input` — the data this step received
- `output` — the result produced (on complete events)
- `completed_steps` — list of all pipeline steps finished so far
- `error` — error message (on error events only)

### Frontend consumption

The frontend calls `streamIncident()` in `app/lib/apis.ts`, which reads the POST response as an SSE stream and dispatches each parsed event to `recordExplainabilityEvent()`. The explainability panel in the chat UI renders each event as a clickable card showing the step name, status, and a hover preview of input/output. Clicking opens a modal with full detail.

---

## Neo4j Knowledge Graph

The graph models the live service dependency topology of your infrastructure. The `GraphAnalyzerAgent` runs nine Cypher queries per incident turn:

1. **Direct dependencies** — services directly called by the affected service
2. **Upstream callers** — services that call into the affected service
3. **Blast radius** — 3-hop transitive closure of all affected nodes
4. **Deployments** — recent deployments across the blast-radius services
5. **Historical incidents** — past incidents on related services
6. **Runbooks** — associated runbook documents with URLs
7. **Ownership** — team ownership records with Slack channels
8. **Config changes** — recent configuration change events
9. **Cross-entity incidents** — incidents touching any extracted entity

### Seeding the knowledge graph

```
uv run python -m app.db.neo4j_seed
```

This creates Service, Deployment, Incident, Runbook, Team, and ConfigChange nodes with realistic relationships for a sample e-commerce microservices topology (checkout, payment, inventory, api-gateway, redis, postgres, etc.).

### Celery graph maintenance

The `sync_web_intelligence_to_graph` Celery task (runs hourly) writes `WebKnowledge` nodes back into Neo4j from web search findings, enabling the graph to accumulate external intelligence over time.

---

## Model Configuration

The API and Celery workers use the same model settings for LangChain and CrewAI. The web app shows the active model and runtime under **Settings**.

Chat starts in **Quick reply** mode. It uses evidence-based playbooks for recognized incidents and at most one short model call for other requests or overlapping signals. Set `LLM_QUICK_MODEL` to a smaller model ID available at the same endpoint, such as `bonsai-2-4b`. The defaults are 96 output tokens, a temperature of 0, and an 8-second inference timeout. **Full analysis** uses `LLM_MODEL` and the multi-agent pipeline. Uploads use the selected mode. In Quick reply, send a numbered question list by itself to answer the list, or type `Answer question 2` to select one.

### LFM3 on Windows

Download the verified LFM3 checkpoint from the [Oracle deployment guide](deploy/oracle/README.md) into `models`. From the checkout root, start an LFM3-compatible llama.cpp build.

    llama-server --model models/LFM3-1.7B-Q4_K_M.gguf --alias lfm3:1.7b-q4_K_M --host 127.0.0.1 --port 18083 --ctx-size 4096 --parallel 1 --reasoning-format deepseek --reasoning-budget 96 --cache-ram 0

For the account-backed FastAPI app, set these values in `backend/.env` and restart the API.

    LLM_PROVIDER=llama.cpp
    LLM_BASE_URL=http://127.0.0.1:18083
    LLM_MODEL=lfm3:1.7b-q4_K_M
    LLM_QUICK_MODEL=lfm3:1.7b-q4_K_M
    LLM_QUICK_MAX_TOKENS=256
    LLM_FAST_CHAT=false
    LLM_MODEL_ONLY=true
    LLM_QUICK_TIMEOUT_SECONDS=95
    LLM_ANALYSIS_TIMEOUT_SECONDS=180

With `LLM_MODEL_ONLY=true`, Quick Reply and Analysis use the configured model for each question. Analysis gives the model more time and output space. Reply time depends on the model, hardware, and question length.

### Bonsai on Windows

Run the PrismML build of `llama-server` with the Bonsai GGUF files and the backend on the same host. Using the same Bonsai 4B model for both reply modes keeps a single model resident between turns. Set these values in `backend/.env`.

```env
LLM_PROVIDER=llama.cpp
LLM_BASE_URL=http://127.0.0.1:18081
LLM_MODEL=bonsai-2-4b
LLM_QUICK_MODEL=bonsai-2-4b
LLM_TEMPERATURE=0
LLM_STREAMING=false
LLM_TIMEOUT_SECONDS=22
LLM_MAX_RETRIES=0
LLM_MAX_TOKENS=1024
LLM_ANALYSIS_TIMEOUT_SECONDS=75
```

### Ollama

Set `LLM_PROVIDER=ollama` and `LLM_MODEL` to an installed model with JSON schema and tool-calling support. Set `OLLAMA_BASE_URL=http://127.0.0.1:11434` for a host-run backend or `http://ollama:11434` for a shared Compose network. The AWS deployment pulls its configured Ollama model automatically.

Restart the API and any Celery workers after updating the model settings.

The 27B model remains an option on a host with sufficient memory and throughput. Set `LLM_MODEL=bonsai-2.5-27b` after making that model available at the configured endpoint. A model server that keeps one model loaded at a time has to reload models when the modes use different IDs. Full analysis returns any findings it has collected when its timer expires.

## Contact form delivery

Set `CONTACT_SMTP_HOST`, `CONTACT_SMTP_PORT`, `CONTACT_EMAIL_FROM`, and `CONTACT_EMAIL_TO` in `backend/.env` and restart the API. Set `CONTACT_SMTP_USERNAME` and `CONTACT_SMTP_PASSWORD` if your relay requires authentication. Use `CONTACT_SMTP_SECURITY=starttls` for a relay that upgrades to TLS, or `ssl` for a relay that starts with TLS. Keep the credentials in the backend environment. The form offers a prefilled email draft when the server cannot send directly.

---

## Alembic Migrations

```
uv run alembic upgrade head                                   apply all pending migrations
uv run alembic revision --autogenerate -m "describe change"   generate a new revision
uv run alembic downgrade -1                                   roll back one step
uv run alembic downgrade <revision_hash>                      roll back to a specific hash
uv run alembic current                                        show current applied revision
uv run alembic check                                          assert no unapplied migrations
uv run alembic history                                        show full migration history
```

Migration files live in `backend/alembic/versions/`. The `alembic.ini` points to the async PostgreSQL DSN from `backend/settings.py`.

---

## Celery Periodic Tasks

| Task                             | Schedule     | Purpose                                          |
| -------------------------------- | ------------ | ------------------------------------------------ |
| `refresh_service_health`         | Every 15 min | Update Neo4j service status from external checks |
| `sync_web_intelligence_to_graph` | Every hour   | Write CVE / advisory findings to Neo4j nodes     |
| `prune_stale_incidents`          | Daily 02:00  | Remove resolved incidents older than 90 days     |

Start with:

```
uv run celery -A app.tasks.celery_app worker --loglevel=info
uv run celery -A app.tasks.celery_app beat   --loglevel=info
```

---

## MCP Integrations

Ops-Pilot connects to external tools via the Model Context Protocol (MCP). Server configuration lives in `backend/mcp_servers/servers.json`.

| Agent             | MCP Server             | Tools exposed                                                                        |
| ----------------- | ---------------------- | ------------------------------------------------------------------------------------ |
| Repo Scanner      | GitHub MCP (official)  | get_repository, list_commits, list_pull_requests, list_check_runs                    |
| Terraform Scanner | Terraform MCP          | workspace_list, plan_show, state_show, apply_status                                  |
| Ops Analyst       | Ops Inspector (custom) | parse_stack_trace, calculate_error_rate, format_incident_brief, check_service_health |

To enable MCP agents, set the required secrets in `servers.json` or via environment variables substituted by `MCPClientManager`:

```
GITHUB_TOKEN=ghp_...        enables Repo Scanner
```

---

## Docker Targets

The [EC2 guide](deploy/aws/README.md) covers production. The following targets are for local development.

```
Development (hot reload):
  cd backend && make dev

Run migrations via Docker:
  cd backend && make migrate
  cd backend && make migrate-version-up   m=<revision_hash>
  cd backend && make migrate-version-down m=<revision_hash>

Generate a new Alembic revision:
  cd backend && make revision m="add_users_table"

Seed Neo4j:
  cd backend && make seed-neo4j

Clean up Docker:
  cd backend && make prune
```

---

## Environment Variables

| Variable                      | Required | Description                                          |
| ----------------------------- | -------- | ---------------------------------------------------- |
| `SECRET_KEY`                  | Yes      | JWT signing secret — `openssl rand -hex 32`          |
| `LLM_PROVIDER`                | No       | Model runtime, `llama.cpp` or `ollama` (default)       |
| `LLM_BASE_URL`                | No       | Model server URL, with or without `/v1`               |
| `OLLAMA_BASE_URL`             | No       | Fallback URL for the Ollama runtime                  |
| `LLM_MODEL`                   | No       | Model ID served by the configured runtime            |
| `POSTGRES_URL`                | No       | PostgreSQL async DSN                                |
| `NEO4J_URI`                   | No       | Neo4j bolt URI (defaults to `bolt://neo4j:7687`) |
| `NEO4J_USERNAME`              | No       | Neo4j username (default: `neo4j`)                    |
| `NEO4J_PASSWORD`              | No       | Neo4j password (default: `password`)                 |
| `REDIS_URL`                   | No       | Redis DSN (defaults to `redis://redis:6379/0`)   |
| `GITHUB_TOKEN`                | No       | GitHub PAT — enables Repo Scanner agent              |
| `ACCESS_TOKEN_EXPIRE_MINUTES` | No       | JWT access token lifetime (default: 60)              |
| `REFRESH_TOKEN_EXPIRE_DAYS`   | No       | JWT refresh token lifetime (default: 7)              |

---

## Testing

```
Backend:
  cd backend
  uv run pytest tests/ -v
  uv run pytest tests/ -v --cov=app --cov-report=term-missing

Frontend:
  cd frontend
  npm test
  npm run test:coverage
```

Test coverage includes: API endpoints, auth flows, all twelve agents (mocked LLM chain), guardrails, orchestrator stream events, and utility functions.

---

## CI/CD

GitHub Actions workflows in `.github/workflows/`:

| Workflow      | Trigger      | Steps                                            |
| ------------- | ------------ | ------------------------------------------------ |
| `backend-ci`  | Push / PR    | Install deps, run pytest, check Alembic pending  |
| `frontend-ci` | Push / PR    | npm install, Jest, TypeScript type-check, ESLint |
| `lint`        | Push / PR    | Ruff lint, black format check                    |
| `infra`       | Push to main | Docker build validation                          |
| `mlflow`      | Push to main | MLflow evaluation run for LLM output quality     |

---

## Author & Maintainer

**Sameer Abbas**  
 
- **Email:** [sanagsa2028@gmail.com](mailto:sanagsa2028@gmail.com)  
  

---

## License

This project is licensed under the **Apache License 2.0** — see the [LICENSE](LICENSE) file for details.  
Copyright © 2026 Sameer Abbas (sanagsa2028@gmail.com). All rights reserved.
