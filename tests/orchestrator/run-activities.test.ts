import test from "node:test";
import assert from "node:assert/strict";
import { runActivities, type RunState } from "../../src/data/run.ts";

test("Live Feed shows stage duration in minutes or hours", () => {
  const state: RunState = {
    finished: true,
    stages: [
      {
        name: "01-ba",
        role: "BA",
        status: "completed",
        summary: "Done",
        startedAt: "2026-12-25T10:00:00.000Z",
        at: "2026-12-25T10:04:00.000Z",
      },
      {
        name: "02-sa",
        role: "SA",
        status: "completed",
        summary: "Designed",
        startedAt: "2026-12-25T10:00:00.000Z",
        at: "2026-12-25T11:05:00.000Z",
      },
      {
        name: "03-ux",
        role: "UX/UI",
        status: "completed",
        summary: "No timing data",
        at: "2026-12-25T11:05:00.000Z",
      },
      {
        name: "04-backend",
        role: "Backend",
        status: "completed",
        summary: "Fast task",
        startedAt: "2026-12-25T11:04:40.000Z",
        at: "2026-12-25T11:05:00.000Z",
      },
    ],
  };
  const activities = runActivities(state);

  assert.equal(activities.find(activity => activity.agent === "BA")!.duration, "ใช้เวลา 4 นาที");
  assert.equal(activities.find(activity => activity.agent === "SA")!.duration, "ใช้เวลา 1 ชม. 5 นาที");
  assert.equal(activities.find(activity => activity.agent === "UX/UI")!.duration, undefined);
  assert.equal(activities.find(activity => activity.agent === "Backend")!.duration, "ใช้เวลา น้อยกว่า 1 นาที");
});

test("Live Feed shows elapsed duration for active work", () => {
  const startedAt = new Date(Date.now() - 70 * 60_000).toISOString();
  const activities = runActivities({
    finished: false,
    stages: [],
    active: [{ name: "03-backend", role: "Backend", startedAt }],
  });

  assert.equal(activities[0].duration, "ทำงานมา 1 ชม. 10 นาที");
});

test("Live Feed falls back to run start time for legacy BA state", () => {
  const state: RunState = {
    startedAt: "2026-12-25T10:00:00.000Z",
    finished: true,
    stages: [{
      name: "01-ba",
      role: "BA",
      status: "failed",
      summary: "Failed",
      at: "2026-12-25T10:04:00.000Z",
    }],
  };

  assert.equal(runActivities(state)[0].duration, "ใช้เวลา 4 นาที");
});
