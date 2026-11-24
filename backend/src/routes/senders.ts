import { Router } from "express";
import { currentUserId, requireAuth } from "../auth/requireAuth";
import {
  createEtherealSender,
  createEtherealSenderSchema,
  deleteSender,
  getSender,
  listSenders,
  updateSender,
  updateSenderSchema,
} from "../services/senders";

export interface SenderDependencies {
  list?: typeof listSenders;
  get?: typeof getSender;
  createEthereal?: typeof createEtherealSender;
  update?: typeof updateSender;
  remove?: typeof deleteSender;
}

export function createSendersRouter(dependencies: SenderDependencies = {}): Router {
  const router = Router();
  router.use(requireAuth);

  router.get("/", async (req, res) => {
    const senders = dependencies.list
      ? await dependencies.list(currentUserId(req))
      : await listSenders(currentUserId(req));
    res.json(senders);
  });

  router.get("/:id", async (req, res) => {
    const id = String(req.params.id);
    const sender = dependencies.get
      ? await dependencies.get(currentUserId(req), id)
      : await getSender(currentUserId(req), id);
    res.json(sender);
  });

  router.post("/", async (req, res) => {
    const input = createEtherealSenderSchema.parse(req.body ?? {});
    const userId = currentUserId(req);
    const sender = dependencies.createEthereal
      ? await dependencies.createEthereal(userId, input.name, input.hourlyLimit)
      : await createEtherealSender(userId, input.name, input.hourlyLimit);
    res.status(201).json(sender);
  });

  router.patch("/:id", async (req, res) => {
    const input = updateSenderSchema.parse(req.body);
    const id = String(req.params.id);
    const sender = dependencies.update
      ? await dependencies.update(currentUserId(req), id, input)
      : await updateSender(currentUserId(req), id, input);
    res.json(sender);
  });

  router.delete("/:id", async (req, res) => {
    const id = String(req.params.id);
    if (dependencies.remove) await dependencies.remove(currentUserId(req), id);
    else await deleteSender(currentUserId(req), id);
    res.status(204).end();
  });

  return router;
}
