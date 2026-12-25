import { createHash, randomUUID } from "node:crypto";
import { mkdir, writeFile, readFile } from "node:fs/promises";
import { resolve } from "node:path";
import Fastify, { type FastifyReply } from "fastify";
import cookie from "@fastify/cookie";
import cors from "@fastify/cors";
import multipart from "@fastify/multipart";
import rateLimit from "@fastify/rate-limit";
import swagger from "@fastify/swagger";
import swaggerUi from "@fastify/swagger-ui";
import {
  accountSchema,
  bankSchema,
  closeAccountSchema,
  eventSchema,
  familyMemberSchema,
  loginSchema,
  operationCreateSchema,
  parseMinor,
  reconciliationSchema,
} from "@family-capital/shared";
import * as oidc from "openid-client";
import { prisma } from "./db.js";
import { env } from "./env.js";
import { HttpError } from "./http.js";
import {
  audit,
  createSession,
  requireAuth,
  requireWrite,
  resolveAuth,
  SESSION_COOKIE,
  setSessionCookie,
} from "./auth.js";
import { randomToken, safeEqual, sha256, signPayload } from "./crypto.js";
import { getOidcConfig, oidcConfigured } from "./oidc.js";
import { devLoginEnabled, devLoginMatches } from "./dev-login.js";
import { accountBalanceMinor, balancesByAccount } from "./balances.js";
import { confirmPlanned, createOperation, reverseOperation } from "./journal-service.js";
import { accountDto, bankDto, memberDto, operationDto, reconciliationDto } from "./serialize.js";
import { calendarItems, dashboard, insuranceFrom, loadPortfolio, serializeGroup } from "./analytics.js";
import { buildAiContext, contextToCsv, contextToMarkdown } from "./ai-context.js";
import { exportBackup, previewBackup, restoreBackup } from "./backup.js";
import { formatDateOnly, parseDateOnly, todayUtc } from "./dates.js";
import { weightedRateBps } from "@family-capital/shared";

