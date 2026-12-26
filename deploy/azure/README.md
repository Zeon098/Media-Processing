# Azure VM deployment

This is a low-complexity, single-VM deployment that reuses the existing Docker Compose stack. PostgreSQL, Redis, and MediaFlow's named file volumes stay on the VM's persistent OS disk. Caddy provides HTTPS for a domain you control. This is a single point of failure, not a highly available production architecture.

The template defaults to a `Standard_B2ms` VM (2 vCPU, 8 GiB RAM) and a 64-GiB Standard SSD. The local vision model needs more memory than a 4-GiB VM provides. VM compute charges apply while it is running; disk and public-IP charges can continue after it is stopped. Prices vary by region. An Azure for Students credit is finite, not a monthly cost cap; set a Cost Management budget alert and check the regional estimate before deployment. No Azure resources are created by these files.

## Prerequisites

- An Azure subscription with VM quota in the selected region.
- Azure CLI, a local SSH client, and `rsync`.
- A domain name whose DNS A record you can point at the VM. Caddy obtains and renews the HTTPS certificate automatically.
- A Mac/Linux shell for the commands below.

## Provision the VM

1. Create an SSH key if you do not already have one for this VM:

   ```sh
   ssh-keygen -t ed25519 -f ~/.ssh/mediaflow_azure
   ```

2. Sign in and create a resource group. Choose a region where `Standard_B2ms` is available:

   ```sh
   az login
   az account show
   az group create --name mediaflow-rg --location eastus
   ```

3. Deploy the template. Replace `203.0.113.4/32` with your current public IP in CIDR form; SSH is restricted to this address. Only ports 80, 443, and the restricted SSH port are opened.

   ```sh
   az deployment group create \
     --resource-group mediaflow-rg \
     --template-file deploy/azure/main.bicep \
     --parameters adminUsername=mfadmin \
       sshPublicKey="$(cat ~/.ssh/mediaflow_azure.pub)" \
       sshAllowedSourceAddressPrefix=203.0.113.4/32
   ```

   The deployment output includes the VM's public IP. If the VM size is unavailable in the chosen region or subscription, pass another available 2-vCPU/8-GiB size with `vmSize=...`.

4. Add an A record for your domain pointing to that public IP. Wait for DNS to resolve before starting Caddy.

## Configure and start MediaFlow

From the project root on your Mac, copy the code without local secrets or bulky build folders:

```sh
rsync -az --exclude='.git/' --exclude='.env' \
  --exclude='frontend/node_modules/' --exclude='frontend/dist/' \
  -e 'ssh -i ~/.ssh/mediaflow_azure' \
  ./ mfadmin@<VM_PUBLIC_IP>:~/MediaFlow/
```

SSH to the VM and prepare production secrets:

```sh
ssh -i ~/.ssh/mediaflow_azure mfadmin@<VM_PUBLIC_IP>
cd ~/MediaFlow
cp -n .env.azure.example .env
openssl rand -hex 32
nano .env
```

Set `APP_DOMAIN` to the DNS name you configured. Replace both password placeholders with separate 64-character hex values from `openssl rand -hex 32`. Keep the resulting `.env` private; do not paste it into chat or commit it. `AZURE_STORAGE_CONNECTION_STRING` may remain empty: files and the database persist in Docker volumes on the VM. If you configure Blob mirroring, put its connection string only in `.env`; the app uses the `media` container by default.

Start the stack:

```sh
bash deploy/azure/up.sh
docker compose -f docker-compose.yml -f deploy/azure/docker-compose.yml ps
```

Open `https://<APP_DOMAIN>` and sign in with username `admin` and the `APP_PASSWORD` value.

## Operations and limits

- Update by syncing the project again and rerunning `bash deploy/azure/up.sh`.
- The deployment keeps one general worker and one detection-capable worker to limit cost and memory use. The third worker is available with the `extra-workers` Compose profile.
- PostgreSQL and media are on the VM disk. Back up the PostgreSQL volume and media regularly; Blob mirroring covers media files, not the PostgreSQL job database. A VM deletion or disk loss without backups can lose job history.
- For higher availability, managed PostgreSQL/Redis and multiple Container Apps replicas are a better architecture but add ongoing costs and are not included in this student-credit deployment.
