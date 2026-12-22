'use strict';

// Uso: node download-tool.js <programma> <cartella>
// Scarica la versione fissata in tools/<programma>.json e la estrae, ma solo se
// l'impronta SHA-256 è quella attesa.
const { createHash } = require('node:crypto');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

function assetUrl(tool, arch) {
  const asset = tool.assets[arch];
  if (!asset) {
    throw new Error(`Architettura non supportata: ${arch}`);
  }
  const name = asset.name.replace('{version}', tool.version);
  return { url: `https://github.com/${tool.repository}/releases/download/v${tool.version}/${name}`, sha256: asset.sha256 };
}

async function download(tool, arch, { fetchImpl = fetch, attempts = 3, waitMs = 3000 } = {}) {
  const { url, sha256 } = assetUrl(tool, arch);
  let data;
  for (let attempt = 1; !data; attempt += 1) {
    try {
      const response = await fetchImpl(url);
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }
      data = Buffer.from(await response.arrayBuffer());
    } catch (error) {
      if (attempt >= attempts) {
        throw new Error(`Download non riuscito: ${url} (${error.message})`);
      }
      await new Promise((resolve) => setTimeout(resolve, waitMs));
    }
  }
  const actual = createHash('sha256').update(data).digest('hex');
  if (actual !== sha256) {
    throw new Error(`Impronta diversa da quella attesa per ${url}: ${actual}`);
  }
  return data;
}

async function main([name, target]) {
  const tool = JSON.parse(fs.readFileSync(path.join(__dirname, 'tools', `${name}.json`), 'utf8'));
  const data = await download(tool, process.arch);
  fs.mkdirSync(target, { recursive: true });
  execFileSync('tar', ['-xz', '-C', target], { input: data, stdio: ['pipe', 'inherit', 'inherit'] });
  console.log(`${name} ${tool.version}`);
}

if (require.main === module) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
}

module.exports = { assetUrl, download };
