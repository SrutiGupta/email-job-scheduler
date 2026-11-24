import { Router } from "express";
import { z } from "zod";
import { currentUserId, requireAuth } from "../auth/requireAuth";
import { searchEmails } from "../services/emailSearch";

export interface SearchDependencies {
  search?: typeof searchEmails;
}

const querySchema = z.object({
  q: z.string().trim().min(1).max(200),
  from: z.coerce.number().int().min(0).max(10000).default(0),
  size: z.coerce.number().int().min(1).max(100).default(20),
});

export function createSearchRouter(dependencies: SearchDependencies = {}): Router {
  const router = Router();

  router.get("/", requireAuth, async (req, res) => {
    const parsed = querySchema.safeParse(req.query);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid search query" });
      return;
    }

    const results = await (dependencies.search ?? searchEmails)(currentUserId(req), {
      query: parsed.data.q,
      from: parsed.data.from,
      size: parsed.data.size,
    });
    res.json({ results });
  });

  return router;
}
