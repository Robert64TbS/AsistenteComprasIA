import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../app.module';
import { FeedImportService } from '../modules/feed-import/feed-import.service';

/**
 * Importa feeds a mano: `pnpm --filter @asistente-compras/api feed:import [código...] [--force]`.
 * Sin códigos, importa todos los de `FEED_STORES`. Requiere haber compilado (`pnpm build`).
 */
async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const force = args.includes('--force');
  const codes = args.filter((arg) => !arg.startsWith('--'));
  const app = await NestFactory.createApplicationContext(AppModule, { logger: ['error', 'warn'] });
  try {
    const service = app.get(FeedImportService);
    const targets = codes.length ? codes : service.list().map((feed) => feed.code);
    if (!targets.length) {
      console.log('No hay feeds configurados (FEED_STORES está vacío).');
      return;
    }
    let failed = false;
    for (const code of targets) {
      const result = await service.importStore(code, { force });
      console.log(`${code}: ${JSON.stringify(result, null, 2)}`);
      if ('ok' in result && !result.ok) failed = true;
    }
    process.exitCode = failed ? 1 : 0;
  } finally {
    await app.close();
  }
}

void main();
