// Builds the desktop downloads: a Linux tar.gz and a Windows zip, both x64.
import { packager } from '@electron/packager';
import { execFileSync } from 'node:child_process';
import { cp, mkdir, rm, writeFile, rename, chmod, readFile } from 'node:fs/promises';

const { version } = JSON.parse(await readFile('package.json', 'utf8'));
const electronVersion = JSON.parse(await readFile('node_modules/electron/package.json', 'utf8')).version;
const app = 'release/app';
await rm('release', { recursive: true, force: true });
await mkdir(app, { recursive: true });
await cp('dist/aerial-ace.html', `${app}/aerial-ace.html`);
await cp('desktop/main.cjs', `${app}/main.cjs`);
await cp('desktop/icon.png', `${app}/icon.png`);
await writeFile(`${app}/package.json`, JSON.stringify({ name: 'aerial-ace', productName: 'Aerial Ace', version, main: 'main.cjs' }));

const common = { dir: app, out: 'release', arch: 'x64', asar: true, prune: false, electronVersion, appVersion: version, name: 'Aerial Ace' };
const [linux] = await packager({ ...common, platform: 'linux', executableName: 'aerial-ace-bin' });
const [windows] = await packager({
  ...common, platform: 'win32', executableName: 'Aerial Ace', icon: 'desktop/icon.ico',
  win32metadata: { CompanyName: 'Aerial Ace', FileDescription: 'Aerial Ace', ProductName: 'Aerial Ace' },
});

await cp('desktop/launch.sh', `${linux}/aerial-ace`);
await chmod(`${linux}/aerial-ace`, 0o755);
await rename(linux, 'release/aerial-ace-linux');
await rename(windows, 'release/aerial-ace-windows');
execFileSync('tar', ['-czf', 'aerial-ace-linux-x64.tar.gz', 'aerial-ace-linux'], { cwd: 'release' });
execFileSync('zip', ['-qr', 'aerial-ace-windows-x64.zip', 'aerial-ace-windows'], { cwd: 'release' });
console.log('release/aerial-ace-linux-x64.tar.gz\nrelease/aerial-ace-windows-x64.zip');
