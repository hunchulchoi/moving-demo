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

export function validateEstimateInput(body, { requireContact = false } = {}) {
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
  if (body?.moveDate !== null && body?.moveDate !== undefined) {
    if (typeof body.moveDate !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(body.moveDate)) {
      fields.moveDate = "날짜는 YYYY-MM-DD 또는 null 이어야 합니다.";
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
