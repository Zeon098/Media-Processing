import os
CS=os.getenv("AZURE_STORAGE_CONNECTION_STRING")
def blob(p):
    from azure.storage.blob import BlobServiceClient
    return BlobServiceClient.from_connection_string(CS).get_blob_client(os.getenv("AZURE_CONTAINER","media"),os.path.basename(p))
def put(p):
    if CS:
        with open(p,"rb") as f: blob(p).upload_blob(f,overwrite=True)
def fetch(p):
    if CS and not os.path.exists(p) and blob(p).exists():
        with open(p,"wb") as f: blob(p).download_blob().readinto(f)
