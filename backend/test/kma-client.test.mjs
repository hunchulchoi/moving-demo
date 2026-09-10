import assert from "node:assert/strict";
import test from "node:test";
import { createKmaClient, shortTermBaseAt, toKmaGrid } from "../src/weather/kma-client.mjs";

test("requests forecast and warning feeds with the KMA service key without exposing it in results", async () => {
  const calls = [];
  const kma = createKmaClient({ serviceKey: "service-key", forecastUrl: "https://weather.example/forecast", warningUrl: "https://weather.example/warnings", fetch: async (url) => {
    calls.push(new URL(url));
    return new Response(JSON.stringify({ response: { body: { items: { item: [{ category: "POP", fcstValue: "70" }] } } } }), { status: 200 });
  } });
  const result = await kma.getConditions({ nx: 60, ny: 127, baseDate: "20260910", baseTime: "0500", warningRegion: "11B00000" });
  assert.deepEqual(result, { forecast: [{ category: "POP", value: "70", forecastDate: null, forecastTime: null, baseDate: null, baseTime: null }], warnings: [{ category: "POP", value: "70", forecastDate: null, forecastTime: null, baseDate: null, baseTime: null }] });
  assert.equal(calls[0].searchParams.get("serviceKey"), "service-key"); assert.equal(calls[0].searchParams.get("nx"), "60"); assert.equal(calls[1].searchParams.get("regionCode"), "11B00000"); assert.equal(JSON.stringify(result).includes("service-key"), false);
});

test("rejects invalid grid input and upstream API errors", async () => {
  const kma = createKmaClient({ serviceKey: "service-key", forecastUrl: "https://weather.example/forecast", warningUrl: "https://weather.example/warnings", fetch: async () => new Response("bad", { status: 502 }) });
  await assert.rejects(kma.getConditions({ nx: 0, ny: 127, baseDate: "20260910", baseTime: "0500", warningRegion: "11B00000" }), (error) => error.code === "weather_validation_error");
  await assert.rejects(kma.getConditions({ nx: 60, ny: 127, baseDate: "20260910", baseTime: "0500", warningRegion: "11B00000" }), (error) => error.code === "weather_upstream_error");
});

test("returns short-term forecasts when no separate warning service is configured", async () => {
  const kma = createKmaClient({ serviceKey: "service-key", forecastUrl: "https://weather.example/forecast", fetch: async () => new Response(JSON.stringify({ response: { body: { items: { item: [] } } } }), { status: 200 }) });
  assert.deepEqual(await kma.getConditions({ nx: 60, ny: 127, baseDate: "20260910", baseTime: "0500" }), { forecast: [], warnings: [] });
});

test("selects the latest published short-term forecast and converts WGS84 coordinates to KMA grid", () => {
  assert.deepEqual(shortTermBaseAt(new Date("2026-09-10T05:09:00+09:00")), { baseDate: "20260910", baseTime: "0200" });
  assert.deepEqual(shortTermBaseAt(new Date("2026-09-10T05:10:00+09:00")), { baseDate: "20260910", baseTime: "0500" });
  assert.deepEqual(toKmaGrid({ longitude: 126.92981, latitude: 37.488201 }), { nx: 59, ny: 125 });
});
