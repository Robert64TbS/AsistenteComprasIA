import { EventEmitter } from 'node:events';
import { Injectable, Logger } from '@nestjs/common';

type Listener<T> = (payload: T) => void | Promise<void>;

/**
 * Eventos de dominio en el mismo proceso (`offer.updated` → alertas de precio). Un listener
 * que falla se registra y no afecta a quien emitió el evento. Si más adelante se necesita
 * reparto entre procesos, se reemplaza por una cola sin tocar a los emisores.
 */
@Injectable()
export class DomainEventsService {
  private readonly logger = new Logger(DomainEventsService.name);
  private readonly emitter = new EventEmitter();

  emit(event: string, payload: unknown): void {
    this.emitter.emit(event, payload);
  }

  on<T>(event: string, listener: Listener<T>): () => void {
    const wrapped = (payload: T) => {
      Promise.resolve()
        .then(() => listener(payload))
        .catch((error: unknown) => {
          this.logger.error({ err: error, event }, 'Falló un listener de evento');
        });
    };
    this.emitter.on(event, wrapped);
    return () => this.emitter.off(event, wrapped);
  }
}
