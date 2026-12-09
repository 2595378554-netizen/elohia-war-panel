import { access, copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { build, transform } from 'esbuild';
import { bundleChecksum } from './src/core/panel_update.js';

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

const ABSENT = '\u0000';
const isPlain = v => v !== null && typeof v === 'object' && !Array.isArray(v);
function packJson(v) {
  if (Array.isArray(v)) {
    const items = v.map(packJson);
    if (items.length >= 3 && items.every(isPlain) && items.every(o => !Object.hasOwn(o, '__t'))) {
      const keys = [...new Set(items.flatMap(Object.keys))];
      if (keys.length >= 3) {
        const packed = { __t: keys, r: items.map(o => keys.map(k => (Object.hasOwn(o, k) ? o[k] : ABSENT))) };
        if (JSON.stringify(packed).length + 64 < JSON.stringify(items).length) return packed;
      }
    }
    return items;
  }
  if (isPlain(v)) return Object.fromEntries(Object.entries(v).map(([k, val]) => [k, packJson(val)]));
  return v;
}
const UNPACK_FN = 'const __u=v=>{if(Array.isArray(v))return v.map(__u);if(v&&typeof v==="object"){if(Array.isArray(v.__t)&&Array.isArray(v.r))return v.r.map(r=>{const o={};for(let i=0;i<v.__t.length;i++)if(r[i]!=="\\u0000")o[v.__t[i]]=__u(r[i]);return o});const o={};for(const k in v)o[k]=__u(v[k]);return o}return v};';

if (!process.argv.includes('--sync-only')) {
  const optimizeAssets = {
    name: 'optimize-assets',
    setup(b) {
      b.onLoad({ filter: /\.css$/ }, async args => {
        const raw = await readFile(args.path, 'utf8');
        const { code } = await transform(raw, { loader: 'css', minify: true });
        return { contents: code.trim(), loader: 'text' };
      });
      b.onLoad({ filter: /src[\\/]data[\\/][^\\/]+\.json$/ }, async args => {
        const data = JSON.parse(await readFile(args.path, 'utf8'));
        const packed = packJson(data);
        return { contents: UNPACK_FN + 'export default __u(' + JSON.stringify(packed) + ');', loader: 'js' };
      });
    }
  };
  const {version}=JSON.parse(await readFile(new URL('package.json',root),'utf8'));
  const marker='ELOHIA_RELEASE/'+version+'/________';
  const result=await build({
    absWorkingDir: fileURLToPath(root), entryPoints: ['src/index.js'],
    outfile: 'dist/elohia_panel.bundle.js', bundle: true, format: 'iife',
    globalName: 'ElohiaPanelBundle', charset: 'utf8', target: 'es2022',
    loader: { '.json': 'json' }, plugins: [optimizeAssets], logLevel: 'info',
    minify: true,write:false,define:{__ELOHIA_PANEL_RELEASE__:JSON.stringify(marker)}
  });
  const output=result.outputFiles[0],code=output.text.replace(/\r\n/g,'\n');
  if(code.split(marker).length!==2) throw Error('构建标识必须唯一');
  await mkdir(new URL('dist/',root),{recursive:true});
  await writeFile(output.path,code.replace(marker,marker.replace('________',bundleChecksum(code))));
}
