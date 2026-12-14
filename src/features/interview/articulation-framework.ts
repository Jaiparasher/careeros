export type ArticulationMode =
  | "conceptual"
  | "coding"
  | "system_design"
  | "project_defense"
  | "practical_debugging";

export interface ArticulationStep {
  stepNumber: number;
  title: string;
  prompt: string;
  exampleCue: string;
}

export interface ArticulationFramework {
  mode: ArticulationMode;
  label: string;
  description: string;
  steps: ArticulationStep[];
  outlineTemplate: string;
}

export interface ArticulationContextInput {
  questionType?: string | null;
  skillName?: string | null;
  topic?: string | null;
  questionText?: string | null;
}

const FRAMEWORKS: Record<ArticulationMode, Omit<ArticulationFramework, "outlineTemplate">> = {
  conceptual: {
    mode: "conceptual",
    label: "Core Concept Framework",
    description:
      "Lead with a crisp definition, unpack internal mechanics, ground it in real Java/Spring experience, and close with limits.",
    steps: [
      {
        stepNumber: 1,
        title: "Direct Answer",
        prompt: "What is it in 1–2 sentences?",
        exampleCue: "State the core purpose before diving into internals.",
      },
      {
        stepNumber: 2,
        title: "How It Works",
        prompt: "Walk through internal mechanics, lifecycle, or key components.",
        exampleCue: "Explain step-by-step execution or memory/thread flow.",
      },
      {
        stepNumber: 3,
        title: "Concrete Example",
        prompt: "Where have you used or debugged this in Java / Spring Boot / SQL?",
        exampleCue: "Reference an endpoint, annotation, query, or production bug.",
      },
      {
        stepNumber: 4,
        title: "Trade-offs & Limits",
        prompt: "When does it hurt performance, memory, or complexity?",
        exampleCue: "Contrast with an alternative approach and failure mode.",
      },
      {
        stepNumber: 5,
        title: "Key Takeaway",
        prompt: "Summarize the practical decision rule in one line.",
        exampleCue: "Use X when A applies; prefer Y when B dominates.",
      },
    ],
  },
  coding: {
    mode: "coding",
    label: "Coding & Algorithm Explanation",
    description:
      "Communicate problem-solving aloud smoothly before and during code walkthroughs.",
    steps: [
      {
        stepNumber: 1,
        title: "Clarify Constraints",
        prompt: "Restate input bounds, null/empty rules, and expected output.",
        exampleCue: "Call out mutability, duplicates, sorting, or overflow risks.",
      },
      {
        stepNumber: 2,
        title: "Baseline Approach",
        prompt: "Briefly mention the straightforward brute force and why it bottlenecks.",
        exampleCue: "Establish O(n^2) baseline in one sentence.",
      },
      {
        stepNumber: 3,
        title: "Optimal Strategy",
        prompt: "Name the data structure / pattern and walk through state updates.",
        exampleCue: "Explain invariant maintenance across iterations.",
      },
      {
        stepNumber: 4,
        title: "Time & Space Complexity",
        prompt: "Justify auxiliary structures, recursion stack, and worst-case bounds.",
        exampleCue: "Distinguish average vs worst-case complexity.",
      },
      {
        stepNumber: 5,
        title: "Edge Cases",
        prompt: "Verify empty inputs, single elements, cycles, or concurrency hazards.",
        exampleCue: "Trace a small concrete example step by step.",
      },
    ],
  },
  system_design: {
    mode: "system_design",
    label: "System Design & Architecture Structure",
    description:
      "Organize open-ended design answers cleanly from requirements through scale bottlenecks and trade-offs.",
    steps: [
      {
        stepNumber: 1,
        title: "Requirements & Scope",
        prompt: "Clarify core functional APIs plus latency, throughput, and consistency needs.",
        exampleCue: "Keep assumptions concrete and concise.",
      },
      {
        stepNumber: 2,
        title: "Architecture & Data Flow",
        prompt: "Describe services, API boundaries, queues, and storage flow end-to-end.",
        exampleCue: "Trace write path vs read path clearly.",
      },
      {
        stepNumber: 3,
        title: "Data Model & Scaling",
        prompt: "Justify schema/indexing, caching, partitioning, or async consumers.",
        exampleCue: "Connect Kafka partitions, Redis caching, or DB indexes to bottlenecks.",
      },
      {
        stepNumber: 4,
        title: "Failure Modes & Trade-offs",
        prompt: "Address retries, idempotency, backpressure, or CAP/consistency trade-offs.",
        exampleCue: "Explain what happens when downstream dependencies stall.",
      },
      {
        stepNumber: 5,
        title: "Observability Summary",
        prompt: "Note key metrics, alerts, and the primary architectural takeaway.",
        exampleCue: "Tie choice back to maintainability and cost.",
      },
    ],
  },
  project_defense: {
    mode: "project_defense",
    label: "Project Defense & Behavioural (STAR+T)",
    description:
      "Defend architectural choices and ownership authentically without vague team generalizations.",
    steps: [
      {
        stepNumber: 1,
        title: "Context & Problem",
        prompt: "What real problem, constraint, or failure triggered this work?",
        exampleCue: "Anchor specifically in your TCS or Lovable project scope.",
      },
      {
        stepNumber: 2,
        title: "Your Technical Ownership",
        prompt: "What exact API, schema, query, or design decision did YOU build?",
        exampleCue: "Use first-person concrete details rather than generic 'we'.",
      },
      {
        stepNumber: 3,
        title: "Alternative & Trade-off",
        prompt: "What simpler or competing approach did you reject, and why?",
        exampleCue: "Show awareness of latency, complexity, or team maintenance cost.",
      },
      {
        stepNumber: 4,
        title: "Verification & Edge Cases",
        prompt: "How did you test correctness, failures, or rollbacks?",
        exampleCue: "Cover validation, error handling, or data integrity checks.",
      },
      {
        stepNumber: 5,
        title: "Outcome & Reflection",
        prompt: "What improved as a result, and what would you refine next?",
        exampleCue: "Stick strictly to verified facts and honest lessons.",
      },
    ],
  },
  practical_debugging: {
    mode: "practical_debugging",
    label: "Scenario, SQL & Debugging Flow",
    description:
      "Structure troubleshooting and practical backend engineering answers logically under pressure.",
    steps: [
      {
        stepNumber: 1,
        title: "Direct Hypothesis",
        prompt: "State the likely cause or direct solution strategy upfront.",
        exampleCue: "Avoid rambling through symptoms before giving your thesis.",
      },
      {
        stepNumber: 2,
        title: "Diagnosis & Evidence",
        prompt: "What logs, metrics, thread dumps, or EXPLAIN plan confirm it?",
        exampleCue: "Describe how to isolate root cause cleanly.",
      },
      {
        stepNumber: 3,
        title: "Concrete Fix",
        prompt: "Walk through the exact code, query, index, or transaction change.",
        exampleCue: "Keep configuration/syntax accurate.",
      },
      {
        stepNumber: 4,
        title: "Side Effects & Trade-offs",
        prompt: "What write penalty, lock contention, or memory cost does the fix introduce?",
        exampleCue: "Example: index write amplification or pool exhaustion.",
      },
      {
        stepNumber: 5,
        title: "Guardrail / Summary",
        prompt: "How would you prevent regressions via tests or monitoring?",
        exampleCue: "End with automated test or alert check.",
      },
    ],
  },
};

