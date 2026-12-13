import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import './setup-env';

/**
 * Antes de los e2e: aplica las migraciones y el seed sobre la base de tests (la de docker
 * compose o la del servicio de CI). Así `prisma migrate deploy` se prueba en cada corrida.
 */
export default function globalSetup(): void {
  const cwd = resolve(__dirname, '..');
  const prisma = resolve(cwd, 'node_modules/.bin/prisma');
  execFileSync(prisma, ['migrate', 'deploy'], { cwd, stdio: 'pipe', env: process.env });
  execFileSync(prisma, ['db', 'seed'], { cwd, stdio: 'pipe', env: process.env });
}
