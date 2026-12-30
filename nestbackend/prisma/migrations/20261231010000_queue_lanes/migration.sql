ALTER TABLE "BackgroundJob" ADD COLUMN "priority" INT NOT NULL DEFAULT 1, ADD COLUMN "lease" TEXT;
UPDATE "BackgroundJob" SET priority=CASE WHEN type LIKE 'export.%' THEN 0 ELSE 2 END
 WHERE status IN ('PENDING','RUNNING') AND type ~ '^(export|webhook|inventory|finance|stock)\.';
CREATE INDEX "BackgroundJob_status_priority_runAt_idx" ON "BackgroundJob"(status,priority DESC,"runAt");
CREATE TABLE "JobAttempt" (
 lease TEXT PRIMARY KEY, "jobId" TEXT NOT NULL REFERENCES "BackgroundJob"(id) ON DELETE CASCADE,
 attempt INT NOT NULL, "startedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT clock_timestamp(),
 "finishedAt" TIMESTAMPTZ(3), outcome TEXT NOT NULL DEFAULT 'RUNNING'
);
CREATE INDEX "JobAttempt_jobId_idx" ON "JobAttempt"("jobId");
CREATE TABLE "JobEffect" ("jobId" TEXT PRIMARY KEY REFERENCES "BackgroundJob"(id) ON DELETE CASCADE);
CREATE FUNCTION track_job_attempt() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF OLD.status='RUNNING' AND OLD.lease IS NOT NULL THEN
 UPDATE "JobAttempt" SET "finishedAt"=clock_timestamp(), outcome=CASE WHEN NEW.status='RUNNING' THEN 'ABANDONED' ELSE NEW.status::text END WHERE lease=OLD.lease;
 END IF;
 IF NEW.status='RUNNING' THEN
 INSERT INTO "JobAttempt"(lease,"jobId",attempt) VALUES(NEW.lease,NEW.id,NEW.attempts);
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER job_history AFTER UPDATE OF status ON "BackgroundJob" FOR EACH ROW WHEN (NEW.lease IS NOT NULL) EXECUTE FUNCTION track_job_attempt();
