import { Router } from "express";
import { currentUserId, requireAuth } from "../auth/requireAuth";
import { scheduleCampaign, scheduleSchema, type ScheduleResult } from "../services/schedule";

export interface CampaignDependencies {
  schedule?: (userId: string, input: ReturnType<typeof scheduleSchema.parse>) => Promise<ScheduleResult>;
}

export function createCampaignsRouter(dependencies: CampaignDependencies = {}): Router {
  const router = Router();
  router.use(requireAuth);

  router.post("/schedule", async (req, res) => {
    const body = scheduleSchema.parse({
      ...req.body,
      idempotencyKey: req.header("Idempotency-Key") ?? req.body?.idempotencyKey,
    });
    const result = dependencies.schedule
      ? await dependencies.schedule(currentUserId(req), body)
      : await scheduleCampaign(currentUserId(req), body);
    res.status(201).json(result);
  });

  return router;
}
