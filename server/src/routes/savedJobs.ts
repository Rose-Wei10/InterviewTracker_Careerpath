import { Router } from "express";
import { z } from "zod";
import prisma from "../config/prisma";
import { HttpError } from "../lib/errors";
import { applicationSchema, submissionEvidenceSchema } from "../lib/validation";
import { saveEvidence, identity } from "../services/applications";
const router = Router();
const link = z
  .string()
  .max(2000)
  .url()
  .refine((s) => {
    try {
      const u = new URL(s);
      return /^https?:$/.test(u.protocol) && !u.username && !u.password;
    } catch {
      return false;
    }
  });
const optionalLink = z.union([link, z.literal("")]).default("");
const details = applicationSchema
  .omit({ status: true, appliedDate: true, followUpAt: true })
  .extend({
    jobLink: link,
    employerLink: optionalLink,
    deadline: z.union([z.string().date(), z.literal("")]).default(""),
    stage: z
      .enum(["Saved", "In progress", "Blocked", "Ready to submit"])
      .default("Saved"),
    nextAction: z.string().max(500).default(""),
    blockers: z.string().max(2000).default(""),
    archived: z.boolean().default(false),
    checklist: z
      .array(
        z.object({
          label: z.string().trim().min(1).max(250),
          url: optionalLink,
          done: z.boolean(),
        }),
      )
      .max(100)
      .default([]),
  });
router.use((_req, res, next) => {
  res.set("Cache-Control", "no-store");
  next();
});
router.get("/", async (_req, res) => {
  res.json(
    await prisma.savedJob.findMany({
      where: { userId: res.locals.userId, applicationId: null },
      orderBy: { updatedAt: "desc" },
      select: { id: true, details: true, updatedAt: true },
    }),
  );
});
router.post("/", async (req, res) => {
  const userId = String(res.locals.userId),
    { id, updatedAt, confirm, appliedDate, submissionEvidence, ...body } =
      req.body;
  const d = details.parse(body),
    key = identity(d.jobLink);
  const result = await prisma.$transaction(async (tx) => {
    await tx.user.upsert({
      where: { id: userId },
      create: { id: userId },
      update: {},
    });
    if (
      d.resumeId &&
      !(await tx.resume.findFirst({ where: { id: d.resumeId, userId } }))
    )
      throw new HttpError(400, "Choose an available résumé");
    const prior = await tx.savedJob.findUnique({
      where: { userId_identity: { userId, identity: key } },
    });
    const matches = await tx.jobApplication.findMany({
      where: { userId, jobLink: { not: null } },
      select: { jobLink: true, id: true, company: true, role: true },
    });
    const existing = matches.find((a) => {
      try {
        return a.jobLink && identity(a.jobLink) === key;
      } catch {
        return false;
      }
    });
    if (existing && (!id || confirm))
      throw new HttpError(
        409,
        "Already tracked. Check " + existing.company + " · " + existing.role,
      );
    if (prior && prior.id !== id)
      throw new HttpError(
        409,
        "Already saved. Check To finish and archived jobs.",
      );
    if (!id && !confirm)
      return tx.savedJob.create({
        data: { userId, identity: key, details: d },
        select: { id: true },
      });
    const where = {
      id: z.string().parse(id),
      userId,
      updatedAt: new Date(z.string().datetime().parse(updatedAt)),
      applicationId: null,
    };
    const changed = await tx.savedJob.updateMany({
      where,
      data: { details: d, identity: key },
    });
    if (!changed.count)
      throw new HttpError(409, "Job changed. Reload before saving.");
    if (!confirm) return { id };
    z.literal(true).parse(confirm);
    const {
      company,
      role,
      location,
      salary,
      jobDescription,
      jobLink,
      resumeId,
      notes,
    } = d;
    const app = await tx.jobApplication.create({
      data: {
        company,
        role,
        location,
        salary,
        jobDescription,
        jobLink,
        resumeId,
        notes,
        userId,
        appliedDate: new Date(z.string().date().parse(appliedDate)),
        activities: {
          create: {
            kind: "APPLICATION_CREATED",
            metadata: { status: "Applied" },
          },
        },
      },
    });
    if (submissionEvidence)
      await saveEvidence(
        tx,
        userId,
        app.id,
        submissionEvidenceSchema.parse(submissionEvidence),
      );
    await tx.savedJob.update({
      where: { id },
      data: { applicationId: app.id },
    });
    return { applicationId: app.id };
  });
  res.json(result);
});
export default router;
