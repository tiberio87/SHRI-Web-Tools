'use strict';

// Uso: node update-tool.js <programma>
// Cerca l'ultima release stabile e, se è più recente, riscrive versione e
// impronte in tools/<programma>.json. Lo usa .github/workflows/update-tools.yml.
const fs = require('node:fs');
const path = require('node:path');
const { isNewer } = require('../server/services/updates');

function updateTool(tool, release) {
  const version = String(release.tag_name || '').replace(/^v/, '');
  if (release.draft || release.prerelease || !/^\d+(\.\d+){1,3}$/.test(version) || release.tag_name !== `v${version}`) {
    throw new Error(`Release non riconosciuta: ${release.tag_name}`);
  }
  const assets = {};
  for (const [arch, { name }] of Object.entries(tool.assets)) {
    const fileName = name.replace('{version}', version);
    const asset = (release.assets || []).find((item) => item.name === fileName);
    const [, sha256] = /^sha256:([0-9a-f]{64})$/.exec(asset?.digest || '') || [];
    if (!sha256) {
      throw new Error(`Nella release ${release.tag_name} manca ${fileName} o la sua impronta`);
    }
    assets[arch] = { name, sha256 };
  }
  if (version === tool.version) {
    // Stessa versione, file diverso: va capito perché, non accettato in automatico.
    if (Object.keys(assets).some((arch) => assets[arch].sha256 !== tool.assets[arch].sha256)) {
      throw new Error(`I file della versione ${version} sono stati sostituiti dopo la pubblicazione`);
    }
    return null;
  }
  return isNewer(version, tool.version) ? { ...tool, version, assets } : null;
}

async function main([name]) {
  const file = path.join(__dirname, 'tools', `${name}.json`);
  const tool = JSON.parse(fs.readFileSync(file, 'utf8'));
  const headers = { accept: 'application/vnd.github+json', 'User-Agent': 'SHRI-Web-Tools' };
  if (process.env.GH_TOKEN) {
    headers.authorization = `Bearer ${process.env.GH_TOKEN}`;
  }
  const response = await fetch(`https://api.github.com/repos/${tool.repository}/releases/latest`, { headers });
  if (!response.ok) {
    throw new Error(`GitHub ha risposto ${response.status} per ${tool.repository}`);
  }
  const updated = updateTool(tool, await response.json());
  if (!updated) {
    console.log(`${name} ${tool.version} è già l'ultima versione`);
    return;
  }
  fs.writeFileSync(file, `${JSON.stringify(updated, null, 2)}\n`);
  console.log(`${name}: ${tool.version} -> ${updated.version}`);
  if (process.env.GITHUB_OUTPUT) {
    fs.appendFileSync(process.env.GITHUB_OUTPUT, `previous=${tool.version}\nversion=${updated.version}\nrepository=${tool.repository}\n`);
  }
}

if (require.main === module) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
}

module.exports = { updateTool };
