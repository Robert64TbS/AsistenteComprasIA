import { expect, test } from '@playwright/test';

test('chat: armario → resultados → refinar', async ({ page }) => {
  const email = `e2e-${String(Date.now())}@example.com`;
  await page.goto('/login?next=/chat');
  await page.getByRole('button', { name: /no tienes cuenta/i }).click();
  await page.getByLabel('Correo').fill(email);
  await page.getByLabel('Contraseña').fill('una-clave-larga-123');
  await page.getByRole('button', { name: 'Crear cuenta' }).click();
  await expect(page).toHaveURL(/\/chat/);

  const box = page.getByLabel('Mensaje');
  await box.fill('Busco un armario de hasta 800 soles');
  await box.press('Enter');
  await expect(page.getByRole('article').first()).toBeVisible({ timeout: 30_000 });

  // Refinar sin gastar IA: quitar el presupuesto desde los chips.
  const budgetChip = page.getByRole('button', { name: /quitar presupuesto/i });
  await expect(budgetChip).toBeVisible();
  await budgetChip.click();
  await expect(budgetChip).toBeHidden();

  // Refinar conversando.
  await box.fill('Que sea de melamina');
  await box.press('Enter');
  await expect(page.getByText('Que sea de melamina')).toBeVisible();
});
