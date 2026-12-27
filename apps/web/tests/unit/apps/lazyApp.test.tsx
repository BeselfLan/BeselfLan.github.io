import {
  StrictMode,
  useLayoutEffect,
  type ComponentType,
  type ReactElement,
} from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { lazyApp } from "@/os/apps/lazyApp";
import type { AppComponent, AppProps } from "@/os/apps/types";

type Args = { name: string };
type Module = { default: ComponentType<AppProps<Args>> };

function Hello({ args }: AppProps<Args>) {
  return <p>{`hello ${args.name}`}</p>;
}
const hello: Module = { default: Hello };

const element = (App: AppComponent<Args>, name = "Ada") => (
  <App windowId="a" args={{ name }} api={{} as AppProps<Args>["api"]} />
);
const skeletons = (container: ParentNode) =>
  container.querySelectorAll("[data-app-skeleton]").length;

/** One turn of the task queue: what a browser does between two tasks. */
const nextMessage = () =>
  new Promise<void>((resolve) => {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = () => {
      port1.close();
      resolve();
    };
    port2.postMessage(null);
  });

// React as in a browser, with no `act`. Inside `act` React commits at once and
// switches off its 300 ms hold of the content that replaces a Suspense
// fallback, so a test of the swap that used `act` would pass with `React.lazy`.
describe("in a browser's own time (no act)", () => {
  const env = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
  let restore: (() => void) | undefined;
  afterEach(() => {
    restore?.();
    restore = undefined;
  });

  function mount(ui: ReactElement): HTMLElement {
    const before = env.IS_REACT_ACT_ENVIRONMENT;
    env.IS_REACT_ACT_ENVIRONMENT = false;
    const container = document.body.appendChild(document.createElement("div"));
    const root: Root = createRoot(container);
    root.render(ui);
    restore = () => {
      root.unmount();
      container.remove();
      env.IS_REACT_ACT_ENVIRONMENT = before;
    };
    return container;
  }

  it("shows the skeleton, then the app one task after the code", async () => {
    const code = Promise.withResolvers<Module>();
    const load = vi.fn(() => code.promise);
    const App = lazyApp<Args>(load);
    const container = mount(element(App));
    // The effect that asks for the code runs a step after the skeleton is
    // drawn, so wait for the request and not for the skeleton.
    await vi.waitFor(() => expect(load).toHaveBeenCalled());
    expect(skeletons(container)).toBe(1);
    expect(container.textContent).toBe("");

    code.resolve(hello);
    await nextMessage();
    expect(container.textContent).toBe("hello Ada");
    expect(skeletons(container)).toBe(0);
  });

  it("sees code that lands between the first render and the effects", async () => {
    const code = Promise.withResolvers<Module>();
    const App = lazyApp<Args>(() => code.promise);
    // The download has started, as after a hover, and ends in the layout phase
    // of the first commit: before the app has subscribed to it.
    void App.preload();
    function Lands() {
      useLayoutEffect(() => code.resolve(hello), []);
      return null;
    }
    const container = mount(
      <>
        {element(App)}
        <Lands />
      </>,
    );
    await vi.waitFor(() => expect(container.textContent).toBe("hello Ada"));
  });
});

describe("lazyApp", () => {
  it("renders the app in the first render once the code is there", async () => {
    const App = lazyApp<Args>(() => Promise.resolve(hello));
    await App.preload();
    // No effect runs here, so this is the first render alone.
    const html = renderToStaticMarkup(element(App));
    expect(html).toBe("<p>hello Ada</p>");
    expect(html).not.toContain("data-app-skeleton");
  });

  it("renders the skeleton on the server, and loads nothing there", () => {
    const load = vi.fn(() => Promise.resolve(hello));
    const App = lazyApp<Args>(load);
    expect(renderToStaticMarkup(element(App))).toContain("data-app-skeleton");
    expect(load).not.toHaveBeenCalled();
  });

  it("loads once in Strict Mode", async () => {
    const load = vi.fn(() => Promise.resolve(hello));
    const App = lazyApp<Args>(load);
    render(<StrictMode>{element(App)}</StrictMode>);
    expect(await screen.findByText("hello Ada")).toBeTruthy();
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("shares one load between two windows, and both show", async () => {
    const code = Promise.withResolvers<Module>();
    const load = vi.fn(() => code.promise);
    const App = lazyApp<Args>(load);
    const { container } = render(
      <>
        {element(App, "Ada")}
        {element(App, "Grace")}
      </>,
    );
    expect(skeletons(container)).toBe(2);
    code.resolve(hello);
    expect(await screen.findByText("hello Ada")).toBeTruthy();
    expect(await screen.findByText("hello Grace")).toBeTruthy();
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("says nothing to a window that closed before the load failed", async () => {
    const error = vi.spyOn(console, "error");
    const code = Promise.withResolvers<Module>();
    const App = lazyApp<Args>(() => code.promise);
    const view = render(element(App));
    view.unmount();
    code.reject(new Error("offline"));
    await nextMessage();
    expect(error).not.toHaveBeenCalled();
    error.mockRestore();
  });
});
