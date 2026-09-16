import {
  ESTIMATE_EXCEPTION_STATES,
  parseMoveDate,
  photoContentType,
  validatePhotoSelection,
} from "./estimate-policy.mjs";

document.documentElement.classList.add("js-ready");

const form = document.querySelector("#estimate-form");
const steps = [...form.querySelectorAll("fieldset")];
const progress = document.querySelector("#estimate-progress");
const error = document.querySelector("#form-error");
const status = document.querySelector("#form-status");
const progressMessages = ["이사 조건을 알려주세요.", "출발과 도착 지역을 알려주세요.", "희망 일정을 알려주세요.", "안내받을 연락처를 알려주세요.", "입력 조건을 확인했어요."];
const dateInput = form.elements.moveDate;
const dateDisplay = form.querySelector("#move-date-display");
const phoneInput = form.elements.phone;
const dateUnknown = form.elements.dateUnknown;
const dateBadge = form.querySelector("#date-badge");
const datePickerButton = form.querySelector("#date-picker-btn");
const conditionSummary = document.querySelector("#condition-summary");
const summaryFallback = document.querySelector(".summary-fallback");
const estimateDialog = document.querySelector("#estimate-flow");
const postcodeDialog = document.querySelector("#postcode-dialog");
const postcodeContainer = document.querySelector("#postcode-container");
const estimateException = document.querySelector("#estimate-exception");
let estimateOpener = null;
let scrollLockCount = 0;
const draftKey = "ongim-estimate-conditions";
const draftFields = ["moveType", "moveSize", "origin", "originDetail", "destination", "destinationDetail", "moveDate", "dateUnknown"];
let current = 0;
let reviewing = false;
let transitionLocked = false;
let datePromptAnswered = false;
let photoMode = "";
let estimateExceptionKind = "";
let estimateRetryMode = "check";
const POSTCODE_SCRIPT_URL = "https://t1.kakaocdn.net/mapjsapi/bundle/postcode/prod/postcode.v2.js";
let postcodeScriptPromise = null;
const SWEETALERT_SCRIPT_URL = "vendor/sweetalert2.all.min.js";
let sweetAlertScriptPromise = null;

const WEEKDAY_NAMES = ["일", "월", "화", "수", "목", "금", "토"];
const SAME_ADDRESS_MESSAGE = "출발지와 도착지는 서로 다른 위치를 선택해주세요.";
const toLocalISODate = (date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
const addOneCalendarYear = (date) => {
  const year = date.getFullYear() + 1;
  const month = date.getMonth();
  return new Date(year, month, Math.min(date.getDate(), new Date(year, month + 1, 0).getDate()));
};
const syncMoveDateBounds = () => {
  const today = new Date();
  dateInput.min = toLocalISODate(today);
  dateInput.max = toLocalISODate(addOneCalendarYear(today));
};
const normalizeAddress = (value) => String(value || "").normalize("NFKC").trim().replace(/\s+/g, " ").toLocaleLowerCase("ko-KR");
const syncDistinctAddressValidity = () => {
  const same = Boolean(form.elements.origin.value && form.elements.destination.value)
    && normalizeAddress(form.elements.origin.value) === normalizeAddress(form.elements.destination.value);
  form.elements.origin.setCustomValidity(same ? SAME_ADDRESS_MESSAGE : "");
  form.elements.destination.setCustomValidity(same ? SAME_ADDRESS_MESSAGE : "");
  return !same;
};
syncMoveDateBounds();

const formatDateWithDay = (dateStr) => {
  if (!dateStr || typeof dateStr !== "string") return "";
  const match = dateStr.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match) return dateStr;
  const year = parseInt(match[1], 10);
  const month = parseInt(match[2], 10);
  const day = parseInt(match[3], 10);
  const dateObj = new Date(year, month - 1, day);
  if (isNaN(dateObj.getTime())) return dateStr;
  const dayName = WEEKDAY_NAMES[dateObj.getDay()];
  const mm = String(month).padStart(2, "0");
  const dd = String(day).padStart(2, "0");
  return `${year}-${mm}-${dd}(${dayName})`;
};

const updateDateDisplay = (force = false) => {
  if (dateDisplay) {
    if (dateUnknown.checked) {
      dateDisplay.value = "날짜 미정";
    } else if (force || document.activeElement !== dateDisplay) {
      dateDisplay.value = formatDateWithDay(dateInput.value) || "";
    }
  }
  if (!dateBadge) return;
  if (dateUnknown.checked) {
    dateBadge.textContent = "선택된 일정: 날짜 미정";
    dateBadge.hidden = false;
  } else if (dateInput.value) {
    dateBadge.textContent = `선택된 일정: ${formatDateWithDay(dateInput.value)}`;
    dateBadge.hidden = false;
  } else {
    dateBadge.textContent = "";
    dateBadge.hidden = true;
  }
};

const openDatePicker = () => {
  if (dateUnknown.checked || dateInput.disabled) return;
  try {
    if (typeof dateInput.showPicker === "function") {
      dateInput.showPicker();
      return;
    }
  } catch {}
  dateInput.focus();
  dateInput.click();
};

const commitDateDisplay = ({ format = true } = {}) => {
  if (!dateDisplay || dateUnknown.checked) return true;
  const result = parseMoveDate(dateDisplay.value, { min: dateInput.min, max: dateInput.max });
  dateDisplay.setCustomValidity(result.error);
  if (result.error) {
    dateInput.value = "";
    dateDisplay.dataset.validationMessage = result.error;
    setFieldError(dateDisplay, result.error);
    return false;
  }
  dateInput.value = result.value;
  delete dateDisplay.dataset.validationMessage;
  clearFieldError(dateDisplay);
  if (format) updateDateDisplay(true);
  saveDraft();
  return true;
};

datePickerButton?.addEventListener("click", (event) => {
  event.stopPropagation();
  openDatePicker();
});
if (dateDisplay) {
  dateDisplay.addEventListener("click", () => openDatePicker());
  dateDisplay.addEventListener("input", () => {
    commitDateDisplay({ format: false });
  });
  dateDisplay.addEventListener("blur", () => {
    commitDateDisplay();
  });
  dateDisplay.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      commitDateDisplay();
    } else if (event.key === "ArrowDown" && event.altKey) {
      event.preventDefault();
      openDatePicker();
    }
  });
}
const maybeAdvanceDateStep = () => {
  if (current !== 2 || transitionLocked || dateUnknown.checked) return;
  if (!dateInput.value || !dateInput.checkValidity()) return;
  if (blockedByEarlierStep()) return;
  const problems = validateCurrentStep();
  if (problems.length) {
    reportStepProblems(problems);
    return;
  }
  advanceStep();
};

if (dateInput) {
  dateInput.addEventListener("change", () => {
    dateDisplay?.setCustomValidity("");
    updateDateDisplay(true);
    clearFieldErrors();
    saveDraft();
    maybeAdvanceDateStep();
  });
  dateInput.addEventListener("input", () => {
    dateDisplay?.setCustomValidity("");
    updateDateDisplay(true);
    clearFieldErrors();
    saveDraft();
    maybeAdvanceDateStep();
  });
}

const formatPhoneNumber = (value) => {
  const digits = String(value || "").replace(/\D/g, "").slice(0, 11);
  if (digits.length <= 3) return digits;
  if (digits.length <= 7) return `${digits.slice(0, 3)}-${digits.slice(3)}`;
  if (digits.length === 10) return `${digits.slice(0, 3)}-${digits.slice(3, 6)}-${digits.slice(6)}`;
  return `${digits.slice(0, 3)}-${digits.slice(3, 7)}-${digits.slice(7)}`;
};

if (phoneInput) {
  phoneInput.addEventListener("input", () => {
    const formatted = formatPhoneNumber(phoneInput.value);
    if (phoneInput.value !== formatted) phoneInput.value = formatted;
  });
}

