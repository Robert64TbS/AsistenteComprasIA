import { describe, expect, it } from 'vitest';
import { SseParser } from './sse';

describe('SseParser', () => {
  it('arma eventos que llegan cortados entre chunks', () => {
    const parser = new SseParser();
    expect(parser.push('event: status\ndata: {"type":"sta')).toEqual([]);
    expect(parser.push('tus","stage":"searching"}\n\ndata: {"type":"done"}\n\n')).toEqual([
      { type: 'status', stage: 'searching' },
      { type: 'done' },
    ]);
  });

  it('acepta \\r\\n y descarta JSON roto o eventos que no pasan el esquema', () => {
    const parser = new SseParser();
    expect(
      parser.push('data: {roto\r\n\r\ndata: {"type":"inventado"}\n\ndata: {"type":"done"}\r\n\r\n'),
    ).toEqual([{ type: 'done' }]);
  });
});
