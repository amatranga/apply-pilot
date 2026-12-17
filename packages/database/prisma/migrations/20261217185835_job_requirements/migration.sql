-- CreateTable
CREATE TABLE "JobRequirements" (
    "jobPostingId" TEXT NOT NULL,
    "inputHash" TEXT NOT NULL,
    "extractorVersion" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "requirements" JSONB NOT NULL,
    "usage" JSONB,
    "durationMs" INTEGER NOT NULL,
    "extractedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "JobRequirements_pkey" PRIMARY KEY ("jobPostingId")
);

-- AddForeignKey
ALTER TABLE "JobRequirements" ADD CONSTRAINT "JobRequirements_jobPostingId_fkey" FOREIGN KEY ("jobPostingId") REFERENCES "JobPosting"("id") ON DELETE CASCADE ON UPDATE CASCADE;
