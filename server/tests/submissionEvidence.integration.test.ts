import { test, expect, afterAll } from "vitest";
import { randomUUID } from "node:crypto";
import prisma from "../src/config/prisma";
import {
  createApplication,
  listApplications,
  updateApplication,
} from "../src/services/applications";
afterAll(() => prisma.$disconnect());
test("submission evidence is transactional, owner scoped and deduplicated without status changes", async () => {
  if (!process.env.DATABASE_URL?.includes("interview_tracker_test"))
    throw Error("Disposable test database required");
  const owner = `receipt-${randomUUID()}`,
    other = `receipt-${randomUUID()}`;
  const input = {
    company: "Synthetic receipt test",
    role: "Engineer",
    appliedDate: "2026-11-13",
    status: "OA",
  };
  const evidence = {
    confirmed: true,
    excerpt: "Application received.",
    confirmedAt: "2026-11-13T12:00:00Z",
    sourceUrl: "https://employer.test/receipt",
  };
  try {
    const record = await createApplication(owner, {
      ...input,
      submissionEvidence: evidence,
    });
    const jobLink = "https://www.linkedin.com/jobs/view/12345/";
    await updateApplication(owner, record.id, {
      jobLink: jobLink + "?trackingId=test",
    });
    await createApplication(owner, {
      ...input,
      role: "Different role",
      jobLink: jobLink.replace("12345", "123456"),
    });
    expect(
      (await listApplications(owner, { jobLink })).items.map((a) => a.id),
    ).toEqual([record.id]);
    expect((await listApplications(other, { jobLink })).total).toBe(0);
    await Promise.all(
      [1, 2].map(() =>
        updateApplication(owner, record.id, { submissionEvidence: evidence }),
      ),
    );
    expect(
      await prisma.activity.count({
        where: { applicationId: record.id, kind: "SUBMISSION_CONFIRMED" },
      }),
    ).toBe(1);
    expect(
      (
        await prisma.jobApplication.findUniqueOrThrow({
          where: { id: record.id },
        })
      ).status,
    ).toBe("OA");
    await prisma.user.create({ data: { id: other } });
    const email = await prisma.emailUpdate.create({
      data: {
        userId: other,
        account: "synthetic@example.test",
        messageId: randomUUID(),
        threadId: "thread",
        sender: "recruiter@example.test",
        subject: "Received",
        receivedAt: new Date(),
        category: "Application received",
      },
    });
    await expect(
      updateApplication(owner, record.id, {
        notes: "Must roll back",
        submissionEvidence: { ...evidence, emailUpdateId: email.id },
      }),
    ).rejects.toThrow("Email evidence not found");
    expect(
      (
        await prisma.jobApplication.findUniqueOrThrow({
          where: { id: record.id },
        })
      ).notes,
    ).not.toBe("Must roll back");
    await expect(
      updateApplication(other, record.id, { submissionEvidence: evidence }),
    ).rejects.toThrow("Application not found");
    await expect(
      createApplication(owner, {
        ...input,
        submissionEvidence: { ...evidence, confirmed: false },
      }),
    ).rejects.toThrow();
  } finally {
    await prisma.jobApplication.deleteMany({
      where: { userId: { in: [owner, other] } },
    });
    await prisma.user.deleteMany({ where: { id: { in: [owner, other] } } });
  }
});
test("confirmed extension receipts close the matching draft exactly once", async () => {
  if (!process.env.DATABASE_URL?.includes("interview_tracker_test"))
    throw Error("Disposable test database required");
  const userId = randomUUID();
  const job = {
    company: "Cascade Robotics",
    role: "Intern",
    jobLink: "https://www.linkedin.com/jobs/view/123456789/",
  };
  await prisma.user.create({ data: { id: userId } });
  try {
    const saved = await prisma.savedJob.create({
      data: { userId, identity: "linkedin:123456789", details: job },
    });
    const input = {
      ...job,
      appliedDate: "2026-12-25",
      submissionEvidence: {
        confirmed: true,
        confirmedAt: "2026-12-25T10:00:00Z",
        sourceUrl: "https://example.invalid/receipt",
      },
    };
    await expect(
      createApplication(userId, { ...input, role: "Different role" }),
    ).rejects.toThrow("Check the employer");
    const result = await createApplication(userId, input);
    expect(
      (await prisma.savedJob.findUniqueOrThrow({ where: { id: saved.id } }))
        .applicationId,
    ).toBe(result.id);
    await expect(createApplication(userId, input)).rejects.toThrow();
    expect(await prisma.jobApplication.count({ where: { userId } })).toBe(1);
  } finally {
    await prisma.jobApplication.deleteMany({ where: { userId } });
    await prisma.user.delete({ where: { id: userId } });
  }
});
