import { describe, expect, it } from 'vitest';
import {
  convertUnit,
  normalizeBrandKey,
  normalizeColor,
  normalizeGtin,
  normalizeMaterial,
  normalizeModelKey,
  searchTokens,
} from './normalization';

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

describe('normalizeColor, normalizeMaterial y convertUnit', () => {
  it('unifica sinónimos de color', () => {
    expect(normalizeColor('Negra')).toBe('negro');
    expect(normalizeColor('BLACK')).toBe('negro');
    expect(normalizeColor('Inox')).toBe('acero inoxidable');
    expect(normalizeColor('Azul Marino')).toBe('azul marino');
    expect(normalizeColor('N/A')).toBeNull();
    expect(normalizeColor(null)).toBeNull();
  });

  it('unifica materiales', () => {
    expect(normalizeMaterial('Tablero melamínico')).toBe('melamina');
    expect(normalizeMaterial('Madera maciza')).toBe('madera');
    expect(normalizeMaterial('MDF')).toBe('mdf');
  });

  it('convierte unidades de la misma magnitud', () => {
    expect(convertUnit(1.2, 'm', 'cm')).toBe(120);
    expect(convertUnit(595, 'mm', 'cm')).toBe(59.5);
    expect(convertUnit(1, 'TB', 'GB')).toBe(1024);
    expect(convertUnit(500, 'g', 'kg')).toBe(0.5);
    expect(convertUnit(1, 'kg', 'cm')).toBeNull();
    expect(convertUnit(1, 'pies', 'cm')).toBeNull();
  });
});
