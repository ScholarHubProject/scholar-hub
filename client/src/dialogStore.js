let activeEntry = null;
const pendingQueue = [];
const listeners = new Set();

const notify = () => {
  for (const listener of listeners) {
    listener(activeEntry ? activeEntry.options : null);
  }
};

const enqueueDialog = (options) =>
  new Promise((resolve) => {
    const entry = { options, resolve };

    if (!activeEntry) {
      activeEntry = entry;
      notify();
    } else {
      pendingQueue.push(entry);
    }
  });

export const finishActiveDialog = (result) => {
  if (!activeEntry) return;

  const { resolve } = activeEntry;
  activeEntry = pendingQueue.shift() || null;
  notify();
  resolve(result);
};

export const subscribeDialogs = (listener) => {
  listeners.add(listener);
  listener(activeEntry ? activeEntry.options : null);
  return () => listeners.delete(listener);
};

export const showConfirm = (options) =>
  enqueueDialog({
    kind: "confirm",
    tone: "danger",
    confirmLabel: "Confirm",
    cancelLabel: "Cancel",
    ...(typeof options === "string" ? { title: "Confirm action", message: options } : options),
  });

export const showPrompt = (options) =>
  enqueueDialog({
    kind: "prompt",
    tone: "warning",
    confirmLabel: "Continue",
    cancelLabel: "Cancel",
    defaultValue: "",
    ...(typeof options === "string" ? { title: "Enter details", message: options } : options),
  });

export const showAlert = (options) =>
  enqueueDialog({
    kind: "alert",
    tone: "primary",
    confirmLabel: "OK",
    ...(typeof options === "string" ? { title: "ScholarHub Notice", message: options } : options),
  });
