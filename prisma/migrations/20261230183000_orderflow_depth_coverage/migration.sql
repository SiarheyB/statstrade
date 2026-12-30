-- Historical observations have no exact boundary. No table rewrite or backfill.
ALTER TABLE "ObDepthMinute"
  ADD COLUMN "bidDepthBps" SMALLINT,
  ADD COLUMN "askDepthBps" SMALLINT;
