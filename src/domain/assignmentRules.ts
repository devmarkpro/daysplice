import { compareLexicographically, parseIsoInstantMs } from "./isoInstant.ts";
import type {
  Category,
  FieldAssignmentSource,
  Project,
  SpanFieldOverride,
} from "./organization.ts";

export const ASSIGNMENT_RULE_FIELDS = ["app", "title", "site", "url"] as const;
export type AssignmentRuleField = (typeof ASSIGNMENT_RULE_FIELDS)[number];

export const ASSIGNMENT_RULE_OPERATORS = [
  "equals",
  "contains",
  "starts-with",
  "ends-with",
  "domain-matches",
  "glob",
] as const;
export type AssignmentRuleOperator = (typeof ASSIGNMENT_RULE_OPERATORS)[number];

export const ASSIGNMENT_RULE_MATCH_MODES = ["all", "any"] as const;
export type AssignmentRuleMatchMode = (typeof ASSIGNMENT_RULE_MATCH_MODES)[number];

export const MAX_RULESET_RULES = 200;
export const MAX_CONDITIONS_PER_RULE = 10;
export const MAX_RULE_NAME_LENGTH = 120;
export const MAX_RULE_PATTERN_LENGTH = 256;
export const MAX_RULE_INPUT_LENGTH = 4096;
export const MAX_GLOB_WILDCARDS = 8;
export const MAX_EXPLANATION_REASON_LENGTH = 512;

export interface AssignmentRuleCondition {
  readonly field: AssignmentRuleField;
  readonly operator: AssignmentRuleOperator;
  readonly value: string;
  readonly caseSensitive?: boolean | undefined;
}

export interface AssignmentRule {
  readonly id: string;
  readonly name: string;
  readonly enabled: boolean;
  /** Explicit deterministic order (lower runs first; ties break by lexicographical rule id). */
  readonly priority: number;
  readonly matchMode: AssignmentRuleMatchMode;
  readonly conditions: readonly AssignmentRuleCondition[];
  readonly projectId: string | null;
  readonly categoryId: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface AssignmentRuleDraftInput {
  readonly id: string;
  readonly name: string;
  readonly enabled: boolean;
  readonly priority: number;
  readonly matchMode: AssignmentRuleMatchMode;
  readonly conditions: readonly AssignmentRuleCondition[];
  readonly projectId: string | null;
  readonly categoryId: string | null;
}

export type AssignmentRuleValidationCode =
  | "too-many-rules"
  | "duplicate-rule-id"
  | "empty-rule-id"
  | "empty-name"
  | "name-too-long"
  | "invalid-priority"
  | "empty-conditions"
  | "too-many-conditions"
  | "empty-pattern"
  | "pattern-too-long"
  | "invalid-operator-for-field"
  | "url-query-or-fragment-forbidden"
  | "invalid-domain-pattern"
  | "too-many-glob-wildcards"
  | "case-sensitive-unsupported"
  | "missing-assignment-target"
  | "unknown-project"
  | "unknown-category";

export interface AssignmentRuleValidationIssue {
  readonly ruleIndex: number;
  readonly ruleId: string | null;
  readonly conditionIndex: number | null;
  readonly code: AssignmentRuleValidationCode;
  readonly message: string;
}

export interface AssignmentRulesetValidationResult {
  readonly valid: boolean;
  readonly issues: readonly AssignmentRuleValidationIssue[];
}

export interface MatchedConditionReason {
  readonly field: AssignmentRuleField;
  readonly operator: AssignmentRuleOperator;
  readonly pattern: string;
  readonly summary: string;
}

export interface FieldAssignmentExplanation {
  readonly field: "project" | "category";
  readonly source: FieldAssignmentSource;
  readonly valueId: string | null;
  readonly ruleId: string | null;
  readonly ruleName: string | null;
  readonly overriddenRuleId?: string | null | undefined;
  readonly overriddenRuleName?: string | null | undefined;
  readonly matchedConditions: readonly MatchedConditionReason[];
  readonly reason: string;
}

export interface SpanAssignmentExplanation {
  readonly project: FieldAssignmentExplanation;
  readonly category: FieldAssignmentExplanation;
}

export interface RuleEvaluationCandidate {
  readonly app: string;
  readonly title: string;
  readonly site?: string | undefined;
  readonly url?: string | undefined;
}

export interface RuleEvaluationOutcome {
  readonly projectId: string | null;
  readonly categoryId: string | null;
  readonly projectSource: "rule" | "unassigned";
  readonly categorySource: "rule" | "unassigned";
  readonly projectRuleId: string | null;
  readonly categoryRuleId: string | null;
  readonly explanation: SpanAssignmentExplanation;
}

interface RuleFieldWinner {
  readonly ruleId: string;
  readonly ruleName: string;
  readonly valueId: string;
  readonly matchedConditions: readonly MatchedConditionReason[];
}

interface CompiledRuleCondition {
  readonly field: AssignmentRuleField;
  readonly operator: AssignmentRuleOperator;
  readonly rawPattern: string;
  readonly normalizedPattern: string;
  readonly caseSensitive: boolean;
  readonly isDnsDomainPattern: boolean;
  readonly summary: string;
  readonly valid: boolean;
}

interface CompiledAssignmentRule {
  readonly id: string;
  readonly name: string;
  readonly priority: number;
  readonly matchMode: AssignmentRuleMatchMode;
  readonly conditions: readonly CompiledRuleCondition[];
  readonly projectId: string | null;
  readonly categoryId: string | null;
  readonly valid: boolean;
}

export interface CompiledAssignmentRuleset {
  readonly rules: readonly CompiledAssignmentRule[];
}

function truncatePrefixSafe(value: string, maxLength: number): string {
  if (value.length <= maxLength) {
    return value;
  }
  let end = maxLength;
  const lastCode = value.charCodeAt(end - 1);
  if (lastCode >= 0xd800 && lastCode <= 0xdbff) {
    end -= 1;
  }
  return value.slice(0, end);
}

function truncateSuffixSafe(value: string, maxLength: number): string {
  if (value.length <= maxLength) {
    return value;
  }
  let start = value.length - maxLength;
  const firstCode = value.charCodeAt(start);
  if (firstCode >= 0xdc00 && firstCode <= 0xdfff) {
    start += 1;
  }
  return value.slice(start);
}

/**
 * Caps human-readable explanation reasons safely within `MAX_EXPLANATION_REASON_LENGTH`
 * (well under the 1,024-character wire contract limit) while `matchedConditions` keeps full details.
 */
export function formatRuleReasonText(
  ruleName: string,
  matchedConditions: readonly MatchedConditionReason[],
): string {
  const conditionText = matchedConditions.map((c) => c.summary).join(" & ");
  const full = `Matched rule "${ruleName}" (${conditionText})`;
  if (full.length <= MAX_EXPLANATION_REASON_LENGTH) {
    return full;
  }
  return `${truncatePrefixSafe(full, MAX_EXPLANATION_REASON_LENGTH - 1)}…`;
}

function collapseControlWhitespace(value: string): string {
  let out = "";
  let inControlRun = false;
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    const isControlWs =
      code === 0x09 || code === 0x0a || code === 0x0d || code < 0x20 || code === 0x7f;
    if (isControlWs) {
      if (!inControlRun) {
        out += " ";
        inControlRun = true;
      }
    } else {
      out += value[index] ?? "";
      inControlRun = false;
    }
  }
  return out.trim();
}

