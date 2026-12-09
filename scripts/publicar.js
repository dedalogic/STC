const fs = require('node:fs');
fs.mkdirSync('public', { recursive: true });
for (const file of ['index.html', 'icon.png', 'manifest.json']) fs.copyFileSync(file, 'public/' + file);