export async function buildApp() {
  const app = Fastify({ logger: env.nodeEnv !== "test" });

  await app.register(cookie);
  await app.register(cors, {
    origin: env.webOrigin,
    credentials: true,
  });
  await app.register(multipart, { limits: { fileSize: 8 * 1024 * 1024 } });
  await app.register(rateLimit, { global: false });
  await app.register(swagger, {
    openapi: {
      info: { title: "Family Capital API", version: "0.1.0" },
    },
  });
  await app.register(swaggerUi, { routePrefix: "/api/docs" });

  app.setErrorHandler((error, _request, reply) => {
    if (error instanceof HttpError) {
      return reply.status(error.statusCode).send({ error: { code: error.code, message: error.message } });
    }
    if (error && typeof error === "object" && "issues" in error) {
      const issues = (error as { issues: { path: (string | number)[]; message: string }[] }).issues;
      const first = issues[0];
      const detail = first ? `${first.path.join(".")}: ${first.message}` : "Проверьте заполнение полей";
      return reply.status(400).send({
        error: { code: "VALIDATION", message: detail },
      });
    }
    const status = typeof error === "object" && error && "statusCode" in error ? Number(error.statusCode) : 500;
    requestLog(error);
    return reply.status(status >= 400 ? status : 500).send({
      error: {
        code: "INTERNAL",
        message: status === 429 ? "Слишком много запросов" : "Внутренняя ошибка сервера",
      },
    });
  });

  app.addHook("preHandler", async (request) => {
    request.auth = (await resolveAuth(request)) ?? undefined;
  });

  app.get("/api/health", async () => {
    await prisma.$queryRaw`SELECT 1`;
    return { ok: true };
  });

  app.get("/api/v1/auth/status", async (request) => {
    return {
      authenticated: Boolean(request.auth),
      csrfToken: request.auth?.csrfToken ?? null,
      oidcConfigured: oidcConfigured(),
      devLoginEnabled: devLoginEnabled(),
      loginPath: "/api/v1/auth/login",
    };
  });

  app.get(
    "/api/v1/auth/login",
    { config: { rateLimit: { max: 20, timeWindow: "15 minutes" } } },
    async (_request, reply) => {
      if (!oidcConfigured()) {
        return reply.redirect("/?authError=not-configured");
      }
      const config = await getOidcConfig();
      const codeVerifier = oidc.randomPKCECodeVerifier();
      const codeChallenge = await oidc.calculatePKCECodeChallenge(codeVerifier);
      const state = oidc.randomState();
      const nonce = oidc.randomNonce();
      const redirectTo = oidc.buildAuthorizationUrl(config, {
        redirect_uri: env.authentikRedirectUri,
        scope: "openid profile email",
        code_challenge: codeChallenge,
        code_challenge_method: "S256",
        state,
        nonce,
      });
      setOidcCookie(reply, { state, nonce, codeVerifier });
      return reply.redirect(redirectTo.href);
    },
  );

  app.post(
    "/api/v1/auth/login",
    { config: { rateLimit: { max: 10, timeWindow: "15 minutes" } } },
    async (request, reply) => {
      if (!devLoginEnabled()) {
        return reply.status(404).send({
          error: { code: "NOT_FOUND", message: "Вход по паролю недоступен" },
        });
      }
      const body = loginSchema.parse(request.body);
      if (!devLoginMatches(body.username, body.password)) {
        throw new HttpError(401, "BAD_CREDENTIALS", "Неверное имя или пароль");
      }
      const username = process.env.AUTH_DEV_USERNAME?.trim() ?? body.username;
      const user = await prisma.user.upsert({
        where: { username },
        update: {},
        create: { username },
      });
      const session = await createSession(user.id);
      setSessionCookie(reply, session.token);
      await audit(user.id, "login", "user", user.id);
      return { csrfToken: session.csrfToken, username: user.username };
    },
  );

  app.get("/api/v1/auth/callback", async (request, reply) => {
    const pending = readOidcCookie(request.cookies[OIDC_COOKIE]);
    reply.clearCookie(OIDC_COOKIE, { path: "/api/v1/auth" });
    if (!pending) return reply.redirect("/?authError=state");
    try {
      const config = await getOidcConfig();
      const currentUrl = new URL(request.url, env.authentikRedirectUri);
      const tokens = await oidc.authorizationCodeGrant(config, currentUrl, {
        pkceCodeVerifier: pending.codeVerifier,
        expectedState: pending.state,
        expectedNonce: pending.nonce,
      });
      const claims = tokens.claims();
      if (!claims?.sub || !tokens.access_token) {
        return reply.redirect("/?authError=token");
      }
      const profile = await oidc.fetchUserInfo(config, tokens.access_token, claims.sub);
      const user = await mapAuthentikUser({
        subject: claims.sub,
        username: stringClaim(profile.preferred_username) ?? stringClaim(claims.preferred_username) ?? claims.sub,
      });
      const session = await createSession(user.id);
      setSessionCookie(reply, session.token);
      await audit(user.id, "login", "user", user.id);
      return reply.redirect("/");
    } catch (error) {
      requestLog(error);
      return reply.redirect("/?authError=callback");
    }
  });

  app.post("/api/v1/auth/logout", async (request, reply) => {
    const auth = await requireWrite(request);
    if (auth.sessionId) await prisma.session.delete({ where: { id: auth.sessionId } }).catch(() => undefined);
    reply.clearCookie(SESSION_COOKIE, { path: "/" });
    await audit(auth.userId, "logout", "user", auth.userId);
    return { ok: true };
  });

  app.get("/api/v1/members", async (request) => {
    await requireAuth(request);
    const members = await prisma.familyMember.findMany({ orderBy: { name: "asc" } });
    return members.map(memberDto);
  });

  app.post("/api/v1/members", async (request) => {
    const auth = await requireWrite(request);
    const body = familyMemberSchema.parse(request.body);
    const member = await prisma.familyMember.create({
      data: {
        name: body.name,
        color: body.color,
        avatar: body.avatar ?? null,
        isActive: body.isActive ?? true,
      },
    });
    await audit(auth.userId, "create", "familyMember", member.id);
    return memberDto(member);
  });

  app.patch("/api/v1/members/:id", async (request) => {
    const auth = await requireWrite(request);
    const { id } = request.params as { id: string };
    const body = familyMemberSchema.partial().parse(request.body);
    const member = await prisma.familyMember.update({
      where: { id },
      data: body,
    });
    await audit(auth.userId, "update", "familyMember", id);
    return memberDto(member);
  });

  app.get("/api/v1/banks", async (request) => {
    await requireAuth(request);
    return bankSummaries();
  });

  app.post("/api/v1/banks", async (request) => {
    const auth = await requireWrite(request);
    const body = bankSchema.parse(request.body);
    const bank = await prisma.bank.create({
      data: {
        name: body.name,
        logo: body.logo ?? null,
        brandColor: body.brandColor,
        insuranceLimitMinor: parseMinor(body.insuranceLimitMinor),
        legalEntityId: body.legalEntityId,
        website: body.website || null,
        comment: body.comment ?? null,
        status: body.status ?? "ACTIVE",
      },
    });
    await audit(auth.userId, "create", "bank", bank.id);
    return bankDto(bank);
  });

  app.get("/api/v1/banks/:id", async (request) => {
    await requireAuth(request);
    const { id } = request.params as { id: string };
    const bank = await prisma.bank.findUnique({ where: { id } });
    if (!bank) throw new HttpError(404, "NOT_FOUND", "Банк не найден");
    const balances = await balancesByAccount();
    const accounts = await prisma.account.findMany({ where: { bankId: id }, orderBy: { name: "asc" } });
    return {
      bank: bankDto(bank),
      accounts: accounts.map((account) => accountDto(account, balances.get(account.id) ?? 0n)),
    };
  });

  app.patch("/api/v1/banks/:id", async (request) => {
    const auth = await requireWrite(request);
    const { id } = request.params as { id: string };
    const body = bankSchema.partial().parse(request.body);
    const bank = await prisma.bank.update({
      where: { id },
      data: {
        ...("name" in body ? { name: body.name } : {}),
        ...("logo" in body ? { logo: body.logo ?? null } : {}),
        ...("brandColor" in body ? { brandColor: body.brandColor } : {}),
        ...("insuranceLimitMinor" in body && body.insuranceLimitMinor
          ? { insuranceLimitMinor: parseMinor(body.insuranceLimitMinor) }
          : {}),
        ...("legalEntityId" in body ? { legalEntityId: body.legalEntityId } : {}),
        ...("website" in body ? { website: body.website || null } : {}),
        ...("comment" in body ? { comment: body.comment ?? null } : {}),
        ...("status" in body ? { status: body.status } : {}),
      },
    });
    await audit(auth.userId, "update", "bank", id, { status: bank.status });
    return bankDto(bank);
  });

  app.get("/api/v1/accounts", async (request) => {
    await requireAuth(request);
    const query = request.query as Record<string, string | undefined>;
    const balances = await balancesByAccount();
    const accounts = await prisma.account.findMany({
      where: {
        ownerId: query.ownerId,
        type: query.type as never,
        status: query.status as never,
        currency: query.currency,
        bankId: query.bankId,
      },
      orderBy: { name: "asc" },
    });
    return accounts.map((account) => accountDto(account, balances.get(account.id) ?? 0n));
  });

  app.post("/api/v1/accounts", async (request) => {
    const auth = await requireWrite(request);
    const body = accountSchema.parse(request.body);
    if (body.type !== "CASH" && !body.bankId) {
      throw new HttpError(400, "BANK_REQUIRED", "Для этого типа счёта нужен банк");
    }
    const account = await prisma.account.create({
      data: accountWriteData(body),
    });
    await audit(auth.userId, "create", "account", account.id);
    return accountDto(account, 0n);
  });

  app.patch("/api/v1/accounts/:id", async (request) => {
    const auth = await requireWrite(request);
    const { id } = request.params as { id: string };
    const body = accountSchema.partial().parse(request.body);
    const current = await prisma.account.findUnique({ where: { id } });
    if (!current) throw new HttpError(404, "NOT_FOUND", "Счёт не найден");
    const account = await prisma.account.update({
      where: { id },
      data: accountPatchData(body),
    });
    await audit(auth.userId, "update", "account", id);
    const balance = await accountBalanceMinor(id);
    return accountDto(account, balance);
  });

  app.post("/api/v1/accounts/:id/close", async (request) => {
    const auth = await requireWrite(request);
    const { id } = request.params as { id: string };
    closeAccountSchema.parse(request.body ?? {});
    const account = await prisma.account.findUnique({ where: { id } });
    if (!account) throw new HttpError(404, "NOT_FOUND", "Счёт не найден");
    const balance = await accountBalanceMinor(id);
    if (balance !== 0n) {
      throw new HttpError(
        409,
        "NONZERO_BALANCE",
        "Закрыть счёт можно только после подтверждённого вывода остатка",
      );
    }
    const updated = await prisma.account.update({ where: { id }, data: { status: "CLOSED" } });
    await audit(auth.userId, "close", "account", id);
    return accountDto(updated, 0n);
  });

  app.post("/api/v1/accounts/:id/archive", async (request) => {
    const auth = await requireWrite(request);
    const { id } = request.params as { id: string };
    const account = await prisma.account.findUnique({ where: { id } });
    if (!account) throw new HttpError(404, "NOT_FOUND", "Счёт не найден");
    if (account.status !== "CLOSED") {
      throw new HttpError(409, "NOT_CLOSED", "Сначала закройте счёт");
    }
    const updated = await prisma.account.update({ where: { id }, data: { status: "ARCHIVED" } });
    await audit(auth.userId, "archive", "account", id);
    const balance = await accountBalanceMinor(id);
    return accountDto(updated, balance);
  });

  app.get("/api/v1/operations", async (request) => {
    await requireAuth(request);
    const entries = await prisma.journalEntry.findMany({
      include: { postings: true },
      orderBy: [{ occurredOn: "desc" }, { createdAt: "desc" }],
    });
    return entries.map(operationDto);
  });

  app.post("/api/v1/operations", async (request) => {
    const auth = await requireWrite(request);
    const body = operationCreateSchema.parse(request.body);
    const entry = await createOperation({
      type: body.type,
      sourceAccountId: body.sourceAccountId,
      destinationAccountId: body.destinationAccountId,
      amountMinor: body.amountMinor,
      signedAdjustmentMinor: body.signedAdjustmentMinor,
      currency: body.currency,
      occurredOn: body.occurredOn,
      status: body.status,
      comment: body.comment,
      informationSource: body.informationSource,
      attachmentId: body.attachmentId,
      idempotencyKey: body.idempotencyKey,
    });
    await audit(auth.userId, "create", "operation", entry.id, { type: entry.type });
    return operationDto(entry);
  });

  app.post("/api/v1/operations/:id/confirm", async (request) => {
    const auth = await requireWrite(request);
    const { id } = request.params as { id: string };
    const entry = await confirmPlanned(id);
    await audit(auth.userId, "confirm", "operation", id);
    return operationDto(entry);
  });

  app.post("/api/v1/operations/:id/reverse", async (request) => {
    const auth = await requireWrite(request);
    const { id } = request.params as { id: string };
    const body = request.body as { idempotencyKey?: string; occurredOn?: string };
    if (!body?.idempotencyKey) throw new HttpError(400, "VALIDATION", "Нужен ключ идемпотентности");
    const entry = await reverseOperation(id, body.idempotencyKey, body.occurredOn ?? todayUtc());
    await audit(auth.userId, "reverse", "operation", id);
    return operationDto(entry);
  });

  app.post("/api/v1/operations/:id/cancel", async (request) => {
    const auth = await requireWrite(request);
    const { id } = request.params as { id: string };
    const entry = await prisma.journalEntry.findUnique({ where: { id }, include: { postings: true } });
    if (!entry) throw new HttpError(404, "NOT_FOUND", "Операция не найдена");
    if (entry.status === "CONFIRMED") {
      throw new HttpError(409, "CONFIRMED", "Подтверждённую операцию отменяют сторно");
    }
    const updated = await prisma.journalEntry.update({
      where: { id },
      data: { status: "CANCELLED" },
      include: { postings: true },
    });
    await audit(auth.userId, "cancel", "operation", id);
    return operationDto(updated);
  });

  app.get("/api/v1/reconciliations", async (request) => {
    await requireAuth(request);
    const rows = await prisma.reconciliation.findMany({ orderBy: { createdAt: "desc" } });
    return rows.map(reconciliationDto);
  });

  app.post("/api/v1/reconciliations", async (request) => {
    const auth = await requireWrite(request);
    const body = reconciliationSchema.parse(request.body);
    const account = await prisma.account.findUnique({ where: { id: body.accountId } });
    if (!account) throw new HttpError(404, "NOT_FOUND", "Счёт не найден");
    const calculated = await accountBalanceMinor(account.id);
    const actual = parseMinor(body.actualBalanceMinor);
    const discrepancy = actual - calculated;

    if (discrepancy !== 0n && !body.reason) {
      return {
        matched: false,
        calculatedMinor: calculated.toString(),
        actualMinor: actual.toString(),
        discrepancyMinor: discrepancy.toString(),
        needsReason: true,
      };
    }

    let adjustmentId: string | null = null;
    if (discrepancy !== 0n && body.createAdjustment) {
      const adjustment = await createOperation({
        type: "BALANCE_ADJUSTMENT",
        destinationAccountId: account.id,
        signedAdjustmentMinor: discrepancy.toString(),
        currency: account.currency,
        occurredOn: body.occurredOn,
        status: "CONFIRMED",
        comment: body.reason,
        informationSource: "reconciliation",
        idempotencyKey: body.idempotencyKey,
      });
      adjustmentId = adjustment.id;
    } else if (discrepancy !== 0n && !body.createAdjustment) {
      throw new HttpError(
        409,
        "ADJUSTMENT_REQUIRED",
        "При расхождении нужно подтвердить корректирующую операцию",
      );
    }

    const row = await prisma.reconciliation.create({
      data: {
        accountId: account.id,
        calculatedMinor: calculated,
        actualMinor: actual,
        discrepancyMinor: discrepancy,
        reason: body.reason ?? null,
        adjustmentEntryId: adjustmentId,
      },
    });
    await prisma.account.update({
      where: { id: account.id },
      data: {
        lastBalanceConfirmedAt: new Date(),
        status: account.status === "AWAITING_CONFIRMATION" ? "ACTIVE" : account.status,
      },
    });
    await audit(auth.userId, "reconcile", "account", account.id, {
      discrepancyMinor: discrepancy.toString(),
    });
    return { matched: discrepancy === 0n, reconciliation: reconciliationDto(row) };
  });

  app.post("/api/v1/reconciliations/full", async (request) => {
    const auth = await requireWrite(request);
    const today = todayUtc();
    await prisma.appSetting.upsert({
      where: { key: "lastFullReconciliationOn" },
      create: { key: "lastFullReconciliationOn", value: today },
      update: { value: today },
    });
    const dash = await dashboard();
    await prisma.balanceSnapshot.create({
      data: { takenOn: parseDateOnly(today), payload: dash as object },
    });
    await audit(auth.userId, "full-reconciliation", "snapshot");
    return { lastFullReconciliationOn: today };
  });

  app.get("/api/v1/dashboard", async (request) => {
    await requireAuth(request);
    return dashboard();
  });

  app.get("/api/v1/insurance", async (request) => {
    await requireAuth(request);
    const { accounts, banks, balances, members } = await loadPortfolio();
    const groups = insuranceFrom(accounts, banks, balances).map((group) => ({
      ...serializeGroup(group),
      ownerName: members.find((member) => member.id === group.ownerId)?.name ?? null,
    }));
    return groups;
  });

  app.get("/api/v1/calendar", async (request) => {
    await requireAuth(request);
    const query = request.query as { from?: string; to?: string };
    const from = query.from ?? todayUtc();
    const to = query.to ?? from;
    return calendarItems(from, to);
  });

  app.post("/api/v1/events", async (request) => {
    const auth = await requireWrite(request);
    const body = eventSchema.parse(request.body);
    const event = await prisma.financialEvent.create({
      data: {
        type: body.type,
        title: body.title,
        occursOn: parseDateOnly(body.occursOn),
        accountId: body.accountId ?? null,
        bankId: body.bankId ?? null,
        comment: body.comment ?? null,
        origin: "USER",
      },
    });
    await audit(auth.userId, "create", "event", event.id);
    return {
      id: event.id,
      type: event.type,
      title: event.title,
      occursOn: formatDateOnly(event.occursOn),
      accountId: event.accountId,
      bankId: event.bankId,
      comment: event.comment,
    };
  });

  app.get("/api/v1/ai-context", async (request) => {
    await requireAuth(request);
    return buildAiContext();
  });

  app.get("/api/v1/ai-context/markdown", async (request, reply) => {
    await requireAuth(request);
    const markdown = contextToMarkdown(await buildAiContext());
    return reply.type("text/markdown; charset=utf-8").send(markdown);
  });

  app.get("/api/v1/ai-context/csv", async (request, reply) => {
    await requireAuth(request);
    const csv = contextToCsv(await buildAiContext());
    return reply.type("text/csv; charset=utf-8").send(csv);
  });

  app.get("/api/v1/backup", async (request) => {
    const auth = await requireAuth(request);
    await audit(auth.userId, "export", "backup");
    return exportBackup();
  });

  app.post("/api/v1/backup/preview", async (request) => {
    await requireWrite(request);
    return previewBackup(request.body);
  });

  app.post("/api/v1/backup/restore", async (request) => {
    const auth = await requireWrite(request);
    const result = await restoreBackup(request.body);
    await audit(auth.userId, "restore", "backup", undefined, { checksum: result.checksum });
    return result;
  });

  app.post("/api/v1/attachments", async (request) => {
    const auth = await requireWrite(request);
    const file = await request.file();
    if (!file) throw new HttpError(400, "FILE_REQUIRED", "Выберите файл");
    const buffer = await file.toBuffer();
    const id = randomUUID();
      const storageKey = `${id}-${file.filename.replace(/[^\w.-]+/g, "_")}`;
    await mkdir(env.uploadDir, { recursive: true });
    await writeFile(resolve(env.uploadDir, storageKey), buffer);
    const attachment = await prisma.attachment.create({
      data: {
        id,
        originalName: file.filename,
        mimeType: file.mimetype,
        sizeBytes: buffer.length,
        sha256: createHash("sha256").update(buffer).digest("hex"),
        storageKey,
      },
    });
    await audit(auth.userId, "upload", "attachment", attachment.id);
    return { id: attachment.id, originalName: attachment.originalName, mimeType: attachment.mimeType };
  });

  app.get("/api/v1/attachments/:id", async (request, reply) => {
    await requireAuth(request);
    const { id } = request.params as { id: string };
    const attachment = await prisma.attachment.findUnique({ where: { id } });
    if (!attachment) throw new HttpError(404, "NOT_FOUND", "Файл не найден");
    const buffer = await readFile(resolve(env.uploadDir, attachment.storageKey));
    return reply
      .header("Content-Disposition", `attachment; filename="${attachment.originalName}"`)
      .type(attachment.mimeType)
      .send(buffer);
  });

  app.post("/api/v1/tokens", async (request) => {
    const auth = await requireWrite(request);
    const body = request.body as { name?: string; scope?: "READ" | "WRITE" };
    if (!body?.name || (body.scope !== "READ" && body.scope !== "WRITE")) {
      throw new HttpError(400, "VALIDATION", "Укажите имя и право read или write");
    }
    const raw = randomToken();
    const token = await prisma.apiToken.create({
      data: {
        userId: auth.userId,
        name: body.name,
        scope: body.scope,
        tokenHash: sha256(raw),
      },
    });
    await audit(auth.userId, "create", "apiToken", token.id, { scope: token.scope });
    return { id: token.id, name: token.name, scope: token.scope, token: raw };
  });

  app.get("/api/v1/audit", async (request) => {
    await requireAuth(request);
    const rows = await prisma.auditLog.findMany({ orderBy: { createdAt: "desc" }, take: 100 });
    return rows.map((row) => ({
      id: row.id,
      action: row.action,
      entityType: row.entityType,
      entityId: row.entityId,
      createdAt: row.createdAt.toISOString(),
    }));
  });

  return app;
}