function collapseConsecutiveStars(pattern: string): string {
  let out = "";
  let prevStar = false;
  for (const ch of pattern) {
    if (ch === "*") {
      if (!prevStar) {
        out += "*";
        prevStar = true;
      }
    } else {
      out += ch;
      prevStar = false;
    }
  }
  return out;
}

function countGlobWildcards(collapsedPattern: string): number {
  let count = 0;
  for (const ch of collapsedPattern) {
    if (ch === "*" || ch === "?") {
      count += 1;
    }
  }
  return count;
}

function isIpv4Address(host: string): boolean {
  const parts = host.split(".");
  if (parts.length !== 4) {
    return false;
  }
  for (const part of parts) {
    if (part.length === 0 || part.length > 3) {
      return false;
    }
    for (const ch of part) {
      if (ch < "0" || ch > "9") {
        return false;
      }
    }
    if (Number(part) > 255) {
      return false;
    }
  }
  return true;
}

function isValidDomainPattern(rawPattern: string): boolean {
  const normalized = rawPattern.normalize("NFC").trim().toLowerCase();
  if (
    normalized.length === 0 ||
    normalized.length > 253 ||
    normalized.includes("://") ||
    normalized.includes("/") ||
    normalized.includes("?") ||
    normalized.includes("#") ||
    normalized.includes("@") ||
    normalized.includes(":") ||
    normalized.includes("*") ||
    normalized.startsWith(".") ||
    normalized.endsWith(".")
  ) {
    return false;
  }
  const labels = normalized.split(".");
  for (const label of labels) {
    if (label.length === 0 || label.startsWith("-") || label.endsWith("-")) {
      return false;
    }
    for (let index = 0; index < label.length; index += 1) {
      const code = label.charCodeAt(index);
      const isAllowedAscii =
        (code >= 0x30 && code <= 0x39) ||
        (code >= 0x61 && code <= 0x7a) ||
        code === 0x2d ||
        code === 0x5f;
      if (!isAllowedAscii && code <= 0x7f) {
        return false;
      }
    }
  }
  return true;
}

function extractHostWithoutPort(siteOrUrl: string, field: "site" | "url"): string | null {
  const trimmed = siteOrUrl.trim().toLowerCase();
  if (trimmed.length === 0) {
    return null;
  }
  let authority = trimmed;
  if (field === "url") {
    const schemeIdx = trimmed.indexOf("://");
    if (schemeIdx <= 0) {
      return null;
    }
    const afterScheme = trimmed.slice(schemeIdx + 3);
    const slashIdx = afterScheme.indexOf("/");
    authority = slashIdx >= 0 ? afterScheme.slice(0, slashIdx) : afterScheme;
  }
  if (authority.startsWith("[")) {
    const closeIdx = authority.indexOf("]");
    return closeIdx >= 0 ? authority.slice(0, closeIdx + 1) : null;
  }
  const colonIdx = authority.indexOf(":");
  const host = colonIdx >= 0 ? authority.slice(0, colonIdx) : authority;
  return host.endsWith(".") && host.length > 1 ? host.slice(0, -1) : host;
}

/**
 * Bounded iterative two-pointer wildcard matcher (`*` matches 0+ chars, `?` matches 1 char).
 * Evaluates the bounded normalized prefix (up to `MAX_RULE_INPUT_LENGTH` = 4,096 chars) in
 * worst-case O(|text| * |pattern|) time with zero exponential regex backtracking.
 */
function matchBoundedGlob(text: string, pattern: string): boolean {
  let ti = 0;
  let pi = 0;
  let starIdx = -1;
  let matchIdx = 0;

  while (ti < text.length) {
    const p = pattern[pi];
    if (pi < pattern.length && (p === "?" || p === text[ti])) {
      ti += 1;
      pi += 1;
    } else if (pi < pattern.length && p === "*") {
      starIdx = pi;
      matchIdx = ti;
      pi += 1;
    } else if (starIdx !== -1) {
      pi = starIdx + 1;
      matchIdx += 1;
      ti = matchIdx;
    } else {
      return false;
    }
  }

  while (pi < pattern.length && pattern[pi] === "*") {
    pi += 1;
  }
  return pi === pattern.length;
}

/**
 * Normalizes a captured field value deterministically with Unicode NFC, outer whitespace trim,
 * control-character collapsing for `app`/`title`, case folding (unless `caseSensitive`), and
 * surrogate-safe length bounding (`MAX_RULE_INPUT_LENGTH` = 4,096 chars).
 */
