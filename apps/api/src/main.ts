import 'reflect-metadata';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import type { Env } from './config/env.schema';
import { setupApp } from './setup-app';

// Si falta una variable obligatoria, ConfigModule lanza al cargar AppModule con la lista de
// variables con problema y el proceso termina con código 1 (no llega a escuchar).
async function bootstrap(): Promise<void> {
  const app = await NestFactory.create(AppModule, { bufferLogs: true });
  setupApp(app);
  const port = app.get<ConfigService<Env, true>>(ConfigService).get('PORT', { infer: true });
  await app.listen(port, '0.0.0.0');
}

void bootstrap();
