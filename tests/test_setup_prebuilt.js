const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const SETUP_SH = path.join(__dirname, "..", "scripts", "setup.sh");

function runBash(script, env = {}) {
  return spawnSync("bash", ["-euo", "pipefail", "-c", script], {
    env: { ...process.env, ...env },
    encoding: "utf8",
  });
}

function withTempDir(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "exoff-setup-test-"));
  try {
    return fn(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

describe("setup.sh prebuilt archive validation and bounded streaming", () => {
  it("accepts and extracts a clean archive with regular files and directories", () => {
    withTempDir((dir) => {
      const src = path.join(dir, "src");
      const dest = path.join(dir, "dest");
      const archive = path.join(dir, "clean.tar.gz");
      fs.mkdirSync(path.join(src, "nested"), { recursive: true });
      fs.writeFileSync(path.join(src, "nested", "hello.txt"), "hello world\n");

      const tarRes = spawnSync("tar", ["-czf", archive, "-C", src, "."], { encoding: "utf8" });
      assert.equal(tarRes.status, 0, tarRes.stderr);

      const res = runBash(`source "${SETUP_SH}"; safe_extract_prebuilt_tar "${archive}" "${dest}"`);
      assert.equal(res.status, 0, res.stderr);
      assert.equal(fs.readFileSync(path.join(dest, "nested", "hello.txt"), "utf8"), "hello world\n");
    });
  });

  it("rejects symlinks before extraction without creating destination files", () => {
    withTempDir((dir) => {
      const src = path.join(dir, "src");
      const dest = path.join(dir, "dest");
      const archive = path.join(dir, "symlink.tar.gz");
      fs.mkdirSync(src, { recursive: true });
      fs.writeFileSync(path.join(src, "ok.txt"), "ok");
      fs.symlinkSync("/etc/passwd", path.join(src, "evil-link"));

      const tarRes = spawnSync("tar", ["-czf", archive, "-C", src, "ok.txt", "evil-link"], { encoding: "utf8" });
      assert.equal(tarRes.status, 0, tarRes.stderr);

      const res = runBash(`source "${SETUP_SH}"; safe_extract_prebuilt_tar "${archive}" "${dest}"`);
      assert.notEqual(res.status, 0);
      assert.match(res.stderr, /unsafe member type/);
      assert.equal(fs.existsSync(dest), false, "destination should not be created when pre-validation fails");
    });
  });

  it("rejects hardlinks before extraction", () => {
    withTempDir((dir) => {
      const src = path.join(dir, "src");
      const dest = path.join(dir, "dest");
      const archive = path.join(dir, "hardlink.tar.gz");
      fs.mkdirSync(src, { recursive: true });
      fs.writeFileSync(path.join(src, "a.txt"), "data");
      fs.linkSync(path.join(src, "a.txt"), path.join(src, "b.txt"));

      const tarRes = spawnSync("tar", ["-czf", archive, "-C", src, "a.txt", "b.txt"], { encoding: "utf8" });
      assert.equal(tarRes.status, 0, tarRes.stderr);

      const res = runBash(`source "${SETUP_SH}"; safe_extract_prebuilt_tar "${archive}" "${dest}"`);
      assert.notEqual(res.status, 0);
      assert.match(res.stderr, /unsafe member type/);
      assert.equal(fs.existsSync(dest), false);
    });
  });

  it("rejects FIFOs before extraction", () => {
    withTempDir((dir) => {
      const src = path.join(dir, "src");
      const dest = path.join(dir, "dest");
      const archive = path.join(dir, "fifo.tar.gz");
      fs.mkdirSync(src, { recursive: true });
      const mk = spawnSync("mkfifo", [path.join(src, "pipe")], { encoding: "utf8" });
      assert.equal(mk.status, 0, mk.stderr);

      const tarRes = spawnSync("tar", ["-czf", archive, "-C", src, "pipe"], { encoding: "utf8" });
      assert.equal(tarRes.status, 0, tarRes.stderr);

      const res = runBash(`source "${SETUP_SH}"; safe_extract_prebuilt_tar "${archive}" "${dest}"`);
      assert.notEqual(res.status, 0);
      assert.match(res.stderr, /unsafe member type/);
      assert.equal(fs.existsSync(dest), false);
    });
  });

  it("rejects absolute paths and parent traversal before extraction", () => {
    withTempDir((dir) => {
      const dest = path.join(dir, "dest");
      const absArchive = path.join(dir, "abs.tar.gz");
      const travArchive = path.join(dir, "trav.tar.gz");
      const py = `
import io, sys, tarfile
def make_tar(out_path, name):
    with tarfile.open(out_path, "w:gz") as tf:
        info = tarfile.TarInfo(name=name)
        data = b"x"
        info.size = len(data)
        tf.addfile(info, io.BytesIO(data))
make_tar(sys.argv[1], "/tmp/evil.txt")
make_tar(sys.argv[2], "a/../../evil.txt")
`;
      const pyRes = spawnSync("python3", ["-c", py, absArchive, travArchive], { encoding: "utf8" });
      assert.equal(pyRes.status, 0, pyRes.stderr);

      const r1 = runBash(`source "${SETUP_SH}"; safe_extract_prebuilt_tar "${absArchive}" "${dest}"`);
      assert.notEqual(r1.status, 0);
      assert.match(r1.stderr, /absolute path/);
      assert.equal(fs.existsSync(dest), false);

      const r2 = runBash(`source "${SETUP_SH}"; safe_extract_prebuilt_tar "${travArchive}" "${dest}"`);
      assert.notEqual(r2.status, 0);
      assert.match(r2.stderr, /parent traversal/);
      assert.equal(fs.existsSync(dest), false);
    });
  });

  it("rejects archives whose declared expanded size exceeds PREBUILT_MAX_EXPANDED_BYTES before extraction", () => {
    withTempDir((dir) => {
      const src = path.join(dir, "src");
      const dest = path.join(dir, "dest");
      const archive = path.join(dir, "big.tar.gz");
      fs.mkdirSync(src, { recursive: true });
      fs.writeFileSync(path.join(src, "zero.bin"), Buffer.alloc(65536, 0));

      const tarRes = spawnSync("tar", ["-czf", archive, "-C", src, "zero.bin"], { encoding: "utf8" });
      assert.equal(tarRes.status, 0, tarRes.stderr);

      const res = runBash(
        `source "${SETUP_SH}"; safe_extract_prebuilt_tar "${archive}" "${dest}"`,
        { PREBUILT_MAX_EXPANDED_BYTES: "4096" }
      );
      assert.notEqual(res.status, 0);
      assert.match(res.stderr, /expanded size/i);
      assert.equal(fs.existsSync(dest), false);
    });
  });

  it("aborts streaming downloads that exceed PREBUILT_MAX_ARCHIVE_BYTES without writing unbounded data", () => {
    withTempDir((dir) => {
      const out = path.join(dir, "dl.bin");
      const res = runBash(
        `source "${SETUP_SH}"; download_stream_bounded "${out}" head -c 50000 /dev/zero`,
        { PREBUILT_MAX_ARCHIVE_BYTES: "1024" }
      );
      assert.notEqual(res.status, 0);
      assert.match(res.stderr, /exceeded size limit/);
      assert.equal(fs.existsSync(out), false, "oversized partial download must be removed");
    });
  });
});
