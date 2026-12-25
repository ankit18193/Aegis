import { configuredPlanner } from "@aegis/agent-runtime";
import type { IRecoveryCoordinator, IRunEventReplayRepository } from "@aegis/contracts";
import { createLogger, type Logger } from "@aegis/logger";
import cors from "@fastify/cors";
import fastify, { type FastifyInstance } from "fastify";

import { loadApiConfig } from "./config/index.js";
import { createDatabaseContext, type DatabaseContext } from "./db/client.js";
import type { OutboxPublisher } from "./events/outboxPublisher.js";
import { McpClientManager } from "./mcp/manager.js";
import type { McpServerConfig } from "./mcp/types.js";
import { registerAccess } from "./middleware/access.js";
import { registerAdmission, readLimit } from "./middleware/admission.js";
import { registerCorrelationHooks } from "./middleware/correlation.js";
import { registerErrorHandlers } from "./middleware/errorHandler.js";
import { EvaluationRepository } from "./repositories/evaluationRepository.js";
import { InMemoryRunEventReplayRepository } from "./repositories/inMemoryRunEventReplayRepository.js";
import { InMemoryRunRepository } from "./repositories/inMemoryRunRepository.js";
import { PostgresRunEventReplayRepository } from "./repositories/postgresRunEventReplayRepository.js";
import { PostgresRunRepository } from "./repositories/postgresRunRepository.js";
import type { IRunRepository } from "./repositories/runRepository.js";
import { registerApprovalRoutes } from "./routes/approvals.js";
import { registerEvaluationRoutes } from "./routes/evaluations.js";
import { registerHealthRoutes } from "./routes/health.js";
import { registerRunRoutes } from "./routes/runs.js";
import { AgentRunService } from "./services/agentRunService.js";
import { EvaluationService } from "./services/evaluationService.js";
import type { RunApplicationService } from "./services/runService.js";
import {
  registerSseTransportRoutes,
  SseReplayCoordinator,
  SseTransportManager,
} from "./sse/index.js";
import { ToolActionExecutor } from "./tools/adapter.js";
import { ToolApprovals } from "./tools/approvals.js";
import { registerBuiltinTools } from "./tools/builtins/index.js";
import { ToolExecutor } from "./tools/executor.js";
import { type IToolRegistry, ToolRegistry } from "./tools/registry.js";
import {
  loadToolSecurityConfig,
  securityConfigSchema,
  ToolSecurityPolicy,
  type ToolSecurityConfig,
} from "./tools/securityPolicy.js";

export interface BuildAppOptions {
  toolPolicy?: ToolSecurityConfig;
  approvalToken?: string;
  logger?: Logger | undefined;
  corsOrigin?: string | string[] | undefined;
  runRepository?: IRunRepository | undefined;
  runService?: AgentRunService | RunApplicationService | undefined;
  databaseContext?: DatabaseContext | undefined;
  toolRegistry?: IToolRegistry | undefined;
  mcpClientManager?: McpClientManager | undefined;
  mcpServerConfigs?: readonly McpServerConfig[] | undefined;
  outboxPublisher?: OutboxPublisher | undefined;
  recoveryCoordinator?: IRecoveryCoordinator | undefined;
  sseTransportManager?: SseTransportManager | undefined;
  replayRepository?: IRunEventReplayRepository | undefined;
  replayCoordinator?: SseReplayCoordinator | undefined;
}

/**
 * Fastify application factory for Aegis API service.
 * Configures CORS, request correlation, structured access logging, and routing.
 */
