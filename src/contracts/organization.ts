import { z } from "zod";
import { validateHalfOpenPair } from "./validation.ts";
import { CONTRACT_VERSION } from "./version.ts";

export const EDIT_ORGANIZATION_ENDPOINT_PATH = "/api/v1/edits/organization" as const;
export const EDIT_PROJECTS_ENDPOINT_PATH = "/api/v1/edits/projects" as const;
export const EDIT_CATEGORIES_ENDPOINT_PATH = "/api/v1/edits/categories" as const;
export const EDIT_OVERRIDES_ENDPOINT_PATH = "/api/v1/edits/overrides" as const;

export const organizationColorV1Schema = z.enum([
  "teal",
  "violet",
  "sky",
  "rose",
  "gold",
  "mint",
  "indigo",
  "amber",
  "slate",
]);

export const categoryScopeV1Schema = z.enum(["global"]);

export const fieldAssignmentSourceV1Schema = z.enum(["manual", "rule", "unassigned"]);

export const projectV1Schema = z.object({
  id: z.string().min(1).max(128),
  name: z.string().min(1).max(120),
  color: organizationColorV1Schema,
  archivedAt: z.iso.datetime().nullable(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});

export const categoryV1Schema = z
  .object({
    id: z.string().min(1).max(128),
    name: z.string().min(1).max(120),
    color: organizationColorV1Schema,
    scope: categoryScopeV1Schema,
    projectId: z.string().min(1).max(128).nullable(),
    archivedAt: z.iso.datetime().nullable(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
  })
  .superRefine((category, ctx) => {
    if (category.scope === "global" && category.projectId !== null) {
      ctx.addIssue({
        code: "custom",
        message: "Global categories must have projectId set to null.",
        path: ["projectId"],
      });
    }
  });

const overrideSourceAnchorV1Schema = z
  .object({
    bucketId: z.string().min(1).max(256),
    eventId: z.string().min(1).max(512),
    originalStart: z.iso.datetime(),
    originalEnd: z.iso.datetime(),
  })
  .superRefine((anchor, ctx) => {
    validateHalfOpenPair(anchor.originalStart, anchor.originalEnd, ctx);
  });

const overrideSourceAnchorRequestV1Schema = z
  .object({
    bucketId: z.string().min(1).max(256),
    eventId: z.string().min(1).max(512),
    originalStart: z.iso.datetime({ offset: true }),
    originalEnd: z.iso.datetime({ offset: true }),
  })
  .superRefine((anchor, ctx) => {
    validateHalfOpenPair(anchor.originalStart, anchor.originalEnd, ctx);
  });

export const spanFieldOverrideV1Schema = z
  .object({
    id: z.string().min(1).max(128),
    deviceId: z.string().min(1).max(256),
    start: z.iso.datetime(),
    end: z.iso.datetime(),
    projectOverridden: z.boolean(),
    projectId: z.string().min(1).max(128).nullable(),
    categoryOverridden: z.boolean(),
    categoryId: z.string().min(1).max(128).nullable(),
    sourceAnchors: z.array(overrideSourceAnchorV1Schema).max(64),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
  })
  .superRefine((override, ctx) => {
    validateHalfOpenPair(override.start, override.end, ctx);
    if (!override.projectOverridden && override.projectId !== null) {
      ctx.addIssue({
        code: "custom",
        message: "projectId must be null when projectOverridden is false.",
        path: ["projectId"],
      });
    }
    if (!override.categoryOverridden && override.categoryId !== null) {
      ctx.addIssue({
        code: "custom",
        message: "categoryId must be null when categoryOverridden is false.",
        path: ["categoryId"],
      });
    }
    if (!override.projectOverridden && !override.categoryOverridden) {
      ctx.addIssue({
        code: "custom",
        message: "A stored span field override must override project, category, or both.",
        path: ["projectOverridden"],
      });
    }
  });

export const createProjectRequestV1Schema = z.strictObject({
  name: z.string().trim().min(1).max(120),
  color: organizationColorV1Schema,
  expectedRevision: z.number().int().nonnegative().optional(),
});

export const updateProjectRequestV1Schema = z
  .strictObject({
    name: z.string().trim().min(1).max(120).optional(),
    color: organizationColorV1Schema.optional(),
    archived: z.boolean().optional(),
    expectedRevision: z.number().int().nonnegative().optional(),
  })
  .superRefine((req, ctx) => {
    if (req.name === undefined && req.color === undefined && req.archived === undefined) {
      ctx.addIssue({
        code: "custom",
        message: "At least one field (name, color, or archived) must be provided.",
        path: ["name"],
      });
    }
  });

export const createCategoryRequestV1Schema = z.strictObject({
  name: z.string().trim().min(1).max(120),
  color: organizationColorV1Schema,
  scope: categoryScopeV1Schema.optional(),
  expectedRevision: z.number().int().nonnegative().optional(),
});

export const updateCategoryRequestV1Schema = z
  .strictObject({
    name: z.string().trim().min(1).max(120).optional(),
    color: organizationColorV1Schema.optional(),
    archived: z.boolean().optional(),
    expectedRevision: z.number().int().nonnegative().optional(),
  })
  .superRefine((req, ctx) => {
    if (req.name === undefined && req.color === undefined && req.archived === undefined) {
      ctx.addIssue({
        code: "custom",
        message: "At least one field (name, color, or archived) must be provided.",
        path: ["name"],
      });
    }
  });

export const fieldOverrideActionV1Schema = z.discriminatedUnion("mode", [
  z.strictObject({
    mode: z.literal("manual"),
    value: z.string().min(1).max(128).nullable(),
  }),
  z.strictObject({
    mode: z.literal("automatic"),
  }),
]);

export const setSpanFieldOverrideRequestV1Schema = z
  .strictObject({
    deviceId: z.string().min(1).max(256),
    start: z.iso.datetime({ offset: true }),
    end: z.iso.datetime({ offset: true }),
    project: fieldOverrideActionV1Schema.optional(),
    category: fieldOverrideActionV1Schema.optional(),
    sourceAnchors: z.array(overrideSourceAnchorRequestV1Schema).max(64).optional(),
    expectedRevision: z.number().int().nonnegative().optional(),
  })
  .superRefine((req, ctx) => {
    validateHalfOpenPair(req.start, req.end, ctx);
    if (req.project === undefined && req.category === undefined) {
      ctx.addIssue({
        code: "custom",
        message: "At least one field action (project or category) must be provided.",
        path: ["project"],
      });
    }
  });

export const deleteSpanFieldOverrideRequestV1Schema = z.strictObject({
  expectedRevision: z.number().int().nonnegative().optional(),
});

export const assignmentRuleFieldV1Schema = z.enum(["app", "title", "site", "url"]);
export const assignmentRuleOperatorV1Schema = z.enum([
  "equals",
  "contains",
  "starts-with",
  "ends-with",
  "domain-matches",
  "glob",
]);

export const matchedConditionReasonV1Schema = z.object({
  field: assignmentRuleFieldV1Schema,
  operator: assignmentRuleOperatorV1Schema,
  pattern: z.string().min(1).max(256),
  summary: z.string().min(1).max(512),
});

export const fieldAssignmentExplanationV1Schema = z.object({
  field: z.enum(["project", "category"]),
  source: fieldAssignmentSourceV1Schema,
  valueId: z.string().min(1).max(128).nullable(),
  ruleId: z.string().min(1).max(128).nullable(),
  ruleName: z.string().min(1).max(120).nullable(),
  overriddenRuleId: z.string().min(1).max(128).nullable().optional(),
  overriddenRuleName: z.string().min(1).max(120).nullable().optional(),
  matchedConditions: z.array(matchedConditionReasonV1Schema),
  reason: z.string().min(1).max(1024),
});

export const spanAssignmentExplanationV1Schema = z.object({
  project: fieldAssignmentExplanationV1Schema,
  category: fieldAssignmentExplanationV1Schema,
});

export const organizationResponseV1Schema = z.object({
  contractVersion: z.literal(CONTRACT_VERSION),
  revision: z.number().int().nonnegative(),
  canUndo: z.boolean(),
  projects: z.array(projectV1Schema),
  categories: z.array(categoryV1Schema),
});

export type OrganizationColorV1 = z.infer<typeof organizationColorV1Schema>;
export type CategoryScopeV1 = z.infer<typeof categoryScopeV1Schema>;
export type FieldAssignmentSourceV1 = z.infer<typeof fieldAssignmentSourceV1Schema>;
export type AssignmentRuleFieldV1 = z.infer<typeof assignmentRuleFieldV1Schema>;
export type AssignmentRuleOperatorV1 = z.infer<typeof assignmentRuleOperatorV1Schema>;
export type MatchedConditionReasonV1 = z.infer<typeof matchedConditionReasonV1Schema>;
export type FieldAssignmentExplanationV1 = z.infer<typeof fieldAssignmentExplanationV1Schema>;
export type SpanAssignmentExplanationV1 = z.infer<typeof spanAssignmentExplanationV1Schema>;
export type ProjectV1 = z.infer<typeof projectV1Schema>;
export type CategoryV1 = z.infer<typeof categoryV1Schema>;
export type SpanFieldOverrideV1 = z.infer<typeof spanFieldOverrideV1Schema>;
export type CreateProjectRequestV1 = z.infer<typeof createProjectRequestV1Schema>;
export type UpdateProjectRequestV1 = z.infer<typeof updateProjectRequestV1Schema>;
export type CreateCategoryRequestV1 = z.infer<typeof createCategoryRequestV1Schema>;
export type UpdateCategoryRequestV1 = z.infer<typeof updateCategoryRequestV1Schema>;
export type FieldOverrideActionV1 = z.infer<typeof fieldOverrideActionV1Schema>;
export type SetSpanFieldOverrideRequestV1 = z.infer<typeof setSpanFieldOverrideRequestV1Schema>;
export type DeleteSpanFieldOverrideRequestV1 = z.infer<
  typeof deleteSpanFieldOverrideRequestV1Schema
>;
export type OrganizationResponseV1 = z.infer<typeof organizationResponseV1Schema>;

export function parseOrganizationResponseV1(input: unknown): OrganizationResponseV1 {
  return organizationResponseV1Schema.parse(input);
}
