function weatherError(code) { const error = new Error(code); error.code = code; return error; }
function validConditions(input) { return Number.isInteger(input?.nx) && input.nx > 0 && Number.isInteger(input?.ny) && input.ny > 0 && /^\d{8}$/.test(input?.baseDate ?? "") && /^\d{4}$/.test(input?.baseTime ?? ""); }
function items(payload) { const value = payload?.response?.body?.items?.item; return Array.isArray(value) ? value.map((item) => ({ category: item.category ?? item.wrn ?? null, value: String(item.fcstValue ?? item.obsrValue ?? item.value ?? item.t6 ?? ""), forecastDate: item.fcstDate ?? null, forecastTime: item.fcstTime ?? null, baseDate: item.baseDate ?? null, baseTime: item.baseTime ?? null })) : []; }

export function shortTermBaseAt(now = new Date()) {
  const kst = new Date(now.toLocaleString("en-US", { timeZone: "Asia/Seoul" }));
  const hours = [2, 5, 8, 11, 14, 17, 20, 23];
  let hour = [...hours].reverse().find((value) => kst.getHours() > value || (kst.getHours() === value && kst.getMinutes() >= 10));
  if (hour === undefined) { kst.setDate(kst.getDate() - 1); hour = 23; }
  return { baseDate: `${kst.getFullYear()}${String(kst.getMonth() + 1).padStart(2, "0")}${String(kst.getDate()).padStart(2, "0")}`, baseTime: `${String(hour).padStart(2, "0")}00` };
}

export function toKmaGrid({ longitude, latitude }) {
  if (!Number.isFinite(longitude) || !Number.isFinite(latitude)) throw weatherError("weather_validation_error");
  const rad = Math.PI / 180, re = 6371.00877 / 5, slat1 = 30 * rad, slat2 = 60 * rad, olon = 126 * rad, olat = 38 * rad;
  const sn = Math.log(Math.cos(slat1) / Math.cos(slat2)) / Math.log(Math.tan(Math.PI / 4 + slat2 / 2) / Math.tan(Math.PI / 4 + slat1 / 2));
  const sf = Math.pow(Math.tan(Math.PI / 4 + slat1 / 2), sn) * Math.cos(slat1) / sn;
  const ro = re * sf / Math.pow(Math.tan(Math.PI / 4 + olat / 2), sn);
  const ra = re * sf / Math.pow(Math.tan(Math.PI / 4 + latitude * rad / 2), sn);
  let theta = longitude * rad - olon; if (theta > Math.PI) theta -= 2 * Math.PI; if (theta < -Math.PI) theta += 2 * Math.PI; theta *= sn;
  return { nx: Math.floor(ra * Math.sin(theta) + 42 + 1.5), ny: Math.floor(ro - ra * Math.cos(theta) + 135 + 1.5) };
}

export function createKmaClient({ serviceKey, forecastUrl, warningUrl = null, fetch: fetchImpl = globalThis.fetch } = {}) {
  if (!serviceKey || !forecastUrl || typeof fetchImpl !== "function") throw new Error("KMA API configuration is required");
  async function request(endpoint, parameters) {
    const url = new URL(endpoint); url.search = new URLSearchParams({ serviceKey, dataType: "JSON", numOfRows: "1000", ...parameters }).toString();
    const response = await fetchImpl(url.toString());
    if (!response.ok) throw weatherError("weather_upstream_error");
    try { return items(await response.json()); } catch { throw weatherError("weather_upstream_error"); }
  }
  return { async getConditions(input) {
    if (!validConditions(input)) throw weatherError("weather_validation_error");
    const forecast = await request(forecastUrl, { pageNo: "1", base_date: input.baseDate, base_time: input.baseTime, nx: String(input.nx), ny: String(input.ny) });
    const warnings = warningUrl && typeof input.warningRegion === "string" && input.warningRegion.trim() ? await request(warningUrl, { pageNo: "1", regionCode: input.warningRegion.trim() }) : [];
    return { forecast, warnings };
  } };
}
