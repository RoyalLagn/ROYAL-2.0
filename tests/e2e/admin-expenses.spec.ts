import { expect, test } from '@playwright/test';
import { installMockAppUser } from './helpers/mockAppUser';

test('admin records and edits a monthly expense using a suggested custom category', async ({ page }) => {
  await installMockAppUser(page, 'admin');
  const url = process.env.EXPO_PUBLIC_SUPABASE_URL!;
  let rows: any[] = [];
  let category: any = null;
  await page.route(`${url}/rest/v1/**`, async route => {
    const request = route.request(), parsed = new URL(request.url());
    const table = parsed.pathname.split('/').pop();
    let body: unknown;
    if (table === 'finance_categories') {
      if (request.method() === 'POST') category = { ...request.postDataJSON(), id: 'expense-category' };
      body = parsed.searchParams.has('ilike') || parsed.searchParams.has('name') || request.method() === 'POST' ? category : category ? [category] : [];
    } else if (table === 'finance_transactions') {
      if (request.method() === 'POST') rows = [{ ...request.postDataJSON(), id: 'test-expense', status: 'recorded', created_at: new Date().toISOString() }];
      if (request.method() === 'PATCH') rows = [{ ...rows[0], ...request.postDataJSON() }];
      body = request.method() === 'GET' ? rows : { id: 'test-expense' };
    } else if (['finance_budgets', 'finance_monthly_closures'].includes(table!)) body = null;
    else if (['finance_tax_records', 'finance_scenarios'].includes(table!)) body = [];
    else return route.fallback();
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
  });
  await page.goto('/AdminExpenses');
  await expect(page.getByText('No expense recorded', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Add expense', exact: true }).click();
  await page.getByText('Workers payments', { exact: true }).click();
  await page.getByLabel('Amount', { exact: true }).fill('2500');
  await page.getByRole('button', { name: 'Save expense', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Edit expense' })).toBeVisible();
  expect(rows[0]).toMatchObject({ amount: 2500, direction: 'expense', category_id: 'expense-category', source: 'manual' });
  await page.getByRole('button', { name: 'Edit expense' }).click();
  await page.getByLabel('Amount', { exact: true }).fill('3000');
  await page.getByRole('button', { name: 'Save expense', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Edit expense' })).toBeVisible();
  await expect.poll(() => rows[0].amount).toBe(3000);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: 'artifacts/admin-expenses-new-mobile.png', fullPage: true });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
