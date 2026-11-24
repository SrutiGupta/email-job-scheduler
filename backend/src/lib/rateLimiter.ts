import { redis } from "./redis";

export const HOUR_MS = 60 * 60 * 1000;
export const SLOT_TOLERANCE_MS = 50;

export const hourWindowOf = (timestamp: number): number => Math.floor(timestamp / HOUR_MS);
export const hourWindowStart = (window: number): number => window * HOUR_MS;

const RESERVE_QUOTA_LUA = `
local startWindow = tonumber(ARGV[1])
local senderLimit = tonumber(ARGV[2])
local campaignLimit = tonumber(ARGV[3])
local senderPrefix = ARGV[4]
local campaignPrefix = ARGV[5]
local nowMs = tonumber(ARGV[6])
local HOUR = 3600000

for window = startWindow, startWindow + 24 * 31 do
  local senderKey = senderPrefix .. window
  local campaignKey = campaignPrefix .. window
  local senderCount = tonumber(redis.call('GET', senderKey) or '0')
  local campaignCount = tonumber(redis.call('GET', campaignKey) or '0')

  if senderCount < senderLimit and campaignCount < campaignLimit then
    local ttl = (window + 2) * HOUR - nowMs
    redis.call('INCR', senderKey)
    redis.call('PEXPIRE', senderKey, ttl)
    redis.call('INCR', campaignKey)
    redis.call('PEXPIRE', campaignKey, ttl)
    return window
  end
end

return -1
`;

const RESERVE_SPACING_LUA = `
local now = tonumber(ARGV[1])
local senderGap = tonumber(ARGV[2])
local campaignGap = tonumber(ARGV[3])

local slot = now
local senderNext = tonumber(redis.call('GET', KEYS[1]) or '0')
local campaignNext = tonumber(redis.call('GET', KEYS[2]) or '0')
if senderNext > slot then slot = senderNext end
if campaignNext > slot then slot = campaignNext end

redis.call('SET', KEYS[1], slot + senderGap, 'PX', slot + senderGap - now + 60000)
redis.call('SET', KEYS[2], slot + campaignGap, 'PX', slot + campaignGap - now + 60000)
return slot
`;

export interface QuotaRequest {
  senderId: string;
  campaignId: string;
  senderHourlyLimit: number;
  campaignHourlyLimit: number;
  now?: number;
}

export interface SpacingRequest {
  senderId: string;
  campaignId: string;
  senderGapMs: number;
  campaignGapMs: number;
  now?: number;
}

export async function reserveHourlyQuota(request: QuotaRequest): Promise<number> {
  const now = request.now ?? Date.now();
  const result = await redis.eval(
    RESERVE_QUOTA_LUA,
    0,
    hourWindowOf(now),
    request.senderHourlyLimit,
    request.campaignHourlyLimit,
    `rl:sender:${request.senderId}:h:`,
    `rl:campaign:${request.campaignId}:h:`,
    now,
  );

  const window = Number(result);
  if (!Number.isFinite(window) || window < 0) {
    throw new Error("No hourly capacity available in the next 31 days");
  }
  return window;
}

export async function reserveSpacingSlot(request: SpacingRequest): Promise<number> {
  const now = request.now ?? Date.now();
  const result = await redis.eval(
    RESERVE_SPACING_LUA,
    2,
    `rl:sender:${request.senderId}:next`,
    `rl:campaign:${request.campaignId}:next`,
    now,
    request.senderGapMs,
    request.campaignGapMs,
  );
  return Number(result);
}