const photoInput = form.querySelector("#move-photos");
const photoList = form.querySelector("#photo-list");
const photoFeedback = form.querySelector('[data-error-for="photos"]');
const photoPrompt = form.querySelector("#photo-prompt");
const photoChoice = form.querySelector("#photo-choice");
const photoUploadBlock = form.querySelector("#photo-upload");
const contactPrompt = form.querySelector("#contact-prompt");
const contactPromptRow = form.querySelector("#contact-prompt-row");
const contactFields = form.querySelector("#contact-fields");
const fieldName = form.querySelector("#field-name");
const fieldPhone = form.querySelector("#field-phone");
const consentRow = form.querySelector("#consent-row");
const noteSkip = form.querySelector("#note-skip");
let noteSkipped = false;
const photoPreview = form.parentElement.querySelector("#photo-preview");
const photoPreviewImage = form.parentElement.querySelector("#photo-preview-image");
const photoPreviewStatus = form.parentElement.querySelector("#photo-preview-status");
const photos = [];
let photoSeq = 0;
let photoPreviewOpener = null;
const uploadSession = crypto.randomUUID?.() || Array.from(crypto.getRandomValues(new Uint8Array(24)), (value) => value.toString(36)).join("");
const uploadHeaders = (contentType) => ({
  ...(contentType ? { "content-type": contentType } : {}),
  "x-upload-session": uploadSession,
});
const deleteUploadedPhoto = (photoId) => fetch(`/api/photos/${photoId}`, {
  method: "DELETE",
  headers: uploadHeaders(),
}).catch(() => {});

const setPhotoError = (message) => {
  if (photoFeedback) photoFeedback.textContent = message || "";
};

const renderPhotos = () => {
  if (!photoList) return;
  const contactWasHidden = contactFields?.hidden;
  syncPhotoMode();
  if (contactWasHidden && contactFields && !contactFields.hidden) {
    window.requestAnimationFrame(() => {
      contactFields.scrollIntoView({ block: "end", behavior: "smooth" });
    });
  }
  photoList.replaceChildren(...photos.map((photo) => {
    const li = document.createElement("li");
    li.className = "photo-item";
    li.dataset.photoKey = photo.key;
    if (photo.status === "error") li.classList.add("is-error");
    const preview = document.createElement("button");
    preview.type = "button";
    preview.className = "photo-thumb";
    preview.dataset.photoPreview = photo.key;
    preview.setAttribute("aria-label", `${photo.file.name} 크게 보기`);
    const fallback = document.createElement("span");
    fallback.className = "photo-fallback";
    fallback.textContent = photo.previewStatus === "error" ? "미리보기 불가" : "불러오는 중…";
    if (photo.url && photo.previewStatus !== "error") {
      const img = document.createElement("img");
      img.src = photo.url;
      img.alt = photo.file.name;
      img.loading = "lazy";
      img.decoding = "async";
      img.addEventListener("load", () => {
        photo.previewStatus = "ready";
        fallback.hidden = true;
      }, { once: true });
      img.addEventListener("error", () => {
        photo.previewStatus = "error";
        img.hidden = true;
        fallback.textContent = "미리보기 불가";
        fallback.hidden = false;
      }, { once: true });
      preview.append(img);
    }
    preview.append(fallback);
    li.append(preview);
    const meta = document.createElement("p");
    meta.className = "photo-meta";
    const name = document.createElement("span");
    name.className = "photo-name";
    name.textContent = photo.file.name;
    const state = document.createElement("span");
    state.className = "photo-state";
    state.textContent = photo.status === "uploading"
      ? "업로드 중…"
      : photo.status === "error" ? "실패" : "완료";
    meta.append(name, state);
    const actions = document.createElement("div");
    actions.className = "photo-actions";
    if (photo.status === "error") {
      const retry = document.createElement("button");
      retry.type = "button";
      retry.dataset.photoRetry = photo.key;
      retry.textContent = "재시도";
      actions.append(retry);
    }
    const remove = document.createElement("button");
    remove.type = "button";
    remove.dataset.photoRemove = photo.key;
    remove.textContent = "삭제";
    remove.setAttribute("aria-label", `${photo.file.name} 삭제`);
    actions.append(remove);
    li.append(meta, actions);
    return li;
  }));
};

const uploadPhoto = async (photo) => {
  photo.status = "uploading";
  renderPhotos();
  try {
    const response = await fetch("/api/photos", {
      method: "POST",
      headers: uploadHeaders(photoContentType(photo.file)),
      body: photo.file,
    });
    const body = await response.json().catch(() => null);
    if (!response.ok || !body?.photoId) throw new Error("upload_failed");
    if (photo.discarded || !photos.includes(photo)) {
      deleteUploadedPhoto(body.photoId);
      return;
    }
    photo.status = "done";
    photo.photoId = body.photoId;
  } catch {
    if (photo.discarded || !photos.includes(photo)) return;
    photo.status = "error";
    photo.error = "사진 업로드에 실패했습니다.";
  }
  renderPhotos();
};

const addPhotos = (files) => {
  const selection = validatePhotoSelection(photos, files);
  setPhotoError(selection.errors.join(" "));
  const accepted = selection.accepted.map((file) => {
    const photo = {
      key: `p${++photoSeq}`,
      file,
      url: URL.createObjectURL(file),
      status: "uploading",
      previewStatus: "loading",
      photoId: null,
      discarded: false,
    };
    photos.push(photo);
    return photo;
  });
  renderPhotos();
  accepted.forEach(uploadPhoto);
};

const closePhotoPreview = ({ restoreFocus = true } = {}) => {
  if (!photoPreview) return;
  photoPreview.hidden = true;
  photoPreviewImage.removeAttribute("src");
  photoPreviewImage.hidden = true;
  photoPreviewStatus.textContent = "";
  if (restoreFocus) photoPreviewOpener?.focus?.();
  photoPreviewOpener = null;
};

const openPhotoPreview = (photo) => {
  if (!photoPreview || !photo?.url) return;
  photoPreviewOpener = document.activeElement;
  photoPreview.hidden = false;
  photoPreviewImage.hidden = true;
  photoPreviewStatus.textContent = "불러오는 중…";
  photoPreviewImage.alt = photo.file.name;
  photoPreviewImage.onload = () => {
    photoPreviewImage.hidden = false;
    photoPreviewStatus.textContent = "";
  };
  photoPreviewImage.onerror = () => {
    photoPreviewImage.hidden = true;
    photoPreviewStatus.textContent = "이 기기에서 미리보기를 표시할 수 없습니다. 사진은 삭제하거나 업로드를 재시도할 수 있어요.";
  };
  photoPreviewImage.src = photo.url;
  photoPreview.querySelector("[data-action='close-photo-preview']")?.focus();
};

const removePhoto = (key) => {
  const index = photos.findIndex((p) => p.key === key);
  if (index < 0) return;
  const [photo] = photos.splice(index, 1);
  photo.discarded = true;
  closePhotoPreview({ restoreFocus: false });
  if (photo.url) URL.revokeObjectURL(photo.url);
  if (photo.photoId) {
    deleteUploadedPhoto(photo.photoId);
  }
  renderPhotos();
};

const clearPhotos = () => {
  photos.forEach((photo) => {
    photo.discarded = true;
    if (photo.url) URL.revokeObjectURL(photo.url);
    if (photo.photoId) {
      deleteUploadedPhoto(photo.photoId);
    }
  });
  photos.length = 0;
  setPhotoError("");
  renderPhotos();
};

const pendingPhotos = () => photos.filter((p) => p.status === "uploading").length;
const failedPhotos = () => photos.filter((p) => p.status === "error").length;
const uploadedPhotoIds = () => photos.filter((p) => p.status === "done" && p.photoId).map((p) => p.photoId);

const releasePhotos = () => {
  photos.forEach((photo) => {
    if (photo.url) URL.revokeObjectURL(photo.url);
  });
  photos.length = 0;
  setPhotoError("");
  renderPhotos();
};

if (photoInput) {
  photoInput.addEventListener("change", () => {
    addPhotos([...photoInput.files]);
    photoInput.value = "";
  });
}

const sizeFollow = form.querySelector('[data-follow="moveSize"]');
const dateFollow = form.querySelector('[data-follow="moveDate"]');
const chatThread = document.querySelector("#chat-thread");
const typeChoices = form.querySelector('[aria-label="이사 유형"]');
const sizeChoices = form.querySelector('[aria-label="짐 규모"]');
const dateChoices = form.querySelector('[aria-label="일정 선택"]');
const choiceAnswers = [...form.querySelectorAll("[data-answer]")];

const appendChat = (role, text) => {
  if (!chatThread || !text) return;
  const row = document.createElement("div");
  row.className = role === "user" ? "chat-row-user" : "chat-row-bot";
  if (role === "user") {
    const bubble = document.createElement("p");
    bubble.className = "user-bubble";
    bubble.textContent = text;
    row.append(bubble);
  } else {
    const mascot = document.createElement("img");
    mascot.className = "chat-mascot";
    mascot.src = "mascot-ongim-420.webp";
    mascot.width = 420;
    mascot.height = 434;
    mascot.loading = "lazy";
    mascot.decoding = "async";
    mascot.alt = "";
    const bubble = document.createElement("p");
    bubble.className = "bot-bubble";
    bubble.textContent = text;
    row.append(mascot, bubble);
  }
  chatThread.append(row);
};

