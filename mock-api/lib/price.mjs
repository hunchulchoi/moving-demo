const MOVE_TYPES = new Set(["studio", "household", "storage", "office"]);
const MOVE_SIZES = new Set(["xs", "s", "m", "l"]);

const BASE = {
  studio: { xs: 150000, s: 200000, m: 260000, l: 320000 },
  household: { xs: 280000, s: 360000, m: 480000, l: 620000 },
  storage: { xs: 220000, s: 300000, m: 400000, l: 520000 },
  office: { xs: 300000, s: 420000, m: 560000, l: 720000 },
};

const DISCLAIMER = "데모용 모의 금액. 실제 견적 아님.";

const nonEmpty = (v) => typeof v === "string" && v.trim().length > 0;
const labelOk = (v) => nonEmpty(v) && v.trim().length <= 200;
const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

const normalizeAddress = (value) => String(value || "")
  .normalize("NFKC")
  .trim()
  .replace(/\s+/g, " ")
  .toLocaleLowerCase("ko-KR");

const validISODate = (value) => {
  const match = typeof value === "string" ? value.match(ISO_DATE) : null;
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  return parsed.getUTCFullYear() === year
    && parsed.getUTCMonth() === month - 1
    && parsed.getUTCDate() === day;
};

const dateInSeoul = (now) => {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Seoul",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const value = Object.fromEntries(parts.map(({ type, value: part }) => [type, part]));
  return `${value.year}-${value.month}-${value.day}`;
};

const addOneCalendarYear = (isoDate) => {
  const [, yearText, monthText, dayText] = isoDate.match(ISO_DATE);
  const year = Number(yearText) + 1;
  const month = Number(monthText);
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return `${year}-${monthText}-${String(Math.min(Number(dayText), lastDay)).padStart(2, "0")}`;
};

export function getMoveDateBounds(now = new Date()) {
  const min = dateInSeoul(now);
  return { min, max: addOneCalendarYear(min) };
}

export function validateEstimateInput(body, { requireContact = false, now = new Date() } = {}) {
  const fields = {};
  if (!MOVE_TYPES.has(body?.moveType)) fields.moveType = "허용되지 않는 이사 유형입니다.";
  if (!MOVE_SIZES.has(body?.moveSize)) fields.moveSize = "허용되지 않는 규모입니다.";
  if (!nonEmpty(body?.originId) && body?.originLabel !== undefined && body?.originLabel !== null && !labelOk(body.originLabel)) {
    fields.originLabel = "출발 주소 형식이 올바르지 않습니다.";
  }
  if (!nonEmpty(body?.destinationId) && body?.destinationLabel !== undefined && body?.destinationLabel !== null && !labelOk(body.destinationLabel)) {
    fields.destinationLabel = "도착 주소 형식이 올바르지 않습니다.";
  }
  if (!nonEmpty(body?.originId) && !nonEmpty(body?.originLabel)) fields.originId = "출발 주소가 필요합니다.";
  if (!nonEmpty(body?.destinationId) && !nonEmpty(body?.destinationLabel)) fields.destinationId = "도착 주소가 필요합니다.";
  const sameAddressId = nonEmpty(body?.originId) && nonEmpty(body?.destinationId)
    && body.originId.trim() === body.destinationId.trim();
  const sameAddressLabel = nonEmpty(body?.originLabel) && nonEmpty(body?.destinationLabel)
    && normalizeAddress(body.originLabel) === normalizeAddress(body.destinationLabel);
  if (sameAddressId || sameAddressLabel) {
    fields.destinationId = "출발지와 도착지는 서로 다른 위치여야 합니다.";
  }
  if (body?.moveDate !== null && body?.moveDate !== undefined) {
    if (!validISODate(body.moveDate)) {
      fields.moveDate = "날짜는 YYYY-MM-DD 또는 null 이어야 합니다.";
    } else {
      const { min, max } = getMoveDateBounds(now);
      if (body.moveDate < min) fields.moveDate = "과거 날짜는 이사 예정일로 선택할 수 없습니다.";
      else if (body.moveDate > max) fields.moveDate = "이사 예정일은 오늘부터 1년 후까지 선택할 수 있습니다.";
    }
  }
  if (requireContact) {
    if (!body?.name || typeof body.name !== "string") fields.name = "이름이 필요합니다.";
    if (!body?.phone || typeof body.phone !== "string") fields.phone = "전화번호가 필요합니다.";
    if (!body?.consentVersion) fields.consentVersion = "동의 버전이 필요합니다.";
    if (!body?.idempotencyKey) fields.idempotencyKey = "idempotencyKey가 필요합니다.";
  }
  return Object.keys(fields).length ? fields : null;
}

export function computeMockPrice({ moveType, moveSize, origin, destination, moveDate }) {
  let base = BASE[moveType][moveSize];
  const factors = ["규모"];

  if (origin.regionCode && destination.regionCode) {
    if (origin.regionCode !== destination.regionCode) {
      base = Math.round(base * 1.15);
      factors.push("거리");
    } else {
      base = Math.round(base * 1.03);
      factors.push("동일지역");
    }
  } else {
    factors.push("지역미상");
  }

  let max = Math.round(base * 1.4);
  const weekendOrUnset = moveDate == null || isWeekend(moveDate);
  if (weekendOrUnset) {
    max = Math.round(max * 1.1);
    factors.push(moveDate == null ? "날짜미정" : "주말할증");
  }

  return {
    price: {
      isMock: true,
      currency: "KRW",
      min: base,
      max,
      disclaimer: DISCLAIMER,
    },
    factors,
  };
}

function isWeekend(isoDate) {
  const day = new Date(`${isoDate}T12:00:00+09:00`).getDay();
  return day === 0 || day === 5 || day === 6;
}
