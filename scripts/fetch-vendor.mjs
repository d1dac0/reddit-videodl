// Downloads ffmpeg.wasm into reddit-video-downloader/vendor/, which the
// extension needs to merge a Reddit video with its sound.
//
//   node scripts/fetch-vendor.mjs
//
// Needs Node 18 or newer and nothing else. The packages are pinned and checked
// against npm's published sha512 before anything is written.
import { createHash } from 'node:crypto';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';

const VENDOR = join(dirname(fileURLToPath(import.meta.url)), '..', 'reddit-video-downloader', 'vendor');

const PACKAGES = [
  {
    // The JavaScript wrapper (MIT).
    url: 'https://registry.npmjs.org/@ffmpeg/ffmpeg/-/ffmpeg-0.12.15.tgz',
    integrity:
      'sha512-1C8Obr4GsN3xw+/1Ww6PFM84wSQAGsdoTuTWPOj2OizsRDLT4CXTaVjPhkw6ARyDus1B9X/L2LiXHqYYsGnRFw==',
    dest: 'ffmpeg',
    want: (path) => /^package\/dist\/esm\/[^/]+\.js$/.test(path),
  },
  {
    // ffmpeg itself, compiled to WebAssembly (GPL-2.0-or-later).
    url: 'https://registry.npmjs.org/@ffmpeg/core/-/core-0.12.10.tgz',
    integrity:
      'sha512-dzNplnn2Nxle2c2i2rrDhqcB19q9cglCkWnoMTDN9Q9l3PvdjZWd1HfSPjCNWc/p8Q3CT+Es9fWOR0UhAeYQZA==',
    dest: 'core',
    want: (path) => /^package\/dist\/esm\/ffmpeg-core\.(js|wasm)$/.test(path),
  },
];

// Yields { path, data } for every regular file in an uncompressed tar archive.
function* tarFiles(tar) {
  const text = (start, end) => {
    const raw = tar.subarray(start, end);
    const nul = raw.indexOf(0);
    return raw.subarray(0, nul === -1 ? raw.length : nul).toString('utf8');
  };
  for (let pos = 0; pos + 512 <= tar.length; ) {
    const name = text(pos, pos + 100);
    if (!name) break; // end-of-archive padding
    const size = parseInt(text(pos + 124, pos + 136).trim() || '0', 8);
    const type = text(pos + 156, pos + 157);
    const prefix = text(pos + 345, pos + 500);
    const data = tar.subarray(pos + 512, pos + 512 + size);
    if (type === '0' || type === '') {
      yield { path: prefix ? `${prefix}/${name}` : name, data };
    }
    pos += 512 + Math.ceil(size / 512) * 512;
  }
}

for (const pkg of PACKAGES) {
  process.stdout.write(`${basename(pkg.url)}: downloading… `);
  const res = await fetch(pkg.url);
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${pkg.url}`);
  const tgz = Buffer.from(await res.arrayBuffer());

  const got = 'sha512-' + createHash('sha512').update(tgz).digest('base64');
  if (got !== pkg.integrity) {
    throw new Error(`Checksum mismatch for ${pkg.url}\n  expected ${pkg.integrity}\n  got      ${got}`);
  }

  const dir = join(VENDOR, pkg.dest);
  await rm(dir, { recursive: true, force: true });
  await mkdir(dir, { recursive: true });
  let count = 0;
  for (const { path, data } of tarFiles(gunzipSync(tgz))) {
    if (!pkg.want(path)) continue;
    await writeFile(join(dir, basename(path)), data);
    count++;
  }
  if (!count) throw new Error(`No files matched in ${pkg.url}`);
  console.log(`${count} files -> vendor/${pkg.dest}/`);
}
console.log('Done. Reload the extension at chrome://extensions.');
