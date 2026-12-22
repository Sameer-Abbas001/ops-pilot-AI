import { act, fireEvent, render, screen } from "@testing-library/react";
import SignalScene from "../components/SignalScene";
import Toolbox from "../components/Toolbox";
import ModePreview from "../components/ModePreview";

test("the primary link follows the incident being previewed in both directions", () => {
  render(<SignalScene />);
  const sample = screen.getByRole("link", { name: "Try a sample incident" });
  expect(sample).toHaveAttribute("href", "/chat?example=tls");
  expect(sample).toHaveAccessibleDescription(/Expired TLS certificate/);

  fireEvent.click(screen.getByRole("button", { name: "Next sample" }));
  expect(sample).toHaveAttribute("href", "/chat?example=memory");
  expect(sample).toHaveAccessibleDescription(/Checkout pod memory limit/);
  expect(screen.getByRole("link", { name: "Open incident chat" })).toHaveAttribute("href", "/chat");

  fireEvent.click(screen.getByRole("button", { name: "Previous sample" }));
  expect(sample).toHaveAttribute("href", "/chat?example=tls");
});

test.each([true, false])("mode preview links to the matching case, standalone=%s", (standalone) => {
  render(<ModePreview standalone={standalone} />);
  expect(screen.getByRole("link", { name: "Try the TLS example" })).toHaveAttribute("href", "/chat?example=tls");
  const analysis = screen.getByRole("button", { name: standalone ? "Analysis" : "Full analysis" });
  fireEvent.click(analysis);
  expect(analysis).toHaveAttribute("aria-pressed", "true");
  expect(screen.getByRole("link", { name: "Try the memory-limit example" })).toHaveAttribute("href", "/chat?example=memory");
});

test("manual inspection, simulated repair and reset stay local to the selected incident", () => {
  render(<SignalScene />);
  const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
  click("Balancer B");
  expect(screen.getByRole("status")).toHaveTextContent("handshake fails");
  click("Continue");
  click("Test fix");
  expect(screen.getByRole("status")).toHaveTextContent("TLS handshakes pass");
  click("Balancer B");
  expect(screen.getByRole("status")).toHaveTextContent("same certificate as A");
  click("Next sample");
  expect(screen.getByRole("status")).toHaveTextContent("restarting");
  click("New pods");
  expect(screen.getByRole("status")).toHaveTextContent("OOMKilled");
  click("Ops-Pilot");
  click("Test fix");
  expect(screen.getByRole("status")).toHaveTextContent("both revisions start");
  click("Reset demo");
  expect(screen.getByRole("status")).toHaveTextContent("restarting");
});

test("pausing, changing incident and unmounting cancel pending trace steps", () => {
  jest.useFakeTimers();
  try {
    const { unmount } = render(<SignalScene />);
    const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
    click("Trace failure");
    act(() => { jest.advanceTimersByTime(3200); });
    click("Pause trace");
    act(() => { jest.advanceTimersByTime(6400); });
    expect(screen.getByRole("status")).toHaveTextContent("Balancer A");
    click("Continue");
    click("Next sample");
    act(() => { jest.advanceTimersByTime(6400); });
    expect(screen.getByRole("status")).toHaveTextContent("restarting");
    click("Trace failure");
    unmount();
    expect(jest.getTimerCount()).toBe(0);
  } finally {
    jest.useRealTimers();
  }
});

test("tool search filters links and can be cleared", () => {
  render(<Toolbox standalone={false} />);
  const input = screen.getByRole("searchbox");
  fireEvent.change(input, { target: { value: "GitHub" } });
  expect(screen.getAllByRole("link")).toHaveLength(1);
  expect(screen.getByRole("link")).toHaveAttribute("href", "/settings#integrations");
  fireEvent.keyDown(input, { key: "Escape" });
  expect(screen.getAllByRole("link")).toHaveLength(6);
});