const buildChatMessages = () => {
  const items = [];
  if (current >= 1 && form.elements.moveType.value) {
    items.push({ role: "bot", text: "어떤 이사를 준비하세요?" });
    items.push({ role: "user", text: form.elements.moveType.value });
  }
  if (current >= 1 && form.elements.moveSize.value) {
    items.push({ role: "bot", text: "짐은 어느 정도예요?" });
    items.push({ role: "user", text: form.elements.moveSize.value });
  }
  const originText = [form.elements.origin.value, form.elements.originDetail.value].filter(Boolean).join(" ");
  const destText = [form.elements.destination.value, form.elements.destinationDetail.value].filter(Boolean).join(" ");
  if (current >= 2 && originText && destText) {
    items.push({ role: "bot", text: "출발지와 도착지를 알려주세요. 주소 검색으로 고르면 됩니다." });
    items.push({ role: "user", text: `${originText}에서 ${destText}` });
  }
  if (current >= 3 && dateUnknown.checked) {
    items.push({ role: "bot", text: "이사는 언제로 보고 계세요?" });
    items.push({ role: "user", text: "아직 미정이에요" });
  } else if (current >= 3 && dateInput.value) {
    items.push({ role: "bot", text: "이사는 언제로 보고 계세요?" });
    items.push({ role: "user", text: formatDateWithDay(dateInput.value) });
  }
  if (current >= 4 && photoMode) {
    items.push({ role: "bot", text: "이사할 물건 사진을 올려주시면 상담이 더 정확해져요. 올려볼까요?" });
    items.push({ role: "user", text: photoMode === "yes" ? "사진 올릴게요" : "사진 없이 진행할게요" });
  }
  if (current >= 4 && form.elements.name.value) {
    items.push({ role: "bot", text: "견적금액 안내를 위해 이름과 연락처를 남겨주세요." });
    items.push({ role: "user", text: `${form.elements.name.value} 님, 연락처를 남겼어요.` });
  }
  return items;
};

const syncChatThread = () => {
  if (!chatThread) return;
  const items = buildChatMessages();
  chatThread.replaceChildren();
  items.forEach((item) => appendChat(item.role, item.text));
};

const scrollLatestPrompt = () => {
  if (!estimateDialog?.open) return;
  const target = steps[current];
  if (!target) return;
  target.style.scrollMarginTop = "8px";
  window.requestAnimationFrame(() => {
    target.scrollIntoView({ block: "start", behavior: "instant" });
  });
};

const advanceStep = () => {
  transitionLocked = true;
  reviewing = false;
  current += 1;
  saveDraft();
  render({ focusStep: true });
  if (current === 3) checkEstimateAvailability();
  transitionLocked = false;
};

const syncChoiceButtons = () => {
  form.querySelectorAll("[data-choice]").forEach((button) => {
    const key = button.dataset.choice;
    const value = button.dataset.value;
    let pressed = false;
    if (key === "dateMode") {
      pressed = value === "unknown" ? dateUnknown.checked : (datePromptAnswered && !dateUnknown.checked);
    } else if (key === "photoMode") {
      pressed = value === photoMode;
    } else {
      const field = form.elements[key];
      pressed = Boolean(field) && field.value === value;
    }
    button.setAttribute("aria-pressed", pressed ? "true" : "false");
  });
  if (typeChoices) typeChoices.hidden = false;
  if (sizeFollow) sizeFollow.hidden = !form.elements.moveType.value;
  if (sizeChoices) sizeChoices.hidden = false;
  if (dateChoices) dateChoices.hidden = false;
  if (dateFollow) dateFollow.hidden = !datePromptAnswered || dateUnknown.checked;
  choiceAnswers.forEach((answer) => {
    const field = form.elements[answer.dataset.answer];
    answer.textContent = field?.value || "";
    answer.hidden = true;
  });
  syncPhotoMode();
  syncChatThread();
};

const syncPhotoMode = () => {
  const contactReady = photoMode === "no" || (photoMode === "yes" && photos.length > 0);
  if (photoPrompt) photoPrompt.hidden = reviewing;
  if (photoChoice) photoChoice.hidden = reviewing;
  if (photoUploadBlock) photoUploadBlock.hidden = reviewing || !(photoMode === "yes" || photos.length > 0);
  if (contactFields) contactFields.hidden = reviewing || !contactReady;
  syncContactStage();
};

const revealField = (el) => {
  if (!el || !el.hidden) return;
  el.hidden = false;
  window.requestAnimationFrame(() => {
    el.scrollIntoView({ block: "end", behavior: "smooth" });
  });
};

const syncContactStage = ({ revealAll = false } = {}) => {
  const note = form.elements.note;
  const name = form.elements.name;
  const phone = form.elements.phone;
  const consent = form.elements.consent;
  const showName = revealAll || noteSkipped || Boolean(note?.value.trim()) || Boolean(name?.value.trim());
  const showPhone = revealAll || Boolean(name?.value.trim()) || Boolean(phone?.value.trim());
  const showConsent = revealAll || String(phone?.value || "").replace(/\D/g, "").length >= 10 || Boolean(consent?.checked);
  if (contactPromptRow) contactPromptRow.hidden = !showName;
  if (showName) revealField(fieldName);
  if (showPhone) revealField(fieldPhone);
  if (showConsent) revealField(consentRow);
  if (noteSkip) noteSkip.hidden = showName;
};

const applyChoice = (button) => {
  const key = button.dataset.choice;
  const value = button.dataset.value;
  if (key === "photoMode") {
    const applyMode = (mode) => {
      photoMode = mode;
      saveDraft();
      syncChoiceButtons();
      queueMicrotask(() => {
        if (contactFields && !contactFields.hidden) form.elements.note?.focus({ preventScroll: true });
        const reveal = contactFields && !contactFields.hidden
          ? contactFields
          : (photoUploadBlock && !photoUploadBlock.hidden ? photoUploadBlock : null);
        if (reveal) {
          window.requestAnimationFrame(() => {
            reveal.scrollIntoView({ block: "end", behavior: "smooth" });
          });
        }
      });
    };
    if (value === "no" && photos.length) {
      openAlertDialog({
        title: "올려둔 사진을 삭제할까요?",
        description: `사진 없이 진행하면 등록된 사진 ${photos.length}장이 삭제됩니다.`,
        confirmLabel: "삭제하고 진행",
        cancelLabel: "취소",
      }).then((confirmed) => {
        if (!confirmed) return;
        clearPhotos();
        applyMode("no");
      });
      return "";
    }
    applyMode(value);
    return "";
  }
  if (key === "dateMode") {
    datePromptAnswered = true;
    dateUnknown.checked = value === "unknown";
    syncDateFlexibility();
    saveDraft();
    syncChoiceButtons();
    if (value === "unknown") return "advance";
    queueMicrotask(() => dateDisplay?.focus());
    return "";
  }
  const field = form.elements[key];
  if (!field) return "";
  field.value = value;
  field.dispatchEvent(new Event("input", { bubbles: true }));
  saveDraft();
  syncChoiceButtons();
  if (key === "moveType") {
    queueMicrotask(() => sizeFollow?.querySelector("button")?.focus());
    return "";
  }
  if (key === "moveSize" && form.elements.moveType.value) return "advance";
  return "";
};

const createSwalToast = () => window.Swal?.mixin({
  toast: true,
  position: "bottom-end",
  showConfirmButton: false,
  timer: 3200,
  timerProgressBar: true,
  customClass: { popup: "ongim-toast" },
});

const toast = (message, variant = "info") => {
  if (!message) return;
  const icon = variant === "error" ? "error" : variant === "success" ? "success" : "info";
  loadSweetAlert().then(() => createSwalToast()?.fire({ icon, title: message })).catch(() => {});
};

const loadSweetAlert = () => {
  if (window.Swal) return Promise.resolve();
  if (sweetAlertScriptPromise) return sweetAlertScriptPromise;

  sweetAlertScriptPromise = new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = SWEETALERT_SCRIPT_URL;
    script.async = true;
    script.onload = () => window.Swal ? resolve() : reject(new Error("sweetalert_unavailable"));
    script.onerror = () => reject(new Error("sweetalert_load_failed"));
    document.head.append(script);
  }).catch((err) => {
    sweetAlertScriptPromise = null;
    throw err;
  });

  return sweetAlertScriptPromise;
};

