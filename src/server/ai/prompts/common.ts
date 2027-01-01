import { z } from "zod";

function describeLimit(bound: string, value: unknown, unit: string) {
  return typeof value === "number" ? `${bound} ${value} ${unit}${value === 1 ? "" : "s"}` : "";
}

// Only strip keywords on schema nodes. A properties map can itself contain a field named "pattern".
export function providerJsonSchema(schema: z.ZodType): string {
  const result = z.toJSONSchema(schema, {
    override({ jsonSchema }) {
      // Keep bounds visible to the model even where the CLI cannot enforce them. Zod enforces them locally.
      const bounds = [
        describeLimit("at least", jsonSchema.minLength, "character"),
        describeLimit("at most", jsonSchema.maxLength, "character"),
        describeLimit("at least", jsonSchema.minItems, "item"),
        describeLimit("at most", jsonSchema.maxItems, "item"),
      ].filter(Boolean).join(", ");
      if (bounds) jsonSchema.description = [jsonSchema.description, bounds].filter(Boolean).join(". ");
      delete jsonSchema.minLength;
      delete jsonSchema.maxLength;
      delete jsonSchema.minItems;
      delete jsonSchema.maxItems;
      delete jsonSchema.pattern;
      delete jsonSchema.format;
    },
  });
  delete result.$schema;
  return JSON.stringify(result);
}

export const proseRules = [
  "Use plain prose without markup, line breaks, URLs or bare domains. Use a product name or describe the activity instead of copying a hostname.",
  "Outside permitted fact tokens, do not write digits, number words, dates, times, percentages or units in prose. Keep handles in their own fields, never in prose.",
].join(" ");
