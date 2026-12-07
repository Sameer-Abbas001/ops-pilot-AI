# Ops-Pilot on Oracle Cloud Always Free

This is the account-backed Next.js deployment. It runs Quick Reply and Analysis through the same Bonsai 4B model. SQLite stores email accounts, password hashes, and sessions in a Docker volume. Chat messages stay in the current browser tab. The deployment uses no FastAPI, external database, or Vercel account.

## Prepare the instance

Choose an Always Free-eligible Ubuntu Ampere A1 Flex VM in your OCI home region. Oracle lists up to 2 OCPUs and 12 GB RAM for this shape on Always Free accounts. Capacity is subject to availability. This is CPU inference, so benchmark it on your VM before relying on the demo. [Oracle Always Free resources](https://docs.oracle.com/en-us/iaas/Content/FreeTier/freetier_topic-Always_Free_Resources.htm)

Install Docker Engine with the Compose plugin and Git. Give the instance a public IP, point a hostname at it, and allow TCP 80 and 443 in the OCI network rules and host firewall. Limit SSH on TCP 22 to your network. Caddy terminates HTTPS. The Next.js and model ports remain private. [Docker Ubuntu installation](https://docs.docker.com/engine/install/ubuntu/) · [Caddy HTTPS requirements](https://caddyserver.com/docs/quick-starts/https)

## Upload and start

Push the source to GitHub and clone that revision on the VM. From the checkout root, run the following. Copy the generated key into BONSAI_API_KEY in the private environment file, and set APP_DOMAIN to your hostname.

    install -m 600 deploy/oracle/.env.example .oracle.env
    openssl rand -hex 32
    nano .oracle.env

Download the ARM-compatible model format to the VM. The group-64 filename is intentional and differs from the Windows PTQ1_0 file.

    mkdir -p models
    curl -fL --retry 3 -o models/Ternary-Bonsai-4B-Q2_0_g64.gguf https://huggingface.co/prism-ml/Ternary-Bonsai-4B-gguf/resolve/main/Ternary-Bonsai-4B-Q2_0_g64.gguf
    echo '9d968b04a3c9a794897bcc744c8072fb6a061c0e42efd03c989401ddf8baef0c  models/Ternary-Bonsai-4B-Q2_0_g64.gguf' | sha256sum -c -

The default Compose image pins the Linux ARM64-compatible llama.cpp b13024 manifest. [Verified Bonsai model file and checksum](https://huggingface.co/prism-ml/Ternary-Bonsai-4B-gguf/blob/main/Ternary-Bonsai-4B-Q2_0_g64.gguf) · [Supported llama.cpp runtimes](https://github.com/PrismML-Eng/Bonsai-demo/blob/main/MODEL-FORMATS.md) · [ARM64 server image](https://github.com/ggml-org/llama.cpp/blob/master/docs/docker.md)

    docker compose --env-file .oracle.env -f compose.oracle.yml config --quiet
    docker compose --env-file .oracle.env -f compose.oracle.yml up -d --build
    docker compose --env-file .oracle.env -f compose.oracle.yml ps

In a private browser window, open your HTTPS site at /. The animated homepage links to Incident Chat, Settings, Help, Contact, and Profile. Open Incident Chat, create an account, sign out, and sign in again. Run Quick Reply and Analysis with an unseen question to exercise real model inference. The two grounded examples below can succeed before the model is ready.

- Test a reduced upstream timeout followed by a retry spike. The reply should suggest counting calls past the deadline and verifying that retries follow the timeout.
- Test selectively slow searches with recommendations after traffic increases. The reply should distinguish time in the app from time waiting for a dependency.

Use the deployment log for startup issues.

    docker compose --env-file .oracle.env -f compose.oracle.yml logs --tail=80 app bonsai caddy

Accounts and active sessions survive container recreation. Preserve the accounts volume in VM backups. Set CHAT_ALLOW_REGISTRATION=false and recreate the app container when you finish onboarding reviewers. Keep the Bonsai API key and account database on the VM. Sign-in uses email and password with no email delivery dependency.
