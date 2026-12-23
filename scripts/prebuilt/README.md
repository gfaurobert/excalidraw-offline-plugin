# Pinned prebuilt checksums

Setup verifies downloaded prebuilt tarballs against SHA-256 hashes **committed in this repository**, not against checksum files served from the mutable GitHub release.

Each file is named after the git commit short SHA it was built from (for example `c230aec.sha256`) and contains a single `sha256sum` line:

```
<hexdigest>  excalidraw-offline-v<version>-<sha>-linux-<arch>.tar.gz
```

The release workflow on `main` appends a new file here when it publishes a prebuilt artifact. If no pin exists for the current checkout, `scripts/setup.sh` falls back to a local build.