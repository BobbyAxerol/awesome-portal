/**
 * ActionButton: a disabled action says why inline, linked by aria-describedby
 * — never only through `title` (VD-V50-X-2, 01_IA §19.4).
 */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { AbsentAction, ActionButton } from "../shell/ActionButton";
import { affordance } from "./fixtures";

afterEach(cleanup);

describe("ActionButton", () => {
  it("renders the server's reason inline and links it to the disabled button", () => {
    render(
      <ActionButton
        affordance={affordance({ action_id: "tasks.control", enabled: false, reason_code: "AI_NATIVE_REASON_TASK_NOT_RUNNING" })}
        label="Stop agent"
        reasonLabel="Stop agent"
        does="tasks.control STOP"
        onClick={() => undefined}
      />,
    );
    const button = screen.getByRole("button", { name: "Stop agent" });
    expect(button).toHaveProperty("disabled", true);
    const describedBy = button.getAttribute("aria-describedby");
    expect(describedBy).toBeTruthy();
    const reason = document.getElementById(describedBy as string);
    expect(reason?.textContent).toBe("Stop agent · agent idle · nothing running");
    /* The reason is visible text, not the title. */
    expect(button.getAttribute("title")).toBe("tasks.control STOP");
  });

  it("keeps the server's reason_detail in a disclosure under the reason line (DX-31)", () => {
    render(
      <ActionButton
        affordance={affordance({ enabled: false, reason_code: "AI_NATIVE_REASON_TASK_BUSY", reason_detail: "task RUNNING · stop it or wait for the reply" })}
        label="Send"
        reasonLabel="Send"
        onClick={() => undefined}
      />,
    );
    expect(screen.getByText("Send · the agent is answering · Stop it or wait for the reply")).toBeTruthy();
    const disclosure = document.querySelector("[data-reason-detail]");
    expect(disclosure?.tagName).toBe("DETAILS");
    expect(disclosure?.textContent).toBe("detailstask RUNNING · stop it or wait for the reply");
  });

  it("shows an enum value newer than this client verbatim, marked unsupported", () => {
    render(
      <ActionButton
        affordance={affordance({ enabled: false, reason_code: "AI_NATIVE_REASON_LATER" as never })}
        label="Send"
        reasonLabel="Send"
        onClick={() => undefined}
      />,
    );
    expect(screen.getByText("Send · AI_NATIVE_REASON_LATER · not supported by this client")).toBeTruthy();
  });

  it("shows the typed absence when the snapshot offers no such action", () => {
    render(<ActionButton affordance={null} label="Resume" reasonLabel="Resume" absentReason="nothing to resume" onClick={() => undefined} />);
    expect(screen.getByText("Resume · nothing to resume")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Resume" })).toHaveProperty("disabled", true);
  });

  it("renders no reason and dispatches when enabled", () => {
    const onClick = vi.fn();
    render(<ActionButton affordance={affordance()} label="Send" reasonLabel="Send" onClick={onClick} />);
    const button = screen.getByRole("button", { name: "Send" });
    expect(button.getAttribute("aria-describedby")).toBeNull();
    fireEvent.click(button);
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("a local block (missing input) disables an enabled affordance with its words", () => {
    render(<ActionButton affordance={affordance({ action_id: "interactions.reply" })} label="Send answer" reasonLabel="Send answer" localReason="pick an option or write an answer" onClick={() => undefined} />);
    expect(screen.getByText("Send answer · pick an option or write an answer")).toBeTruthy();
  });

  it("draws an ANX-04 action disabled with its typed reason instead of hiding it", () => {
    render(<AbsentAction kind="PRECONDITION" label="Use template" reason="drafts arrive in ANX-04" />);
    const button = screen.getByRole("button", { name: "Use template" });
    expect(button).toHaveProperty("disabled", true);
    expect(document.getElementById(button.getAttribute("aria-describedby") as string)?.textContent).toBe(
      "Use template · drafts arrive in ANX-04",
    );
  });

  it("S12-P29: the server's detail stays reachable under an AbsentAction, the drawn reason unchanged", () => {
    render(<AbsentAction kind="PRECONDITION" label="Register" reason="not offered at this step" detail="already checked · vr_1 on these bytes" />);
    const button = screen.getByRole("button", { name: "Register" });
    expect(document.getElementById(button.getAttribute("aria-describedby") as string)?.textContent).toBe("Register · not offered at this step");
    const disclosure = document.querySelector("details[data-reason-detail]");
    expect(disclosure?.textContent).toBe("detailsalready checked · vr_1 on these bytes");
    expect(disclosure?.closest(".an-action")).not.toBeNull();
  });

  it("S12-P29: no detail, no disclosure", () => {
    render(<AbsentAction kind="PRECONDITION" label="Register" reason="not offered at this step" detail={null} />);
    expect(document.querySelector("[data-reason-detail]")).toBeNull();
  });
});
