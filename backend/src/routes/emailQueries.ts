import { EmailStatus } from "@prisma/client";
import { Router } from "express";
import { z } from "zod";
import { currentUserId, requireAuth } from "../auth/requireAuth";
import { NotFoundError } from "../lib/errors";
import { countEmails, getEmail, listEmails, type EmailListKind } from "../services/emailQuery";

export interface EmailQueryDependencies {
  list?: typeof listEmails;
  count?: typeof countEmails;
  get?: typeof getEmail;
}

const listQuery = z.object({
  search: z.string().trim().max(200).optional(),
  status: z.nativeEnum(EmailStatus).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(50),
});

export function createEmailQueryRouter(dependencies: EmailQueryDependencies = {}): Router {
  const router = Router();
  router.use(requireAuth);

  router.get("/counts", async (req, res) => {
    res.json(await (dependencies.count ?? countEmails)(currentUserId(req)));
  });

  for (const kind of ["scheduled", "sent"] as EmailListKind[]) {
    router.get(`/${kind}`, async (req, res) => {
      const query = listQuery.parse(req.query);
      res.json(
        await (dependencies.list ?? listEmails)({
          userId: currentUserId(req),
          kind,
          ...query,
        }),
      );
    });
  }

  router.get("/:id", async (req, res) => {
    const email = await (dependencies.get ?? getEmail)(currentUserId(req), req.params.id);
    if (!email) throw new NotFoundError("Email not found");
    res.json(email);
  });

  return router;
}
