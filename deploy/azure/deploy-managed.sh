#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
RESOURCE_GROUP="${RESOURCE_GROUP:-mediaflow-rg}"
LOCATION="${LOCATION:-eastasia}"
BASE_DEPLOYMENT="mediaflow-managed-base"
APPS_DEPLOYMENT="mediaflow-managed-apps"

if ! command -v az >/dev/null 2>&1; then
  echo "Azure CLI (az) is required." >&2
  exit 1
fi
if ! az account show >/dev/null 2>&1; then
  echo "Sign in first with: az login" >&2
  exit 1
fi
if ! az group show --name "$RESOURCE_GROUP" >/dev/null 2>&1; then
  echo "Resource group '$RESOURCE_GROUP' does not exist. Create it before deployment." >&2
  exit 1
fi

for provider in Microsoft.App Microsoft.DBforPostgreSQL Microsoft.Cache Microsoft.ContainerRegistry Microsoft.ManagedIdentity Microsoft.Network; do
  az provider register --namespace "$provider" --wait
done

umask 077
params_file="$(mktemp "${TMPDIR:-/tmp}/mediaflow-azure-params.XXXXXX")"
trap 'rm -f -- "$params_file"' EXIT
deployment_user_oid="$(az ad signed-in-user show --query id -o tsv)"
if [[ -z "$deployment_user_oid" ]]; then
  echo "Could not identify the signed-in user for Key Vault access." >&2
  exit 1
fi

key_vault_name="$(az keyvault list --resource-group "$RESOURCE_GROUP" --query "[?starts_with(name, 'mf-kv-')].name | [0]" -o tsv)"
if [[ -n "$key_vault_name" ]]; then
  if postgres_password="$(az keyvault secret show --vault-name "$key_vault_name" --name postgres-admin-password --query value -o tsv 2>/dev/null)" \
    && app_password="$(az keyvault secret show --vault-name "$key_vault_name" --name app-password --query value -o tsv 2>/dev/null)"; then
    :
  else
    postgres_password="$(openssl rand -hex 32)"
    app_password="$(openssl rand -hex 32)"
  fi
else
  postgres_password="$(openssl rand -hex 32)"
  app_password="$(openssl rand -hex 32)"
fi
cat >"$params_file" <<EOF
{
  "\$schema": "https://schema.management.azure.com/schemas/2019-04-01/deploymentParameters.json#",
  "contentVersion": "1.0.0.0",
  "parameters": {
    "location": { "value": "$LOCATION" },
    "postgresAdminPassword": { "value": "$postgres_password" },
    "appPassword": { "value": "$app_password" },
    "deploymentUserObjectId": { "value": "$deployment_user_oid" }
  }
}
EOF
unset postgres_password app_password deployment_user_oid

echo "Deploying managed data, storage, registry, secrets, and monitoring resources..."
az deployment group validate \
  --resource-group "$RESOURCE_GROUP" \
  --template-file "$ROOT/deploy/azure/managed-base.bicep" \
  --parameters @"$params_file" \
  --only-show-errors \
  --output none
az deployment group create \
  --name "$BASE_DEPLOYMENT" \
  --resource-group "$RESOURCE_GROUP" \
  --template-file "$ROOT/deploy/azure/managed-base.bicep" \
  --parameters @"$params_file" \
  --only-show-errors \
  --output none

acr_name="$(az deployment group show --resource-group "$RESOURCE_GROUP" --name "$BASE_DEPLOYMENT" --query 'properties.outputs.acrName.value' -o tsv)"
postgres_name="$(az deployment group show --resource-group "$RESOURCE_GROUP" --name "$BASE_DEPLOYMENT" --query 'properties.outputs.postgresName.value' -o tsv)"
if [[ -n "${IMAGE_TAG:-}" ]]; then
  image_tag="$IMAGE_TAG"
  if [[ ! "$image_tag" =~ ^[A-Za-z0-9_][A-Za-z0-9_.-]{0,127}$ ]]; then
    echo "IMAGE_TAG must be a valid Docker tag." >&2
    exit 1
  fi
  for repository in mediaflow mediaflow-frontend; do
    if ! az acr repository show-tags \
      --name "$acr_name" \
      --repository "$repository" \
      --query "contains(@, '$image_tag')" \
      --output tsv | grep -qx true; then
      echo "Image tag '$image_tag' is missing from ACR repository '$repository'." >&2
      exit 1
    fi
  done
  echo "Using the existing ACR image tag '$image_tag' without rebuilding."
