import { access, copyFile, mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const root = new URL('./', import.meta.url);
const source = new URL('../docs/specs/data/', root);
const target = new URL('src/data/', root);
const tables = ['factions_and_geo.json', 'heroes_and_starters.json', 'troops_and_buildings.json', 'tech_tree.json', 'battle_cards.json', 'living_world_prompts.json'];
const hasSource = await access(source).then(() => true, error => {
  if (error.code === 'ENOENT') return false;
  throw error;
});
await mkdir(target, { recursive: true });
for (const name of tables) {
  if (hasSource) await copyFile(new URL(name, source), new URL(name, target));
  else await access(new URL(name, target));
}
if (!process.argv.includes('--sync-only')) {
  await build({
    absWorkingDir: fileURLToPath(root), entryPoints: ['src/index.js'],
    outfile: 'dist/elohia_panel.bundle.js', bundle: true, format: 'iife',
    globalName: 'ElohiaPanelBundle', charset: 'utf8', target: 'es2022',
    loader: { '.css': 'text', '.json': 'json' }, logLevel: 'info',
    minify: true
  });
}
