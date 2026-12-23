-- Count sign-in attempts per address, to lock it after too many.
CREATE TABLE "SignInAttempt" (
    "emailHash" TEXT NOT NULL,
    "attempts" INTEGER NOT NULL,
    "lastAttemptAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SignInAttempt_pkey" PRIMARY KEY ("emailHash")
);

CREATE INDEX "SignInAttempt_lastAttemptAt_idx" ON "SignInAttempt"("lastAttemptAt");
