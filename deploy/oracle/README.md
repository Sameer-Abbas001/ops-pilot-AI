# Ops-Pilot on Oracle Cloud Always Free

This is the account-backed Next.js deployment. Quick Reply and Analysis use LFM3 for each question by default. Generation time depends on the VM and the length of the prompt and answer. On the 1-OCPU profile, open-ended replies can exceed five seconds for Quick Reply and ten seconds for Analysis. SQLite stores email accounts, password hashes, and sessions in a Docker volume. Chat messages stay in the current browser tab. The deployment uses no FastAPI, external database, or Vercel account.

For the existing AgentMatrix VM, use [Qwen3 for Ops-Pilot](qwen.md) or [the original shared Gemma setup](shared-instance.md).

## Prepare the instance

Choose an Always Free-eligible Ubuntu Ampere A1 Flex VM with 1 OCPU and 6 GB RAM in your OCI home region. This configuration loads only Liquid AI's 1.1 GB Q4_K_M text checkpoint, uses one inference thread and one slot, and limits context to 4,096 tokens. Capacity and CPU inference speed vary by host. [Oracle Always Free resources](https://docs.oracle.com/en-us/iaas/Content/FreeTier/freetier_topic-Always_Free_Resources.htm)

Install Docker Engine with the Compose plugin and Git. Give the instance a public IP, point a hostname at it, and allow TCP 80 and 443 in the OCI network rules and host firewall. Limit SSH on TCP 22 to your network. Caddy terminates HTTPS. The Next.js and model ports remain private. [Docker Ubuntu installation](https://docs.docker.com/engine/install/ubuntu/) · [Caddy HTTPS requirements](https://caddyserver.com/docs/quick-starts/https)

## Upload and start

Push the source to GitHub and clone that revision on the VM. From the checkout root, run the following. Copy the generated key into LLM_API_KEY in the private environment file, and set APP_DOMAIN to your hostname. Existing .oracle.env files can keep their BONSAI_API_KEY value during migration.

    install -m 600 deploy/oracle/.env.example .oracle.env
    openssl rand -hex 32
    nano .oracle.env

Download and verify Liquid AI's LFM3 1.7B Q4_K_M checkpoint on the VM.

    mkdir -p models
    curl -fL --retry 3 -o models/LFM3-1.7B-Q4_K_M.gguf https://huggingface.co/LiquidAI/LFM3-1.7B-GGUF/resolve/main/LFM3-1.7B-Q4_K_M.gguf
    echo '3793e1e6e2266919d6e015287221b41100175a98eddaba92e111aed3b05c93c4  models/LFM3-1.7B-Q4_K_M.gguf' | sha256sum -c -

The default Compose image pins the Linux ARM64-compatible llama.cpp b13024 manifest. [LFM3 model file and checksum](https://huggingface.co/LiquidAI/LFM3-1.7B-GGUF/blob/main/LFM3-1.7B-Q4_K_M.gguf) · [ARM64 server image](https://github.com/ggml-org/llama.cpp/blob/master/docs/docker.md)

    docker compose --env-file .oracle.env -f compose.oracle.yml config --quiet
    docker compose --env-file .oracle.env -f compose.oracle.yml up -d --build --remove-orphans
    docker compose --env-file .oracle.env -f compose.oracle.yml ps

In a private browser window, open your HTTPS site at /. The animated homepage links to Incident Chat, Settings, Help, Contact, and Profile. Open Incident Chat, create an account, sign out, and sign in again. Run Quick Reply and Analysis with the incident examples below, then submit a new topic and verify that LFM3 responds to the details of the request.

- Test a reduced upstream timeout followed by a retry spike. The reply should suggest counting calls past the deadline and verifying that retries follow the timeout.
- Test selectively slow searches with recommendations after traffic increases. The reply should distinguish time in the app from time waiting for a dependency.

To use the previous Gemma checkpoint, set `LLM_MODEL=gemma-4-e2b-it` and `LLM_MODEL_FILE=gemma-4-E2B_q4_0-it.gguf` in `.oracle.env`. Place the [Gemma weights](https://huggingface.co/google/gemma-4-E2B-it-qat-q4_0-gguf/blob/347eef7/gemma-4-E2B_q4_0-it.gguf) in `models` and recreate the services.

Use the deployment log for startup issues.

    docker compose --env-file .oracle.env -f compose.oracle.yml logs --tail=80 app model caddy

Accounts and active sessions survive container recreation. Preserve the accounts volume in VM backups. Set CHAT_ALLOW_REGISTRATION=false and recreate the app container when you finish onboarding reviewers. Keep the model API key and account database on the VM. Sign-in uses email and password with no email delivery dependency.
