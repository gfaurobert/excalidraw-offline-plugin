# Pinned prebuilt checksums

Setup verifies downloaded prebuilt tarballs against SHA-256 hashes **committed in this repository**, not against checksum files served from the mutable GitHub release.

Each file is named after the git commit short SHA it was built from (for example `c230aec.sha256`) and contains a single `sha256sum` line:

```
<hexdigest>  excalidraw-offline-v<version>-<sha>-linux-<arch>.tar.gz
```

The release workflow on `main` commits a new file here (as a separate pin commit, made with `GITHUB_TOKEN`, so it does not start another run) after it publishes a prebuilt artifact. Because the pin commit becomes the new `HEAD`, `scripts/setup.sh` also accepts the pin of an earlier commit when nothing outside this directory changed between that commit and `HEAD`. If no usable pin exists for the current checkout, `scripts/setup.sh` falls back to a local build.