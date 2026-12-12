import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import * as cp from 'child_process';
import * as tar from 'tar';
import extract = require('extract-zip');
import { assetNameFor, parseChecksums } from './assets';
import { sha256File } from './hash';
import { parseVersion, satisfiesPin } from './version';
import { resolveLatestTag } from './latest';

// The CLI version the extension downloads, and the only one it accepts from
// PATH, is the newest analyzer release, resolved at scan time. Setting
// trustabl.version to an exact version (for example 0.1.19) pins it instead. The
// JSON parser needs 0.1.4 or later (the dependency BOM, --vuln-scan, and the
// start_line/end_line finding ranges the views and parser depend on).
export const LATEST = 'latest';
const RELEASE_BASE = 'https://github.com/trustabl/agent-reliability-analyzer/releases/download';

export class BinaryUnavailableError extends Error {}

async function fetchBuffer(url: string): Promise<Buffer> {
  const res = await fetch(url, { redirect: 'follow' });
  if (!res.ok) throw new BinaryUnavailableError(`download failed (${res.status}) for ${url}`);
  return Buffer.from(await res.arrayBuffer());
}

async function fetchText(url: string): Promise<string> {
  const res = await fetch(url, { redirect: 'follow' });
  if (!res.ok) throw new BinaryUnavailableError(`download failed (${res.status}) for ${url}`);
  return res.text();
}

export interface DownloadSpec {
  assetUrl: string;
  checksumsUrl: string;
  assetName: string;
  isZip: boolean;
  destDir: string;
  binaryName: string; // "trustabl" or "trustabl.exe"
}

// Download the archive, verify its sha256 against checksums.txt, extract the
// binary into destDir, and return its path. Refuses to extract on mismatch.
export async function downloadVerifyExtract(spec: DownloadSpec): Promise<string> {
  fs.mkdirSync(spec.destDir, { recursive: true });
  const archivePath = path.join(spec.destDir, spec.assetName);
  fs.writeFileSync(archivePath, await fetchBuffer(spec.assetUrl));

  const checksums = parseChecksums(await fetchText(spec.checksumsUrl));
  const expected = checksums.get(spec.assetName);
  const actual = await sha256File(archivePath);
  if (!expected || expected !== actual) {
    fs.rmSync(archivePath, { force: true });
    throw new BinaryUnavailableError(
      `checksum mismatch for ${spec.assetName} (expected ${expected ?? 'none'}, got ${actual})`);
  }

  if (spec.isZip) {
    await extract(archivePath, { dir: spec.destDir });
  } else {
    await tar.x({ file: archivePath, cwd: spec.destDir });
  }
  const binPath = path.join(spec.destDir, spec.binaryName);
  if (!fs.existsSync(binPath)) {
    throw new BinaryUnavailableError(`binary ${spec.binaryName} not found in archive`);
  }
  if (process.platform !== 'win32') fs.chmodSync(binPath, 0o755);
  return binPath;
}

function versionOf(binPath: string): string | null {
  try {
    const out = cp.execFileSync(binPath, ['version'], { encoding: 'utf8', timeout: 5000 });
    return parseVersion(out);
  } catch { return null; }
}

function onPath(): string | null {
  const probe = process.platform === 'win32' ? 'where' : 'which';
  try {
    const out = cp.execFileSync(probe, ['trustabl'], { encoding: 'utf8', timeout: 5000 });
    const first = out.split(/\r?\n/).find((l) => l.trim().length > 0);
    return first ? first.trim() : null;
  } catch { return null; }
}

// The newest release is resolved once per session so scan-on-save does not
// hit GitHub on every save; a new release is picked up after a window reload.
let latestResolved: string | undefined;

// newestCached returns the highest version directory already downloaded into
// storageDir that contains the binary, or null.
function newestCached(storageDir: string, binaryName: string): string | null {
  let dirs: string[];
  try { dirs = fs.readdirSync(storageDir); } catch { return null; }
  const parse = (s: string) => s.split('.').map((n) => parseInt(n, 10) || 0);
  const found = dirs
    .filter((d) => /^\d+\.\d+\.\d+$/.test(d) && fs.existsSync(path.join(storageDir, d, binaryName)))
    .sort((a, b) => {
      const pa = parse(a), pb = parse(b);
      for (let i = 0; i < 3; i++) if (pa[i] !== pb[i]) return pb[i] - pa[i];
      return 0;
    });
  return found.length ? found[0] : null;
}

// resolveVersion maps the trustabl.version setting to an exact version (no
// leading v). 'latest' (or empty) resolves the newest analyzer release; when
// that fails (offline), it falls back to the newest copy already cached.
async function resolveVersion(requested: string, storageDir: string, binaryName: string): Promise<string> {
  const want = requested.trim();
  if (want && want !== LATEST) return want.replace(/^v/, '');
  if (latestResolved) return latestResolved;
  try {
    latestResolved = (await resolveLatestTag()).replace(/^v/, '');
    return latestResolved;
  } catch (e) {
    const cached = newestCached(storageDir, binaryName);
    if (cached) return cached;
    throw new BinaryUnavailableError(
      `${(e as Error).message}; set trustabl.version to an exact version or trustabl.path to a local binary`);
  }
}

// Resolve order: configured path -> binary on PATH at the wanted version ->
// cached download -> fetch the release. The wanted version is the newest
// analyzer release unless trustabl.version pins one. Throws
// BinaryUnavailableError with an actionable message when nothing works (e.g.
// offline first run).
export async function resolveBinary(
  ctx: vscode.ExtensionContext, configuredPath: string, requestedVersion: string = LATEST,
): Promise<string> {
  const binaryName = process.platform === 'win32' ? 'trustabl.exe' : 'trustabl';

  if (configuredPath) {
    if (!fs.existsSync(configuredPath)) {
      throw new BinaryUnavailableError(`trustabl.path is set but not found: ${configuredPath}`);
    }
    return configuredPath;
  }

  const storageDir = ctx.globalStorageUri.fsPath;
  const version = await resolveVersion(requestedVersion, storageDir, binaryName);

  const fromPath = onPath();
  if (fromPath) {
    const v = versionOf(fromPath);
    if (v && satisfiesPin(v, version)) return fromPath;
  }

  const cacheDir = path.join(storageDir, version);
  const cached = path.join(cacheDir, binaryName);
  if (fs.existsSync(cached)) return cached;

  const asset = assetNameFor(process.platform, process.arch, version);
  if (!asset) {
    throw new BinaryUnavailableError(
      `no prebuilt trustabl binary for ${process.platform}/${process.arch}; ` +
      `install it manually and set trustabl.path`);
  }
  const tag = `v${version}`;
  return downloadVerifyExtract({
    assetUrl: `${RELEASE_BASE}/${tag}/${asset.name}`,
    checksumsUrl: `${RELEASE_BASE}/${tag}/checksums.txt`,
    assetName: asset.name,
    isZip: asset.isZip,
    destDir: cacheDir,
    binaryName,
  });
}
