import { fireEvent, render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { useStickToBottom } from "./useStickToBottom";

// jsdom lays nothing out, so the scroller is given its sizes: 200 px high, and
// a content height that each step sets before it draws.

function Scroller({ lines }: { lines: number }) {
  const { ref, onScroll } = useStickToBottom<HTMLDivElement>(lines);
  return <div ref={ref} onScroll={onScroll} />;
}

function mount() {
  const view = render(<Scroller lines={0} />);
  const el = view.container.firstElementChild as HTMLDivElement;
  let height = 1000;
  let lines = 0;
  Object.defineProperty(el, "scrollHeight", { get: () => height });
  Object.defineProperty(el, "clientHeight", { value: 200 });
  return {
    el,
    /** The visitor scrolls to `top`. */
    scrollTo(top: number) {
      el.scrollTop = top;
      fireEvent.scroll(el);
    },
    /** The scroller is drawn again with the same content. */
    redraw() {
      view.rerender(<Scroller lines={lines} />);
    },
    /** The content grows to `next` pixels. */
    grow(next: number) {
      height = next;
      view.rerender(<Scroller lines={++lines} />);
    },
  };
}

describe("useStickToBottom", () => {
  it("follows before the first scroll", () => {
    const s = mount();
    s.grow(1200);
    expect(s.el.scrollTop).toBe(1200);
  });

  // 800 is the bottom: 1000 high, 200 shown.
  it.each([
    ["at the bottom", 800],
    ["8 px above it", 792],
  ])("follows from %s", (_, top) => {
    const s = mount();
    s.scrollTo(top);
    s.grow(1200);
    expect(s.el.scrollTop).toBe(1200);
  });

  it.each([
    ["9 px", 791],
    ["100 px", 700],
  ])("stays put %s above the bottom", (_, top) => {
    const s = mount();
    s.scrollTo(top);
    s.grow(1200);
    expect(s.el.scrollTop).toBe(top);
  });

  it("follows again once the visitor scrolls back down", () => {
    const s = mount();
    s.scrollTo(0);
    s.grow(1200);
    s.scrollTo(1000);
    s.grow(1400);
    expect(s.el.scrollTop).toBe(1400);
  });

  it("stays at the top while what it follows is null", () => {
    function Still({ words }: { words: string }) {
      const { ref } = useStickToBottom<HTMLDivElement>(null);
      return <div ref={ref}>{words}</div>;
    }
    const view = render(<Still words="one" />);
    const el = view.container.firstElementChild as HTMLDivElement;
    Object.defineProperty(el, "scrollHeight", { value: 1000 });
    view.rerender(<Still words="two" />);
    expect(el.scrollTop).toBe(0);
  });

  it("follows again when told to, from wherever the visitor was", () => {
    function Told({ lines }: { lines: number }) {
      const { ref, onScroll, follow } = useStickToBottom<HTMLDivElement>(lines);
      return (
        <>
          <div ref={ref} onScroll={onScroll} data-testid="log" />
          <button onClick={follow}>follow</button>
        </>
      );
    }
    const view = render(<Told lines={0} />);
    const el = view.getByTestId("log");
    Object.defineProperty(el, "scrollHeight", { value: 1000 });
    Object.defineProperty(el, "clientHeight", { value: 200 });
    el.scrollTop = 0;
    fireEvent.scroll(el);
    view.rerender(<Told lines={1} />);
    expect(el.scrollTop).toBe(0);
    fireEvent.click(view.getByRole("button"));
    view.rerender(<Told lines={2} />);
    expect(el.scrollTop).toBe(1000);
  });

  it("does not move the scroller for a draw with nothing new", () => {
    const s = mount();
    s.grow(1200);
    s.el.scrollTop = 500;
    s.redraw();
    expect(s.el.scrollTop).toBe(500);
  });
});
