export type QaCategory = "planning" | "execution" | "completion";
export type QaMode = "full-stack" | "frontend-only" | "api-only" | "qa-only";
export interface QaSettings {
  mode: QaMode;
  projectType: "existing" | "greenfield";
  targetBuild?: string;
  environment?: string;
  targetUrl?: string;
  approved?: Record<string, string>;
  requirementVersion?: number;
}

function define(id: string, taskName: string, category: QaCategory, lane: number, dependencies: string[],
  requiredArtifacts: string[], output = id + ".json") {
  return { id, taskId: id, agentId: "tester" as const, taskName, taskCategory: category,
    stage: id, lane, dependencies, requiredArtifacts, outputArtifacts: [output] };
}

const planning = "planning";
const execution = "execution";
const completion = "completion";
export const QA_TASKS = [
  define("requirement-review", "Requirement Review", planning, 4, ["criteria"], ["requirements.json"]),
  define("test-plan", "Test Plan", planning, 5, ["criteria"], ["approved-requirements"]),
  define("functional-test-cases", "Functional Test Cases", planning, 4, ["criteria"], ["acceptance-criteria"]),
  define("api-test-cases", "API Test Cases", planning, 1, ["contract"], ["openapi.yaml", "acceptance-criteria"]),
  define("ui-test-cases", "UI Test Cases", planning, 3, ["design"], ["design-spec.json"]),
  define("integration-test-cases", "Integration Test Cases", planning, 2, ["contract"], ["integration-contract"]),
  define("e2e-test-cases", "E2E Test Cases", planning, 4, ["flow", "design"], ["user-flow", "interface-specs"]),
  define("automation-test-prep", "Automation Test Prep", planning, 5, ["functional-test-cases"], ["test-framework", "test-cases"]),
  define("functional-test", "Functional Testing", execution, 4, ["functional-test-cases"], ["functional-test-cases.json", "testable-build"], "functional-test-report.json"),
  define("api-test", "API Testing", execution, 1, ["api-test-cases", "api"], ["api-test-cases.json", "api-ready"], "api-test-report.json"),
  define("ui-test", "UI Testing", execution, 3, ["ui-test-cases", "ui"], ["ui-test-cases.json", "ui-ready"], "ui-test-report.json"),
  define("integration-test", "Integration Testing", execution, 2, ["integration-test-cases"], ["integration-test-cases.json", "integrated-components"], "integration-test-report.json"),
  define("e2e-test", "E2E Testing", execution, 4, ["e2e-test-cases"], ["e2e-test-cases.json", "integrated-build"], "e2e-test-report.json"),
  define("accessibility-test", "Accessibility Testing", execution, 3, ["ui"], ["ui-ready", "accessibility-scope"], "accessibility-test-report.json"),
  define("visual-regression-test", "Visual Regression", execution, 3, ["ui"], ["ui-ready", "visual-baseline"], "visual-regression-test-report.json"),
  define("performance-test", "Performance Testing", execution, 0, ["criteria"], ["approved-nfr", "test-environment"], "performance-test-report.json"),
  define("analytics-test", "Analytics Testing", execution, 5, [], ["tracking-spec", "target-build"], "analytics-test-report.json"),
  define("retest", "Retest", completion, 1, ["api-test", "ui-test"], ["bug-fix", "bug-id", "original-case"], "retest-report.json"),
  define("regression", "Regression Testing", completion, 2, [], ["regression-scope", "target-build"], "regression-report.json"),
  define("test-report", "Test Report", completion, 2, [
    "api-test", "ui-test", "integration-test", "accessibility-test", "visual-regression-test",
    "performance-test", "analytics-test", "regression", "retest", "e2e-test", "functional-test",
  ], ["execution-results"]),
];
export const buildInputs = ["testable-build", "integrated-components", "integrated-build", "target-build"];
export const qaById = new Map(QA_TASKS.map((task) => [task.id, task]));
export const qaInputNames = [...new Set(QA_TASKS.flatMap((task) => task.requiredArtifacts))];
export const basicPlanning = ["requirement-review", "test-plan", "functional-test-cases"];
export function defaultQaTasks(mode: QaMode) {
  const api = ["api-test-cases", "api-test", "integration-test-cases", "integration-test"];
  const ui = ["ui-test-cases", "ui-test", "accessibility-test", "visual-regression-test"];
  const common = [...basicPlanning, "regression", "test-report"];
  if (mode === "api-only") return [...common, ...api];
  const functional = ["functional-test", "e2e-test-cases", "e2e-test"];
  if (mode === "frontend-only") return [...common, ...ui, ...functional];
  return [...common, ...api, ...ui, ...functional, "automation-test-prep"];
}

export function qaInScope(id: string, canExecute: boolean, development: boolean, settings?: QaSettings) {
  if (id === "retest" && !development && !settings?.approved?.["bug-fix"]) return false;
  if (basicPlanning.includes(id)) return true;
  if (!canExecute) return false;
  if (development || settings?.mode === "qa-only" || settings?.targetBuild) return true;
  return qaById.get(id)?.taskCategory === "planning" && id !== "automation-test-prep";
}
