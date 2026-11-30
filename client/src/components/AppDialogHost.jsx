import { useEffect, useId, useRef, useState } from "react";
import { finishActiveDialog, subscribeDialogs } from "../dialogStore";
import {
  buttonDangerStyle,
  buttonPrimaryStyle,
  buttonSecondaryStyle,
  colors,
  inputStyle,
  mutedTextStyle,
} from "../sharedStyles";

const TONE_META = {
  danger: {
    pillBg: "rgba(220, 38, 38, 0.14)",
    pillBorder: "rgba(220, 38, 38, 0.3)",
    pillInk: "var(--sh-danger)",
    noteBg: "rgba(220, 38, 38, 0.08)",
    noteBorder: "rgba(220, 38, 38, 0.24)",
    glyph: "!",
  },
  warning: {
    pillBg: "rgba(245, 158, 11, 0.16)",
    pillBorder: "rgba(245, 158, 11, 0.34)",
    pillInk: "#b45309",
    noteBg: "rgba(245, 158, 11, 0.1)",
    noteBorder: "rgba(245, 158, 11, 0.28)",
    glyph: "!",
  },
  success: {
    pillBg: "rgba(22, 163, 74, 0.14)",
    pillBorder: "rgba(22, 163, 74, 0.3)",
    pillInk: "var(--sh-success)",
    noteBg: "rgba(22, 163, 74, 0.08)",
    noteBorder: "rgba(22, 163, 74, 0.24)",
    glyph: "✓",
  },
  primary: {
    pillBg: colors.primarySoft,
    pillBorder: "rgba(var(--sh-primary-rgb), 0.3)",
    pillInk: colors.primaryDark,
    noteBg: "rgba(var(--sh-primary-rgb), 0.08)",
    noteBorder: "rgba(var(--sh-primary-rgb), 0.24)",
    glyph: "i",
  },
};

const warningButtonStyle = {
  ...buttonPrimaryStyle,
  background:
    "linear-gradient(180deg, rgba(255, 255, 255, 0.22), rgba(255, 255, 255, 0) 55%), linear-gradient(135deg, #f59e0b, #d97706)",
  boxShadow: "0 8px 20px rgba(217, 119, 6, 0.26)",
};

const AppDialogHost = () => {
  const [request, setRequest] = useState(null);
  const dialogRef = useRef(null);
  const inputRef = useRef(null);
  const titleId = useId();
  const promptInputId = useId();

  useEffect(() => subscribeDialogs(setRequest), []);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog || !request) return undefined;

    dialog.returnValue = "";
    if (!dialog.open) {
      dialog.showModal();
    }

    const handleClose = () => {
      const confirmed = dialog.returnValue === "confirm";
      const typedValue = inputRef.current ? inputRef.current.value.trim() : "";
      dialog.returnValue = "";

      if (request.kind === "prompt") {
        finishActiveDialog(confirmed ? { confirmed: true, value: typedValue } : null);
      } else if (request.kind === "alert") {
        finishActiveDialog(true);
      } else {
        finishActiveDialog(confirmed);
      }
    };

    dialog.addEventListener("close", handleClose);

    // Fallback for browsers that do not implement declarative closedby="any" yet (e.g. Safari).
    let cleanupLightDismiss = null;
    if (!("closedBy" in HTMLDialogElement.prototype)) {
      const isOutside = (event) => {
        const rect = dialog.getBoundingClientRect();
        return (
          event.clientX < rect.left ||
          event.clientX > rect.right ||
          event.clientY < rect.top ||
          event.clientY > rect.bottom
        );
      };

      let pressedOutside = false;
      const onPointerDown = (event) => {
        pressedOutside = event.target === dialog && isOutside(event);
      };
      const onPointerUp = (event) => {
        if (pressedOutside && event.target === dialog && isOutside(event)) {
          dialog.close("cancel");
        }
        pressedOutside = false;
      };

      dialog.addEventListener("pointerdown", onPointerDown);
      dialog.addEventListener("pointerup", onPointerUp);
      cleanupLightDismiss = () => {
        dialog.removeEventListener("pointerdown", onPointerDown);
        dialog.removeEventListener("pointerup", onPointerUp);
      };
    }

    return () => {
      dialog.removeEventListener("close", handleClose);
      if (cleanupLightDismiss) cleanupLightDismiss();
    };
  }, [request]);

  if (!request) return null;

  const tone = TONE_META[request.tone] || TONE_META.primary;
  const isConfirmLike = request.kind === "confirm" || request.kind === "prompt";
  const confirmBtnStyle =
    request.tone === "danger"
      ? buttonDangerStyle
      : request.tone === "warning"
        ? warningButtonStyle
        : buttonPrimaryStyle;

  return (
    <dialog
      ref={dialogRef}
      className="sh-dialog"
      aria-labelledby={titleId}
      {...{ closedby: "any" }}
    >
      <form method="dialog" style={sheetBodyStyle}>
        <div style={headerRowStyle}>
          <div style={headerLeftStyle}>
            <span
              aria-hidden="true"
              style={{
                ...badgeIconStyle,
                background: tone.pillBg,
                border: `1px solid ${tone.pillBorder}`,
                color: tone.pillInk,
              }}
            >
              {tone.glyph}
            </span>

            <div style={{ minWidth: 0 }}>
              {request.eyebrow && (
                <span
                  style={{
                    ...eyebrowPillStyle,
                    background: tone.pillBg,
                    border: `1px solid ${tone.pillBorder}`,
                    color: tone.pillInk,
                  }}
                >
                  {request.eyebrow}
                </span>
              )}
              <h1 id={titleId} style={titleStyle}>
                {request.title}
              </h1>
            </div>
          </div>

          <button
            type="button"
            aria-label="Close dialog"
            style={closeButtonStyle}
            onClick={() => dialogRef.current?.close("cancel")}
          >
            ×
          </button>
        </div>

        {request.message && <p style={messageStyle}>{request.message}</p>}

        {request.detail && (
          <div
            style={{
              ...detailCalloutStyle,
              background: tone.noteBg,
              border: `1px solid ${tone.noteBorder}`,
            }}
          >
            {request.detail}
          </div>
        )}

        {request.kind === "prompt" && (
          <label htmlFor={promptInputId} style={promptLabelStyle}>
            {request.inputLabel && <span>{request.inputLabel}</span>}
            <input
              ref={inputRef}
              id={promptInputId}
              type="text"
              defaultValue={request.defaultValue || ""}
              placeholder={request.placeholder || ""}
              style={inputStyle}
              autoFocus
            />
          </label>
        )}

        <div style={actionsRowStyle}>
          {isConfirmLike && (
            <button
              type="button"
              style={buttonSecondaryStyle}
              autoFocus={request.kind === "confirm"}
              onClick={() => dialogRef.current?.close("cancel")}
            >
              {request.cancelLabel || "Cancel"}
            </button>
          )}

          <button
            type="submit"
            value="confirm"
            style={confirmBtnStyle}
            autoFocus={request.kind === "alert"}
          >
            {request.confirmLabel || "OK"}
          </button>
        </div>
      </form>
    </dialog>
  );
};

