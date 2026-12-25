import type { Prisma } from "@prisma/client";
import { Router } from "express";
import { z } from "zod";
import prisma from "../config/prisma";
import { HttpError } from "../lib/errors";
import {
  gmailConfig,
  gmailGet,
  gmailToken,
  seal,
  unseal,
} from "../services/gmail";
import { statuses } from "../lib/validation";
import {
  suggestEmailApplication,
  suggestEmailCategory,
} from "../services/gmailSuggestions";

const router = Router();

router.get("/count", async (_req, res) => {
  res.json({
    pending: await prisma.emailUpdate.count({
      where: { userId: String(res.locals.userId), state: "pending" },
    }),
  });
});

router.get("/", async (_req, res) => {
  const userId = String(res.locals.userId);
  const [connection, items] = await Promise.all([
    prisma.gmailConnection.findUnique({
      where: { userId },
      select: { account: true, discovery: true, lastSyncedAt: true },
    }),
    prisma.emailUpdate.findMany({
      where: { userId, state: "pending" },
      orderBy: [{ receivedAt: "desc" }, { id: "desc" }],
      select: {
        id: true,
        account: true,
        threadId: true,
        sender: true,
        subject: true,
        receivedAt: true,
        category: true,
        applicationId: true,
      },
    }),
  ]);
  res.json({ connection, pending: items.length, items });
});

router.post("/connect", (_req, res) => {
  const { client_id, redirect_uri } = gmailConfig();
  const state = seal(
    String(Date.now() + 10 * 60_000),
    `state:${res.locals.userId}`,
  );
  const params = new URLSearchParams({
    client_id,
    redirect_uri,
    state,
    response_type: "code",
    access_type: "offline",
    prompt: "consent select_account",
    scope: "https://www.googleapis.com/auth/gmail.readonly",
  });
  res.json({ url: `https://accounts.google.com/o/oauth2/v2/auth?${params}` });
});

router.post("/callback", async (req, res) => {
  const { code, state } = z
    .object({
      code: z.string().min(1).max(2048),
      state: z.string().min(1).max(512),
    })
    .parse(req.body);
  const userId = String(res.locals.userId);
  let expires = 0;
  try {
    expires = Number(unseal(state, `state:${userId}`));
  } catch {
    /* Invalid state. */
  }
  if (!(expires > Date.now()))
    throw new HttpError(
      400,
      "Gmail connection expired. Start again in Careerpath.",
    );
  const token = await gmailToken({ grant_type: "authorization_code", code });
  if (!token.refresh_token)
    throw new HttpError(
      409,
      "Google did not grant offline access. Reconnect and approve Gmail access.",
    );
  const { emailAddress: account } = await gmailGet<{ emailAddress: string }>(
    token.access_token,
    "profile",
  );
  const encryptedRefreshToken = seal(
    token.refresh_token,
    `refresh:${userId}:${account}`,
  );
  await prisma.user.upsert({
    where: { id: userId },
    create: { id: userId },
    update: {},
  });
  await prisma.gmailConnection.upsert({
    where: { userId },
    create: { userId, account, encryptedRefreshToken },
    update: {
      account,
      discovery: false,
      encryptedRefreshToken,
      lastSyncedAt: null,
    },
  });
  res.sendStatus(204);
});

router.delete("/connection", async (_req, res) => {
  const userId = String(res.locals.userId);
  const connection = await prisma.gmailConnection.findUnique({
    where: { userId },
  });
  if (connection) {
    const result = await fetch("https://oauth2.googleapis.com/revoke", {
      method: "POST",
      signal: AbortSignal.timeout(10000),
      body: new URLSearchParams({
        token: unseal(
          connection.encryptedRefreshToken,
          `refresh:${userId}:${connection.account}`,
        ),
      }),
    });
    const alreadyRevoked =
      result.status === 400 &&
      ((await result.json()) as { error?: string }).error === "invalid_token";
    if (!result.ok && !alreadyRevoked)
      throw new HttpError(502, "Google could not revoke access. Try again.");
    await prisma.gmailConnection.deleteMany({
      where: {
        userId,
        encryptedRefreshToken: connection.encryptedRefreshToken,
      },
    });
  }
  res.sendStatus(204);
});

