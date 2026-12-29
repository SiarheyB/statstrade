import { z } from "zod";
import { FEATURE_DEFAULTS as defaults, type FeatureKey } from "./features";

// Use the same bounds on admin writes and on reads of older, unvalidated rows.
const toggle = z.object({}).strict();
export const indicatorSettings = {
  orderflow: toggle,
  orderflowDepth: toggle,
  orderflowTape: toggle,
  volumeProfile: z
    .object({
      bins: z.number().int().min(10).max(500).default(defaults.volumeProfile.bins),
      valueAreaPct: z.number().min(0.1).max(0.99).default(defaults.volumeProfile.valueAreaPct),
    })
    .strict(),
  divergenceScanner: z
    .object({
      minStrength: z.number().int().min(1).max(5).default(defaults.divergenceScanner.minStrength),
      lookbackBars: z.number().int().min(10).max(200).default(defaults.divergenceScanner.lookbackBars),
      minDivergenceBars: z
        .number()
        .int()
        .min(1)
        .max(200)
        .default(defaults.divergenceScanner.minDivergenceBars),
      maxDivergenceBars: z
        .number()
        .int()
        .min(1)
        .max(200)
        .default(defaults.divergenceScanner.maxDivergenceBars),
    })
    .strict()
    .refine((v) => v.minDivergenceBars <= v.maxDivergenceBars),
  imbalanceIndicator: z
    .object({
      highImbalanceThreshold: z
        .number()
        .min(0)
        .max(1)
        .default(defaults.imbalanceIndicator.highImbalanceThreshold),
      lowImbalanceThreshold: z
        .number()
        .min(-1)
        .max(0)
        .default(defaults.imbalanceIndicator.lowImbalanceThreshold),
      speedWindowMs: z
        .number()
        .min(60000)
        .max(300000)
        .multipleOf(60000)
        .default(defaults.imbalanceIndicator.speedWindowMs),
    })
    .strict(),
} satisfies Partial<Record<FeatureKey, z.ZodType>>;

export function validOrderflowSettings(key: FeatureKey, config: unknown) {
  if (!Object.hasOwn(indicatorSettings, key)) return true;
  return indicatorSettings[key as keyof typeof indicatorSettings].safeParse(config).success;
}