const openAlertDialog = async ({ title, description, confirmLabel = "확인", cancelLabel = "취소" } = {}) => {
  try {
    await loadSweetAlert();
  } catch {
    return undefined;
  }
  const result = await window.Swal.fire({
    title,
    text: description,
    showCancelButton: true,
    confirmButtonText: confirmLabel,
    cancelButtonText: cancelLabel,
    confirmButtonColor: "#f26a4f",
    cancelButtonColor: "#182b49",
    target: estimateDialog?.open ? estimateDialog : undefined,
    customClass: { popup: "ongim-swal" },
  });
  return result.isConfirmed;
};

const fieldsForStep = (step) => [...steps[step].querySelectorAll("[required]")];
const fieldsForCurrentStep = () => fieldsForStep(current);
const setStatus = (message, variant) => {
  status.textContent = message;
  if (message && variant) toast(message, variant);
};
const clearFieldError = (field) => {
  if (!field) return;
  field.removeAttribute("aria-invalid");
  field.classList.remove("input-shake");
  const errorFor = field.name || field.dataset.errorFor;
  if (!errorFor) return;
  const feedback = form.querySelector(`.field-feedback[data-error-for="${errorFor}"]`);
  if (feedback) feedback.textContent = "";
};
const clearFieldErrors = () => fieldsForCurrentStep().forEach(clearFieldError);
const fieldErrorMessages = {
  name: "이름을 입력해주세요.",
  phone: "휴대폰 번호를 010-1234-5678 형식으로 입력해주세요.",
  consent: "개인정보 수집 동의가 필요합니다.",
  moveDate: "이사 날짜를 선택하거나 '아직 미정이에요'를 눌러주세요.",
};
const validationMessageFor = (field) => {
  if (field.name === "origin" || field.name === "destination") {
    if (!syncDistinctAddressValidity()) return SAME_ADDRESS_MESSAGE;
    return `${field.name === "origin" ? "출발지" : "도착지"} 주소를 검색해 선택해주세요.`;
  }
  if (field.name === "moveDate" || field.dataset.errorFor === "moveDate") {
    if (field.dataset.validationMessage) return field.dataset.validationMessage;
    if (dateInput.validity.rangeUnderflow) return "과거 날짜는 이사 예정일로 선택할 수 없어요.";
    if (dateInput.validity.rangeOverflow) return "이사 예정일은 오늘부터 1년 후까지 선택할 수 있어요.";
    return fieldErrorMessages.moveDate || "이사 예정일을 선택해주세요.";
  }
  return fieldErrorMessages[field.name] || "필수 항목을 확인해주세요.";
};
const isFieldInvalid = (field) => (field.name === "origin" || field.name === "destination")
  ? !String(field.value || "").trim() || !syncDistinctAddressValidity()
  : !field.checkValidity();
const setFieldError = (field, message) => {
  if (!field) return;
  field.setAttribute("aria-invalid", "true");
  field.classList.remove("input-shake");
  void field.offsetWidth;
  field.classList.add("input-shake");
  const errorFor = field.name || field.dataset.errorFor;
  const feedback = errorFor ? form.querySelector(`.field-feedback[data-error-for="${errorFor}"]`) : null;
  if (feedback && message) feedback.textContent = message;
};
const markFieldInvalid = (field) => setFieldError(field, validationMessageFor(field));
const validateContactField = (field) => {
  if (!field || (field.name !== "name" && field.name !== "phone")) return true;
  if (field.checkValidity()) {
    clearFieldError(field);
    return true;
  }
  markFieldInvalid(field);
  return false;
};
form.querySelectorAll("input[name='name'], input[name='phone']").forEach((field) => {
  field.addEventListener("blur", () => validateContactField(field));
});
const syncDateFlexibility = () => {
  dateInput.disabled = dateUnknown.checked;
  dateInput.required = !dateUnknown.checked;
  if (dateDisplay) {
    dateDisplay.disabled = dateUnknown.checked;
    dateDisplay.required = !dateUnknown.checked;
    if (dateUnknown.checked) {
      dateDisplay.setCustomValidity("");
      delete dateDisplay.dataset.validationMessage;
    }
  }
  // Preserve a previously selected date when toggling between known and unknown.
  updateDateDisplay();
};
let currentReceiptNumber = "";
let lastEstimate = null;

const MOVE_TYPE_MAP = {
  "원룸·소형 이사": "studio",
  "가정 이사": "household",
  "보관 이사": "storage",
  "소형 사무실 이사": "office",
};
const MOVE_SIZE_MAP = { "잘 모르겠어요": "xs", "소형": "s", "중간": "m", "많음": "l" };
const CONSENT_VERSION = "privacy-2026-09-11";

const joinAddress = (base, detail) => [base, detail]
  .map((v) => String(v || "").trim())
  .filter(Boolean)
  .join(" ");

const buildEstimateConditions = () => ({
  moveType: MOVE_TYPE_MAP[form.elements.moveType.value] || "",
  moveSize: MOVE_SIZE_MAP[form.elements.moveSize.value] || "",
  originLabel: joinAddress(form.elements.origin.value, form.elements.originDetail.value),
  destinationLabel: joinAddress(form.elements.destination.value, form.elements.destinationDetail.value),
  moveDate: dateUnknown.checked ? null : (dateInput.value || null),
});

const buildEstimatePayload = () => ({
  ...buildEstimateConditions(),
  name: String(form.elements.name.value || "").trim(),
  phone: String(form.elements.phone.value || "").replace(/\D/g, ""),
  consentVersion: CONSENT_VERSION,
  photoIds: uploadedPhotoIds(),
  note: String(form.elements.note?.value || "").trim().slice(0, 500),
});

const hideEstimateException = () => {
  estimateExceptionKind = "";
  if (estimateException) estimateException.hidden = true;
};

let estimateCheckRequest = 0;
const invalidateEstimateState = () => {
  estimateCheckRequest += 1;
  hideEstimateException();
};

const showEstimateException = (kind, { retryMode = "check" } = {}) => {
  const detail = ESTIMATE_EXCEPTION_STATES[kind];
  if (!detail || !estimateException) return;
  estimateExceptionKind = kind;
  estimateRetryMode = retryMode;
  estimateException.querySelector("#estimate-exception-title").textContent = detail.title;
  estimateException.querySelector("#estimate-exception-cause").textContent = detail.cause;
  estimateException.querySelector("#estimate-exception-action").textContent = detail.action;
  estimateException.querySelector("[data-action='retry-check']").textContent = detail.retryLabel;
  estimateException.hidden = false;
};

const checkEstimateAvailability = async () => {
  const requestId = ++estimateCheckRequest;
  hideEstimateException();
  const conditions = buildEstimateConditions();
  if (!conditions.originLabel || !conditions.destinationLabel) {
    showEstimateException("missing-address");
    return;
  }
  try {
    const response = await fetch("/api/estimates/check", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(conditions),
    });
    const body = await response.json().catch(() => null);
    if (requestId !== estimateCheckRequest || current !== 3) return;
    if (response.ok && body?.status === "ready_for_submission") {
      if (dateUnknown.checked) showEstimateException("date-unset");
      else hideEstimateException();
      setStatus("연락처를 남기면 담당자가 조건을 확인한 뒤 견적금액을 안내해드립니다.");
      return;
    }
    if (body?.error?.fields?.originId || body?.error?.fields?.destinationId) showEstimateException("missing-address");
    else showEstimateException("network-failure");
  } catch {
    if (requestId !== estimateCheckRequest || current !== 3) return;
    showEstimateException("network-failure");
  }
};

const previewConditionFields = new Set(["moveType", "moveSize", "origin", "originDetail", "destination", "destinationDetail", "moveDate", "dateUnknown"]);
const invalidateChangedEstimate = (event) => {
  if (previewConditionFields.has(event.target?.name)) invalidateEstimateState();
};
form.addEventListener("input", invalidateChangedEstimate);
form.addEventListener("change", invalidateChangedEstimate);

const hashEstimatePayload = (payload) => {
  const json = JSON.stringify(payload, Object.keys(payload).sort());
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < json.length; i += 1) {
    const ch = json.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (h2 >>> 0).toString(16).padStart(8, "0") + (h1 >>> 0).toString(16).padStart(8, "0");
};

