import { describe, expect, it } from 'vitest';
import { normalizeBrandKey, normalizeGtin, normalizeModelKey, searchTokens } from './normalization';

describe('normalizeBrandKey', () => {
  it.each([
    ['Samsung', 'samsung'],
    ['  SAMSUNG ', 'samsung'],
    ['Hewlett-Packard', 'hewlett packard'],
    ['Lénovo', 'lenovo'],
    ['L’Oréal', 'l oreal'],
  ])('%s → %s', (input, expected) => {
    expect(normalizeBrandKey(input)).toBe(expected);
  });

  it.each([null, undefined, '', '   ', 'Genérico', 'N/A', 'Sin marca', 'Otros'])(
    'no produce clave para %p',
    (input) => {
      expect(normalizeBrandKey(input)).toBeNull();
    },
  );
});

describe('normalizeModelKey', () => {
  it.each([
    ['RT38K5930S8', 'rt38k5930s8'],
    ['rt38k-5930 s8', 'rt38k5930s8'],
    ['IdeaPad 3 15ITL6', 'ideapad315itl6'],
    ['PAX 100x58x236', 'pax100x58x236'],
  ])('%s → %s', (input, expected) => {
    expect(normalizeModelKey(input)).toBe(expected);
  });

  it('las variantes de escritura de un mismo modelo dan la misma clave', () => {
    expect(normalizeModelKey('RT38K5930S8')).toBe(normalizeModelKey('rt38k 5930-s8'));
  });

  it.each([null, '', 'Genérico', 'XL', 'A1', 'Sin modelo'])('no produce clave para %p', (input) => {
    expect(normalizeModelKey(input)).toBeNull();
  });
});

describe('normalizeGtin', () => {
  it('acepta un EAN-13 válido y lo lleva a 14 dígitos', () => {
    expect(normalizeGtin('7501031311309')).toBe('07501031311309');
  });

  it('acepta un UPC-A con espacios', () => {
    expect(normalizeGtin('0 36000 29145 2')).toBe('00036000291452');
  });

  it('rechaza dígito verificador incorrecto', () => {
    expect(normalizeGtin('7501031311308')).toBeNull();
  });

  it.each([null, '', '123', '0000000000000'])('rechaza %p', (input) => {
    expect(normalizeGtin(input)).toBeNull();
  });
});

describe('searchTokens', () => {
  it('pliega tildes, quita palabras vacías y repetidas', () => {
    expect(searchTokens('Busco un armario de Melamína, armario blanco')).toEqual([
      'armario',
      'melamina',
      'blanco',
    ]);
  });
});
