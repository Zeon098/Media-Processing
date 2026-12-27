import sys
import types

from app import storage


class FakeBlob:
    def __init__(self, exists=False):
        self.exists_value = exists
        self.uploaded = None

    def upload_blob(self, data, overwrite):
        self.uploaded = (data.read(), overwrite)

    def exists(self):
        return self.exists_value

    def download_blob(self):
        return FakeDownload()


class FakeDownload:
    def readinto(self, target):
        target.write(b"restored")


def test_storage_disabled_without_credentials(monkeypatch, tmp_path):
    monkeypatch.delenv("AZURE_STORAGE_CONNECTION_STRING", raising=False)
    monkeypatch.delenv("AZURE_STORAGE_ACCOUNT_URL", raising=False)

    path = tmp_path / "source.bin"
    path.write_bytes(b"local")

    assert storage.enabled() is False
    storage.put(str(path))
    storage.fetch(str(path))
    assert path.read_bytes() == b"local"


def test_blob_operations_use_configured_client(monkeypatch, tmp_path):
    blob = FakeBlob()
    monkeypatch.setenv("AZURE_STORAGE_ACCOUNT_URL", "https://example.blob.core.windows.net")
    monkeypatch.delenv("AZURE_STORAGE_CONNECTION_STRING", raising=False)
    monkeypatch.setenv("AZURE_CONTAINER", "media")
    monkeypatch.setattr(storage, "_blob_client", lambda path: blob)

    source = tmp_path / "input.bin"
    source.write_bytes(b"upload")
    storage.put(str(source))
    assert blob.uploaded == (b"upload", True)

    restored = tmp_path / "restored.bin"
    blob.exists_value = True
    storage.fetch(str(restored))
    assert restored.read_bytes() == b"restored"
    assert storage.enabled() is True


def test_blob_client_uses_default_credential_for_account_url(monkeypatch):
    calls = {}

    class FakeService:
        def __init__(self, account_url, credential):
            calls["account_url"] = account_url
            calls["credential"] = credential

        def get_blob_client(self, container, name):
            calls["blob"] = (container, name)
            return object()

    class FakeCredential:
        pass

    azure = types.ModuleType("azure")
    azure.__path__ = []
    azure_identity = types.ModuleType("azure.identity")
    azure_identity.DefaultAzureCredential = FakeCredential
    azure_storage = types.ModuleType("azure.storage")
    azure_storage.__path__ = []
    azure_blob = types.ModuleType("azure.storage.blob")
    azure_blob.BlobServiceClient = FakeService
    monkeypatch.setitem(sys.modules, "azure", azure)
    monkeypatch.setitem(sys.modules, "azure.identity", azure_identity)
    monkeypatch.setitem(sys.modules, "azure.storage", azure_storage)
    monkeypatch.setitem(sys.modules, "azure.storage.blob", azure_blob)
    monkeypatch.setenv("AZURE_STORAGE_ACCOUNT_URL", "https://example.blob.core.windows.net")
    monkeypatch.delenv("AZURE_STORAGE_CONNECTION_STRING", raising=False)
    monkeypatch.setenv("AZURE_CONTAINER", "media")

    storage._blob_client("/data/source.bin")

    assert calls["account_url"] == "https://example.blob.core.windows.net"
    assert isinstance(calls["credential"], FakeCredential)
    assert calls["blob"] == ("media", "source.bin")
