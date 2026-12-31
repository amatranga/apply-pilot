-- CreateTable
CREATE TABLE "ApplicationCoverLetter" (
    "id" TEXT NOT NULL,
    "applicationId" TEXT NOT NULL,
    "inputHash" TEXT NOT NULL,
    "generatorVersion" TEXT NOT NULL,
    "model" TEXT,
    "snapshot" JSONB NOT NULL,
    "proposal" JSONB,
    "text" TEXT NOT NULL DEFAULT '',
    "revision" INTEGER NOT NULL DEFAULT 0,
    "approvedAt" TIMESTAMP(3),
    "usage" JSONB,
    "durationMs" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ApplicationCoverLetter_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ApplicationCoverLetter_applicationId_key" ON "ApplicationCoverLetter"("applicationId");

-- AddForeignKey
ALTER TABLE "ApplicationCoverLetter" ADD CONSTRAINT "ApplicationCoverLetter_applicationId_fkey" FOREIGN KEY ("applicationId") REFERENCES "Application"("id") ON DELETE CASCADE ON UPDATE CASCADE;