else
  image_tag="$(date -u +%Y%m%d%H%M%S)"
  echo "Authenticating to ACR and building a Linux/AMD64 application image locally..."
  az acr login --name "$acr_name"
  docker build \
    --platform linux/amd64 \
    --file "$ROOT/Dockerfile" \
    --tag "${acr_name}.azurecr.io/mediaflow:$image_tag" \
    "$ROOT"
  docker push "${acr_name}.azurecr.io/mediaflow:$image_tag"
  docker build \
    --platform linux/amd64 \
    --file "$ROOT/deploy/azure/frontend.Dockerfile" \
    --tag "${acr_name}.azurecr.io/mediaflow-frontend:$image_tag" \
    "$ROOT"
  docker push "${acr_name}.azurecr.io/mediaflow-frontend:$image_tag"
fi

echo "Deploying the public API, frontend, and scale-to-zero worker..."
az deployment group validate \
  --resource-group "$RESOURCE_GROUP" \
  --template-file "$ROOT/deploy/azure/managed-apps.bicep" \
  --parameters location="$LOCATION" imageTag="$image_tag" \
  --only-show-errors \
  --output none
az deployment group create \
  --name "$APPS_DEPLOYMENT" \
  --resource-group "$RESOURCE_GROUP" \
  --template-file "$ROOT/deploy/azure/managed-apps.bicep" \
  --parameters location="$LOCATION" imageTag="$image_tag" \
  --only-show-errors \
  --output none

echo "Restricting PostgreSQL ingress to the Container Apps NAT Gateway public IP..."
nat_ip="$(az deployment group show --resource-group "$RESOURCE_GROUP" --name "$BASE_DEPLOYMENT" --query 'properties.outputs.natGatewayPublicIp.value' -o tsv)"
if [[ -z "$nat_ip" ]]; then
  echo "The NAT Gateway public IP was not returned; PostgreSQL firewall rules were not configured." >&2
  exit 1
fi

while IFS= read -r rule_name; do
  [[ -z "$rule_name" ]] || az postgres flexible-server firewall-rule delete \
    --resource-group "$RESOURCE_GROUP" \
    --server-name "$postgres_name" \
    --name "$rule_name" \
    --yes \
    --only-show-errors \
    --output none
done < <(az postgres flexible-server firewall-rule list \
  --resource-group "$RESOURCE_GROUP" \
  --server-name "$postgres_name" \
  --query "[?starts_with(name, 'aca-egress-') || name == 'aca-nat-egress'].name" \
  -o tsv)

az postgres flexible-server firewall-rule create \
  --resource-group "$RESOURCE_GROUP" \
  --server-name "$postgres_name" \
  --name "aca-nat-egress" \
  --start-ip-address "$nat_ip" \
  --end-ip-address "$nat_ip" \
  --only-show-errors \
  --output none

api_url="$(az deployment group show --resource-group "$RESOURCE_GROUP" --name "$APPS_DEPLOYMENT" --query 'properties.outputs.apiUrl.value' -o tsv)"
frontend_url="$(az deployment group show --resource-group "$RESOURCE_GROUP" --name "$APPS_DEPLOYMENT" --query 'properties.outputs.frontendUrl.value' -o tsv)"
echo
echo "Backend API base URL: $api_url"
echo "Frontend URL: $frontend_url"
echo "Login username: admin"
echo "Retrieve the generated app password in your terminal with:"
echo "  az keyvault secret show --vault-name <vault-name> --name app-password --query value -o tsv"
echo "Keep the old VM running until health checks and any required data migration are complete."