async function bankSummaries() {
  const { banks, accounts, balances } = await loadPortfolio();
  return banks.map((bank) => {
    const bankAccounts = accounts.filter((account) => account.bankId === bank.id);
    const active = bankAccounts.filter(
      (account) => account.status !== "CLOSED" && account.status !== "ARCHIVED",
    );
    let total = 0n;
    let expected = 0n;
    const rateItems: { balanceMinor: bigint; rateBps: number }[] = [];
    let last: Date | null = null;
    for (const account of active) {
      const balance = balances.get(account.id) ?? 0n;
      total += balance;
      expected += account.expectedIncomeMinor;
      if (account.nominalRateBps) rateItems.push({ balanceMinor: balance, rateBps: account.nominalRateBps });
      if (account.lastBalanceConfirmedAt && (!last || account.lastBalanceConfirmedAt > last)) {
        last = account.lastBalanceConfirmedAt;
      }
    }
    const groups = insuranceFrom(accounts, banks, balances).filter((group) =>
      group.bankIds.includes(bank.id),
    );
    const excess = groups.reduce((acc, group) => acc + group.currentExcessMinor, 0n);
    const coveredBase = groups.reduce((acc, group) => acc + group.currentBaseMinor, 0n);
    return {
      ...bankDto(bank),
      totalMinor: total.toString(),
      activeAccountCount: active.length,
      accountCount: bankAccounts.length,
      weightedAverageRateBps: weightedRateBps(rateItems),
      expectedIncomeMinor: expected.toString(),
      lastReconciliationAt: last?.toISOString() ?? null,
      insuredBaseMinor: coveredBase.toString(),
      insuranceExcessMinor: excess.toString(),
    };
  });
}

