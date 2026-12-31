CREATE TYPE "CoverLetterGenerationStatus" AS ENUM ('QUEUED', 'RUNNING', 'COMPLETED', 'FAILED');

ALTER TABLE "ApplicationCoverLetter"
ADD COLUMN "generationStatus" "CoverLetterGenerationStatus",
ADD COLUMN "generationRunId" TEXT,
ADD COLUMN "generationError" TEXT;
