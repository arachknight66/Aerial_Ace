// Desktop shell: one full-screen window around the game, with the network shut off.
const { app, BrowserWindow, Menu, session } = require('electron');
const path = require('node:path');

app.commandLine.appendSwitch('force_high_performance_gpu'); // prefer the real GPU on hybrid laptops
app.commandLine.appendSwitch('ignore-gpu-blocklist');
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');

app.commandLine.appendSwitch('disable-component-update'); // nothing here may phone home
app.commandLine.appendSwitch('disable-background-networking');

const windowed = process.argv.includes('--windowed');

if (!app.requestSingleInstanceLock()) app.quit();
else app.whenReady().then(() => {
  Menu.setApplicationMenu(null);
  session.defaultSession.webRequest.onBeforeRequest((details, done) => done({ cancel: !/^(file|data|blob|devtools):/.test(details.url) }));

  const win = new BrowserWindow({
    width: 1280, height: 720, minWidth: 800, minHeight: 500, fullscreen: !windowed,
    title: 'Aerial Ace', backgroundColor: '#0c1522', icon: path.join(__dirname, 'icon.png'),
    webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false, backgroundThrottling: false, spellcheck: false },
  });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (event) => event.preventDefault());
  win.webContents.on('before-input-event', (event, key) => {
    if (key.type === 'keyDown' && key.key === 'F11') { win.setFullScreen(!win.isFullScreen()); event.preventDefault(); }
  });
  win.loadFile(path.join(__dirname, 'aerial-ace.html'), process.argv.includes('--smoke') ? { hash: 'test' } : {});
  app.on('second-instance', () => win.focus());
});
app.on('window-all-closed', () => app.quit());
