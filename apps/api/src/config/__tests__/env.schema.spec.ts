import { validateEnv } from '../env.schema';

const validEnv = {
  DATABASE_URL: 'postgresql://postgres:secreto@localhost:5432/asistente',
  REDIS_URL: 'redis://localhost:6379',
  CORS_ORIGIN: 'http://localhost:5173',
};

describe('validateEnv', () => {
  it('acepta una configuración mínima y aplica valores por defecto', () => {
    const env = validateEnv(validEnv);
    expect(env.NODE_ENV).toBe('development');
    expect(env.PORT).toBe(3000);
    expect(env.CORS_ORIGIN).toEqual(['http://localhost:5173']);
    expect(env.THROTTLE_LIMIT).toBe(100);
  });

  it.each(['DATABASE_URL', 'REDIS_URL', 'CORS_ORIGIN'])('impide arrancar si falta %s', (name) => {
    const env = Object.fromEntries(Object.entries(validEnv).filter(([key]) => key !== name));
    expect(() => validateEnv(env)).toThrow(name);
  });

  it('trata una variable vacía como ausente', () => {
    expect(() => validateEnv({ ...validEnv, DATABASE_URL: '  ' })).toThrow('DATABASE_URL');
  });

  it('rechaza una DATABASE_URL que no es de Postgres', () => {
    expect(() => validateEnv({ ...validEnv, DATABASE_URL: 'mysql://localhost/x' })).toThrow(
      'DATABASE_URL',
    );
  });

  it('no incluye valores de las variables en el mensaje de error', () => {
    let message = '';
    try {
      validateEnv({ ...validEnv, REDIS_URL: 'http://usuario:clave-secreta@host' });
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toContain('REDIS_URL');
    expect(message).not.toContain('clave-secreta');
  });

  it('separa varios orígenes de CORS', () => {
    const env = validateEnv({
      ...validEnv,
      CORS_ORIGIN: 'http://localhost:5173, https://app.example.com',
    });
    expect(env.CORS_ORIGIN).toEqual(['http://localhost:5173', 'https://app.example.com']);
  });

  it('rechaza un origen de CORS inválido', () => {
    expect(() => validateEnv({ ...validEnv, CORS_ORIGIN: '*' })).toThrow('CORS_ORIGIN');
  });
});