function accountWriteData(body: ReturnType<typeof accountSchema.parse>) {
  return {
    bankId: body.bankId ?? null,
    ownerId: body.ownerId,
    name: body.name,
    type: body.type,
    currency: body.currency.toUpperCase(),
    openDate: body.openDate ? parseDateOnly(body.openDate) : null,
    endDate: body.endDate ? parseDateOnly(body.endDate) : null,
    nominalRateBps: body.nominalRateBps ?? null,
    effectiveYieldBps: body.effectiveYieldBps ?? null,
    interestAccrual: body.interestAccrual ?? null,
    interestPayoutFrequency: body.interestPayoutFrequency ?? null,
    nextPayoutDate: body.nextPayoutDate ? parseDateOnly(body.nextPayoutDate) : null,
    topUpAllowed: body.topUpAllowed ?? false,
    topUpUntil: body.topUpUntil ? parseDateOnly(body.topUpUntil) : null,
    partialWithdrawalAllowed: body.partialWithdrawalAllowed ?? false,
    earlyClosureTerms: body.earlyClosureTerms ?? null,
    bonusRateConditions: body.bonusRateConditions ?? null,
    bonusRateEndsOn: body.bonusRateEndsOn ? parseDateOnly(body.bonusRateEndsOn) : null,
    autoRenewal: body.autoRenewal ?? false,
    accruedInterestMinor: parseMinor(body.accruedInterestMinor ?? "0"),
    expectedIncomeMinor: parseMinor(body.expectedIncomeMinor ?? "0"),
    depositInsurance: body.depositInsurance ?? body.type !== "CASH",
    comment: body.comment ?? null,
    status: body.status ?? "ACTIVE",
  };
}

