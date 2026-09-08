document.documentElement.classList.add("js-ready");

const form = document.querySelector("#estimate-form");
const steps = [...form.querySelectorAll("fieldset")];
const progress = document.querySelector("#estimate-progress");
const error = document.querySelector("#form-error");
const status = document.querySelector("#form-status");
const progressMessages = ["이사 조건을 알려주세요.", "출발과 도착 지역을 알려주세요.", "희망 일정을 알려주세요.", "상담 연락처를 알려주세요.", "입력 조건을 확인했어요."];
const dateInput = form.elements.moveDate;
const dateUnknown = form.elements.dateUnknown;
const draftKey = "ongim-estimate-conditions";
const draftFields = ["moveType", "moveSize", "origin", "destination", "moveDate", "dateUnknown"];
let current = 0;
let transitionLocked = false;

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

const render = () => {
  steps.forEach((step, index) => { step.hidden = index !== current; });
  progress.textContent = `${current + 1}/5 · ${progressMessages[current]}`;
  form.querySelector('[data-action="back"]').hidden = current === 0 || current === 4;
  form.querySelector('[data-action="next"]').hidden = current === 4;
  form.querySelector('[data-action="reset"]').hidden = current !== 4;
  form.querySelector('[data-action="next"]').textContent = current === 3 ? "접수 내용 확인" : "다음";
  error.textContent = "";
  syncDateFlexibility();
  clearFieldErrors();
  setStatus(current === 4 ? "현재 입력 조건을 확인했습니다. 실제 접수는 전송되지 않았습니다." : "");
};

const findInvalidField = () => fieldsForCurrentStep().find((field) => !field.checkValidity());

form.addEventListener("input", () => { clearFieldErrors(); saveDraft(); });
form.addEventListener("change", (event) => {
  if (event.target.name === "dateUnknown") syncDateFlexibility();
  clearFieldErrors();
  saveDraft();
});
form.addEventListener("click", (event) => {
  const action = event.target.dataset.action;
  if (!action || transitionLocked) return;

  if (action === "reset") {
    form.reset();
    sessionStorage.removeItem(draftKey);
    current = 0;
    render();
    setStatus("입력 내용을 지우고 첫 단계로 돌아왔습니다.");
    return;
  }

  if (action === "back") {
    current -= 1;
    render();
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
  render();
  queueMicrotask(() => { transitionLocked = false; });
});

restoreDraft();
render();

window.MovingEstimate = {
  getState: () => Object.fromEntries(new FormData(form)),
  goToStep: (step) => { current = Math.max(0, Math.min(4, step - 1)); render(); },
  reset: () => { form.reset(); current = 0; render(); },
};
