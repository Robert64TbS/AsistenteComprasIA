import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type Redis from 'ioredis';
import { DomainError } from '../../../common/errors/domain-error';
import { REDIS_CLIENT } from '../../../infrastructure/redis/redis.constants';

/** Un turno no debería durar más; si el proceso muere, el candado caduca solo. */
const LOCK_TTL_MS = 120_000;
const RELEASE_SCRIPT = `if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end`;

/**
 * Un solo turno a la vez por conversación (dos pestañas mandando mensajes a la vez
 * desordenarían el historial y los criterios). Candado en Redis para que valga entre instancias.
 */
@Injectable()
export class TurnLock {
  constructor(@Inject(REDIS_CLIENT) private readonly redis: Redis) {}

  /** Devuelve la función que libera el candado. 409 si ya hay un turno en curso. */
  async acquire(conversationId: string): Promise<() => Promise<void>> {
    const key = `chat:lock:${conversationId}`;
    const token = randomUUID();
    const ok = await this.redis.set(key, token, 'PX', LOCK_TTL_MS, 'NX');
    if (ok !== 'OK') {
      throw new DomainError(
        'CONVERSATION_BUSY',
        'El asistente todavía está respondiendo en esta conversación',
        HttpStatus.CONFLICT,
      );
    }
    return async () => {
      await this.redis.eval(RELEASE_SCRIPT, 1, key, token);
    };
  }
}
