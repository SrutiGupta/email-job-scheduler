import { Client } from "@elastic/elasticsearch";
import { env } from "../config/env";

export const elasticsearch = new Client({
  node: env.ELASTICSEARCH_URL,
  requestTimeout: 3000,
  maxRetries: 0,
});

export async function pingElasticsearch(): Promise<void> {
  const reachable = await elasticsearch.ping();
  if (!reachable) {
    throw new Error("Elasticsearch ping failed");
  }
}
