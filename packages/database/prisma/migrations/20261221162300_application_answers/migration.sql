-- CreateEnum
CREATE TYPE "ApplicationQuestionMode" AS ENUM ('NARRATIVE', 'MANUAL');

-- CreateTable
CREATE TABLE "ApplicationQuestion" (
    "id" TEXT NOT NULL,
    "jobPostingId" TEXT NOT NULL,
    "profileId" TEXT NOT NULL,
    "question" TEXT NOT NULL,
    "mode" "ApplicationQuestionMode" NOT NULL,
    "maxCharacters" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ApplicationQuestion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ApplicationAnswer" (
    "id" TEXT NOT NULL,
    "questionId" TEXT NOT NULL,
    "inputHash" TEXT NOT NULL,
    "generatorVersion" TEXT NOT NULL,
    "model" TEXT,
    "snapshot" JSONB NOT NULL,
    "proposal" JSONB,
    "answerText" TEXT NOT NULL DEFAULT '',
    "revision" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "approvedAt" TIMESTAMP(3),
    "usage" JSONB,
    "durationMs" INTEGER,

    CONSTRAINT "ApplicationAnswer_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ApplicationQuestion_profileId_jobPostingId_createdAt_idx" ON "ApplicationQuestion"("profileId", "jobPostingId", "createdAt");

-- CreateIndex
CREATE INDEX "ApplicationAnswer_questionId_createdAt_idx" ON "ApplicationAnswer"("questionId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "ApplicationAnswer_questionId_inputHash_key" ON "ApplicationAnswer"("questionId", "inputHash");

-- AddForeignKey
ALTER TABLE "ApplicationQuestion" ADD CONSTRAINT "ApplicationQuestion_jobPostingId_fkey" FOREIGN KEY ("jobPostingId") REFERENCES "JobPosting"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ApplicationQuestion" ADD CONSTRAINT "ApplicationQuestion_profileId_fkey" FOREIGN KEY ("profileId") REFERENCES "CandidateProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ApplicationAnswer" ADD CONSTRAINT "ApplicationAnswer_questionId_fkey" FOREIGN KEY ("questionId") REFERENCES "ApplicationQuestion"("id") ON DELETE CASCADE ON UPDATE CASCADE;

