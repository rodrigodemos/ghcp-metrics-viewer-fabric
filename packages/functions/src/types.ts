/**
 * Function schema types for RayfinClient.
 *
 * AUTO-GENERATED — do not edit manually.
 * Re-generated automatically when function source files change.
 *
 * If this file is not updating automatically, run:
 *   rayfin dev functions apply
 *
 * The schema is a closed object type: only the function names listed
 * below are accepted by RayfinClient.functions.<name>.invoke(...).
 * Adding, renaming, or changing the signature of a udf.func() call
 * regenerates this file and surfaces type errors at every consumer.
 *
 * IMPORTANT: This file must NOT import any Node.js packages — it is
 * resolved by the frontend app's TypeScript compiler.
 */

export type AppFunctionsSchema = {
  readControls: {
    input: Record<string, never>;
    output: { revision: string; mappings: { repo: string; project_id: string; wbs: string; customer: string; valid_from: string; valid_to: null | string; id?: undefined | string }[]; values: { project_id: string; period: string; baseline_hours: string; actual_hours: string; rate: string; status: 'measured' | 'estimated' | 'booked'; id?: undefined | string }[]; pricing: { valid_from: string; valid_to: null | string; price: string; status: 'measured'; id?: undefined | string }[]; invoices: { enterprise: string; period: string; usd: string; currency: 'USD'; basis: 'copilot-ai-credit-only'; approval_reference: string; approval: 'FINANCE_APPROVED'; id?: undefined | string }[] };
  };
  adminCapability: {
    input: Record<string, never>;
    output: boolean;
  };
  saveControls: {
    input: { requestJson: string };
    output: { revision: string };
  };
};
