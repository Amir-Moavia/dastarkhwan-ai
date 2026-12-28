import { Router, type RequestHandler } from "express";
import type { DatasetBundle } from "../types/data.js";

export function createApiRouter(getData: () => DatasetBundle, authenticate: RequestHandler): Router {
  const router = Router();

  router.get("/health", (_req, res) => {
    res.json({ status: "ok", service: "dastarkhwan-ai-backend" });
  });

  router.use(authenticate);

  router.get("/customers", (_req, res) => {
    const { customers } = getData();
    res.json({ count: customers.length, data: customers });
  });

  router.get("/sales", (_req, res) => {
    const { sales } = getData();
    res.json({ count: sales.length, data: sales });
  });

  router.get("/menu", (_req, res) => {
    const { menu } = getData();
    res.json({ count: menu.length, data: menu });
  });

  router.get("/campaign-rules", (_req, res) => {
    const { campaignRules } = getData();
    res.json({ data: campaignRules });
  });

  return router;
}