type Message = {
  id: string;
  threadId: string;
  internalDate: string;
  labelIds?: string[];
  snippet?: string;
  payload?: { headers?: { name: string; value: string }[] };
};

router.post("/discovery", async (req, res) => {
  const { account, enabled } = z
    .object({ account: z.string(), enabled: z.boolean() })
    .parse(req.body);
  const result = await prisma.gmailConnection.updateMany({
    where: { userId: String(res.locals.userId), account },
    data: { discovery: enabled, lastSyncedAt: null },
  });
  if (!result.count) throw new HttpError(409, "Refresh your Gmail connection.");
  res.sendStatus(204);
});
router.post("/sync", async (_req, res) => {
  res.json(await syncMailbox(String(res.locals.userId)));
});
router.post("/refresh", async (_req, res) => {
  res.json(await syncMailbox(String(res.locals.userId), true));
});
export async function syncMailbox(userId: string, automatic = false) {
  const connection = await prisma.gmailConnection.findUnique({
    where: { userId },
  });
  if (
    automatic &&
    (!connection ||
      (connection.lastSyncedAt &&
        Date.now() - connection.lastSyncedAt.getTime() < 840000))
  )
    return { skipped: true };
  if (!connection) throw new HttpError(409, "Connect Gmail first.");
  const { account, encryptedRefreshToken } = connection;
  const { access_token: access } = await gmailToken({
    grant_type: "refresh_token",
    refresh_token: unseal(
      encryptedRefreshToken,
      `refresh:${userId}:${account}`,
    ),
  });
  const { discovery } = connection;
  const { labels } = discovery
    ? { labels: undefined }
    : await gmailGet<{
        labels?: { id: string; name: string }[];
      }>(access, "labels");
  const label = labels?.find(({ name }) => name === "Careerpath");
  if (!label && !discovery)
    throw new HttpError(
      409,
      'Create a Gmail label named "Careerpath", then sync again.',
    );
  const since = Date.now() - 30 * 86400_000;
  const unseen: string[] = [];
  let pageToken: string | undefined;
  do {
    const params = new URLSearchParams({
      ...(label ? { labelIds: label.id } : {}),
      q: `after:${Math.floor(since / 1000)}${discovery ? ' -in:sent -in:drafts {"your application" "thank you for applying" "application received" "interview invitation" "schedule an interview" "coding assessment" "online assessment" "offer letter" "employment offer" "additional documents" "hiring process" from:recruiter from:careers from:greenhouse.io from:ashbyhq.com}' : ""}`,
      maxResults: "500",
    });
    if (pageToken) params.set("pageToken", pageToken);
    const result: { messages?: { id: string }[]; nextPageToken?: string } =
      await gmailGet(access, "messages", params);
    const ids = [...new Set(result.messages?.map(({ id }) => id))];
    const known = new Set(
      (
        await prisma.emailUpdate.findMany({
          where: { userId, account, messageId: { in: ids } },
          select: { messageId: true },
        })
      ).map(({ messageId }) => messageId),
    );
    for (const id of ids)
      if (!known.has(id) && !unseen.includes(id)) unseen.push(id);
    pageToken = result.nextPageToken;
  } while (unseen.length <= 100 && pageToken);

  const applications = await prisma.jobApplication.findMany({
    where: { userId },
    select: { id: true, company: true, role: true, jobLink: true },
  });
  const rows: Prisma.EmailUpdateCreateManyInput[] = [];
  const linked = await prisma.emailUpdate.findMany({
    where: { userId, account, state: "linked", applicationId: { not: null } },
    select: { threadId: true, applicationId: true },
    distinct: ["threadId", "applicationId"],
  });
  for (let i = 0; i < unseen.length && rows.length < 100; i += 10) {
    const messages = await Promise.all(
      unseen.slice(i, i + 10).map((id) =>
        gmailGet<Message>(
          access,
          `messages/${encodeURIComponent(id)}`,
          new URLSearchParams({
            format: "full",
            fields:
              "id,threadId,internalDate,labelIds,snippet,payload(headers)",
          }),
        ),
      ),
    );
    for (const message of messages) {
      if (rows.length === 100) break;
      const time = Number(message.internalDate);
      if (label && !message.labelIds?.includes(label.id)) continue;
      if (!Number.isFinite(time) || time < since) continue;
      const header = (name: string) =>
        message.payload?.headers
          ?.find((h) => h.name.toLowerCase() === name)
          ?.value.slice(0, 1000) ?? "";
      const subject = header("subject");
      const excerpt = message.snippet ?? "";
      const category = suggestEmailCategory(subject, excerpt);
      if (
        discovery &&
        (!/\b(job|role|position|candidate|interview|recruiter|recruiting|hiring|careers?|assessment|employment|applying|greenhouse|ashbyhq|talent acquisition|internship)\b/i.test(
          [subject, excerpt, header("from")].join(" "),
        ) ||
          /job alert|jobs for you|recommended jobs/i.test(subject))
      )
        continue;
      const prior = linked.filter((row) => row.threadId === message.threadId);
      const matches = applications.filter((a) =>
        a.jobLink
          ?.match(/\b\d{6,}\b/g)
          ?.some((id) => (subject + " " + excerpt).split(/\D+/).includes(id)),
      );
      rows.push({
        userId,
        account,
        messageId: message.id,
        threadId: message.threadId,
        sender: header("from"),
        subject,
        receivedAt: new Date(time),
        category,
        applicationId:
          prior.length === 1
            ? prior[0].applicationId
            : matches.length === 1
              ? matches[0].id
              : suggestEmailApplication(
                  applications,
                  subject,
                  message.snippet ?? "",
                )?.id,
      });
    }
  }
  const imported = await prisma.$transaction(async (tx) => {
    const updated = await tx.gmailConnection.updateMany({
      where: { userId, encryptedRefreshToken, discovery },
      data: { lastSyncedAt: new Date() },
    });
    if (!updated.count)
      throw new HttpError(409, "Gmail connection changed. Sync again.");
    return rows.length
      ? (await tx.emailUpdate.createMany({ data: rows, skipDuplicates: true }))
          .count
      : 0;
  });
  return { imported, hasMore: unseen.length > 100 || Boolean(pageToken) };
}