export function normalizeRuleCandidateValue(
  rawValue: string | undefined,
  field: AssignmentRuleField,
  options: { readonly caseSensitive: boolean; readonly mode: "prefix" | "suffix" },
): string | null {
  if (rawValue === undefined) {
    return null;
  }
  const bounded =
    options.mode === "suffix"
      ? truncateSuffixSafe(rawValue, MAX_RULE_INPUT_LENGTH)
      : truncatePrefixSafe(rawValue, MAX_RULE_INPUT_LENGTH);
  const nfc = bounded.normalize("NFC");
  const cleaned =
    field === "app" || field === "title" ? collapseControlWhitespace(nfc) : nfc.trim();
  if (cleaned.length === 0) {
    return null;
  }
  const forceLower = field === "site" || !options.caseSensitive;
  return forceLower ? cleaned.toLowerCase() : cleaned;
}

/**
 * Normalizes a rule pattern using the exact same Unicode NFC, `app`/`title` control-whitespace
 * collapsing, consecutive-`*` collapsing for `glob`, and case-folding rules as candidate values.
 */
export function normalizeRulePatternValue(
  rawPattern: string,
  field: AssignmentRuleField,
  operator: AssignmentRuleOperator,
  caseSensitive: boolean,
): string {
  const nfc = rawPattern.normalize("NFC");
  const cleaned =
    field === "app" || field === "title" ? collapseControlWhitespace(nfc) : nfc.trim();
  const collapsed = operator === "glob" ? collapseConsecutiveStars(cleaned) : cleaned;
  const forceLower = field === "site" || operator === "domain-matches" || !caseSensitive;
  return forceLower ? collapsed.toLowerCase() : collapsed;
}

function formatConditionSummary(condition: AssignmentRuleCondition): string {
  const displayPattern = condition.value.trim();
  return `${condition.field} ${condition.operator} "${displayPattern}"`;
}

function validateRuleMetadata(
  rule: AssignmentRuleDraftInput,
  ruleIndex: number,
  seenIds: Set<string>,
  projectIds: ReadonlySet<string> | null,
  categoryIds: ReadonlySet<string> | null,
  issues: AssignmentRuleValidationIssue[],
): string | null {
  const trimmedId = rule.id.trim();
  const ruleId = trimmedId.length > 0 ? trimmedId : null;

  if (trimmedId.length === 0) {
    issues.push({
      ruleIndex,
      ruleId: null,
      conditionIndex: null,
      code: "empty-rule-id",
      message: "Rule ID cannot be empty.",
    });
  } else if (seenIds.has(trimmedId)) {
    issues.push({
      ruleIndex,
      ruleId,
      conditionIndex: null,
      code: "duplicate-rule-id",
      message: `Duplicate rule ID "${truncatePrefixSafe(trimmedId, 64)}".`,
    });
  } else {
    seenIds.add(trimmedId);
  }

  const trimmedName = rule.name.trim();
  if (trimmedName.length === 0) {
    issues.push({
      ruleIndex,
      ruleId,
      conditionIndex: null,
      code: "empty-name",
      message: "Rule name cannot be empty.",
    });
  } else if (trimmedName.length > MAX_RULE_NAME_LENGTH) {
    issues.push({
      ruleIndex,
      ruleId,
      conditionIndex: null,
      code: "name-too-long",
      message: `Rule name cannot exceed ${String(MAX_RULE_NAME_LENGTH)} characters.`,
    });
  }

  if (!Number.isInteger(rule.priority) || rule.priority < 0) {
    issues.push({
      ruleIndex,
      ruleId,
      conditionIndex: null,
      code: "invalid-priority",
      message: "Rule priority must be a non-negative integer.",
    });
  }

  if (rule.projectId === null && rule.categoryId === null) {
    issues.push({
      ruleIndex,
      ruleId,
      conditionIndex: null,
      code: "missing-assignment-target",
      message: "Rule must assign at least a project or a category.",
    });
  }

  if (rule.projectId !== null && projectIds !== null && !projectIds.has(rule.projectId)) {
    issues.push({
      ruleIndex,
      ruleId,
      conditionIndex: null,
      code: "unknown-project",
      message: `Referenced project "${truncatePrefixSafe(rule.projectId, 64)}" does not exist.`,
    });
  }

  if (rule.categoryId !== null && categoryIds !== null && !categoryIds.has(rule.categoryId)) {
    issues.push({
      ruleIndex,
      ruleId,
      conditionIndex: null,
      code: "unknown-category",
      message: `Referenced category "${truncatePrefixSafe(rule.categoryId, 64)}" does not exist.`,
    });
  }

  if (rule.conditions.length === 0) {
    issues.push({
      ruleIndex,
      ruleId,
      conditionIndex: null,
      code: "empty-conditions",
      message: "Rule must include at least one condition.",
    });
  } else if (rule.conditions.length > MAX_CONDITIONS_PER_RULE) {
    issues.push({
      ruleIndex,
      ruleId,
      conditionIndex: null,
      code: "too-many-conditions",
      message: `Rule cannot exceed ${String(MAX_CONDITIONS_PER_RULE)} conditions.`,
    });
  }

  return ruleId;
}

