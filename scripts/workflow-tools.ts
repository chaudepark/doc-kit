import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export type ToolName = 'actionlint' | 'shellcheck' | 'zizmor';

export type Platform = 'darwin-arm64' | 'darwin-x64' | 'linux-arm64' | 'linux-x64';

export interface Download {
  readonly asset: string;
  readonly sha256: string;
}

export interface ToolPin {
  readonly name: ToolName;
  readonly version: string;
  readonly release: string;
  readonly member: string;
  readonly downloads: Readonly<Record<Platform, Download>>;
}

export const REPO = fileURLToPath(new URL('..', import.meta.url)).replace(/\/$/, '');

export const TOOLS_DIRECTORY = path.join(REPO, 'node_modules', '.cache', 'workflow-tools');

export const WORKFLOW_TOOLS: readonly ToolPin[] = [
  {
    name: 'actionlint',
    version: '1.7.12',
    release: 'https://github.com/rhysd/actionlint/releases/download/v1.7.12',
    member: 'actionlint',
    downloads: {
      'darwin-arm64': { asset: 'actionlint_1.7.12_darwin_arm64.tar.gz', sha256: 'aba9ced2dee8d27fecca3dc7feb1a7f9a52caefa1eb46f3271ea66b6e0e6953f' },
      'darwin-x64': { asset: 'actionlint_1.7.12_darwin_amd64.tar.gz', sha256: '5b44c3bc2255115c9b69e30efc0fecdf498fdb63c5d58e17084fd5f16324c644' },
      'linux-arm64': { asset: 'actionlint_1.7.12_linux_arm64.tar.gz', sha256: '325e971b6ba9bfa504672e29be93c24981eeb1c07576d730e9f7c8805afff0c6' },
      'linux-x64': { asset: 'actionlint_1.7.12_linux_amd64.tar.gz', sha256: '8aca8db96f1b94770f1b0d72b6dddcb1ebb8123cb3712530b08cc387b349a3d8' },
    },
  },
  {
    name: 'shellcheck',
    version: '0.12.0',
    release: 'https://github.com/koalaman/shellcheck/releases/download/v0.12.0',
    member: 'shellcheck-v0.12.0/shellcheck',
    downloads: {
      'darwin-arm64': { asset: 'shellcheck-v0.12.0.darwin.aarch64.tar.gz', sha256: 'c014f7e5f766d68c9ce6f2cd322f8c2b7e531dc7ad7f008b30ec76b6d606a307' },
      'darwin-x64': { asset: 'shellcheck-v0.12.0.darwin.x86_64.tar.gz', sha256: '5d7d970bb3b1f4bbc085bb832931732628969873df9e13678cd0204ab540fc65' },
      'linux-arm64': { asset: 'shellcheck-v0.12.0.linux.aarch64.tar.gz', sha256: '67c620344c90f87fe229844d537bc45499c9e6bb93efeb136d0ccf05b6f51aed' },
      'linux-x64': { asset: 'shellcheck-v0.12.0.linux.x86_64.tar.gz', sha256: '11b3672390576d2dc9d7172d52d51a90f917100b07e0f840a1a96bcc6bc9294e' },
    },
  },
  {
    name: 'zizmor',
    version: '1.33.1',
    release: 'https://github.com/zizmorcore/zizmor/releases/download/v1.33.1',
    member: 'zizmor',
    downloads: {
      'darwin-arm64': { asset: 'zizmor-aarch64-apple-darwin.tar.gz', sha256: '68516d45723aac36e9c87c47d56e8418009fcb919c6ceb44514d85b9d0c1c011' },
      'darwin-x64': { asset: 'zizmor-x86_64-apple-darwin.tar.gz', sha256: '8b609d38243c6dd6ddd29bf93d02d886eb507383fe4735b1cde73e66e4de4f29' },
      'linux-arm64': { asset: 'zizmor-aarch64-unknown-linux-gnu.tar.gz', sha256: 'aa487c792a7cbbe86e4f8dccd3b66de33b3b51813c090aaa0842d7ea08a3fc35' },
      'linux-x64': { asset: 'zizmor-x86_64-unknown-linux-gnu.tar.gz', sha256: '3e6a301c7a820a2501915f5a9de8c0486da82bdec7965f068477538a98743d43' },
    },
  },
];

export const ZIZMOR_ARGUMENTS: readonly string[] = ['--persona=pedantic', '--config', '.github/zizmor.yml', '--no-progress'];

export const actionlintArguments = (shellcheck: string): readonly string[] => ['-shellcheck', shellcheck, '-pyflakes='];

const PLATFORMS: Readonly<Record<string, Platform>> = {
  'darwin-arm64': 'darwin-arm64',
  'darwin-x64': 'darwin-x64',
  'linux-arm64': 'linux-arm64',
  'linux-x64': 'linux-x64',
};

export function currentPlatform(): Platform {
  const platform = PLATFORMS[`${process.platform}-${process.arch}`];
  if (platform === undefined) throw new Error(`no pinned workflow linters for ${process.platform}-${process.arch}; ${Object.keys(PLATFORMS).join(', ')} have them`);
  return platform;
}

export const toolPath = (pin: ToolPin): string => path.join(TOOLS_DIRECTORY, `${pin.name}-${pin.version}`, path.basename(pin.member));

export function toolNamed(name: ToolName): ToolPin {
  const pin = WORKFLOW_TOOLS.find(candidate => candidate.name === name);
  if (pin === undefined) throw new Error(`${name} is not a pinned workflow linter`);
  return pin;
}

async function verifiedArchive(pin: ToolPin, download: Download): Promise<Buffer> {
  const url = `${pin.release}/${download.asset}`;
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
  const archive = Buffer.from(await response.arrayBuffer());
  const digest = createHash('sha256').update(archive).digest('hex');
  if (digest !== download.sha256) throw new Error(`${url}: SHA-256 ${digest}, pinned ${download.sha256}; refusing it`);
  return archive;
}

function unpack(pin: ToolPin, archive: Buffer): void {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), `dockit-${pin.name}-`));
  try {
    fs.writeFileSync(path.join(scratch, 'archive.tar.gz'), archive);
    const tar = spawnSync('tar', ['-xzf', 'archive.tar.gz', pin.member], { cwd: scratch, encoding: 'utf-8' });
    if (tar.status !== 0) throw new Error(`tar could not unpack ${pin.member}: ${tar.stderr}`);
    fs.mkdirSync(path.dirname(toolPath(pin)), { recursive: true });
    fs.renameSync(path.join(scratch, pin.member), toolPath(pin));
    fs.chmodSync(toolPath(pin), 0o755);
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true });
  }
}

async function installed(pin: ToolPin, platform: Platform): Promise<string> {
  if (fs.existsSync(toolPath(pin))) return toolPath(pin);
  process.stderr.write(`fetching ${pin.name} ${pin.version} (${platform}), checked against its pinned SHA-256\n`);
  unpack(pin, await verifiedArchive(pin, pin.downloads[platform]));
  return toolPath(pin);
}

export async function ensureWorkflowTools(): Promise<Readonly<Record<ToolName, string>>> {
  const platform = currentPlatform();
  const [actionlint, shellcheck, zizmor] = await Promise.all([
    installed(toolNamed('actionlint'), platform),
    installed(toolNamed('shellcheck'), platform),
    installed(toolNamed('zizmor'), platform),
  ]);
  return { actionlint, shellcheck, zizmor };
}