export async function buildApp(options: BuildAppOptions = {}): Promise<FastifyInstance> {
  const config = loadApiConfig();
  const policy = securityConfigSchema.parse(
    options.toolPolicy ?? loadToolSecurityConfig(process.env["AEGIS_TOOL_POLICY"]),
  );
  const token = options.approvalToken ?? process.env["AEGIS_APPROVAL_TOKEN"];
  if (token !== undefined && token !== "" && !/^[!-~]{32,256}$/.test(token)) {
    throw new Error(
      "AEGIS_APPROVAL_TOKEN must contain 32–256 printable non-space ASCII characters",
    );
  }
  const approvals = token ? new ToolApprovals(policy.timeoutMs) : undefined;
  const logger =
    options.logger ??
    createLogger(config.logLevel as Parameters<typeof createLogger>[0], {
      service: "api",
    });

  const app = fastify({
    requestTimeout: 30000,
    bodyLimit: 1024 * 1024,
    logger: false, // We use @aegis/logger via hooks
  });

  // Register CORS
  await app.register(cors, {
    origin: options.corsOrigin ?? config.corsOrigin,
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization", "x-request-id"],
    exposedHeaders: ["x-request-id", "Retry-After"],
  });

  // Register correlation & access logging
  registerCorrelationHooks(app, logger);
  registerAccess(app, process.env["AEGIS_API_TOKEN"], token);
  registerAdmission(app, readLimit("AEGIS_SUBMISSIONS_PER_MINUTE", 120));

  // Register error and 404 handlers
  registerErrorHandlers(app, logger);
  if (approvals && token) {
    registerApprovalRoutes(app, approvals, token);
    app.addHook("preClose", (done) => {
      approvals.close();
      done();
    });
  }

  // Resolve repository & service dependencies
  let repository = options.runRepository;
  let database = options.databaseContext;
  if (!repository) {
    if (options.databaseContext) {
      repository = new PostgresRunRepository(options.databaseContext);
    } else if (config.nodeEnv !== "test" && config.database.url) {
      const ownedDatabase = createDatabaseContext(config.database);
      database = ownedDatabase;
      app.addHook("onClose", () => ownedDatabase.close());
      repository = new PostgresRunRepository(ownedDatabase);
    } else {
      repository = new InMemoryRunRepository(true);
    }
  }

  // Resolve tool registry and register built-in tools
  const toolRegistry = options.toolRegistry ?? new ToolRegistry();
  registerBuiltinTools(toolRegistry);

  // Resolve and initialize configured MCP servers
  let mcpManager = options.mcpClientManager;
  const mcpConfigs =
    options.mcpServerConfigs ?? (config.nodeEnv !== "test" ? config.mcpServers : undefined);

  if (!mcpManager && mcpConfigs && mcpConfigs.length > 0) {
    mcpManager = new McpClientManager({
      registry: toolRegistry,
      configs: mcpConfigs,
    });
    await mcpManager.initialize();
  }

  if (mcpManager) {
    app.addHook("onClose", async () => {
      await mcpManager.close();
    });
  }

  if (options.outboxPublisher) {
    const publisher = options.outboxPublisher;
    app.addHook("onClose", async () => {
      await publisher.stop();
    });
  }

  if (options.recoveryCoordinator) {
    const coordinator = options.recoveryCoordinator;
    app.addHook("onClose", async () => {
      await coordinator.stop();
    });
  }

  let runService = options.runService;
  if (!runService) {
    const toolExecutor = new ToolExecutor(
      toolRegistry,
      new ToolSecurityPolicy(policy, approvals, logger),
    );
    const actionExecutor = new ToolActionExecutor(toolExecutor);

    runService = new AgentRunService(repository, logger, {
      chatPlanner: configuredPlanner(process.env),
      maxActiveRuns: readLimit("AEGIS_MAX_ACTIVE_RUNS", 64),
      executor: actionExecutor,
      policy: { maxIterations: config.agent.maxIterations },
    });
  }

  // Register health & readiness routes
  if (runService instanceof AgentRunService) {
    const service = runService;
    if (database && process.env["AEGIS_RECOVER_PENDING"] === "true") {
      let recovery: Promise<void> | undefined;
      const recover = (): Promise<void> => {
        recovery ??= service
          .recoverPending()
          .catch(() => {
            logger.error("Pending run recovery failed");
          })
          .finally(() => {
            recovery = undefined;
          });
        return recovery;
      };
      app.addHook("onReady", recover);
      const timer = setInterval(() => void recover(), 15000);
      timer.unref();
      app.addHook("preClose", async () => {
        clearInterval(timer);
        await recovery;
      });
    }
    app.addHook("onClose", () => service.drain());
  }
  const readinessDb = database;
  registerHealthRoutes(app, readinessDb ? () => readinessDb.sql`SELECT 1` : undefined);

  // Register run operations & event routes
  registerRunRoutes(app, runService);
  const evaluations = new EvaluationService(
    new EvaluationRepository(database?.db),
    runService,
    logger,
  );
  registerEvaluationRoutes(app, evaluations, runService);
  app.addHook("onClose", () => evaluations.close());

  // Register SSE transport routes with durable replay coordinator
  const sseManager = options.sseTransportManager ?? new SseTransportManager({ logger });
  let replayRepo = options.replayRepository;
  if (!replayRepo) {
    if (database) {
      replayRepo = new PostgresRunEventReplayRepository(database);
    } else {
      replayRepo = new InMemoryRunEventReplayRepository();
    }
  }

  const replayCoordinator =
    options.replayCoordinator ??
    new SseReplayCoordinator({
      replayRepository: replayRepo,
      logger,
    });

  registerSseTransportRoutes(app, sseManager, {
    replayRepository: replayRepo,
    replayCoordinator,
    logger,
  });

  return app;
}
