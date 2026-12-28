import { parseObject, requirementSlice } from "../../orchestrator/role-context.ts";
import type { QaSettings } from "./qa.ts";

export function validRequirements(content: string) {
  const value = parseObject(content);
  return !!value && (["requirements.md", "markdown"].some(key =>
    typeof value[key] === "string" && /\b(?:FR|US|NFR)-\d+\b/.test(String(value[key]))) ||
    ["userStories", "requirements", "functionalRequirements"].some(key => {
      const entries = value[key];
      return Array.isArray(entries) && entries.some(item => typeof item?.id === "string" && item.id.trim());
    }));
}

export function validApprovedRequirements(content: string) {
  if (!validRequirements(content)) return false;
  const criteria = requirementSlice(content, "tester", []);
  return typeof criteria === "string" ? /\bAC-\d+\b/.test(criteria) : !!criteria?.acceptanceCriteria;
}

export interface ApprovalContext {
  baRequested: boolean;
  revision: number;
  decision?: "approve" | "reject" | "pending" | "invalid";
  external?: { content: string; revision: number; approved: boolean };
  qa?: QaSettings;
}

// An approval file that exists must carry an explicit decision. A missing file is the
// caller's concern (undefined); anything unreadable or shapeless is "invalid", never absent.
export function approvalDecisionOf(value: unknown): "approve" | "reject" | "pending" | "invalid" {
  const decision = value && typeof value === "object" && !Array.isArray(value)
    ? (value as { decision?: unknown }).decision : undefined;
  return decision === "approve" || decision === "reject" || decision === "pending" ? decision : "invalid";
}

export interface ExternalApproval {
  decision: "approve" | "reject";
  requirementVersion: string;
  requirementHash: string;
  artifactHash: string;
}

export function approvedExternalArtifact(approval: ExternalApproval | undefined, requirementVersion: string,
  requirementHash: string, artifactHash: string, content: string) {
  return approval?.decision === "approve" && approval.requirementVersion === requirementVersion &&
    approval.requirementHash === requirementHash && approval.artifactHash === artifactHash &&
    validApprovedRequirements(content);
}

export function approvalPolicy(context: ApprovalContext) {
  if (!Number.isSafeInteger(context.revision) || context.revision < 1) return false;
  if (context.decision && context.decision !== "approve") return false;
  if (context.external) {
    const external = context.external;
    return !context.baRequested && external.approved && external.revision === context.revision &&
      validApprovedRequirements(external.content);
  }
  if (context.decision) return context.decision === "approve";
  if (context.baRequested) return false;
  const qa = context.qa;
  return !!qa?.approved && qa.requirementVersion === context.revision &&
    Object.values(qa.approved).some(value => value.trim().length > 0);
}

// A requested parent must finish. A disabled parent requires a validated substitute
// or an explicit exception from the existing stage policy.
export function stageBarrier(requested: boolean, status: string | undefined, substitute: boolean) {
  if (substitute && (!requested || status === "skipped")) return false;
  return status !== "completed";
}

export const QA_PLANNING_LIMIT = 3;
