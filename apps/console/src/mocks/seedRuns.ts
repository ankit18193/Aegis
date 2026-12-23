import type { Run } from "../features/runs/types";

export const SEED_RUNS: Run[] = [
  {
    id: "run-001",
    goal: "Analyze repository performance bottlenecks and optimize database queries",
    status: "running",
    progress: 60,
    createdAt: new Date(Date.now() - 1000 * 60 * 15).toISOString(),
    updatedAt: new Date(Date.now() - 1000 * 60 * 2).toISOString(),
    workflow: {
      id: "wf-001",
      name: "Repository Performance Analysis Pipeline",
      tasks: [
        {
          id: "task-101",
          name: "Planning & Workspace Scope",
          status: "completed",
          description:
            "Scan directory structure, locate configuration files, and establish task execution graph.",
          worker: "worker-node-alpha",
          startedAt: new Date(Date.now() - 1000 * 60 * 15).toISOString(),
          completedAt: new Date(Date.now() - 1000 * 60 * 13).toISOString(),
          attemptCount: 1,
          output: "Successfully mapped workspace. Discovered 3 apps and 5 core packages.",
        },
        {
          id: "task-102",
          name: "Repository Code Inspection",
          status: "completed",
          description:
            "Analyze AST patterns, query call sites, and identify unindexed query filters.",
          worker: "worker-node-beta",
          startedAt: new Date(Date.now() - 1000 * 60 * 13).toISOString(),
          completedAt: new Date(Date.now() - 1000 * 60 * 9).toISOString(),
          attemptCount: 1,
          output:
            "Identified 4 database access call-sites in api package. 2 missing composite index candidates.",
        },
        {
          id: "task-103",
          name: "Query Execution Profiling",
          status: "running",
          description:
            "Simulate concurrent query execution and measure latency under simulated connection pool pressure.",
          worker: "worker-node-gamma",
          startedAt: new Date(Date.now() - 1000 * 60 * 9).toISOString(),
          attemptCount: 1,
          output: "Profiling active: 80% through benchmark matrix.",
        },
        {
          id: "task-104",
          name: "Bottleneck Evaluation & Ranking",
          status: "queued",
          description:
            "Aggregate latency profiles, evaluate p95/p99 spikes, and rank critical hotspots.",
          attemptCount: 0,
        },
        {
          id: "task-105",
          name: "Final Performance Report",
          status: "pending",
          description:
            "Compile structured findings, mitigation diff suggestions, and summary report.",
          attemptCount: 0,
        },
      ],
    },
    tasks: [
      {
        id: "task-101",
        name: "Planning & Workspace Scope",
        status: "completed",
        description:
          "Scan directory structure, locate configuration files, and establish task execution graph.",
        worker: "worker-node-alpha",
        startedAt: new Date(Date.now() - 1000 * 60 * 15).toISOString(),
        completedAt: new Date(Date.now() - 1000 * 60 * 13).toISOString(),
        attemptCount: 1,
        output: "Successfully mapped workspace. Discovered 3 apps and 5 core packages.",
      },
      {
        id: "task-102",
        name: "Repository Code Inspection",
        status: "completed",
        description:
          "Analyze AST patterns, query call sites, and identify unindexed query filters.",
        worker: "worker-node-beta",
        startedAt: new Date(Date.now() - 1000 * 60 * 13).toISOString(),
        completedAt: new Date(Date.now() - 1000 * 60 * 9).toISOString(),
        attemptCount: 1,
        output:
          "Identified 4 database access call-sites in api package. 2 missing composite index candidates.",
      },
      {
        id: "task-103",
        name: "Query Execution Profiling",
        status: "running",
        description:
          "Simulate concurrent query execution and measure latency under simulated connection pool pressure.",
        worker: "worker-node-gamma",
        startedAt: new Date(Date.now() - 1000 * 60 * 9).toISOString(),
        attemptCount: 1,
        output: "Profiling active: 80% through benchmark matrix.",
      },
      {
        id: "task-104",
        name: "Bottleneck Evaluation & Ranking",
        status: "queued",
        description:
          "Aggregate latency profiles, evaluate p95/p99 spikes, and rank critical hotspots.",
        attemptCount: 0,
      },
      {
        id: "task-105",
        name: "Final Performance Report",
        status: "pending",
        description:
          "Compile structured findings, mitigation diff suggestions, and summary report.",
        attemptCount: 0,
      },
    ],
  },
  {
    id: "run-002",
    goal: "Automated vulnerability scan across package dependencies and lockfiles",
    status: "completed",
    progress: 100,
    createdAt: new Date(Date.now() - 1000 * 60 * 120).toISOString(),
    updatedAt: new Date(Date.now() - 1000 * 60 * 95).toISOString(),
    workflow: {
      id: "wf-002",
      name: "Dependency Supply Chain Audit",
      tasks: [
        {
          id: "task-201",
          name: "Lockfile Parsing & Resolution",
          status: "completed",
          description:
            "Extract direct and transitive package dependency trees from pnpm-lock.yaml.",
          worker: "worker-security-01",
          startedAt: new Date(Date.now() - 1000 * 60 * 120).toISOString(),
          completedAt: new Date(Date.now() - 1000 * 60 * 115).toISOString(),
          attemptCount: 1,
          output: "Parsed 288 unique dependency packages.",
        },
        {
          id: "task-202",
          name: "Advisory Database Cross-Check",
          status: "completed",
          description: "Query CVE database and GitHub Advisory database for reported advisories.",
          worker: "worker-security-01",
          startedAt: new Date(Date.now() - 1000 * 60 * 115).toISOString(),
          completedAt: new Date(Date.now() - 1000 * 60 * 105).toISOString(),
          attemptCount: 1,
          output: "0 critical, 0 high, 2 moderate vulnerabilities found in build-only tooling.",
        },
        {
          id: "task-203",
          name: "License Compliance Verification",
          status: "completed",
          description: "Audit SPDX license identifiers against approved MIT/Apache-2.0 whitelist.",
          worker: "worker-security-02",
          startedAt: new Date(Date.now() - 1000 * 60 * 105).toISOString(),
          completedAt: new Date(Date.now() - 1000 * 60 * 98).toISOString(),
          attemptCount: 1,
          output: "All 288 packages conform to permissive licenses.",
        },
        {
          id: "task-204",
          name: "Audit Synthesis & Attestation",
          status: "completed",
          description: "Generate signed security audit summary and remediation guide.",
          worker: "worker-security-02",
          startedAt: new Date(Date.now() - 1000 * 60 * 98).toISOString(),
          completedAt: new Date(Date.now() - 1000 * 60 * 95).toISOString(),
          attemptCount: 1,
          output: "Attestation generated successfully.",
        },
      ],
    },
    tasks: [
      {
        id: "task-201",
        name: "Lockfile Parsing & Resolution",
        status: "completed",
        description: "Extract direct and transitive package dependency trees from pnpm-lock.yaml.",
        worker: "worker-security-01",
        startedAt: new Date(Date.now() - 1000 * 60 * 120).toISOString(),
        completedAt: new Date(Date.now() - 1000 * 60 * 115).toISOString(),
        attemptCount: 1,
        output: "Parsed 288 unique dependency packages.",
      },
      {
        id: "task-202",
        name: "Advisory Database Cross-Check",
        status: "completed",
        description: "Query CVE database and GitHub Advisory database for reported advisories.",
        worker: "worker-security-01",
        startedAt: new Date(Date.now() - 1000 * 60 * 115).toISOString(),
        completedAt: new Date(Date.now() - 1000 * 60 * 105).toISOString(),
        attemptCount: 1,
        output: "0 critical, 0 high, 2 moderate vulnerabilities found in build-only tooling.",
      },
      {
        id: "task-203",
        name: "License Compliance Verification",
        status: "completed",
        description: "Audit SPDX license identifiers against approved MIT/Apache-2.0 whitelist.",
        worker: "worker-security-02",
        startedAt: new Date(Date.now() - 1000 * 60 * 105).toISOString(),
        completedAt: new Date(Date.now() - 1000 * 60 * 98).toISOString(),
        attemptCount: 1,
        output: "All 288 packages conform to permissive licenses.",
      },
      {
        id: "task-204",
        name: "Audit Synthesis & Attestation",
        status: "completed",
        description: "Generate signed security audit summary and remediation guide.",
        worker: "worker-security-02",
        startedAt: new Date(Date.now() - 1000 * 60 * 98).toISOString(),
        completedAt: new Date(Date.now() - 1000 * 60 * 95).toISOString(),
        attemptCount: 1,
        output: "Attestation generated successfully.",
      },
    ],
    result: {
      summary:
        "Dependency audit completed successfully. 0 critical and 0 high vulnerabilities detected. All package licenses are compliant with open-source distribution standards.",
      reportMarkdown: `### Supply Chain Security Audit

- **Scanned packages:** 288
- **License compliance:** 100% compliant (MIT, ISC, BSD-3-Clause)
- **Vulnerabilities:**
  - 0 Critical
  - 0 High
  - 2 Moderate (development dependencies only: \`glob@10.5.0\`, \`whatwg-encoding@3.1.1\`)

**Recommendation:** Update dev tooling during scheduled maintenance. Production attack surface is clear.`,
      metrics: {
        durationMs: 1500000,
        tasksTotal: 4,
        tasksCompleted: 4,
        toolInvocations: 12,
      },
      artifacts: [
        {
          name: "security-audit-report.md",
          type: "markdown",
          path: "/reports/security-audit-report.md",
          sizeBytes: 4210,
        },
      ],
    },
  },
  {
    id: "run-003",
    goal: "Audit architectural invariants and package boundaries in monorepo",
    status: "failed",
    progress: 40,
    createdAt: new Date(Date.now() - 1000 * 60 * 360).toISOString(),
    updatedAt: new Date(Date.now() - 1000 * 60 * 340).toISOString(),
    workflow: {
      id: "wf-003",
      name: "Monorepo Boundary Verifier",
      tasks: [
        {
          id: "task-301",
          name: "Read pnpm-workspace and tsconfig references",
          status: "completed",
          description:
            "Validate that workspace configuration matches tsconfig composite references.",
          worker: "worker-linter-01",
          startedAt: new Date(Date.now() - 1000 * 60 * 360).toISOString(),
          completedAt: new Date(Date.now() - 1000 * 60 * 355).toISOString(),
          attemptCount: 1,
          output: "Found 8 project references.",
        },
        {
          id: "task-302",
          name: "Dependency Direction Verification",
          status: "failed",
          description:
            "Ensure packages only import lower-tier foundations; apps do not import peer apps.",
          worker: "worker-linter-01",
          startedAt: new Date(Date.now() - 1000 * 60 * 355).toISOString(),
          completedAt: new Date(Date.now() - 1000 * 60 * 340).toISOString(),
          attemptCount: 2,
          error:
            "Verification failed: Cyclic dependency detected between packages/logger and packages/config.",
        },
      ],
    },
    tasks: [
      {
        id: "task-301",
        name: "Read pnpm-workspace and tsconfig references",
        status: "completed",
        description: "Validate that workspace configuration matches tsconfig composite references.",
        worker: "worker-linter-01",
        startedAt: new Date(Date.now() - 1000 * 60 * 360).toISOString(),
        completedAt: new Date(Date.now() - 1000 * 60 * 355).toISOString(),
        attemptCount: 1,
        output: "Found 8 project references.",
      },
      {
        id: "task-302",
        name: "Dependency Direction Verification",
        status: "failed",
        description:
          "Ensure packages only import lower-tier foundations; apps do not import peer apps.",
        worker: "worker-linter-01",
        startedAt: new Date(Date.now() - 1000 * 60 * 355).toISOString(),
        completedAt: new Date(Date.now() - 1000 * 60 * 340).toISOString(),
        attemptCount: 2,
        error:
          "Verification failed: Cyclic dependency detected between packages/logger and packages/config.",
      },
    ],
  },
] as unknown as Run[];
