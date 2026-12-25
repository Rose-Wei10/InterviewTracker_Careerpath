CREATE TABLE "SavedJob" (
"id" TEXT PRIMARY KEY, "userId" TEXT NOT NULL REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
"identity" TEXT NOT NULL, "details" JSONB NOT NULL, "updatedAt" TIMESTAMP(3) NOT NULL,
"applicationId" TEXT
);
CREATE UNIQUE INDEX "SavedJob_userId_identity_key" ON "SavedJob"("userId","identity");
