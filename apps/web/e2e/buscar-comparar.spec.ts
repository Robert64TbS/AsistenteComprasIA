import { expect, test } from '@playwright/test';

test('buscar → comparar → ir a la tienda', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('Buscar productos').fill('armario');
  await page.getByRole('button', { name: 'Buscar' }).click();
  await expect(page).toHaveURL(/\/catalogo\?q=armario/);

  const cards = page.getByRole('article');
  await expect(cards.first()).toBeVisible();
  await cards
    .nth(0)
    .getByRole('button', { name: /comparar/i })
    .click();
  await cards
    .nth(1)
    .getByRole('button', { name: /comparar/i })
    .click();

  await page.getByRole('link', { name: /Comparar/ }).click();
  await expect(page.getByRole('table', { name: 'Comparación de ofertas' })).toBeVisible();

  const storeLink = page.getByRole('link', { name: /^Ver en / }).first();
  await expect(storeLink).toHaveAttribute('target', '_blank');
  await expect(storeLink).toHaveAttribute('rel', /noopener/);
});
