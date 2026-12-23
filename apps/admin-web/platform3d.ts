import { cpSync, createReadStream, readFileSync, statSync } from 'node:fs';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Plugin } from 'vite';

const frontend = fileURLToPath(new URL('../desktop/frontend/', import.meta.url));
const types: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.json': 'application/json',
  '.webp': 'image/webp', '.jpg': 'image/jpeg', '.png': 'image/png', '.svg': 'image/svg+xml' };

/** The admin shows the same model library and scenes as the applications, from the same files. */
export default function platform3d(): Plugin {
  // What only members may see is left out, as in the applications.
  const members = new Set((JSON.parse(readFileSync(join(frontend, 'knowledge-member-tiers.json'), 'utf8')) as { full: string[] }).full
    .map(name => normalize(`visual-v62/${name}`)));
  let target = '';
  return {
    name: 'platform-3d',
    configResolved(config) { target = join(config.root, config.build.outDir); },
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        const name = normalize(decodeURIComponent((request.url ?? '').split('?')[0]!)).slice(1);
        if (!/^(models3d|visual-v62)[\\/]/.test(name) || members.has(name)) return next();
        const file = join(frontend, 'public', name);
        if (!statSync(file, { throwIfNoEntry: false })?.isFile()) return next();
        response.setHeader('Content-Type', types[extname(file)] ?? 'application/octet-stream');
        createReadStream(file).pipe(response);
      });
    },
    writeBundle() {
      const source = join(frontend, 'public') + sep;
      for (const folder of ['models3d', 'visual-v62']) {
        cpSync(source + folder, join(target, folder), { recursive: true, filter: file => !members.has(file.slice(source.length)) });
      }
    },
  };
}