const serverFieldMap = {
  moveType: "moveType",
  moveSize: "moveSize",
  originId: "origin",
  originLabel: "origin",
  destinationId: "destination",
  destinationLabel: "destination",
  moveDate: "moveDate",
  name: "name",
  phone: "phone",
};
const fieldSteps = { moveType: 0, moveSize: 0, origin: 1, destination: 1, moveDate: 2, name: 3, phone: 3 };

const applyServerFieldErrors = (fields) => {
  const globalMessages = [];
  const pending = [];
  let targetStep = null;
  Object.entries(fields).forEach(([key, message]) => {
    const formName = serverFieldMap[key];
    if (!formName) {
      globalMessages.push(String(message));
      return;
    }
    const step = fieldSteps[formName];
    if (targetStep === null || step < targetStep) targetStep = step;
    pending.push({ formName, message: String(message) });
  });
  if (targetStep !== null) {
    current = targetStep;
    reviewing = false;
    render();
  }
  pending.forEach(({ formName, message }) => {
    if (formName === "moveDate") {
      setFieldError(dateDisplay, message);
      return;
    }
    const field = form.elements[formName];
    if (field) setFieldError(field, message);
    else globalMessages.push(message);
  });
  error.textContent = globalMessages.length ? globalMessages.join(" ") : "입력값을 확인해주세요.";
  setStatus("입력 내용을 확인해주세요. 서버에서 오류를 반환했습니다.", "error");
  const firstField = pending
    .map(({ formName }) => (formName === "moveDate" ? dateDisplay : form.elements[formName]))
    .find(Boolean);
  firstField?.focus?.();
};

const submitEstimate = async () => {
  transitionLocked = true;
  const nextBtn = form.querySelector('[data-action="next"]');
  if (nextBtn) nextBtn.disabled = true;
  setStatus("견적을 접수하고 있습니다…");
  try {
    const payload = buildEstimatePayload();
    const response = await fetch("/api/estimates", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-upload-session": uploadSession },
      body: JSON.stringify({ ...payload, idempotencyKey: `est-${hashEstimatePayload(payload)}` }),
    });
    const body = await response.json().catch(() => null);
    if (response.status === 201 && body?.estimateId) {
      currentReceiptNumber = body.estimateId;
      lastEstimate = body;
      clearDraft();
      releasePhotos();
      advanceStep();
      return;
    }
    if (response.status === 422 && body?.error?.code === "validation_error" && body.error.fields) {
      applyServerFieldErrors(body.error.fields);
      return;
    }
    showEstimateException("network-failure", { retryMode: "submit" });
    const message = "접수에 실패했습니다. 입력 내용은 그대로 유지되니 다시 시도해주세요.";
    error.textContent = message;
    setStatus(message, "error");
  } catch {
    showEstimateException("network-failure", { retryMode: "submit" });
    const message = "네트워크 오류로 접수하지 못했습니다. 입력 내용은 그대로 유지되니 다시 시도해주세요.";
    error.textContent = message;
    setStatus(message, "error");
  } finally {
    transitionLocked = false;
    if (nextBtn) nextBtn.disabled = false;
  }
};

const clearDraft = () => {
  try { localStorage.removeItem(draftKey); } catch {}
  try { sessionStorage.removeItem(draftKey); } catch {}
};

const saveDraft = (explicit = false) => {
  if (current >= 4) return;
  const draft = Object.fromEntries(draftFields.map((name) => {
    const field = form.elements[name];
    if (!field) return [name, ""];
    return [name, field.type === "checkbox" ? field.checked : field.value];
  }));
  draft.currentStep = current;
  draft.photoMode = photoMode;
  try { localStorage.setItem(draftKey, JSON.stringify(draft)); } catch {}
  try { sessionStorage.setItem(draftKey, JSON.stringify(draft)); } catch {}
  if (explicit) {
    setStatus("현재까지 입력한 이사 조건이 브라우저에 임시저장되었습니다.", "success");
  }
};

const readDraft = () => {
  try {
    const raw = localStorage.getItem(draftKey) || sessionStorage.getItem(draftKey);
    if (!raw) return null;
    const draft = JSON.parse(raw);
    return draft && typeof draft === "object" ? draft : null;
  } catch {
    clearDraft();
    return null;
  }
};

const hasDraftConditions = (draft) => draftFields.some((name) => {
  const value = draft?.[name];
  return value === true || (typeof value === "string" && value.trim().length > 0);
});

const restoreDraft = (draft) => {
  draftFields.forEach((name) => {
    if (draft[name] === undefined) return;
    const field = form.elements[name];
    if (!field) return;
    if (field.type === "checkbox") field.checked = Boolean(draft[name]);
    else field.value = draft[name];
  });
  const savedStep = Number(draft.currentStep);
  if (Number.isInteger(savedStep)) current = Math.max(0, Math.min(3, savedStep));
  const blocking = firstInvalidStepBefore(current + 1);
  if (blocking) current = blocking.step;
  datePromptAnswered = dateUnknown.checked || Boolean(dateInput.value);
  photoMode = typeof draft.photoMode === "string" ? draft.photoMode : "";
};

const promptToRestoreDraft = async () => {
  const draft = readDraft();
  if (!draft) return false;
  if (!hasDraftConditions(draft)) {
    clearDraft();
    return false;
  }
  const shouldRestore = await openAlertDialog({
    title: "작성 중인 견적이 있습니다",
    description: "저장한 이사 조건부터 이어서 작성할 수 있습니다.",
    confirmLabel: "이어서 작성하기",
    cancelLabel: "삭제하기",
  });
  if (shouldRestore === undefined) return false;
  if (!shouldRestore) {
    clearDraft();
    syncEstimateHash(false);
    closeEstimate();
    return false;
  }
  restoreDraft(draft);
  render();
  openEstimate();
  setStatus("작성 중이던 견적을 이어서 표시했습니다.", "success");
  return true;
};

const buildConditionSummary = () => [
  `[옮김 이사 조건 요약${currentReceiptNumber ? ` (접수번호: ${currentReceiptNumber})` : ""}]`,
  `- 이사 유형: ${form.elements.moveType.value || "미입력"}`,
  `- 짐 규모: ${form.elements.moveSize.value || "미입력"}`,
  `- 출발지: ${[form.elements.origin.value, form.elements.originDetail.value].filter(Boolean).join(" ") || "미입력"}`,
  `- 도착지: ${[form.elements.destination.value, form.elements.destinationDetail.value].filter(Boolean).join(" ") || "미입력"}`,
  `- 이사 예정일: ${dateUnknown.checked ? "미정" : (formatDateWithDay(dateInput.value) || "미입력")}`,
  `- 문의사항: ${String(form.elements.note?.value || "").trim() || "없음"}`,
].join("\n");

const showSummaryFallback = (summary) => {
  conditionSummary.value = summary;
  summaryFallback.hidden = false;
  conditionSummary.focus();
  conditionSummary.select();
  setStatus("자동 복사가 어려워 조건 요약을 선택했습니다. 복사해 상담 채널에 붙여넣어 주세요.", "info");
};

const copyConditionSummary = async () => {
  const summary = buildConditionSummary();
  try {
    await navigator.clipboard.writeText(summary);
    setStatus("이름·전화번호 없이 이사 조건만 복사했습니다.", "success");
  } catch {
    showSummaryFallback(summary);
  }
};

const shareConditionSummary = async () => {
  const summary = buildConditionSummary();
  if (typeof navigator.share !== "function") return copyConditionSummary();
  try {
    await navigator.share({ title: "옮김 이사 조건 요약", text: summary });
    setStatus("이사 조건을 공유했습니다.", "success");
  } catch (shareError) {
    if (shareError.name === "AbortError") setStatus("공유를 취소했습니다.", "info");
    else showSummaryFallback(summary);
  }
};

