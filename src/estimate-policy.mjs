export const PHOTO_LIMITS = Object.freeze({
  required: false,
  maxCount: 10,
  perFileBytes: 10 * 1024 * 1024,
  totalBytes: 30 * 1024 * 1024,
  extensions: Object.freeze(["jpg", "jpeg", "png", "webp", "heic", "heif"]),
});

const PHOTO_MIME_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/heic",
  "image/heif",
]);

const fileExtension = (name) => String(name || "").split(".").pop().toLowerCase();
const fileSize = (item) => Number(item?.file?.size ?? item?.size ?? 0);

export const photoContentType = (file) => {
  const type = String(file?.type || "").toLowerCase();
  if (PHOTO_MIME_TYPES.has(type)) return type;
  const extension = fileExtension(file?.name);
  if (extension === "heic" || extension === "heif") return `image/${extension}`;
  return type;
};

export function validatePhotoSelection(existing, candidates) {
  const accepted = [];
  const errors = [];
  let totalBytes = existing.reduce((sum, item) => sum + fileSize(item), 0);

  for (const file of candidates) {
    if (existing.length + accepted.length >= PHOTO_LIMITS.maxCount) {
      errors.push(`사진은 최대 ${PHOTO_LIMITS.maxCount}장까지 올릴 수 있습니다.`);
      break;
    }
    const extension = fileExtension(file?.name);
    const supported = PHOTO_MIME_TYPES.has(photoContentType(file))
      && PHOTO_LIMITS.extensions.includes(extension);
    if (!supported) {
      errors.push("JPG, PNG, WebP, HEIC 사진만 올릴 수 있습니다.");
      continue;
    }
    const size = fileSize(file);
    if (size <= 0) {
      errors.push(`${file?.name || "사진"}: 비어 있는 파일은 올릴 수 없습니다.`);
      continue;
    }
    if (size > PHOTO_LIMITS.perFileBytes) {
      errors.push(`${file.name}: 사진 한 장은 10MB 이하로 올려주세요.`);
      continue;
    }
    if (totalBytes + size > PHOTO_LIMITS.totalBytes) {
      errors.push("사진 전체 용량은 30MB 이하로 올려주세요.");
      continue;
    }
    accepted.push(file);
    totalBytes += size;
  }
  return { accepted, errors };
}

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

export function parseMoveDate(input, { min, max }) {
  const compact = String(input || "").trim();
  if (!compact) return { value: "", error: "이사 날짜를 YYYY-MM-DD 형식으로 입력해주세요." };
  const digits = compact.replace(/\D/g, "");
  const normalized = digits.length === 8
    ? `${digits.slice(0, 4)}-${digits.slice(4, 6)}-${digits.slice(6)}`
    : compact.replace(/[./\s]+/g, "-");
  const match = normalized.match(ISO_DATE);
  if (!match) return { value: "", error: "이사 날짜를 YYYY-MM-DD 형식으로 입력해주세요." };
  const [, year, month, day] = match;
  const parsed = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)));
  if (parsed.getUTCFullYear() !== Number(year)
    || parsed.getUTCMonth() !== Number(month) - 1
    || parsed.getUTCDate() !== Number(day)) {
    return { value: "", error: "올바른 날짜를 입력해주세요." };
  }
  if (normalized < min) return { value: "", error: "과거 날짜는 이사 예정일로 선택할 수 없어요." };
  if (normalized > max) return { value: "", error: "이사 예정일은 오늘부터 1년 후까지 선택할 수 있어요." };
  return { value: normalized, error: "" };
}

export const ESTIMATE_EXCEPTION_STATES = Object.freeze({
  "date-unset": Object.freeze({
    title: "날짜 미정 기준의 모의 금액이에요",
    cause: "이사 날짜가 정해지지 않아 넓은 범위로 계산했습니다.",
    action: "날짜가 정해지면 일정 단계에서 입력해 범위를 다시 확인할 수 있어요.",
    retryLabel: "현재 조건으로 다시 계산",
    targetStep: 2,
  }),
  "unsupported-area": Object.freeze({
    title: "아직 지원하지 않는 지역이에요",
    cause: "선택한 출발지 또는 도착지가 현재 데모 지원 범위 밖입니다.",
    action: "주소 단계로 돌아가 다른 주소를 선택한 뒤 다시 계산해주세요.",
    retryLabel: "주소 확인 후 다시 계산",
    targetStep: 1,
  }),
  "missing-address": Object.freeze({
    title: "주소 선택이 필요해요",
    cause: "출발지 또는 도착지 기본 주소가 비어 있습니다.",
    action: "주소 검색 결과를 한 번 눌러 적용한 뒤 다시 진행해주세요.",
    retryLabel: "주소 입력 후 다시 계산",
    targetStep: 1,
  }),
  "network-failure": Object.freeze({
    title: "연결이 잠시 끊겼어요",
    cause: "모의 견적 서버와 통신하지 못했습니다.",
    action: "입력 내용은 유지됩니다. 연결을 확인하고 다시 시도해주세요.",
    retryLabel: "다시 시도",
    targetStep: 3,
  }),
});
