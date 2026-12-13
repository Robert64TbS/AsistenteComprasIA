import { extractPatch } from '../internal/demo-assistant';

describe('modo demo: extractPatch', () => {
  it('detecta categoría, presupuesto y ancho', () => {
    expect(extractPatch('Quiero un armario de hasta S/ 800, tengo 1.20 m de ancho', {})).toEqual({
      categorySlug: 'muebles/armarios',
      text: 'armario',
      budget: { max: 800, currency: 'PEN' },
      attributes: [{ key: 'width_cm', op: 'lte', value: 120, importance: 'required' }],
    });
  });

  it('entiende rangos y opciones del perfil', () => {
    const patch = extractPatch('entre 300 y 600 soles, de melamina y corredizas', {
      text: 'armario',
      categorySlug: 'muebles/armarios',
    });
    expect(patch.budget).toEqual({ min: 300, max: 600, currency: 'PEN' });
    expect(patch.attributes?.map((a) => [a.key, a.value])).toEqual([
      ['material', 'melamina'],
      ['doors', 'corredizas'],
    ]);
  });

  it('una cifra suelta responde a la pregunta del presupuesto', () => {
    expect(extractPatch('900', { text: 'armario' }).budget).toEqual({ max: 900, currency: 'PEN' });
  });

  it('quita una preferencia cuando ya no importa', () => {
    expect(
      extractPatch('no me importa el color', { text: 'armario', categorySlug: 'muebles/armarios' })
        .removeAttributes,
    ).toEqual(['color']);
  });

  it('sin categoría conocida usa el mensaje como texto de búsqueda', () => {
    expect(extractPatch('Hola, busco zapatillas para correr', {}).text).toBe(
      'zapatillas para correr',
    );
  });
});
