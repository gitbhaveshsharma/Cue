// Run with: electron scripts/check-startup.cjs
const { app, BrowserWindow, ipcMain } = require('electron');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'screen-helper-startup-'));
app.setPath('userData', dataDir);
delete process.env.OVERLAY_DEV_SERVER;

const timeout = setTimeout(() => {
  console.error('Startup check failed: renderer did not initialize.');
  app.exit(1);
}, 25000);

ipcMain.on('ocr:ready', () => {
  setTimeout(async () => {
    try {
      const window = BrowserWindow.getAllWindows()[0];
      const rendered = window && await window.webContents.executeJavaScript(
        'Boolean(document.querySelector("main.panel"))'
      );
      const ok = Boolean(rendered && window.isVisible() && window.isContentProtected());
      console.log(ok ? 'Startup check passed: overlay rendered and visible.' : 'Startup check failed: overlay not visible or rendered.');
      clearTimeout(timeout);
      app.exit(ok ? 0 : 1);
    } catch {
      clearTimeout(timeout);
      app.exit(1);
    }
  }, 500);
});

require(process.argv[2] ? path.resolve(process.argv[2]) : '../dist/main/index.js');