function validateSingleCondition(
  cond: AssignmentRuleCondition,
  ruleIndex: number,
  ruleId: string | null,
  conditionIndex: number,
  issues: AssignmentRuleValidationIssue[],
): void {
  const trimmedValue = cond.value.trim();
  if (trimmedValue.length === 0) {
    issues.push({
      ruleIndex,
      ruleId,
      conditionIndex,
      code: "empty-pattern",
      message: "Condition pattern cannot be empty.",
    });
    return;
  }

  if (trimmedValue.length > MAX_RULE_PATTERN_LENGTH) {
    issues.push({
      ruleIndex,
      ruleId,
      conditionIndex,
      code: "pattern-too-long",
      message: `Condition pattern cannot exceed ${String(MAX_RULE_PATTERN_LENGTH)} characters.`,
    });
  }

  if (cond.operator === "domain-matches" && cond.field !== "site" && cond.field !== "url") {
    issues.push({
      ruleIndex,
      ruleId,
      conditionIndex,
      code: "invalid-operator-for-field",
      message: 'Operator "domain-matches" can only be used with "site" or "url" fields.',
    });
  }

  if (
    cond.caseSensitive === true &&
    (cond.field === "site" || cond.operator === "domain-matches")
  ) {
    issues.push({
      ruleIndex,
      ruleId,
      conditionIndex,
      code: "case-sensitive-unsupported",
      message: 'Case-sensitive matching is not supported for "site" or "domain-matches".',
    });
  }

  if (
    cond.field === "url" &&
    (trimmedValue.includes("#") || (cond.operator !== "glob" && trimmedValue.includes("?")))
  ) {
    issues.push({
      ruleIndex,
      ruleId,
      conditionIndex,
      code: "url-query-or-fragment-forbidden",
      message:
        "URL patterns cannot contain query strings (?) or fragments (#) because captured URLs are minimized before matching.",
    });
  }

  if (cond.operator === "domain-matches" && !isValidDomainPattern(trimmedValue)) {
    const preview =
      trimmedValue.length > 64 ? `${truncatePrefixSafe(trimmedValue, 63)}…` : trimmedValue;
    issues.push({
      ruleIndex,
      ruleId,
      conditionIndex,
      code: "invalid-domain-pattern",
      message: `Invalid domain pattern "${preview}". Provide a bare hostname such as "example.test".`,
    });
  }

  if (cond.operator === "glob") {
    const collapsed = collapseConsecutiveStars(trimmedValue.normalize("NFC"));
    if (countGlobWildcards(collapsed) > MAX_GLOB_WILDCARDS) {
      issues.push({
        ruleIndex,
        ruleId,
        conditionIndex,
        code: "too-many-glob-wildcards",
        message: `Glob pattern cannot contain more than ${String(MAX_GLOB_WILDCARDS)} wildcards (* or ?).`,
      });
    }
  }
}

/**
 * Validates a candidate assignment ruleset and returns structured, non-throwing issues
 * covering field/operator compatibility, URL data minimization, domain syntax, glob wildcard caps,
 * pattern lengths, assignment targets, and optional project/category catalog existence.
 */
export function validateAssignmentRuleset(
  rules: readonly AssignmentRuleDraftInput[],
  catalog?: {
    readonly projects?: readonly Project[];
    readonly categories?: readonly Category[];
  },
): AssignmentRulesetValidationResult {
  const issues: AssignmentRuleValidationIssue[] = [];
  const projectIds =
    catalog?.projects !== undefined ? new Set(catalog.projects.map((p) => p.id)) : null;
  const categoryIds =
    catalog?.categories !== undefined ? new Set(catalog.categories.map((c) => c.id)) : null;

  if (rules.length > MAX_RULESET_RULES) {
    issues.push({
      ruleIndex: MAX_RULESET_RULES,
      ruleId: null,
      conditionIndex: null,
      code: "too-many-rules",
      message: `Ruleset cannot exceed ${String(MAX_RULESET_RULES)} rules.`,
    });
  }

  const seenIds = new Set<string>();
  for (let ruleIndex = 0; ruleIndex < rules.length; ruleIndex += 1) {
    const rule = rules[ruleIndex];
    if (rule === undefined) {
      continue;
    }
    const ruleId = validateRuleMetadata(rule, ruleIndex, seenIds, projectIds, categoryIds, issues);
    for (let condIndex = 0; condIndex < rule.conditions.length; condIndex += 1) {
      const cond = rule.conditions[condIndex];
      if (cond !== undefined) {
        validateSingleCondition(cond, ruleIndex, ruleId, condIndex, issues);
      }
    }
  }

  return {
    valid: issues.length === 0,
    issues,
  };
}

export function sortAssignmentRules<T extends { readonly priority: number; readonly id: string }>(
  rules: readonly T[],
): T[] {
  return [...rules].sort(
    (left, right) =>
      left.priority - right.priority || compareLexicographically(left.id, right.id),
  );
}

/**
 * Shared pure materializer converting validated rule drafts into persisted `AssignmentRule`
 * records while preserving existing `createdAt` timestamps for unchanged rule IDs.
 */
export function materializeAssignmentRules(
  drafts: readonly AssignmentRuleDraftInput[],
  previousRules: readonly AssignmentRule[],
  nowIso: string,
): AssignmentRule[] {
  const previousById = new Map(previousRules.map((rule) => [rule.id, rule]));
  return sortAssignmentRules(
    drafts.map((draft) => {
      const id = draft.id.trim();
      const prev = previousById.get(id);
      return {
        id,
        name: draft.name.trim(),
        enabled: draft.enabled,
        priority: draft.priority,
        matchMode: draft.matchMode,
        conditions: draft.conditions.map((cond) => ({
          field: cond.field,
          operator: cond.operator,
          value: cond.value.trim(),
          ...(cond.caseSensitive !== undefined ? { caseSensitive: cond.caseSensitive } : {}),
        })),
        projectId: draft.projectId,
        categoryId: draft.categoryId,
        createdAt: prev?.createdAt ?? nowIso,
        updatedAt: nowIso,
      };
    }),
  );
}

function compileSingleCondition(cond: AssignmentRuleCondition): CompiledRuleCondition {
  const localIssues: AssignmentRuleValidationIssue[] = [];
  validateSingleCondition(cond, 0, null, 0, localIssues);
  const caseSensitive = cond.caseSensitive === true;
  const normalizedPattern = normalizeRulePatternValue(
    cond.value,
    cond.field,
    cond.operator,
    caseSensitive,
  );
  const isDnsDomainPattern =
    cond.operator === "domain-matches" &&
    localIssues.length === 0 &&
    !isIpv4Address(normalizedPattern) &&
    !normalizedPattern.startsWith("[");
  return {
    field: cond.field,
    operator: cond.operator,
    rawPattern: cond.value.trim(),
    normalizedPattern,
    caseSensitive,
    isDnsDomainPattern,
    summary: formatConditionSummary(cond),
    valid: localIssues.length === 0,
  };
}

