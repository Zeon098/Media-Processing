import os

def enabled():
    return bool(os.getenv("AZURE_STORAGE_CONNECTION_STRING") or os.getenv("AZURE_STORAGE_ACCOUNT_URL"))

def _blob_client(path):
    connection_string = os.getenv("AZURE_STORAGE_CONNECTION_STRING")
    account_url = os.getenv("AZURE_STORAGE_ACCOUNT_URL")
    if connection_string:
        from azure.storage.blob import BlobServiceClient
        service = BlobServiceClient.from_connection_string(connection_string)
    elif account_url:
        from azure.identity import DefaultAzureCredential
        from azure.storage.blob import BlobServiceClient
        service = BlobServiceClient(account_url, credential=DefaultAzureCredential())
    else:
        return None
    return service.get_blob_client(os.getenv("AZURE_CONTAINER", "media"), os.path.basename(path))

def put(p):
    client = _blob_client(p)
    if client:
        with open(p, "rb") as f:
            client.upload_blob(f, overwrite=True)

def fetch(p):
    client = _blob_client(p)
    if client and not os.path.exists(p) and client.exists():
        with open(p, "wb") as f:
            client.download_blob().readinto(f)