function accountPatchData(body: Partial<ReturnType<typeof accountSchema.parse>>) {
  const data: Record<string, unknown> = {};
  if (body.bankId !== undefined) data.bankId = body.bankId;
  if (body.ownerId !== undefined) data.ownerId = body.ownerId;
  if (body.name !== undefined) data.name = body.name;
  if (body.type !== undefined) data.type = body.type;
  if (body.currency !== undefined) data.currency = body.currency.toUpperCase();
  if (body.openDate !== undefined) data.openDate = body.openDate ? parseDateOnly(body.openDate) : null;
  if (body.endDate !== undefined) data.endDate = body.endDate ? parseDateOnly(body.endDate) : null;
  if (body.nominalRateBps !== undefined) data.nominalRateBps = body.nominalRateBps;
  if (body.effectiveYieldBps !== undefined) data.effectiveYieldBps = body.effectiveYieldBps;
  if (body.interestAccrual !== undefined) data.interestAccrual = body.interestAccrual;
  if (body.interestPayoutFrequency !== undefined) data.interestPayoutFrequency = body.interestPayoutFrequency;
  if (body.nextPayoutDate !== undefined) {
    data.nextPayoutDate = body.nextPayoutDate ? parseDateOnly(body.nextPayoutDate) : null;
  }
  if (body.topUpAllowed !== undefined) data.topUpAllowed = body.topUpAllowed;
  if (body.topUpUntil !== undefined) data.topUpUntil = body.topUpUntil ? parseDateOnly(body.topUpUntil) : null;
  if (body.partialWithdrawalAllowed !== undefined) data.partialWithdrawalAllowed = body.partialWithdrawalAllowed;
  if (body.earlyClosureTerms !== undefined) data.earlyClosureTerms = body.earlyClosureTerms;
  if (body.bonusRateConditions !== undefined) data.bonusRateConditions = body.bonusRateConditions;
  if (body.bonusRateEndsOn !== undefined) {
    data.bonusRateEndsOn = body.bonusRateEndsOn ? parseDateOnly(body.bonusRateEndsOn) : null;
  }
  if (body.autoRenewal !== undefined) data.autoRenewal = body.autoRenewal;
  if (body.accruedInterestMinor !== undefined) data.accruedInterestMinor = parseMinor(body.accruedInterestMinor);
  if (body.expectedIncomeMinor !== undefined) data.expectedIncomeMinor = parseMinor(body.expectedIncomeMinor);
  if (body.depositInsurance !== undefined) data.depositInsurance = body.depositInsurance;
  if (body.comment !== undefined) data.comment = body.comment;
  if (body.status !== undefined) data.status = body.status;
  return data;
}