function hasValidRuleMetadata(rule: AssignmentRuleDraftInput): boolean {
  const id = rule.id.trim();
  const name = rule.name.trim();
  return (
    id.length > 0 &&
    name.length > 0 &&
    name.length <= MAX_RULE_NAME_LENGTH &&
    Number.isInteger(rule.priority) &&
    rule.priority >= 0 &&
    rule.conditions.length > 0 &&
    rule.conditions.length <= MAX_CONDITIONS_PER_RULE &&
    (rule.projectId !== null || rule.categoryId !== null)
  );
}

/**
 * Precompiles valid enabled rules in deterministic `(priority ASC, id ASC)` order for fast
 * repeated evaluation. Invalid drafts are skipped cleanly so preview never throws on malformed inputs.
 */
export function compileAssignmentRuleset(
  rules: readonly AssignmentRuleDraftInput[],
): CompiledAssignmentRuleset {
  const seenIds = new Set<string>();
  const validEnabled: AssignmentRuleDraftInput[] = [];
  for (const rule of rules) {
    if (!hasValidRuleMetadata(rule)) {
      continue;
    }
    const trimmedId = rule.id.trim();
    if (seenIds.has(trimmedId)) {
      continue;
    }
    seenIds.add(trimmedId);
    if (rule.enabled) {
      validEnabled.push({ ...rule, id: trimmedId, name: rule.name.trim() });
    }
  }

  const compiled: CompiledAssignmentRule[] = [];
  for (const rule of sortAssignmentRules(validEnabled)) {
    const compiledConditions = rule.conditions.map(compileSingleCondition);
    if (compiledConditions.every((c) => c.valid)) {
      compiled.push({
        id: rule.id,
        name: rule.name,
        priority: rule.priority,
        matchMode: rule.matchMode,
        conditions: compiledConditions,
        projectId: rule.projectId,
        categoryId: rule.categoryId,
        valid: true,
      });
    }
  }

  return { rules: compiled };
}

function extractCandidateFieldValue(
  candidate: RuleEvaluationCandidate,
  field: AssignmentRuleField,
): string | undefined {
  switch (field) {
    case "app":
      return candidate.app;
    case "title":
      return candidate.title;
    case "site":
      return candidate.site;
    case "url":
      return candidate.url;
  }
}

class CandidateNormalizationCache {
  private readonly candidate: RuleEvaluationCandidate;
  private readonly normalizedValues = new Map<string, string | null>();
  private readonly extractedHosts = new Map<"site" | "url", string | null>();

  constructor(candidate: RuleEvaluationCandidate) {
    this.candidate = candidate;
  }

  getNormalized(
    field: AssignmentRuleField,
    caseSensitive: boolean,
    mode: "prefix" | "suffix",
  ): string | null {
    const effectiveCaseSensitive = field === "site" ? false : caseSensitive;
    const key = `${field}:${effectiveCaseSensitive ? "1" : "0"}:${mode}`;
    const cached = this.normalizedValues.get(key);
    if (cached !== undefined) {
      return cached;
    }
    const raw = extractCandidateFieldValue(this.candidate, field);
    const computed = normalizeRuleCandidateValue(raw, field, {
      caseSensitive: effectiveCaseSensitive,
      mode,
    });
    this.normalizedValues.set(key, computed);
    return computed;
  }

  getHost(field: "site" | "url"): string | null {
    const cached = this.extractedHosts.get(field);
    if (cached !== undefined) {
      return cached;
    }
    const raw = extractCandidateFieldValue(this.candidate, field);
    const computed = raw !== undefined ? extractHostWithoutPort(raw, field) : null;
    this.extractedHosts.set(field, computed);
    return computed;
  }
}

function matchesCompiledCondition(
  cond: CompiledRuleCondition,
  cache: CandidateNormalizationCache,
): boolean {
  if (!cond.valid) {
    return false;
  }

  if (cond.operator === "domain-matches") {
    if (cond.field !== "site" && cond.field !== "url") {
      return false;
    }
    const candidateHost = cache.getHost(cond.field);
    if (candidateHost === null) {
      return false;
    }
    if (candidateHost === cond.normalizedPattern) {
      return true;
    }
    return cond.isDnsDomainPattern && candidateHost.endsWith(`.${cond.normalizedPattern}`);
  }

  const normalizedValue = cache.getNormalized(
    cond.field,
    cond.caseSensitive,
    cond.operator === "ends-with" ? "suffix" : "prefix",
  );
  if (normalizedValue === null) {
    return false;
  }

  switch (cond.operator) {
    case "equals":
      return normalizedValue === cond.normalizedPattern;
    case "contains":
      return normalizedValue.includes(cond.normalizedPattern);
    case "starts-with":
      return normalizedValue.startsWith(cond.normalizedPattern);
    case "ends-with":
      return normalizedValue.endsWith(cond.normalizedPattern);
    case "glob":
      return matchBoundedGlob(normalizedValue, cond.normalizedPattern);
  }
}

function evaluateCompiledRule(
  rule: CompiledAssignmentRule,
  cache: CandidateNormalizationCache,
): readonly MatchedConditionReason[] | null {
  if (!rule.valid) {
    return null;
  }

  const matched: MatchedConditionReason[] = [];
  for (const cond of rule.conditions) {
    if (matchesCompiledCondition(cond, cache)) {
      matched.push({
        field: cond.field,
        operator: cond.operator,
        pattern: cond.rawPattern,
        summary: cond.summary,
      });
    } else if (rule.matchMode === "all") {
      return null;
    }
  }

  return matched.length > 0 ? matched : null;
}