const renderReview = () => {
  const review = document.querySelector("#review-conditions");
  const rows = [
    ["이사 조건", `${form.elements.moveType.value} · ${form.elements.moveSize.value}`, 0],
    ["출발지", joinAddress(form.elements.origin.value, form.elements.originDetail.value), 1],
    ["도착지", joinAddress(form.elements.destination.value, form.elements.destinationDetail.value), 1],
    ["일정", dateUnknown.checked ? "날짜 미정" : formatDateWithDay(dateInput.value), 2],
    ["사진", photos.length ? `${photos.length}장 등록` : "없음", 3],
    ["문의사항", String(form.elements.note?.value || "").trim() || "없음", 3],
    ["연락처", `${form.elements.name.value} · ${form.elements.phone.value}`, 3],
  ];
  review.replaceChildren(...rows.map(([label, value, step]) => {
    const row = document.createElement("div");
    const text = document.createElement("p");
    const heading = document.createElement("strong");
    heading.textContent = label;
    const detail = document.createElement("span");
    detail.textContent = value;
    text.append(heading, detail);
    const edit = document.createElement("button");
    edit.type = "button";
    edit.dataset.editStep = String(step);
    edit.textContent = "수정";
    edit.setAttribute("aria-label", `${label} 수정`);
    row.append(text, edit);
    return row;
  }));
};

const render = ({ focusStep = false } = {}) => {
  syncMoveDateBounds();
  syncDistinctAddressValidity();
  steps.forEach((step, index) => { step.hidden = index !== current; });
  progress.textContent = `${current + 1}/5 · ${progressMessages[current]}`;
  form.querySelectorAll(".estimate-stepper li").forEach((item, index) => {
    item.classList.toggle("is-active", index === current);
    item.classList.toggle("is-done", index < current);
    if (index === current) item.setAttribute("aria-current", "step");
    else item.removeAttribute("aria-current");
    const editable = current < 4 && index < current;
    item.tabIndex = editable ? 0 : -1;
    if (editable) item.setAttribute("role", "button");
    else item.removeAttribute("role");
  });
  const backBtn = form.querySelector('[data-action="back"]');
  const nextBtn = form.querySelector('[data-action="next"]');
  const resetBtn = form.querySelector('[data-action="reset"]');
  const draftBtn = form.querySelector('[data-action="save-draft"]');

  if (backBtn) backBtn.hidden = current === 0 || current === 4;
  if (nextBtn) nextBtn.hidden = current === 4;
  if (resetBtn) resetBtn.hidden = false;
  if (draftBtn) draftBtn.hidden = current === 4;
  if (nextBtn) nextBtn.textContent = current === 3 ? (reviewing ? "견적 요청하기" : "입력 내용 확인") : "다음";
  syncPhotoMode();
  document.querySelector(".estimate-review").hidden = !reviewing;
  contactPrompt.textContent = reviewing
    ? "입력 내용을 확인하고 견적 요청을 접수해주세요."
    : "견적금액 안내를 위해 이름과 연락처를 남겨주세요.";

  error.textContent = "";
  summaryFallback.hidden = true;
  if (current !== 3) invalidateEstimateState();
  if (current === 4) hideEstimateException();
  syncDateFlexibility();
  syncChoiceButtons();
  clearFieldErrors();
  if (current === 3) renderReview();

  if (current === 4) {
    const receiptNumEl = form.querySelector("#receipt-number");
    if (receiptNumEl && currentReceiptNumber) {
      receiptNumEl.textContent = currentReceiptNumber;
    }
    const summaryList = form.querySelector("#summary-list");
    if (summaryList) {
      const originText = [form.elements.origin.value, form.elements.originDetail.value].filter(Boolean).join(" ") || "미입력";
      const destText = [form.elements.destination.value, form.elements.destinationDetail.value].filter(Boolean).join(" ") || "미입력";
      const dateText = dateUnknown.checked ? "미정" : (formatDateWithDay(dateInput.value) || "미입력");
      const addRow = (label, value, valueClass) => {
        const li = document.createElement("li");
        const strong = document.createElement("strong");
        strong.textContent = label;
        const span = document.createElement("span");
        if (valueClass) span.className = valueClass;
        span.textContent = value;
        li.append(strong, span);
        summaryList.append(li);
      };
      summaryList.replaceChildren();
      addRow("접수 번호", currentReceiptNumber || "접수 완료", "receipt-tag");
      addRow("이사 유형", form.elements.moveType.value || "미입력");
      addRow("짐 규모", form.elements.moveSize.value || "미입력");
      addRow("출발지", originText);
      addRow("도착지", destText);
      addRow("이사 예정일", dateText);
    }
    const nextStepsList = form.querySelector("#next-steps");
    if (nextStepsList) {
      const stepItems = Array.isArray(lastEstimate?.nextSteps) ? lastEstimate.nextSteps : [];
      nextStepsList.replaceChildren(...stepItems.map((text) => {
        const li = document.createElement("li");
        li.textContent = String(text);
        return li;
      }));
      nextStepsList.hidden = !stepItems.length;
    }
    conditionSummary.value = buildConditionSummary();
    setStatus("견적 요청이 접수되었습니다. 담당자가 확인 후 연락처로 견적금액을 안내해드립니다.", "success");
  } else {
    setStatus("");
  }
  if (focusStep) {
    queueMicrotask(() => {
      const target = [...steps[current].querySelectorAll("button, input, select")]
        .find((field) => !field.disabled && field.tabIndex >= 0 && !field.closest(".choice-source") && field.getClientRects().length);
      target?.focus({ preventScroll: true });
      scrollLatestPrompt();
    });
  }
};

const problemsForStep = (step, { commit = false } = {}) => {
  const problems = [];
  const fail = (field, message, focusEl) => problems.push({ field, message, focusEl: focusEl || field });
  if (step === 0) {
    if (!form.elements.moveType.value) fail(form.elements.moveType, "이사 유형을 선택해주세요.", typeChoices?.querySelector("button"));
    if (!form.elements.moveSize.value) fail(form.elements.moveSize, "짐 규모를 선택해주세요.", sizeFollow?.querySelector("button"));
  } else if (step === 1) {
    if (!form.elements.origin.value.trim()) fail(form.elements.origin, "출발지 주소를 검색해 선택해주세요.");
    if (!form.elements.destination.value.trim()) fail(form.elements.destination, "도착지 주소를 검색해 선택해주세요.");
    else if (!syncDistinctAddressValidity()) fail(form.elements.destination, SAME_ADDRESS_MESSAGE);
  } else if (step === 2) {
    const dateOk = commit
      ? commitDateDisplay() && dateInput.value && dateInput.checkValidity()
      : dateInput.value && dateInput.checkValidity();
    if (!dateUnknown.checked && !dateOk) fail(dateInput, validationMessageFor(dateDisplay), dateDisplay);
  } else if (step === 3) {
    if (photoMode === "yes" && !photos.length) {
      fail(null, "사진을 올리거나 '사진 없이 진행할게요'를 선택해주세요.", photoUploadBlock);
    }
    [form.elements.name, form.elements.phone, form.elements.consent].forEach((field) => {
      if (field && !field.checkValidity()) fail(field, fieldErrorMessages[field.name] || "필수 항목을 확인해주세요.");
    });
    if (pendingPhotos()) fail(null, "사진 업로드가 끝날 때까지 잠시 기다려주세요.", photoList);
    if (failedPhotos()) fail(null, "업로드에 실패한 사진이 있습니다. 재시도하거나 삭제해주세요.", photoList);
  }
  const firstInvalidField = fieldsForStep(step).find(isFieldInvalid);
  if (!problems.length && firstInvalidField) fail(firstInvalidField, validationMessageFor(firstInvalidField));
  return problems;
};

const validateCurrentStep = () => problemsForStep(current, { commit: true });

const firstInvalidStepBefore = (step) => {
  for (let index = 0; index < step; index += 1) {
    const problems = problemsForStep(index);
    if (problems.length) return { step: index, problems };
  }
  return null;
};

const blockedByEarlierStep = () => {
  const blocking = firstInvalidStepBefore(current);
  if (!blocking) return false;
  current = blocking.step;
  reviewing = false;
  render();
  reportStepProblems(blocking.problems);
  return true;
};

const reportStepProblems = (problems) => {
  if (current === 3) syncContactStage({ revealAll: true });
  if (current === 1 && problems.some(({ field }) => field?.name === "origin" || field?.name === "destination")) {
    showEstimateException("missing-address");
  }
  problems.forEach(({ field, message }) => {
    if (field) setFieldError(field, message);
  });
  error.textContent = problems.length === 1
    ? problems[0].message
    : problems.map((p) => p.message).join(" ");
  setStatus("입력하지 않은 항목이 있습니다. 표시된 항목을 확인해주세요.", "error");
  problems[0]?.focusEl?.focus?.({ preventScroll: true });
  problems[0]?.focusEl?.scrollIntoView?.({ block: "nearest", behavior: "instant" });
};