const reviewInput = z.discriminatedUnion("action", [
  z.object({ action: z.literal("dismiss") }),
  z.object({
    action: z.literal("link"),
    applicationId: z.string().min(1),
    statusChange: z
      .object({ from: z.enum(statuses), to: z.enum(statuses) })
      .optional(),
  }),
]);

router.patch("/:id", async (req, res) => {
  const userId = String(res.locals.userId);
  const input = reviewInput.parse(req.body);
  const id = String(req.params.id);
  await prisma.$transaction(async (tx) => {
    const application =
      input.action === "link"
        ? await tx.jobApplication.findFirst({
            where: { id: input.applicationId, userId },
          })
        : null;
    if (input.action === "link" && !application)
      throw new HttpError(404, "Application not found.");
    const reviewed = await tx.emailUpdate.updateMany({
      where: { id, userId, state: "pending" },
      data: {
        state: input.action === "link" ? "linked" : "dismissed",
        applicationId: application?.id ?? null,
      },
    });
    if (!reviewed.count)
      throw new HttpError(
        409,
        "Email has already been reviewed or is unavailable.",
      );
    if (input.action !== "link" || !application) return;
    if (input.statusChange) {
      const { from, to } = input.statusChange;
      const updated = await tx.jobApplication.updateMany({
        where: { id: application.id, userId, status: from },
        data: { status: to },
      });
      if (!updated.count) {
        const current = await tx.jobApplication.findFirst({
          where: { id: application.id, userId },
        });
        throw new HttpError(
          409,
          `Application status changed to ${current?.status ?? "unavailable"}. Refresh and confirm again.`,
        );
      }
      if (from !== to)
        await tx.activity.create({
          data: {
            applicationId: application.id,
            kind: "STATUS_CHANGED",
            metadata: { from, to },
          },
        });
    }
    await tx.activity.create({
      data: {
        applicationId: application.id,
        kind: "EMAIL_LINKED",
        metadata: { emailUpdateId: id },
      },
    });
  });
  res.sendStatus(204);
});

export default router;
