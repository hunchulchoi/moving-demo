function weatherError(code) { const error = new Error(code); error.code = code; return error; }
function validConditions(input) { return Number.isInteger(input?.nx) && input.nx > 0 && Number.isInteger(input?.ny) && input.ny > 0 && /^\d{8}$/.test(input?.baseDate ?? "") && /^\d{4}$/.test(input?.baseTime ?? "") && typeof input?.warningRegion === "string" && input.warningRegion.trim(); }
function items(payload) { const value = payload?.response?.body?.items?.item; return Array.isArray(value) ? value.map((item) => ({ category: item.category ?? item.wrn ?? null, value: String(item.fcstValue ?? item.value ?? item.t6 ?? "") })) : []; }

export function createKmaClient({ serviceKey, forecastUrl, warningUrl, fetch: fetchImpl = globalThis.fetch } = {}) {
  if (!serviceKey || !forecastUrl || !warningUrl || typeof fetchImpl !== "function") throw new Error("KMA API configuration is required");
  async function request(endpoint, parameters) {
    const url = new URL(endpoint); url.search = new URLSearchParams({ serviceKey, dataType: "JSON", numOfRows: "1000", ...parameters }).toString();
    const response = await fetchImpl(url.toString());
    if (!response.ok) throw weatherError("weather_upstream_error");
    try { return items(await response.json()); } catch { throw weatherError("weather_upstream_error"); }
  }
  return { async getConditions(input) {
    if (!validConditions(input)) throw weatherError("weather_validation_error");
    const [forecast, warnings] = await Promise.all([
      request(forecastUrl, { pageNo: "1", base_date: input.baseDate, base_time: input.baseTime, nx: String(input.nx), ny: String(input.ny) }),
      request(warningUrl, { pageNo: "1", regionCode: input.warningRegion.trim() }),
    ]);
    return { forecast, warnings };
  } };
}
