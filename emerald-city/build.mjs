// Bundles src/main.js with three.js into dist/, and emits:
//   dist/game.js            – the bundle
//   dist/emerald-city.html  – single self-contained file (double-click to play)
//   dist/artifact.html      – body-only page that loads ./game.js (for hosted publishing)
import { build, context } from 'esbuild';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';

const serve = process.argv.includes('--serve');
const opts = {
  entryPoints: ['src/main.js'], bundle: true, format: 'esm', outfile: 'dist/game.js',
  minify: !serve, sourcemap: serve ? 'inline' : false, target: 'es2020', legalComments: 'none',
};
mkdirSync('dist', { recursive: true });

function emitHtml() {
  const page = readFileSync('page.html', 'utf8');
  const js = readFileSync('dist/game.js', 'utf8').replace(/<\/script/g, '<\\/script');
  const head = '<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">\n';
  writeFileSync('dist/emerald-city.html', head + page.replace('<!--SCRIPT-->', '<script type="module">\n' + js + '\n</script>') + '\n</html>\n');
  writeFileSync('dist/artifact.html', page.replace('<!--SCRIPT-->', '<script type="module" src="./game.js"></script>'));
  writeFileSync('dist/index.html', head + page.replace('<!--SCRIPT-->', '<script type="module" src="./game.js"></script>') + '\n</html>\n');
}

if (serve) {
  const ctx = await context({ ...opts, plugins: [{ name: 'html', setup(b) { b.onEnd(() => { try { emitHtml(); } catch (e) { console.error(e); } }); } }] });
  await ctx.watch();
  const { port } = await ctx.serve({ servedir: 'dist', port: 5173 });
  console.log(`Emerald City dev server: http://localhost:${port}/`);
} else {
  await build(opts);
  emitHtml();
  console.log('built dist/game.js, dist/emerald-city.html, dist/artifact.html');
}
