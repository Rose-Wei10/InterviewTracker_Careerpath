import type { Request, Response } from "express";
import { Prisma } from "@prisma/client";
import prisma from "../config/prisma";
import { ghostWhere } from "../services/ghostReview";
import { eventPanels } from "../services/events";
import { listSchema, statuses } from "../lib/validation";
import { applicationWhere } from "../services/applications";
export async function getDashboardStats(req: Request, res: Response) {
  const q = listSchema.parse(req.query),
    where = applicationWhere(res.locals.userId, q);
  const userId = String(res.locals.userId);
  const [groups, recent, panels, trends, monthly, ghostCount] =
    await Promise.all([
      prisma.jobApplication.groupBy({
        by: ["status"],
        where,
        _count: { _all: true },
      }),
      prisma.activity.findMany({
        where: { application: where },
        orderBy: { createdAt: "desc" },
        take: 8,
        include: {
          application: { select: { id: true, company: true, role: true } },
        },
      }),
      eventPanels(userId),
      prisma.$queryRaw<Array<{ week: Date; count: bigint }>>(Prisma.sql`
      SELECT date_trunc('week', "appliedDate") AS week, COUNT(*) AS count FROM "JobApplication"
      WHERE "userId" = ${userId} AND (${q.from ?? null}::timestamp IS NULL OR "appliedDate" >= ${q.from ?? null}::timestamp) AND (${q.to ?? null}::timestamp IS NULL OR "appliedDate" <= ${q.to ?? null}::timestamp)
      GROUP BY week ORDER BY week`),
      prisma.$queryRaw<Array<{ month: Date; count: bigint }>>(
        Prisma.sql`SELECT date_trunc('month', "appliedDate") AS month, COUNT(*) AS count FROM "JobApplication" WHERE "userId" = ${userId} AND (${q.from ?? null}::timestamp IS NULL OR "appliedDate" >= ${q.from ?? null}::timestamp) AND (${q.to ?? null}::timestamp IS NULL OR "appliedDate" <= ${q.to ?? null}::timestamp) GROUP BY month ORDER BY month`,
      ),
      prisma.jobApplication.count({ where: ghostWhere(userId) }),
    ]);
  const counts = Object.fromEntries(
    statuses.map((s) => [
      s,
      groups.find((g) => g.status === s)?._count._all ?? 0,
    ]),
  );
  const total = groups.reduce((n, g) => n + g._count._all, 0);
  const responded = [
    "OA",
    "Interview",
    "Final Round",
    "Offer",
    "Reject",
  ].reduce((n, s) => n + counts[s], 0);
  const interviews = ["Interview", "Final Round", "Offer"].reduce(
    (n, s) => n + counts[s],
    0,
  );
  // Current status proxies: rejected records may have interviewed; no invented historical conversion.
  const records = await prisma.jobApplication.findMany({
    where,
    select: {
      role: true,
      jobLink: true,
      status: true,
      resume: { select: { name: true } },
    },
  });
  const insights = Object.entries({
    Role: (r: (typeof records)[number]) => r.role,
    Resume: (r: (typeof records)[number]) => r.resume?.name,
    Source: (r: (typeof records)[number]) => {
      try {
        return new URL(r.jobLink || "").hostname;
      } catch {
        return null;
      }
    },
  }).flatMap(([topic, key]) => {
    const buckets = new Map<
      string,
      { topic: string; name: string; total: number; responses: number }
    >();
    for (const r of records) {
      const name = key(r) || "Unspecified";
      const b = buckets.get(name) ?? { topic, name, total: 0, responses: 0 };
      b.total++;
      if (
        ["OA", "Interview", "Final Round", "Offer", "Reject"].includes(r.status)
      )
        b.responses++;
      buckets.set(name, b);
    }
    return [...buckets.values()].sort((a, b) => b.total - a.total);
  });
  res.json({
    insights,
    total,
    counts,
    responseRate: total ? responded / total : 0,
    interviewRate: total ? interviews / total : 0,
    rateLabel:
      "Current-status proxies; historical transitions before tracking are unknown",
    recent,
    ...panels,
    ghostCount,
    weekly: trends.map((t) => ({
      date: t.week.toISOString().slice(0, 10),
      count: Number(t.count),
    })),
    monthly: monthly.map((t) => ({
      date: t.month.toISOString().slice(0, 7),
      count: Number(t.count),
    })),
  });
}
