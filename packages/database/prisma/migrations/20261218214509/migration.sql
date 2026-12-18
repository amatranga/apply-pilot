-- CreateTable
CREATE TABLE "TailoredResume" (
    "id" TEXT NOT NULL,
    "jobPostingId" TEXT NOT NULL,
    "profileId" TEXT NOT NULL,
    "templateId" TEXT NOT NULL,
    "templateName" TEXT NOT NULL,
    "inputHash" TEXT NOT NULL,
    "generatorVersion" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "snapshot" JSONB NOT NULL,
    "plan" JSONB NOT NULL,
    "resumeText" TEXT NOT NULL,
    "contactLine" TEXT NOT NULL DEFAULT '',
    "acceptedRewriteIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "usage" JSONB,
    "durationMs" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "approvedAt" TIMESTAMP(3),

    CONSTRAINT "TailoredResume_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "TailoredResume_profileId_jobPostingId_createdAt_idx" ON "TailoredResume"("profileId", "jobPostingId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "TailoredResume_jobPostingId_profileId_templateId_inputHash_key" ON "TailoredResume"("jobPostingId", "profileId", "templateId", "inputHash");

-- AddForeignKey
ALTER TABLE "TailoredResume" ADD CONSTRAINT "TailoredResume_jobPostingId_fkey" FOREIGN KEY ("jobPostingId") REFERENCES "JobPosting"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TailoredResume" ADD CONSTRAINT "TailoredResume_profileId_fkey" FOREIGN KEY ("profileId") REFERENCES "CandidateProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;