const selectedAddress = (data) => {
  if (data.userSelectedType === "R" && data.roadAddress) return data.roadAddress;
  return data.jibunAddress || data.address;
};

let savedScrollY = 0;

const lockScroll = () => {
  if (scrollLockCount === 0) {
    savedScrollY = window.scrollY;
    document.documentElement.classList.add("modal-open");
    document.body.classList.add("modal-open");
    document.documentElement.style.overflow = "hidden";
    document.body.style.overflow = "hidden";
  }
  scrollLockCount += 1;
};

const unlockScroll = () => {
  scrollLockCount = Math.max(0, scrollLockCount - 1);
  if (scrollLockCount > 0) return;
  document.documentElement.classList.remove("modal-open");
  document.body.classList.remove("modal-open");
  document.documentElement.style.overflow = "";
  document.body.style.overflow = "";
  if (typeof savedScrollY === "number") {
    window.scrollTo({ top: savedScrollY, behavior: "instant" });
  }
};

const syncEstimateHash = (open) => {
  const nextHash = open ? "#estimate-flow" : "";
  const currentHash = location.hash === "#estimate-flow" ? "#estimate-flow" : "";
  if (currentHash === nextHash) return;
  const url = `${location.pathname}${location.search}${nextHash}`;
  history.replaceState(null, "", url);
};

const isTextInputField = (el) => el?.matches?.(
  'input:not([type="checkbox"]):not([type="radio"]):not([type="file"]):not([type="date"]):not([readonly]), select, textarea',
);

const revealActiveField = () => {
  const field = document.activeElement;
  if (estimateDialog?.open && estimateDialog.contains(field) && isTextInputField(field)) {
    field.scrollIntoView({ block: "center", behavior: "instant" });
  }
};

let baselineViewportHeight = 0;
const syncEstimateViewport = () => {
  const viewport = window.visualViewport;
  if (!estimateDialog || !viewport || window.innerWidth > 700 || viewport.scale !== 1) return;
  estimateDialog.style.setProperty("--estimate-viewport-height", `${viewport.height}px`);
  estimateDialog.style.setProperty("--estimate-viewport-top", `${viewport.offsetTop}px`);
  baselineViewportHeight = Math.max(baselineViewportHeight, viewport.height);
  const keyboardOpen = viewport.height < baselineViewportHeight - 150;
  estimateDialog.classList.toggle("is-keyboard-open", keyboardOpen);
  if (keyboardOpen) revealActiveField();
};
window.visualViewport?.addEventListener("resize", syncEstimateViewport);
window.visualViewport?.addEventListener("scroll", syncEstimateViewport);
window.addEventListener("resize", syncEstimateViewport);

const openEstimate = (opener) => {
  if (!estimateDialog) return;
  estimateOpener = opener instanceof HTMLElement ? opener : document.activeElement;
  if (!estimateDialog.open) {
    estimateDialog.showModal();
    lockScroll();
  }
  syncEstimateHash(true);
  syncEstimateViewport();
  scrollLatestPrompt();
};

const closeEstimate = () => {
  if (!estimateDialog?.open) return;
  estimateDialog.close();
};

const loadPostcode = () => {
  if (window.kakao?.Postcode) return Promise.resolve();
  if (postcodeScriptPromise) return postcodeScriptPromise;

  postcodeScriptPromise = new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = POSTCODE_SCRIPT_URL;
    script.async = true;
    script.onload = () => {
      if (window.kakao?.Postcode) resolve();
      else reject(new Error("postcode_unavailable"));
    };
    script.onerror = () => reject(new Error("postcode_load_failed"));
    document.head.append(script);
  }).catch((err) => {
    postcodeScriptPromise = null;
    throw err;
  });

  return postcodeScriptPromise;
};

const openPostcode = async (targetName) => {
  const target = form.elements[targetName];
  try {
    await loadPostcode();
  } catch {
    target.readOnly = false;
    target.placeholder = "시·군·구와 도로명 또는 지번 주소";
    target.focus();
    setStatus("주소 검색을 불러오지 못했습니다. 주소를 직접 입력하거나 주소 검색을 다시 눌러주세요.", "error");
    return;
  }

  postcodeContainer.replaceChildren();
  lockScroll();
  postcodeDialog.showModal();
  new window.kakao.Postcode({
    oncomplete(data) {
      const completedTarget = targetName;
      target.value = selectedAddress(data);
      target.dispatchEvent(new Event("input", { bubbles: true }));
      clearFieldError(target);
      postcodeDialog.close();
      queueMicrotask(() => {
        const detailInput = form.elements[`${completedTarget}Detail`];
        if (detailInput) {
          detailInput.focus({ preventScroll: true });
          detailInput.scrollIntoView({ block: "nearest", behavior: "instant" });
        }
      }, 0);
      if (!syncDistinctAddressValidity()) {
        setFieldError(form.elements[completedTarget], SAME_ADDRESS_MESSAGE);
        setStatus(SAME_ADDRESS_MESSAGE, "error");
      } else setStatus("주소를 선택했습니다. 필요한 상세주소를 이어서 입력해주세요.", "success");
    },
    onresize(size) {
      if (window.innerWidth > 700) {
        postcodeContainer.style.height = `${Math.min(size.height, 620)}px`;
      }
    },
    width: "100%",
    height: "100%",
  }).embed(postcodeContainer);
};

[form.elements.origin, form.elements.destination].forEach((input) => {
  input?.addEventListener("click", () => openPostcode(input.name));
});

form.addEventListener("focusin", (event) => {
  if (!estimateDialog?.open || !isTextInputField(event.target)) return;
  const field = event.target;
  window.setTimeout(() => {
    if (document.activeElement === field) revealActiveField();
  }, 350);
});
form.addEventListener("keydown", (event) => {
  if ((event.key === "Enter" || event.key === " ") && event.target.matches('.estimate-stepper [role="button"]')) {
    event.preventDefault();
    event.target.click();
  }
});
form.addEventListener("input", (event) => {
  if (event.target === dateDisplay) {
    saveDraft();
    return;
  }
  clearFieldError(event.target);
  if (event.target.name === "origin" || event.target.name === "destination") syncDistinctAddressValidity();
  updateDateDisplay();
  saveDraft();
  syncContactStage();
});
form.addEventListener("change", (event) => {
  if (event.target.name === "dateUnknown") syncDateFlexibility();
  updateDateDisplay();
  clearFieldError(event.target);
  saveDraft();
});
form.addEventListener("click", async (event) => {
  if (event.target === noteSkip) {
    noteSkipped = true;
    syncContactStage();
    form.elements.name?.focus({ preventScroll: true });
    return;
  }
  const edit = event.target.closest("[data-edit-step]");
  if (edit && !transitionLocked && current < 4) {
    reviewing = false;
    current = Number(edit.dataset.editStep);
    render({ focusStep: true });
    return;
  }
  if (event.target.closest("[data-action='close-estimate']")) {
    closeEstimate();
    return;
  }

  const stepItem = event.target.closest(".estimate-stepper [data-step-index]");
  if (stepItem) {
    const index = Number(stepItem.dataset.stepIndex);
    if (!transitionLocked && current < 4 && Number.isInteger(index) && index < current) {
      reviewing = false;
      current = index;
      render({ focusStep: true });
      setStatus("이전 단계의 입력 내용을 수정할 수 있습니다.");
    }
    return;
  }

  const choiceButton = event.target.closest("[data-choice]");
  if (choiceButton && form.contains(choiceButton)) {
    if (transitionLocked) return;
    const nextMove = applyChoice(choiceButton);
    if (nextMove === "advance") {
      if (blockedByEarlierStep()) return;
      const problems = validateCurrentStep();
      if (problems.length) {
        reportStepProblems(problems);
        return;
      }
      advanceStep();
    }
    return;
  }

  const photoButton = event.target.closest("[data-photo-add],[data-photo-remove],[data-photo-retry],[data-photo-preview]");
  if (photoButton && form.contains(photoButton)) {
    if (photoButton.dataset.photoAdd !== undefined) {
      photoInput?.click();
    } else if (photoButton.dataset.photoRemove) {
      removePhoto(photoButton.dataset.photoRemove);
    } else if (photoButton.dataset.photoRetry) {
      const photo = photos.find((p) => p.key === photoButton.dataset.photoRetry);
      if (photo) uploadPhoto(photo);
    } else if (photoButton.dataset.photoPreview) {
      const photo = photos.find((p) => p.key === photoButton.dataset.photoPreview);
      if (photo) openPhotoPreview(photo);
    }
    return;
  }

  const addressTarget = event.target.dataset.addressTarget;
  if (addressTarget) {
    openPostcode(addressTarget);
    return;
  }

  const action = event.target.dataset.action;
  if (!action || transitionLocked) return;
  const toolsMenu = form.querySelector(".estimate-tools");
  if (toolsMenu) toolsMenu.open = false;

  if (action === "copy-summary") {
    copyConditionSummary();
    return;
  }

  if (action === "share-summary") {
    shareConditionSummary();
    return;
  }

  if (action === "edit-exception") {
    const targetStep = ESTIMATE_EXCEPTION_STATES[estimateExceptionKind]?.targetStep;
    if (Number.isInteger(targetStep)) {
      current = targetStep;
      reviewing = false;
      render({ focusStep: true });
    }
    return;
  }

  if (action === "retry-check") {
    if (estimateRetryMode === "submit") await submitEstimate();
    else await checkEstimateAvailability();
    return;
  }

  if (action === "save-draft") {
    saveDraft(true);
    return;
  }

  if (action === "reset") {
    transitionLocked = true;
    const confirmed = await openAlertDialog({
      title: "처음부터 다시 확인할까요?",
      description: "입력한 이사 조건을 지우고 첫 단계로 돌아갑니다.",
      confirmLabel: "처음부터 다시",
      cancelLabel: "취소",
    });
    transitionLocked = false;
    if (!confirmed) return;
    form.reset();
    clearDraft();
    clearPhotos();
    currentReceiptNumber = "";
    lastEstimate = null;
    datePromptAnswered = false;
    photoMode = "";
    noteSkipped = false;
    if (fieldName) fieldName.hidden = true;
    if (fieldPhone) fieldPhone.hidden = true;
    if (consentRow) consentRow.hidden = true;
    current = 0;
    reviewing = false;
    render({ focusStep: true });
    setStatus("입력 내용을 지우고 첫 단계로 돌아왔습니다.", "success");
    return;
  }

  if (action === "back") {
    if (current === 3 && reviewing) reviewing = false;
    else current -= 1;
    saveDraft();
    render({ focusStep: true });
    setStatus("이전 단계의 입력 내용을 수정할 수 있습니다.");
    return;
  }

  if (blockedByEarlierStep()) return;
  const problems = validateCurrentStep();
  if (problems.length) {
    reportStepProblems(problems);
    return;
  }

  if (current === 3) {
    if (!reviewing) {
      reviewing = true;
      render();
      document.querySelector(".estimate-review").focus({ preventScroll: true });
      scrollLatestPrompt();
      return;
    }
    await submitEstimate();
    return;
  }

  advanceStep();
});

