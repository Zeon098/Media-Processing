# Managed Azure deployment

This deployment keeps the existing VM deployment intact and adds a separate service-based stack in the same resource group. It provisions three Azure Container Apps (FastAPI API, React/Nginx frontend, and Celery worker), ACR, PostgreSQL Flexible Server, Azure Managed Redis, Blob Storage, an Azure Files share, Key Vault, a user-assigned managed identity, and Log Analytics.

## Current deployment

- Resource group and region: `mediaflow-rg`, East Asia.
- Frontend: <https://mediaflow-frontend-prod.grayrock-f40dbb6f.eastasia.azurecontainerapps.io>
- Backend API base URL: <https://mediaflow-api-prod.grayrock-f40dbb6f.eastasia.azurecontainerapps.io>
- Container Apps: `mediaflow-frontend-prod`, `mediaflow-api-prod`, and `mediaflow-worker-prod`.
- Published image tag: `20261226190948` in both ACR repositories.
- Workload Profiles environment: `mf-env-nat-aihyjkk4fpna`, integrated with `mf-vnet-aihyjkk4fpna`.
- NAT Gateway: `mf-nat-aihyjkk4fpna`; its static public IP is `40.83.93.237`, the only ACA address allowed by PostgreSQL's `aca-nat-egress` firewall rule.
- ACR: `mfaihyjkk4fpna.azurecr.io`; PostgreSQL: `mf-pg-aihyjkk4fpna`; Managed Redis: `mf-redis-aihyjkk4fpna`; Storage: `mfaihyjkk4fpna`; Key Vault: `mf-kv-aihyjkk4fpna`.
- The prior VM `mediaflow-vz3tskwt72uic` remains running and was not changed. The previous unused Express ACA environment remains in the resource group; the active apps use the NAT-backed Workload Profiles environment.

## Cost and availability profile

The deployment uses a continuously running 1-vCPU/2-GiB API, one PostgreSQL `Standard_B1ms` server, one non-HA `Balanced_B0` Managed Redis cluster, Basic ACR, 50-GiB Azure Files share quota, and 7-day PostgreSQL backups. The Celery worker scales from zero to one 2-vCPU/4-GiB replica and has a long cooldown to reduce the risk of scaling down during a long media task. The NAT Gateway adds about $0.045/hour (about $32.40 for 720 hours) plus $0.045/GB processed and a separate public-IP charge. This is a cost-conscious starting point, not a high-availability design or a guaranteed $100/month cap. Charges vary by region, usage, egress, storage, and log ingestion; Azure for Students credit is finite.

The API and frontend are public over HTTPS. The frontend is a separate Container App which uses Nginx to proxy `/api/*` to the API app over Azure Container Apps' same-environment app-name DNS; browser requests stay same-origin, and Basic Auth is enforced both by Nginx and the API without putting a password in the frontend bundle. A VNet-integrated Workload Profiles environment routes outbound traffic through a NAT Gateway with one static public IP; the deployment script restricts PostgreSQL ingress to that IP. PostgreSQL, Redis, and storage use public endpoints with TLS and authentication; this template does not create private endpoints. Managed Redis and storage remain on authenticated public endpoints. The ACA Azure Files mount uses a Key Vault secret reference resolved with the environment's user-assigned managed identity. NAT Gateway incurs an hourly charge plus data processing and public-IP charges. Redis B0 and PostgreSQL have no zone-redundant failover; Redis persistence is not enabled on this non-HA tier, so a Redis outage can lose queued messages even though job metadata remains in PostgreSQL.

## Deploy

Prerequisites: Azure CLI logged into the intended subscription, an existing `mediaflow-rg` resource group in East Asia, Docker CLI, OpenSSL, and permission to register resource providers, create role assignments, and deploy resources.

From the repository root:

```sh
bash deploy/azure/deploy-managed.sh
```

The script generates separate random PostgreSQL and MediaFlow passwords, passes them through a temporary mode-600 parameter file, and removes that file on exit. Values are stored in Key Vault; no production `.env` or plaintext credential is written into the repository. The deployment script creates the managed resources and publishes the app image, but intentionally does not deallocate the existing VM.

To redeploy an image tag that is already present in both ACR repositories without rebuilding or pushing it, set `IMAGE_TAG` when running the script. The script checks both repositories before it deploys.

The app and PostgreSQL passwords are generated with `openssl rand -hex 32` on the first deployment, passed to Bicep through a temporary mode-600 parameter file, and stored as Key Vault secrets. The temporary file is removed when the script exits. For a professor-facing demonstration, show secret names and metadata without exposing their values:

```sh
az keyvault secret list \
  --vault-name mf-kv-aihyjkk4fpna \
  --query "[].{name:name,updated:attributes.updated}" -o table

az keyvault secret show \
  --vault-name mf-kv-aihyjkk4fpna \
  --name app-password \
  --query id -o tsv
```

To sign in yourself, retrieve the value only in a private terminal and use `admin` as the username. Do not paste the password into chat, commit it, or include it in a screenshot:

```sh
az keyvault secret show \
  --vault-name mf-kv-aihyjkk4fpna \
  --name app-password \
  --query value -o tsv
```

Open the frontend URL and enter the `admin` username and Key Vault `app-password`. The API's `/docs` endpoint is available at the backend base URL after authentication.

## Verify before cutover

1. In Azure Portal, open the `mediaflow-rg` resource group and check the Container Apps, VNet, subnet, NAT Gateway, public IP, PostgreSQL, Managed Redis, Storage, Key Vault, ACR, and Log Analytics resources.
2. Confirm the API and frontend Container Apps have healthy active revisions and the worker is allowed to scale to zero.
3. Open the frontend URL, sign in, and verify `/api/settings` reports login and Blob storage enabled.
4. Open the backend base URL's `/docs`, authenticate, and verify the API routes are available.
5. Submit a small image, audio, and video job, wait for a result, and confirm output files can be downloaded after worker execution.
6. Confirm container logs appear in the Log Analytics workspace and inspect failed replicas, database connections, and Redis availability.
7. Confirm the `aca-nat-egress` PostgreSQL firewall rule allows only the NAT Gateway public IP. Validate the worker's TLS Redis connection and Azure Files mount.
8. Migrate any existing PostgreSQL and media data before changing DNS or deallocating the VM. Keep the VM and its disk available for rollback until the cutover has been proven.

Deployment smoke checks completed: authenticated frontend and same-environment API proxy, API settings/jobs/stats/workers routes, PostgreSQL-backed routes, Blob-enabled settings, and small image-metadata, speech-transcription, and video-frame jobs with downloaded results.

The current app login password can be rotated with `az keyvault secret set`; Container Apps secret references then need a new revision. PostgreSQL administrator password changes require rotating the Key Vault connection-string secret at the same time.

## Operations and limits

- Update code by rerunning the deployment script; it creates a fresh image tag and updates the app revisions.
- The worker is intentionally limited to one replica. Scale-to-zero can add cold-start time, and long jobs may be interrupted if Azure terminates a replica; Celery late acknowledgements, worker-loss requeueing, a two-hour Redis visibility timeout, and the long cooldown reduce but do not eliminate that risk.
- Blob Storage mirrors source and result files; Azure Files provides the shared `/data` paths required by the API and worker. PostgreSQL stores job metadata.
- Set an Azure Cost Management budget alert. A budget alert is not a hard spending limit.
- Do not delete the old VM, OS disk, database, or files until the new deployment and rollback plan are verified.
