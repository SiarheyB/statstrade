CREATE TABLE "ObDepthMinute" (
  "symbol" TEXT NOT NULL,
  "exchange" TEXT NOT NULL,
  "bucket" TIMESTAMPTZ(3) NOT NULL,
  "levels" REAL[] NOT NULL CHECK (cardinality("levels") = 14),
  "mask" INTEGER NOT NULL,
  "epoch" INTEGER NOT NULL,
  "o" DOUBLE PRECISION NOT NULL,
  "h" DOUBLE PRECISION NOT NULL,
  "l" DOUBLE PRECISION NOT NULL,
  "c" DOUBLE PRECISION NOT NULL,
  PRIMARY KEY ("symbol", "exchange", "bucket")
);
