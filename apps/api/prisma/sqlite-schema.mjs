// Makes prisma/sqlite/schema.prisma from prisma/schema.prisma for local testing on SQLite:
// provider "sqlite" and no PostgreSQL column types (@db.*). Run by `npm run local:setup`.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const src = readFileSync(join(here, 'schema.prisma'), 'utf8');
const out = src
  .replace(/provider\s*=\s*"postgresql"/, 'provider = "sqlite"')
  .replace(/ @db\.[A-Za-z]+(\([^)]*\))?/g, '')
  // SQLite: a JSON default must be a quoted SQL literal
  .replace(/@default\("(\{\}|\[\])"\)/g, (_m, v) => `@default(dbgenerated("'${v}'"))`)
  .replace(/output\s*=\s*"\.\.\/src\/generated\/prisma"/, 'output   = "../../src/generated/prisma"');
mkdirSync(join(here, 'sqlite'), { recursive: true });
writeFileSync(join(here, 'sqlite', 'schema.prisma'), `// GENERATED from ../schema.prisma by sqlite-schema.mjs. Do not edit.\n${out}`);
console.log('Wrote prisma/sqlite/schema.prisma');