function buildRuleExplanation(
  field: "project" | "category",
  winner: RuleFieldWinner | null,
): FieldAssignmentExplanation {
  if (winner === null) {
    return {
      field,
      source: "unassigned",
      valueId: null,
      ruleId: null,
      ruleName: null,
      matchedConditions: [],
      reason: "No enabled rule matched",
    };
  }
  return {
    field,
    source: "rule",
    valueId: winner.valueId,
    ruleId: winner.ruleId,
    ruleName: winner.ruleName,
    matchedConditions: winner.matchedConditions,
    reason: formatRuleReasonText(winner.ruleName, winner.matchedConditions),
  };
}

/**
 * Evaluates a precompiled ruleset against one captured activity slice, normalizing each field
 * at most once per slice and resolving `project` and `category` independently.
 */
export function evaluateCompiledRuleset(
  ruleset: CompiledAssignmentRuleset,
  candidate: RuleEvaluationCandidate,
): RuleEvaluationOutcome {
  let projectWinner: RuleFieldWinner | null = null;
  let categoryWinner: RuleFieldWinner | null = null;
  const cache = new CandidateNormalizationCache(candidate);

  for (const rule of ruleset.rules) {
    const needsProject = projectWinner === null && rule.projectId !== null;
    const needsCategory = categoryWinner === null && rule.categoryId !== null;
    if (!needsProject && !needsCategory) {
      if (projectWinner !== null && categoryWinner !== null) {
        break;
      }
      continue;
    }

    const matchedConditions = evaluateCompiledRule(rule, cache);
    if (matchedConditions === null) {
      continue;
    }

    if (needsProject && rule.projectId !== null) {
      projectWinner = {
        ruleId: rule.id,
        ruleName: rule.name,
        valueId: rule.projectId,
        matchedConditions,
      };
    }
    if (needsCategory && rule.categoryId !== null) {
      categoryWinner = {
        ruleId: rule.id,
        ruleName: rule.name,
        valueId: rule.categoryId,
        matchedConditions,
      };
    }

    if (projectWinner !== null && categoryWinner !== null) {
      break;
    }
  }

  return {
    projectId: projectWinner?.valueId ?? null,
    categoryId: categoryWinner?.valueId ?? null,
    projectSource: projectWinner !== null ? "rule" : "unassigned",
    categorySource: categoryWinner !== null ? "rule" : "unassigned",
    projectRuleId: projectWinner?.ruleId ?? null,
    categoryRuleId: categoryWinner?.ruleId ?? null,
    explanation: {
      project: buildRuleExplanation("project", projectWinner),
      category: buildRuleExplanation("category", categoryWinner),
    },
  };
}

/**
 * Convenience single-call evaluator wrapping `compileAssignmentRuleset` + `evaluateCompiledRuleset`.
 */
export function evaluateAssignmentRules(
  rules: readonly AssignmentRuleDraftInput[],
  candidate: RuleEvaluationCandidate,
): RuleEvaluationOutcome {
  return evaluateCompiledRuleset(compileAssignmentRuleset(rules), candidate);
}

/**
 * Filters an automatic `rule` explanation down to the conditions that actually match at least one
 * source inside a sliced Edited span (so splitting a coalesced `matchMode: "any"` Observed span
 * never reports conditions that only matched another slice).
 */
export function filterRuleExplanationForSources(
  explanation: FieldAssignmentExplanation,
  sources: readonly RuleEvaluationCandidate[],
): FieldAssignmentExplanation {
  if (explanation.source !== "rule" || explanation.matchedConditions.length <= 1 || sources.length === 0) {
    return explanation;
  }
  const sourceCaches = sources.map((src) => new CandidateNormalizationCache(src));
  const kept = explanation.matchedConditions.filter((reason) => {
    const compiled = compileSingleCondition({
      field: reason.field,
      operator: reason.operator,
      value: reason.pattern,
      caseSensitive: false,
    });
    return sourceCaches.some((cache) => matchesCompiledCondition(compiled, cache));
  });
  if (kept.length === 0 || kept.length === explanation.matchedConditions.length) {
    return explanation;
  }
  return {
    ...explanation,
    matchedConditions: kept,
    reason: formatRuleReasonText(explanation.ruleName ?? "", kept),
  };
}

/**
 * Builds the Edited-layer explanation for one field when a manual override takes precedence
 * over any underlying automatic rule result.
 */
export function buildManualFieldExplanation(
  field: "project" | "category",
  manualValueId: string | null,
  underlyingObservedExplanation: FieldAssignmentExplanation | undefined,
): FieldAssignmentExplanation {
  const overriddenRuleId =
    underlyingObservedExplanation?.source === "rule" ? underlyingObservedExplanation.ruleId : null;
  const overriddenRuleName =
    underlyingObservedExplanation?.source === "rule"
      ? underlyingObservedExplanation.ruleName
      : null;

  const baseReason =
    manualValueId !== null
      ? "Manual override on Edited span"
      : "Manual override to Unassigned on Edited span";
  const rawReason =
    overriddenRuleName !== null
      ? `${baseReason} (overrides rule "${overriddenRuleName}")`
      : baseReason;
  const reason =
    rawReason.length > MAX_EXPLANATION_REASON_LENGTH
      ? `${truncatePrefixSafe(rawReason, MAX_EXPLANATION_REASON_LENGTH - 1)}…`
      : rawReason;

  return {
    field,
    source: "manual",
    valueId: manualValueId,
    ruleId: null,
    ruleName: null,
    ...(overriddenRuleId !== null ? { overriddenRuleId } : {}),
    ...(overriddenRuleName !== null ? { overriddenRuleName } : {}),
    matchedConditions: [],
    reason,
  };
}

export interface RulesetPreviewFieldState {
  readonly projectId: string | null;
  readonly categoryId: string | null;
  readonly projectSource: FieldAssignmentSource;
  readonly categorySource: FieldAssignmentSource;
  readonly projectRuleId: string | null;
  readonly categoryRuleId: string | null;
}

