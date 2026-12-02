-- CreateTable
CREATE TABLE "JobEvaluation" (
    "id" TEXT NOT NULL,
    "jobPostingId" TEXT NOT NULL,
    "profileId" TEXT NOT NULL,
    "eligible" BOOLEAN NOT NULL,
    "score" INTEGER NOT NULL,
    "evidenceCoverage" INTEGER NOT NULL,
    "evaluation" JSONB NOT NULL,
    "match" JSONB NOT NULL,
    "evaluatorVersion" TEXT NOT NULL,
    "inputHash" TEXT NOT NULL,
    "evaluatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "JobEvaluation_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "JobEvaluation_profileId_eligible_score_idx" ON "JobEvaluation"("profileId", "eligible", "score");

-- CreateIndex
CREATE UNIQUE INDEX "JobEvaluation_jobPostingId_profileId_key" ON "JobEvaluation"("jobPostingId", "profileId");

-- AddForeignKey
ALTER TABLE "JobEvaluation" ADD CONSTRAINT "JobEvaluation_jobPostingId_fkey" FOREIGN KEY ("jobPostingId") REFERENCES "JobPosting"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "JobEvaluation" ADD CONSTRAINT "JobEvaluation_profileId_fkey" FOREIGN KEY ("profileId") REFERENCES "CandidateProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;
