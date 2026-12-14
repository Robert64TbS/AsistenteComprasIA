import { validateEnv } from '../env.schema';

const validEnv = {
  DATABASE_URL: 'postgresql://postgres:secreto@localhost:5432/asistente',
  REDIS_URL: 'redis://localhost:6379',
  CORS_ORIGIN: 'http://localhost:5173',
  JWT_ACCESS_SECRET: 'x'.repeat(32),
};

describe('validateEnv', () => {
  it('acepta una configuración mínima y aplica valores por defecto', () => {
    const env = validateEnv(validEnv);
    expect(env.NODE_ENV).toBe('development');
    expect(env.PORT).toBe(3000);
    expect(env.CORS_ORIGIN).toEqual(['http://localhost:5173']);
    expect(env.THROTTLE_LIMIT).toBe(100);
    expect(env.TRUST_PROXY).toBe(0);
  });

  it('acepta TRUST_PROXY para producción detrás de un proxy y rechaza valores absurdos', () => {
    expect(validateEnv({ ...validEnv, TRUST_PROXY: '1' }).TRUST_PROXY).toBe(1);
    expect(() => validateEnv({ ...validEnv, TRUST_PROXY: '20' })).toThrow('TRUST_PROXY');
  });

  it.each(['DATABASE_URL', 'REDIS_URL', 'CORS_ORIGIN', 'JWT_ACCESS_SECRET'])(
    'impide arrancar si falta %s',
    (name) => {
      const env = Object.fromEntries(Object.entries(validEnv).filter(([key]) => key !== name));
      expect(() => validateEnv(env)).toThrow(name);
    },
  );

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

  it('exige un JWT_ACCESS_SECRET de al menos 32 caracteres', () => {
    expect(() => validateEnv({ ...validEnv, JWT_ACCESS_SECRET: 'corto' })).toThrow(
      'al menos 32 caracteres',
    );
  });

  it('interpreta COOKIE_SECURE como booleano ("false" no es true)', () => {
    expect(validateEnv({ ...validEnv, COOKIE_SECURE: 'false' }).COOKIE_SECURE).toBe(false);
    expect(validateEnv({ ...validEnv, COOKIE_SECURE: 'true' }).COOKIE_SECURE).toBe(true);
    expect(validateEnv(validEnv).COOKIE_SECURE).toBeUndefined();
  });

  describe('IA', () => {
    it('usa el proveedor fake por defecto fuera de producción', () => {
      const env = validateEnv(validEnv);
      expect(env.AI_PROVIDER).toBe('fake');
      expect(env.AI_MAX_OUTPUT_TOKENS).toBe(4096);
      expect(env.AI_PRICING_JSON).toEqual({});
    });

    it('trata las variables vacías del .env como no definidas', () => {
      const env = validateEnv({
        ...validEnv,
        AI_EFFORT: '',
        OPENAI_MODEL: '  ',
        AI_PRICING_JSON: '',
      });
      expect(env.AI_EFFORT).toBeUndefined();
      expect(env.OPENAI_MODEL).toBeUndefined();
    });

    it('rechaza el proveedor fake en producción', () => {
      expect(() => validateEnv({ ...validEnv, NODE_ENV: 'production' })).toThrow(
        'AI_PROVIDER=fake no está permitido en producción',
      );
    });

    it.each([
      ['openai', 'OPENAI_API_KEY'],
      ['anthropic', 'ANTHROPIC_MODEL'],
    ])('con AI_PROVIDER=%s exige %s', (provider, missing) => {
      expect(() => validateEnv({ ...validEnv, AI_PROVIDER: provider, OPENAI_API_KEY: '' })).toThrow(
        missing,
      );
    });

    it('acepta la configuración completa de un proveedor', () => {
      const env = validateEnv({
        ...validEnv,
        AI_PROVIDER: 'anthropic',
        ANTHROPIC_API_KEY: 'clave',
        ANTHROPIC_MODEL: 'modelo-principal',
        AI_PRICING_JSON: '{"modelo-principal":{"input":1,"output":5}}',
      });
      expect(env.ANTHROPIC_MODEL_CHEAP).toBeUndefined();
      expect(env.AI_PRICING_JSON).toEqual({ 'modelo-principal': { input: 1, output: 5 } });
    });

    it('rechaza un AI_PRICING_JSON mal formado', () => {
      expect(() => validateEnv({ ...validEnv, AI_PRICING_JSON: '{nope' })).toThrow(
        'AI_PRICING_JSON',
      );
    });
  });
});