export interface RulesetPreviewExample {
  readonly start: string;
  readonly end: string;
  readonly durationMs: number;
  readonly app: string;
  readonly site?: string | undefined;
  readonly before: RulesetPreviewFieldState;
  readonly after: RulesetPreviewFieldState & {
    readonly explanation: SpanAssignmentExplanation;
  };
  readonly changedFields: readonly ("project" | "category")[];
  readonly blockedByManualOverride: {
    readonly project: boolean;
    readonly category: boolean;
  };
}

export interface RulesetPreviewRuleMatchCount {
  readonly ruleId: string;
  readonly ruleName: string;
  readonly projectMatches: number;
  readonly categoryMatches: number;
  readonly totalDurationMs: number;
}

export interface RulesetPreviewSummary {
  readonly totalActiveSpans: number;
  readonly matchedSpanCount: number;
  readonly changedSpanCount: number;
  readonly changedProjectCount: number;
  readonly changedCategoryCount: number;
  readonly manualOverrideConflictCount: number;
  readonly ruleMatchCounts: readonly RulesetPreviewRuleMatchCount[];
}

export interface RulesetPreviewInputSpan {
  readonly start: string;
  readonly end: string;
  readonly durationMs: number;
  readonly app: string;
  readonly site?: string | undefined;
  readonly projectId?: string | null | undefined;
  readonly categoryId?: string | null | undefined;
  readonly projectSource?: FieldAssignmentSource | undefined;
  readonly categorySource?: FieldAssignmentSource | undefined;
  readonly projectRuleId?: string | null | undefined;
  readonly categoryRuleId?: string | null | undefined;
  readonly assignmentExplanation?: SpanAssignmentExplanation | undefined;
}

export interface RulesetPreviewResult {
  readonly validation: AssignmentRulesetValidationResult;
  readonly summary: RulesetPreviewSummary;
  readonly examples: readonly RulesetPreviewExample[];
}

interface IndexedPreviewSpan {
  readonly span: RulesetPreviewInputSpan;
  readonly startMs: number;
  readonly endMs: number;
}

interface MutableRuleStat {
  readonly ruleId: string;
  readonly ruleName: string;
  projectMatches: number;
  categoryMatches: number;
  totalDurationMs: number;
}

function toFieldState(span: RulesetPreviewInputSpan): RulesetPreviewFieldState {
  const projectId = span.projectId ?? null;
  const categoryId = span.categoryId ?? null;
  return {
    projectId,
    categoryId,
    projectSource: span.projectSource ?? (projectId !== null ? "rule" : "unassigned"),
    categorySource: span.categorySource ?? (categoryId !== null ? "rule" : "unassigned"),
    projectRuleId: span.projectRuleId ?? null,
    categoryRuleId: span.categoryRuleId ?? null,
  };
}

function defaultSpanExplanation(span: RulesetPreviewInputSpan): SpanAssignmentExplanation {
  const state = toFieldState(span);
  return {
    project: {
      field: "project",
      source: state.projectSource,
      valueId: state.projectId,
      ruleId: state.projectRuleId,
      ruleName: null,
      matchedConditions: [],
      reason:
        state.projectSource === "manual"
          ? "Manual override on Edited span"
          : "No enabled rule matched",
    },
    category: {
      field: "category",
      source: state.categorySource,
      valueId: state.categoryId,
      ruleId: state.categoryRuleId,
      ruleName: null,
      matchedConditions: [],
      reason:
        state.categorySource === "manual"
          ? "Manual override on Edited span"
          : "No enabled rule matched",
    },
  };
}

function buildRuleStatMap(
  candidateRules: readonly AssignmentRuleDraftInput[],
): Map<string, MutableRuleStat> {
  const ruleStats = new Map<string, MutableRuleStat>();
  for (const rule of sortAssignmentRules(candidateRules)) {
    const ruleId = rule.id.trim();
    if (ruleId.length === 0 || ruleStats.has(ruleId)) {
      continue;
    }
    ruleStats.set(ruleId, {
      ruleId,
      ruleName: truncatePrefixSafe(rule.name.trim(), MAX_RULE_NAME_LENGTH),
      projectMatches: 0,
      categoryMatches: 0,
      totalDurationMs: 0,
    });
  }
  return ruleStats;
}

function creditRuleStats(
  ruleStats: Map<string, MutableRuleStat>,
  afterState: RulesetPreviewFieldState,
  durationMs: number,
): void {
  const credited = new Set<string>();
  if (afterState.projectSource === "rule" && afterState.projectRuleId !== null) {
    const stat = ruleStats.get(afterState.projectRuleId);
    if (stat !== undefined) {
      stat.projectMatches += 1;
      stat.totalDurationMs += durationMs;
      credited.add(afterState.projectRuleId);
    }
  }
  if (afterState.categorySource === "rule" && afterState.categoryRuleId !== null) {
    const stat = ruleStats.get(afterState.categoryRuleId);
    if (stat !== undefined) {
      stat.categoryMatches += 1;
      if (!credited.has(afterState.categoryRuleId)) {
        stat.totalDurationMs += durationMs;
      }
    }
  }
}

function indexSortedSpans(spans: readonly RulesetPreviewInputSpan[]): IndexedPreviewSpan[] {
  return spans.map((span) => ({
    span,
    startMs: parseIsoInstantMs(span.start),
    endMs: parseIsoInstantMs(span.end),
  }));
}

function collectOverlappingFromCursor(
  sortedItems: readonly IndexedPreviewSpan[],
  cursorRef: { index: number },
  targetStartMs: number,
  targetEndMs: number,
): IndexedPreviewSpan[] {
  while (cursorRef.index < sortedItems.length) {
    const item = sortedItems[cursorRef.index];
    if (item === undefined || item.endMs > targetStartMs) {
      break;
    }
    cursorRef.index += 1;
  }
  const overlaps: IndexedPreviewSpan[] = [];
  for (let probe = cursorRef.index; probe < sortedItems.length; probe += 1) {
    const item = sortedItems[probe];
    if (item === undefined || item.startMs >= targetEndMs) {
      break;
    }
    if (item.endMs > targetStartMs) {
      overlaps.push(item);
    }
  }
  return overlaps;
}