postcodeDialog.addEventListener("click", (event) => {
  if (event.target.dataset.action === "close-postcode" || event.target === postcodeDialog) {
    postcodeDialog.close();
  }
});

photoPreview?.addEventListener("click", (event) => {
  if (event.target.dataset.action === "close-photo-preview" || event.target === photoPreview) closePhotoPreview();
});

photoPreview?.addEventListener("keydown", (event) => {
  if (event.key === "Escape") {
    event.preventDefault();
    event.stopPropagation();
    closePhotoPreview();
    return;
  }
  if (event.key === "Tab") {
    const focusable = [...photoPreview.querySelectorAll("button:not([disabled]), [href], input:not([disabled]), [tabindex]:not([tabindex='-1'])")]
      .filter((element) => !element.hidden);
    if (!focusable.length) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }
});

estimateDialog?.addEventListener("cancel", (event) => {
  if (!photoPreview?.hidden) {
    event.preventDefault();
    closePhotoPreview();
  }
});

postcodeDialog.addEventListener("close", () => {
  unlockScroll();
});

postcodeDialog.addEventListener("wheel", (event) => {
  if (event.target === postcodeDialog) event.preventDefault();
}, { passive: false });

postcodeDialog.addEventListener("touchmove", (event) => {
  if (event.target === postcodeDialog) event.preventDefault();
}, { passive: false });

estimateDialog?.addEventListener("close", () => {
  clearPhotos();
  unlockScroll();
  syncEstimateHash(false);
  if (estimateOpener?.focus) estimateOpener.focus();
});

estimateDialog?.addEventListener("click", (event) => {
  if (event.target === estimateDialog) closeEstimate();
});

document.addEventListener("click", (event) => {
  const link = event.target.closest('a[href="#estimate-flow"]');
  if (!link) return;
  event.preventDefault();
  openEstimate(link);
});

window.addEventListener("hashchange", () => {
  if (location.hash === "#estimate-flow") openEstimate();
  else if (estimateDialog?.open) closeEstimate();
});

render();
promptToRestoreDraft().then((draftRestored) => {
  if (!draftRestored && location.hash === "#estimate-flow") openEstimate();
});

const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const header = document.querySelector(".site-header");
const progressBar = document.querySelector(".scroll-progress");
const revealNodes = document.querySelectorAll(".reveal, .reveal-left, .reveal-scale");

const syncScrollChrome = () => {
  const max = document.documentElement.scrollHeight - window.innerHeight;
  const ratio = max > 0 ? window.scrollY / max : 0;
  if (progressBar) progressBar.style.transform = `scaleX(${Math.min(1, Math.max(0, ratio))})`;
  header?.classList.toggle("is-scrolled", window.scrollY > 8);
};

let observer = null;
if (!reduceMotion && "IntersectionObserver" in window) {
  observer = new IntersectionObserver((entries) => {
    entries.forEach((entry) => {
      if (!entry.isIntersecting) return;
      entry.target.classList.add("is-visible");
      observer.unobserve(entry.target);
    });
  }, { threshold: 0.16, rootMargin: "0px 0px -8% 0px" });
  revealNodes.forEach((node) => observer.observe(node));
} else {
  revealNodes.forEach((node) => node.classList.add("is-visible"));
}

syncScrollChrome();
window.addEventListener("scroll", syncScrollChrome, { passive: true });

window.MovingEstimate = {
  getState: () => Object.fromEntries(new FormData(form)),
  goToStep: (step) => {
    const target = Math.max(0, Math.min(4, step - 1));
    const blocking = firstInvalidStepBefore(target);
    current = blocking ? blocking.step : target;
    reviewing = false;
    render();
  },
  reset: () => { form.reset(); clearPhotos(); datePromptAnswered = false; photoMode = ""; noteSkipped = false; if (fieldName) fieldName.hidden = true; if (fieldPhone) fieldPhone.hidden = true; if (consentRow) consentRow.hidden = true; current = 0; render(); },
};

import("./work-cases.mjs").then(({ recentWorkCases }) => {
  const container = document.querySelector("#recent-work-cases");
  if (!container) return;
  const cards = recentWorkCases.map((item) => {
    const card = document.createElement("article");
    card.className = "case-card reveal";
    if (item.image) {
      const media = document.createElement("div");
      media.className = "case-media";
      const img = document.createElement("img");
      img.src = item.image;
      img.alt = item.imageAlt || item.title;
      img.width = 800;
      img.height = 500;
      img.loading = "lazy";
      img.decoding = "async";
      media.append(img);
      card.append(media);
    }
    const body = document.createElement("div");
    body.className = "case-body";
    const meta = document.createElement("p"); meta.className = "case-meta";
    meta.textContent = `${item.date} · ${item.area} · ${item.service}`;
    const verification = document.createElement("span");
    verification.className = "case-verification";
    verification.textContent = item.verification || "데모 콘텐츠";
    const title = document.createElement("h3");
    if (item.id) {
      const link = document.createElement("a");
      link.href = `/reviews/${item.id}`;
      link.textContent = item.title;
      title.append(link);
    } else {
      title.textContent = item.title;
    }
    const detail = document.createElement("p"); detail.className = "case-detail"; detail.textContent = item.detail;
    const footer = document.createElement("div"); footer.className = "case-footer";
    const tag = document.createElement("span"); tag.className = "case-tag"; tag.textContent = item.tag;
    const demo = document.createElement("span"); demo.className = "case-demo"; demo.textContent = "데모 사례";
    footer.append(tag, demo);
    body.append(meta, verification, title, detail, footer);
    card.append(body);
    return card;
  });
  container.replaceChildren(...cards);
  cards.forEach((card) => {
    if (observer) observer.observe(card);
    else card.classList.add("is-visible");
  });
});