const sheetBodyStyle = {
  display: "grid",
  gap: "16px",
  padding: "clamp(20px, 4.5vw, 26px)",
};

const headerRowStyle = {
  display: "flex",
  alignItems: "flex-start",
  justifyContent: "space-between",
  gap: "14px",
};

const headerLeftStyle = {
  display: "flex",
  alignItems: "flex-start",
  gap: "13px",
  minWidth: 0,
};

const badgeIconStyle = {
  width: "38px",
  height: "38px",
  borderRadius: "13px",
  display: "grid",
  placeItems: "center",
  fontWeight: 800,
  fontSize: "17px",
  lineHeight: 1,
  flex: "0 0 auto",
  marginTop: "2px",
};

const eyebrowPillStyle = {
  display: "inline-block",
  padding: "4px 10px",
  borderRadius: "999px",
  fontSize: "11px",
  fontWeight: 800,
  letterSpacing: "0.06em",
  textTransform: "uppercase",
  marginBottom: "6px",
};

const titleStyle = {
  margin: 0,
  fontFamily: "var(--sh-font-display)",
  fontSize: "clamp(19px, 4vw, 22px)",
  lineHeight: 1.2,
  letterSpacing: "-0.02em",
  color: colors.text,
};

const closeButtonStyle = {
  width: "32px",
  height: "32px",
  flex: "0 0 auto",
  borderRadius: "50%",
  border: "none",
  background: "rgba(120, 120, 128, 0.16)",
  color: colors.muted,
  fontSize: "20px",
  lineHeight: 1,
  cursor: "pointer",
  display: "grid",
  placeItems: "center",
};

const messageStyle = {
  ...mutedTextStyle,
  fontSize: "14.5px",
  lineHeight: 1.58,
  color: colors.text,
  opacity: 0.9,
  margin: 0,
};

const detailCalloutStyle = {
  padding: "12px 14px",
  borderRadius: "var(--sh-radius-md)",
  color: colors.text,
  fontSize: "13.5px",
  lineHeight: 1.5,
  fontWeight: 500,
};

const promptLabelStyle = {
  display: "grid",
  gap: "7px",
  fontSize: "13px",
  fontWeight: 700,
  color: colors.primaryDark,
};

const actionsRowStyle = {
  display: "flex",
  justifyContent: "flex-end",
  alignItems: "center",
  gap: "10px",
  flexWrap: "wrap",
  paddingTop: "4px",
};

export default AppDialogHost;
