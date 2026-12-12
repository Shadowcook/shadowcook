import { readFile, readdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { build } from 'esbuild';

const outputFile = process.argv[2];
const bundle = await build({
  entryPoints: ['apps/api/src/clone-database-administrator.ts'],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  external: ['pg-native'],
  legalComments: 'inline',
  metafile: true,
  write: false,
});

const dependencies = new Set();
for (const input of Object.keys(bundle.metafile.inputs)) {
  const packagePath = input.match(/^(.*\/node_modules\/(?:@[^/]+\/)?[^/]+)\//u);
  if (packagePath) dependencies.add(resolve(packagePath[1]));
}

const notices = [];
for (const directory of [...dependencies].sort()) {
  const manifest = JSON.parse(await readFile(join(directory, 'package.json'), 'utf8'));
  notices.push(`${manifest.name} ${manifest.version} (${manifest.license})`);
  const files = await readdir(directory);
  for (const file of files.filter((name) => /^(?:licen[cs]e|copying|notice)(?:\.|$)/iu.test(name)).sort()) {
    notices.push(await readFile(join(directory, file), 'utf8'));
  }
}

const noticeComments = notices.join('\n\n').split('\n').map((line) => `// ${line}`);
await writeFile(outputFile, `${noticeComments.join('\n')}\n\n${bundle.outputFiles[0].text}`);
