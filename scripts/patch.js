import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// A source checkout or unpacked tarball is outside DSH's package search path.
const host = fileURLToPath(new URL('../src/host.js', import.meta.url)).replaceAll('\\', '/');
const patch = new URL('../.whaledock.local.yml', import.meta.url);
writeFileSync(patch, `- insert:
    - id: whaledock
      name: ${JSON.stringify(host)}
`);
