import { createHash } from "node:crypto";
import { Prisma } from "@prisma/client";
import prisma from "../config/prisma";
import {
  applicationWithEvidenceSchema,
  submissionEvidenceSchema,
  listSchema,
  updateSchema,
} from "../lib/validation";
import { HttpError } from "../lib/errors";
import { z } from "zod";
export function applicationWhere(
  userId: string,
  q: z.infer<typeof listSchema>,
): Prisma.JobApplicationWhereInput {
  return {
    userId,
    ...(q.jobLink ? { jobLink: q.jobLink } : {}),
    ...(q.search
      ? {
          OR: [
            { company: { contains: q.search, mode: "insensitive" } },
            { role: { contains: q.search, mode: "insensitive" } },
          ],
        }
      : {}),
    ...(q.status ? { status: q.status } : {}),
    ...(q.location
      ? { location: { contains: q.location, mode: "insensitive" } }
      : {}),
    ...(q.from || q.to ? { appliedDate: { gte: q.from, lte: q.to } } : {}),
  };
}
export async function ownApplication(userId: string, id: string) {
  const record = await prisma.jobApplication.findFirst({
    where: { id, userId },
  });
  if (!record) throw new HttpError(404, "Application not found");
  return record;
}
async function checkResume(userId: string, resumeId?: string | null) {
  if (
    resumeId &&
    !(await prisma.resume.findFirst({
      where: { id: resumeId, userId },
      select: { id: true },
    }))
  )
    throw new HttpError(404, "Resume not found");
}
function linkedInId(link?: string | null) {
  if (!link) return;
  try {
    const url = new URL(link);
    if (
      !/^(www\.)?linkedin\.com$/i.test(url.hostname) ||
      !url.pathname.startsWith("/jobs/")
    )
      return;
    const id =
      url.pathname.match(/^\/jobs\/view\/(?:[^/]*-)?(\d+)(?:\/|$)/)?.[1] ??
      url.searchParams.get("currentJobId") ??
      url.searchParams.get("jobId");
    return id && /^\d+$/.test(id) ? id : undefined;
  } catch {
    return;
  }
}
export function identity(s: string) {
  const u = new URL(s),
    id = linkedInId(s);
  if (id) return "linkedin:" + id;
  const hs =
    u.hostname === "app.joinhandshake.com" && u.pathname.match(/\/jobs\/(\d+)/);
  if (hs) return "handshake:" + hs[1];
  u.hash = "";
  for (const key of [...u.searchParams.keys()])
    if (/^utm_|^trk$/.test(key)) u.searchParams.delete(key);
  return u.href;
}
export async function listApplications(userId: string, input: unknown) {
  const q = listSchema.parse(input),
    where = applicationWhere(userId, q);
  const jobId = linkedInId(q.jobLink);
  if (jobId) {
    const candidates = await prisma.jobApplication.findMany({
      where: { userId, jobLink: { contains: jobId } },
      select: { id: true, jobLink: true },
    });
    delete where.jobLink;
    where.id = {
      in: candidates
        .filter((a) => linkedInId(a.jobLink) === jobId)
        .map((a) => a.id),
    };
  }
  const [items, total] = await prisma.$transaction([
    prisma.jobApplication.findMany({
      where,
      orderBy: [{ [q.sort]: q.direction }, { id: "asc" }],
      skip: (q.page - 1) * q.pageSize,
      take: q.pageSize,
    }),
    prisma.jobApplication.count({ where }),
  ]);
  return {
    items,
    total,
    page: q.page,
    pageSize: q.pageSize,
    totalPages: Math.ceil(total / q.pageSize),
  };
}
export async function saveEvidence(
  tx: Prisma.TransactionClient,
  userId: string,
  applicationId: string,
  evidence?: z.infer<typeof submissionEvidenceSchema>,
) {
  if (!evidence) return;
  if (
    evidence.emailUpdateId &&
    !(await tx.emailUpdate.findFirst({
      where: { id: evidence.emailUpdateId, userId },
      select: { id: true },
    }))
  )
    throw new HttpError(404, "Email evidence not found");
  const evidenceId = createHash("sha256")
    .update(
      JSON.stringify([
        evidence.sourceUrl || "",
        evidence.emailUpdateId || "",
        evidence.excerpt,
      ]),
    )
    .digest("hex");
  await tx.$queryRaw(
    Prisma.sql`SELECT id FROM "JobApplication" WHERE id=${applicationId} AND "userId"=${userId} FOR UPDATE`,
  );
  const existing = await tx.activity.findFirst({
    where: {
      applicationId,
      kind: "SUBMISSION_CONFIRMED",
      metadata: { path: ["evidenceId"], equals: evidenceId },
    },
    select: { id: true },
  });
  if (!existing)
    await tx.activity.create({
      data: {
        applicationId,
        kind: "SUBMISSION_CONFIRMED",
        metadata: { ...evidence, evidenceId },
      },
    });
}
export async function createApplication(userId: string, input: unknown) {
  const {
    followUpAt: _legacyFollowUp,
    submissionEvidence,
    ...data
  } = applicationWithEvidenceSchema.parse(input);
  void _legacyFollowUp;
  await checkResume(userId, data.resumeId);
  return prisma.$transaction(async (tx) => {
    await tx.user.upsert({
      where: { id: userId },
      update: {},
      create: { id: userId },
    });
    const saved =
      submissionEvidence && data.jobLink
        ? await tx.savedJob.findUnique({
            where: {
              userId_identity: { userId, identity: identity(data.jobLink) },
            },
          })
        : null;
    if (saved) {
      const details = saved.details as { company: string; role: string };
      if (
        saved.applicationId ||
        details.company.toLowerCase() !== data.company.toLowerCase() ||
        details.role.toLowerCase() !== data.role.toLowerCase()
      )
        throw new HttpError(
          409,
          "Check the employer, role and existing record in Applications before recording this receipt.",
        );
    }
    const record = await tx.jobApplication.create({
      data: {
        ...data,
        userId,
        activities: {
          create: {
            kind: "APPLICATION_CREATED",
            metadata: { status: data.status },
          },
        },
      },
    });
    await saveEvidence(tx, userId, record.id, submissionEvidence);
    if (saved) {
      const result = await tx.savedJob.updateMany({
        where: {
          id: saved.id,
          userId,
          updatedAt: saved.updatedAt,
          applicationId: null,
        },
        data: { applicationId: record.id },
      });
      if (!result.count)
        throw new HttpError(
          409,
          "Job changed. Check Applications before trying again.",
        );
    }
    return record;
  });
}
export async function updateApplication(
  userId: string,
  id: string,
  input: unknown,
) {
  const {
    followUpAt: _legacyFollowUp,
    submissionEvidence,
    ...data
  } = updateSchema.parse(input);
  void _legacyFollowUp;
  await checkResume(userId, data.resumeId);
  return prisma.$transaction(async (tx) => {
    const before = await tx.jobApplication.findFirst({ where: { id, userId } });
    if (!before) throw new HttpError(404, "Application not found");
    const record = await tx.jobApplication.update({
      where: { id, userId },
      data,
    });
    if (data.status && before.status !== data.status)
      await tx.activity.create({
        data: {
          applicationId: id,
          kind:
            data.status === "Offer"
              ? "OFFER_RECEIVED"
              : data.status === "Reject"
                ? "APPLICATION_REJECTED"
                : "STATUS_CHANGED",
          metadata: { from: before.status, to: data.status },
        },
      });
    if (before.resumeId !== record.resumeId) {
      const resume = record.resumeId
        ? await tx.resume.findFirst({
            where: { id: record.resumeId, userId },
            select: { name: true },
          })
        : null;
      await tx.activity.create({
        data: {
          applicationId: id,
          kind: "RESUME_CHANGED",
          metadata: { to: resume?.name ?? "Removed" },
        },
      });
    }
    if (data.notes !== undefined && before.notes !== data.notes)
      await tx.activity.create({
        data: { applicationId: id, kind: "NOTES_UPDATED" },
      });
    await saveEvidence(tx, userId, record.id, submissionEvidence);
    return record;
  });
}
