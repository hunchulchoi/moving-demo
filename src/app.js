document.documentElement.classList.add("js-ready");

const form = document.querySelector("#estimate-form");
const steps = [...form.querySelectorAll("fieldset")];
const progress = document.querySelector("#estimate-progress");
const error = document.querySelector("#form-error");
const status = document.querySelector("#form-status");
const progressMessages = ["이사 조건을 알려주세요.", "출발과 도착 지역을 알려주세요.", "희망 일정을 알려주세요.", "상담 연락처를 알려주세요.", "입력 조건을 확인했어요."];
const dateInput = form.elements.moveDate;
const dateUnknown = form.elements.dateUnknown;
const conditionSummary = document.querySelector("#condition-summary");
const summaryFallback = document.querySelector(".summary-fallback");
const postcodeDialog = document.querySelector("#postcode-dialog");
const postcodeContainer = document.querySelector("#postcode-container");
const draftKey = "ongim-estimate-conditions";
const draftFields = ["moveType", "moveSize", "origin", "originDetail", "destination", "destinationDetail", "moveDate", "dateUnknown"];
let current = 0;
let transitionLocked = false;
let activeAddressTarget = null;

const fieldsForCurrentStep = () => [...steps[current].querySelectorAll("[required]")];
const setStatus = (message) => { status.textContent = message; };
const clearFieldErrors = () => fieldsForCurrentStep().forEach((field) => field.removeAttribute("aria-invalid"));
const syncDateFlexibility = () => {
  dateInput.disabled = dateUnknown.checked;
  dateInput.required = !dateUnknown.checked;
  if (dateUnknown.checked) dateInput.value = "";
};
const saveDraft = () => {
  const draft = Object.fromEntries(draftFields.map((name) => {
    const field = form.elements[name];
    return [name, field.type === "checkbox" ? field.checked : field.value];
  }));
  sessionStorage.setItem(draftKey, JSON.stringify(draft));
};
const restoreDraft = () => {
  try {
    const draft = JSON.parse(sessionStorage.getItem(draftKey) || "{}");
    draftFields.forEach((name) => {
      if (draft[name] === undefined) return;
      const field = form.elements[name];
      if (field.type === "checkbox") field.checked = Boolean(draft[name]);
      else field.value = draft[name];
    });
  } catch { sessionStorage.removeItem(draftKey); }
  syncDateFlexibility();
};
const buildConditionSummary = () => [
  "[옮김 이사 조건 요약]",
  `- 이사 유형: ${form.elements.moveType.value || "미입력"}`,
  `- 짐 규모: ${form.elements.moveSize.value || "미입력"}`,
  `- 출발지: ${[form.elements.origin.value, form.elements.originDetail.value].filter(Boolean).join(" ") || "미입력"}`,
  `- 도착지: ${[form.elements.destination.value, form.elements.destinationDetail.value].filter(Boolean).join(" ") || "미입력"}`,
  `- 이사 예정일: ${dateUnknown.checked ? "미정" : (dateInput.value || "미입력")}`,
].join("\n");
const showSummaryFallback = (summary) => {
  conditionSummary.value = summary;
  summaryFallback.hidden = false;
  conditionSummary.focus();
  conditionSummary.select();
  setStatus("자동 복사가 어려워 조건 요약을 선택했습니다. 복사해 상담 채널에 붙여넣어 주세요.");
};
const copyConditionSummary = async () => {
  const summary = buildConditionSummary();
  try {
    await navigator.clipboard.writeText(summary);
    setStatus("이름·전화번호 없이 이사 조건만 복사했습니다.");
  } catch {
    showSummaryFallback(summary);
  }
};
const shareConditionSummary = async () => {
  const summary = buildConditionSummary();
  if (typeof navigator.share !== "function") return copyConditionSummary();
  try {
    await navigator.share({ title: "옮김 이사 조건 요약", text: summary });
    setStatus("이사 조건을 공유했습니다.");
  } catch (shareError) {
    if (shareError.name === "AbortError") setStatus("공유를 취소했습니다.");
    else showSummaryFallback(summary);
  }
};

