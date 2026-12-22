import { execSync } from "node:child_process";
import { expect, test, type Page } from "@playwright/test";

const username = "admin";
const password = "family-capital-e2e";

async function choose(page: Page, testId: string, label: string) {
  await page.getByTestId(testId).click();
  await page.getByRole("option", { name: label }).click();
}

test.describe.configure({ mode: "serial" });

test("setup and login open the overview", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Первичная настройка" })).toBeVisible();
  await page.getByLabel("Имя пользователя").fill(username);
  await page.getByLabel("Пароль").fill(password);
  await page.getByRole("button", { name: "Создать доступ" }).click();
  await expect(page.getByRole("heading", { name: "Обзор" })).toBeVisible();

  await page.getByRole("button", { name: "Выйти" }).count();
  await page.goto("/settings");
  await page.getByRole("button", { name: "Выйти" }).click();
  await expect(page.getByRole("heading", { name: "Вход" })).toBeVisible();
  await page.getByLabel("Имя пользователя").fill(username);
  await page.getByLabel("Пароль").fill(password);
  await page.getByRole("button", { name: "Войти" }).click();
  await page.getByRole("link", { name: "Обзор" }).click();
  await expect(page.getByRole("heading", { name: "Обзор" })).toBeVisible();
});

test("dashboard and banks show seeded capital", async ({ page }) => {
  execSync("pnpm --filter @family-capital/api seed:demo", {
    cwd: new URL("../..", import.meta.url).pathname,
    env: {
      ...process.env,
      ENABLE_DEMO_SEED: "true",
      DATABASE_URL: "postgresql://postgres:postgres@127.0.0.1:5432/family_capital_e2e",
      SESSION_SECRET: "e2e-session-secret-value-32chars",
    },
    stdio: "inherit",
  });

  await page.goto("/");
  await page.getByLabel("Имя пользователя").fill(username);
  await page.getByLabel("Пароль").fill(password);
  await page.getByRole("button", { name: "Войти" }).click();
  await expect(page.getByTestId("total-capital")).toContainText("2 960 000,00");

  await page.getByRole("link", { name: "Банки" }).click();
  await expect(page.getByText("Северный банк")).toBeVisible();
  await expect(page.getByText("Городской банк")).toBeVisible();
  await expect(page.getByText("Банк на подключении")).toBeVisible();
  await page.getByText("Северный банк").click();
  await expect(page.getByText("Накопительный Северный")).toBeVisible();
  await expect(page.getByText("Вклад 3 месяца")).toBeVisible();
});

test("internal transfer does not change total capital", async ({ page }) => {
  await page.goto("/");
  await page.getByLabel("Имя пользователя").fill(username);
  await page.getByLabel("Пароль").fill(password);
  await page.getByRole("button", { name: "Войти" }).click();
  const before = await page.getByTestId("total-capital").innerText();

  await page.getByRole("link", { name: "Операции" }).click();
  await choose(page, "source-account", "Накопительный Северный");
  await choose(page, "destination-account", "Накопительный Марии");
  await page.getByTestId("operation-amount").fill("100000,00");
  await page.getByRole("button", { name: "Провести операцию" }).click();
  await expect(page.locator("[data-slot=card]").filter({ hasText: "100 000,00" }).filter({ hasText: "Перевод между своими счетами" }).first()).toBeVisible();

  await page.getByRole("link", { name: "Обзор" }).click();
  await expect(page.getByTestId("total-capital")).toHaveText(before);
});

test("reconciliation discrepancy is not applied silently", async ({ page }) => {
  await page.goto("/");
  await page.getByLabel("Имя пользователя").fill(username);
  await page.getByLabel("Пароль").fill(password);
  await page.getByRole("button", { name: "Войти" }).click();
  await page.getByRole("link", { name: "Операции" }).click();

  await choose(page, "recon-account", "Наличные");
  await page.getByTestId("recon-actual").fill("151000,00");
  await page.getByRole("button", { name: "Сверить" }).click();
  await expect(page.getByText("Расхождение: 1 000,00")).toBeVisible();

  await page.getByTestId("recon-reason").fill("Расхождение при проверке");
  await page.getByRole("button", { name: "Создать корректирующую операцию" }).click();
  await expect(page.getByText("Наличные: расхождение 1 000,00")).toBeVisible();
});

test("calendar shows the deposit maturity", async ({ page }) => {
  await page.goto("/");
  await page.getByLabel("Имя пользователя").fill(username);
  await page.getByLabel("Пароль").fill(password);
  await page.getByRole("button", { name: "Войти" }).click();
  await page.getByRole("link", { name: "Календарь" }).click();
  await page.getByRole("button", { name: "Год" }).click();
  await page.locator('input[type="date"]').fill("2027-02-01");
  await expect(page.getByText("Окончание: Вклад 3 месяца")).toBeVisible();
});

test("AI context export offers copy and downloads", async ({ page }) => {
  await page.goto("/");
  await page.getByLabel("Имя пользователя").fill(username);
  await page.getByLabel("Пароль").fill(password);
  await page.getByRole("button", { name: "Войти" }).click();
  await page.getByRole("link", { name: "AI-контекст" }).click();
  await expect(page.getByText("schemaVersion")).toBeVisible();
  await expect(page.locator("pre")).not.toContainText("password");

  await page.getByRole("button", { name: "Скопировать контекст для ChatGPT" }).click();
  await expect(page.getByText("Контекст скопирован.")).toBeVisible();

  const downloadJson = page.waitForEvent("download");
  await page.getByRole("button", { name: "Скачать JSON" }).click();
  expect((await downloadJson).suggestedFilename()).toBe("family-capital-context.json");

  const downloadMd = page.waitForEvent("download");
  await page.getByRole("button", { name: "Скачать Markdown" }).click();
  expect((await downloadMd).suggestedFilename()).toBe("family-capital-context.md");

  const downloadCsv = page.waitForEvent("download");
  await page.getByRole("button", { name: "Скачать CSV" }).click();
  expect((await downloadCsv).suggestedFilename()).toBe("family-capital-context.csv");
});