/**
 * Infers the most suitable articulation structure from question metadata cleanly without AI calls.
 */
export function inferArticulationMode(input: ArticulationContextInput): ArticulationMode {
  const qType = (input.questionType || "").trim().toLowerCase();
  const skill = (input.skillName || "").trim().toLowerCase();
  const topic = (input.topic || "").trim().toLowerCase();
  const text = (input.questionText || "").trim().toLowerCase();

  if (
    qType === "project_deep_dive" ||
    qType === "behavioral" ||
    skill.includes("project deep dive") ||
    skill.includes("behavioral") ||
    topic.includes("star")
  ) {
    return "project_defense";
  }

  if (
    qType === "design" ||
    skill.includes("system design") ||
    skill.includes("low-level design") ||
    skill.includes("high-level design") ||
    skill === "lld" ||
    skill === "hld"
  ) {
    return "system_design";
  }

  if (qType === "coding") {
    return "coding";
  }

  if (qType === "debugging" || qType === "practical_scenario" || qType === "sql_exercise") {
    return "practical_debugging";
  }

  // Fallback inference when questionType wasn't stored directly on legacy rows
  if (
    text.includes("design a ") ||
    text.includes("architecture for") ||
    text.includes("how would you scale")
  ) {
    return "system_design";
  }

  if (
    text.includes("tell me about a time") ||
    text.includes("describe a challenge") ||
    text.includes("in your project")
  ) {
    return "project_defense";
  }

  if (
    text.includes("write a") ||
    text.includes("implement ") ||
    text.includes("time complexity")
  ) {
    return "coding";
  }

  if (
    text.includes("how would you debug") ||
    text.includes("n+1") ||
    text.includes("production issue") ||
    text.includes("troubleshoot")
  ) {
    return "practical_debugging";
  }

  return "conceptual";
}

export function getArticulationFramework(
  input: ArticulationContextInput
): ArticulationFramework {
  const mode = inferArticulationMode(input);
  const spec = FRAMEWORKS[mode];
  const outlineTemplate = spec.steps
    .map((s) => `${s.title}:\n- `)
    .join("\n\n");

  return {
    ...spec,
    outlineTemplate,
  };
}