const render = ({ focusStep = false } = {}) => {
  steps.forEach((step, index) => { step.hidden = index !== current; });
  progress.textContent = `${current + 1}/5 · ${progressMessages[current]}`;
  form.querySelector('[data-action="back"]').hidden = current === 0 || current === 4;
  form.querySelector('[data-action="next"]').hidden = current === 4;
  form.querySelector('[data-action="reset"]').hidden = current !== 4;
  form.querySelector('[data-action="next"]').textContent = current === 3 ? "접수 내용 확인" : "다음";
  error.textContent = "";
  summaryFallback.hidden = true;
  syncDateFlexibility();
  clearFieldErrors();
  setStatus(current === 4 ? "현재 입력 조건을 확인했습니다. 실제 접수는 전송되지 않았습니다." : "");
  if (focusStep) queueMicrotask(() => steps[current].querySelector("select, input, button")?.focus());
};

const findInvalidField = () => fieldsForCurrentStep().find((field) => !field.checkValidity());

const selectedAddress = (data) => {
  if (data.userSelectedType === "R" && data.roadAddress) return data.roadAddress;
  return data.jibunAddress || data.address;
};

const openPostcode = (targetName) => {
  const target = form.elements[targetName];
  if (!window.kakao?.Postcode) {
    target.focus();
    setStatus("주소 검색을 불러오지 못했습니다. 주소를 직접 입력해주세요.");
    return;
  }

  activeAddressTarget = targetName;
  postcodeContainer.replaceChildren();
  postcodeDialog.showModal();
  new window.kakao.Postcode({
    oncomplete(data) {
      target.value = selectedAddress(data);
      target.dispatchEvent(new Event("input", { bubbles: true }));
      postcodeDialog.close();
      form.elements[`${activeAddressTarget}Detail`].focus();
      setStatus("주소를 선택했습니다. 필요한 상세주소를 이어서 입력해주세요.");
    },
    onresize(size) { postcodeContainer.style.height = `${size.height}px`; },
    width: "100%",
    height: "100%",
  }).embed(postcodeContainer);
};

form.addEventListener("input", () => { clearFieldErrors(); saveDraft(); });
form.addEventListener("change", (event) => {
  if (event.target.name === "dateUnknown") syncDateFlexibility();
  clearFieldErrors();
  saveDraft();
});
form.addEventListener("click", (event) => {
  const addressTarget = event.target.dataset.addressTarget;
  if (addressTarget) {
    openPostcode(addressTarget);
    return;
  }

  const action = event.target.dataset.action;
  if (!action || transitionLocked) return;

  if (action === "copy-summary") {
    copyConditionSummary();
    return;
  }

  if (action === "share-summary") {
    shareConditionSummary();
    return;
  }

  if (action === "reset") {
    form.reset();
    sessionStorage.removeItem(draftKey);
    current = 0;
    render({ focusStep: true });
    setStatus("입력 내용을 지우고 첫 단계로 돌아왔습니다.");
    return;
  }

  if (action === "back") {
    current -= 1;
    render({ focusStep: true });
    setStatus("이전 단계의 입력 내용을 수정할 수 있습니다.");
    return;
  }

  const invalidField = findInvalidField();
  if (invalidField) {
    invalidField.setAttribute("aria-invalid", "true");
    error.textContent = "필수 항목을 확인한 뒤 다시 시도해주세요.";
    setStatus("입력하지 않은 항목이 있습니다. 표시된 항목을 확인해주세요.");
    invalidField.focus();
    return;
  }

  transitionLocked = true;
  current += 1;
  render({ focusStep: true });
  queueMicrotask(() => { transitionLocked = false; });
});

postcodeDialog.addEventListener("click", (event) => {
  if (event.target.dataset.action === "close-postcode") postcodeDialog.close();
});

restoreDraft();
render();

window.MovingEstimate = {
  getState: () => Object.fromEntries(new FormData(form)),
  goToStep: (step) => { current = Math.max(0, Math.min(4, step - 1)); render(); },
  reset: () => { form.reset(); current = 0; render(); },
};