const OIDC_COOKIE = "fc_oidc";

interface OidcPending {
  state: string;
  nonce: string;
  codeVerifier: string;
}

function setOidcCookie(reply: FastifyReply, pending: OidcPending): void {
  const payload = Buffer.from(JSON.stringify({ ...pending, exp: Date.now() + 10 * 60_000 })).toString("base64url");
  const value = `${payload}.${signPayload(payload, env.sessionSecret)}`;
  reply.setCookie(OIDC_COOKIE, value, {
    httpOnly: true,
    sameSite: "lax",
    secure: env.cookieSecure,
    path: "/api/v1/auth",
    maxAge: 600,
  });
}

function readOidcCookie(raw: string | undefined): OidcPending | null {
  if (!raw) return null;
  const split = raw.lastIndexOf(".");
  if (split < 1) return null;
  const payload = raw.slice(0, split);
  const signature = raw.slice(split + 1);
  if (!safeEqual(signature, signPayload(payload, env.sessionSecret))) return null;
  try {
    const parsed = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as OidcPending & { exp?: number };
    if (!parsed.state || !parsed.nonce || !parsed.codeVerifier || !parsed.exp || parsed.exp < Date.now()) return null;
    return { state: parsed.state, nonce: parsed.nonce, codeVerifier: parsed.codeVerifier };
  } catch {
    return null;
  }
}

