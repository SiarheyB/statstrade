-- Leave historical volume-only samples unknown rather than inventing a zero.
ALTER TABLE "ObDepthMinute"
    ADD COLUMN "tradeCount" INTEGER,
    ADD COLUMN "tradeDelta" INTEGER;