const UNASSIGNED_FIELD_STATE: RulesetPreviewFieldState = {
  projectId: null,
  categoryId: null,
  projectSource: "unassigned",
  categorySource: "unassigned",
  projectRuleId: null,
  categoryRuleId: null,
};

/**
 * Pure read-only O(N + M) ordered-cursor comparison between current Edited active spans and
 * candidate Edited active spans (already reconstructed with the candidate ruleset + existing
 * manual overrides). Aligns intervals across any same-app splits introduced or removed by rules.
 */
export function computeRulesetDryRunDiff(input: {
  readonly validation: AssignmentRulesetValidationResult;
  readonly candidateRules: readonly AssignmentRuleDraftInput[];
  readonly beforeActiveSpans: readonly RulesetPreviewInputSpan[];
  readonly afterActiveSpans: readonly RulesetPreviewInputSpan[];
  readonly afterObservedActiveSpans: readonly RulesetPreviewInputSpan[];
  readonly maxExamples?: number;
}): RulesetPreviewResult {
  const maxExamples = input.maxExamples ?? 25;
  const beforeIndexed = indexSortedSpans(input.beforeActiveSpans);
  const afterObservedIndexed = indexSortedSpans(input.afterObservedActiveSpans);
  const ruleStats = buildRuleStatMap(input.candidateRules);

  const beforeCursor = { index: 0 };
  const obsCursor = { index: 0 };

  let matchedSpanCount = 0;
  let changedSpanCount = 0;
  let changedProjectCount = 0;
  let changedCategoryCount = 0;
  let manualOverrideConflictCount = 0;
  const examples: RulesetPreviewExample[] = [];

  for (const afterSpan of input.afterActiveSpans) {
    const afterStartMs = parseIsoInstantMs(afterSpan.start);
    const afterEndMs = parseIsoInstantMs(afterSpan.end);
    const afterState = toFieldState(afterSpan);
    const afterExplanation = afterSpan.assignmentExplanation ?? defaultSpanExplanation(afterSpan);

    const obsOverlaps = collectOverlappingFromCursor(
      afterObservedIndexed,
      obsCursor,
      afterStartMs,
      afterEndMs,
    );
    const coveringObs = obsOverlaps.find(
      (item) => item.startMs <= afterStartMs && item.endMs >= afterEndMs,
    );
    const obsProjectRuleId = coveringObs?.span.projectRuleId ?? afterState.projectRuleId;
    const obsCategoryRuleId = coveringObs?.span.categoryRuleId ?? afterState.categoryRuleId;

    const projectBlockedByManual =
      afterState.projectSource === "manual" && obsProjectRuleId !== null;
    const categoryBlockedByManual =
      afterState.categorySource === "manual" && obsCategoryRuleId !== null;
    if (projectBlockedByManual || categoryBlockedByManual) {
      manualOverrideConflictCount += 1;
    }

    if (
      afterState.projectSource === "rule" ||
      afterState.categorySource === "rule" ||
      projectBlockedByManual ||
      categoryBlockedByManual
    ) {
      matchedSpanCount += 1;
    }

    creditRuleStats(ruleStats, afterState, afterSpan.durationMs);

    const overlappingBefore = collectOverlappingFromCursor(
      beforeIndexed,
      beforeCursor,
      afterStartMs,
      afterEndMs,
    );
    const segments =
      overlappingBefore.length > 0
        ? overlappingBefore.map((item) => ({
            startMs: Math.max(afterStartMs, item.startMs),
            endMs: Math.min(afterEndMs, item.endMs),
            beforeState: toFieldState(item.span),
          }))
        : [{ startMs: afterStartMs, endMs: afterEndMs, beforeState: UNASSIGNED_FIELD_STATE }];

    let spanChangedProject = false;
    let spanChangedCategory = false;

    for (const seg of segments) {
      if (seg.endMs <= seg.startMs) {
        continue;
      }
      const projDiff = seg.beforeState.projectId !== afterState.projectId;
      const catDiff = seg.beforeState.categoryId !== afterState.categoryId;
      spanChangedProject ||= projDiff;
      spanChangedCategory ||= catDiff;

      if (
        (projDiff || catDiff || projectBlockedByManual || categoryBlockedByManual) &&
        examples.length < maxExamples
      ) {
        const changedFields: ("project" | "category")[] = [];
        if (projDiff) {
          changedFields.push("project");
        }
        if (catDiff) {
          changedFields.push("category");
        }
        examples.push({
          start: new Date(seg.startMs).toISOString(),
          end: new Date(seg.endMs).toISOString(),
          durationMs: seg.endMs - seg.startMs,
          app: afterSpan.app,
          ...(afterSpan.site !== undefined ? { site: afterSpan.site } : {}),
          before: seg.beforeState,
          after: { ...afterState, explanation: afterExplanation },
          changedFields,
          blockedByManualOverride: {
            project: projectBlockedByManual,
            category: categoryBlockedByManual,
          },
        });
      }
    }

    if (spanChangedProject) {
      changedProjectCount += 1;
    }
    if (spanChangedCategory) {
      changedCategoryCount += 1;
    }
    if (spanChangedProject || spanChangedCategory) {
      changedSpanCount += 1;
    }
  }

  return {
    validation: input.validation,
    summary: {
      totalActiveSpans: input.afterActiveSpans.length,
      matchedSpanCount,
      changedSpanCount,
      changedProjectCount,
      changedCategoryCount,
      manualOverrideConflictCount,
      ruleMatchCounts: [...ruleStats.values()],
    },
    examples,
  };
}

export type FieldOverrideReference = SpanFieldOverride;
