import {
  CATEGORY_PROFILES,
  armariosProfile,
  canSearch,
  detectProfile,
  genericProfile,
  laptopsProfile,
  missingCriteria,
  profileFor,
} from '../category-profiles';

describe('perfiles de categoría', () => {
  it('hay al menos 5 perfiles (4 propios + genérico) con prioridades únicas', () => {
    expect(CATEGORY_PROFILES.length + 1).toBeGreaterThanOrEqual(5);
    for (const profile of [...CATEGORY_PROFILES, genericProfile]) {
      const priorities = profile.criteria.map((c) => c.priority);
      expect(new Set(priorities).size).toBe(priorities.length);
      for (const key of profile.minCriteriaToSearch) {
        expect(profile.criteria.some((c) => c.key === key)).toBe(true);
      }
    }
  });

  it('una categoría sin perfil usa el genérico', () => {
    expect(profileFor('tecnologia/celulares')).toBe(genericProfile);
    expect(profileFor(undefined)).toBe(genericProfile);
    expect(profileFor('muebles/armarios')).toBe(armariosProfile);
  });

  it('detecta la categoría por palabras clave, sin importar tildes ni mayúsculas', () => {
    expect(detectProfile('Quiero un ROPERO para mi cuarto')).toBe(armariosProfile);
    expect(detectProfile('busco una portátil')).toBe(laptopsProfile);
    expect(detectProfile('quiero zapatillas')).toBeNull();
  });

  it('pregunta primero lo de mayor prioridad y deja de preguntarlo cuando ya está', () => {
    expect(missingCriteria(armariosProfile, { text: 'armario' }).map((c) => c.key)).toEqual([
      'budget',
      'width_cm',
      'material',
      'doors',
      'color',
    ]);
    const next = missingCriteria(armariosProfile, {
      text: 'armario',
      budget: { max: 800, currency: 'PEN' },
      attributes: [{ key: 'width_cm', op: 'lte', value: 120, importance: 'required' }],
    });
    expect(next.map((c) => c.key)).toEqual(['material', 'doors', 'color']);
  });

  it('se puede buscar con texto y los criterios mínimos', () => {
    expect(canSearch(armariosProfile, { text: 'armario' })).toBe(false);
    expect(
      canSearch(armariosProfile, { text: 'armario', budget: { max: 800, currency: 'PEN' } }),
    ).toBe(true);
    expect(
      canSearch(laptopsProfile, { text: 'laptop', budget: { max: 3000, currency: 'PEN' } }),
    ).toBe(false);
  });
});
