const fs = require('node:fs');
const path = require('node:path');

const source = path.resolve(__dirname, '../src/main/services/phoneRemote/template.html');
const target = path.resolve(__dirname, '../dist/main/services/phoneRemote/template.html');
fs.mkdirSync(path.dirname(target), { recursive: true });
fs.copyFileSync(source, target);