function stringClaim(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

async function mapAuthentikUser(input: { subject: string; username: string }) {
  const bySubject = await prisma.user.findUnique({ where: { authentikSubject: input.subject } });
  if (bySubject) {
    if (bySubject.username !== input.username) {
      const taken = await prisma.user.findUnique({ where: { username: input.username } });
      if (!taken) {
        return prisma.user.update({ where: { id: bySubject.id }, data: { username: input.username } });
      }
    }
    return bySubject;
  }

  const byUsername = await prisma.user.findUnique({ where: { username: input.username } });
  if (byUsername && !byUsername.authentikSubject) {
    return prisma.user.update({
      where: { id: byUsername.id },
      data: { authentikSubject: input.subject },
    });
  }

  const users = await prisma.user.findMany({ take: 2 });
  if (users.length === 1 && users[0] && !users[0].authentikSubject) {
    return prisma.user.update({
      where: { id: users[0].id },
      data: { authentikSubject: input.subject, username: input.username },
    });
  }

  const username = byUsername ? `${input.username}-${input.subject.slice(0, 8)}` : input.username;
  return prisma.user.create({
    data: { username, authentikSubject: input.subject },
  });
}

function requestLog(error: unknown): void {
  if (env.nodeEnv !== "test") console.error(error);
}
