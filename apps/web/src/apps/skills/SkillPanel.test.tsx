import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { MotionConfig } from "motion/react";
import type { ReactElement } from "react";
import { describe, expect, it, vi } from "vitest";
import { staticContent } from "@/content/static";
import { SkillPanel, type SkillPanelProps } from "./SkillPanel";
import { listed } from "../../../tests/unit/helpers/listed";

// The panel with the real content and a fake api, outside a Screen. Escape is
// not the panel's: SkillsApp's root hears it (SkillsApp.test.tsx).

function setup(over: Partial<SkillPanelProps> = {}) {
  const openApp = vi.fn();
  const onClose = vi.fn();
  const props: SkillPanelProps = {
    id: "panel-1",
    skillId: "python",
    api: { content: staticContent, openApp },
    onClose,
    ...over,
  };
  const el = (p: SkillPanelProps = props): ReactElement => (
    <SkillPanel {...p} />
  );
  return { props, el, openApp, onClose };
}

const skill = (id: string) =>
  staticContent.skillsWithUsage().find((s) => s.id === id)!;
const h3 = (name: string) => screen.getByRole("heading", { level: 3, name });
const h4 = (name: string) => screen.getByRole("heading", { level: 4, name });

describe("SkillPanel", () => {
  it("python: shows the emblem, the name, the category, both texts and Used in", () => {
    const { el, openApp } = setup();
    const { container } = render(el());
    const python = skill("python");

    expect(h3("Python")).toBeTruthy();
    expect(container.querySelector("[data-skill-icon]")).not.toBeNull();
    expect(screen.getByText("Language")).toBeTruthy();

    // Each text follows its heading, compared with the content's own strings.
    expect(h4("What it is").nextElementSibling?.textContent).toBe(
      python.description,
    );
    expect(h4("How I've used it").nextElementSibling?.textContent).toBe(
      python.howIUsedIt,
    );

    const list = h4("Used in").nextElementSibling as HTMLElement;
    const chips = within(list).getAllByRole("button");
    expect(chips.map((c) => c.textContent)).toEqual(
      python.usedIn.map((e) => e.title),
    );
    // First by `order` among the entries that list the skill.
    const [first] = listed((e) => e.tech.includes("python"));
    expect(chips[0].textContent).toBe(staticContent.entry(first)!.title);

    fireEvent.click(chips[0]);
    expect(openApp).toHaveBeenCalledTimes(1);
    expect(openApp).toHaveBeenCalledWith("projects", { item: first });
  });

  it("marks the Used in chips as opening Projects, for the early fetch", () => {
    const { el } = setup();
    render(el());
    const [chip] = within(
      h4("Used in").nextElementSibling as HTMLElement,
    ).getAllByRole("button");
    expect(
      chip.closest("[data-opens-app]")?.getAttribute("data-opens-app"),
    ).toBe("projects");
  });

  it("is a labelled aside with the id its opener names", () => {
    const { el } = setup();
    const { container } = render(el());
    const aside = container.querySelector<HTMLElement>("[data-skill-panel]")!;
    expect(aside.tagName).toBe("ASIDE");
    expect(aside.id).toBe("panel-1");
    expect(screen.getByRole("complementary", { name: "Python" })).toBe(aside);
  });

  it("is a container focus can land on, not a Tab stop", () => {
    const { el } = setup();
    const { container } = render(el());
    const aside = container.querySelector<HTMLElement>("[data-skill-panel]")!;
    expect(aside.getAttribute("tabindex")).toBe("-1");
    act(() => aside.focus());
    expect(document.activeElement).toBe(aside);
  });

  it("a skill without howIUsedIt has no How I've used it section", () => {
    const content: typeof staticContent = {
      ...staticContent,
      skillsWithUsage: () =>
        staticContent
          .skillsWithUsage()
          .map((s) =>
            s.id === "python" ? { ...s, howIUsedIt: undefined } : s,
          ),
    };
    const { el } = setup({ api: { content, openApp: vi.fn() } });
    render(el());
    expect(h3("Python")).toBeTruthy();
    expect(h4("What it is")).toBeTruthy();
    expect(h4("Used in")).toBeTruthy();
    expect(
      screen.queryByRole("heading", { name: "How I've used it" }),
    ).toBeNull();
  });

  it("sql: no entry, but its howIUsedIt shows, and no Used in", () => {
    const { el } = setup({ skillId: "sql" });
    render(el());
    expect(skill("sql").usedIn).toHaveLength(0);
    expect(h4("How I've used it").nextElementSibling?.textContent).toBe(
      skill("sql").howIUsedIt,
    );
    expect(screen.queryByRole("heading", { name: "Used in" })).toBeNull();
  });

  it("excel: no entry and no howIUsedIt, so the description alone", () => {
    const { el } = setup({ skillId: "excel" });
    render(el());
    expect(skill("excel").usedIn).toHaveLength(0);
    expect(skill("excel").howIUsedIt).toBeUndefined();
    expect(h3(skill("excel").name)).toBeTruthy();
    expect(h4("What it is").nextElementSibling?.textContent).toBe(
      skill("excel").description,
    );
    expect(
      screen.queryByRole("heading", { name: "How I've used it" }),
    ).toBeNull();
    expect(screen.queryByRole("heading", { name: "Used in" })).toBeNull();
  });

  it("practice: shows the Practice chip", () => {
    const { el } = setup({ skillId: "oop" });
    render(el());
    expect(h3(skill("oop").name)).toBeTruthy();
    expect(screen.getByText("Practice")).toBeTruthy();
  });

  it("renders nothing for a skill that does not exist", () => {
    const { el } = setup({ skillId: "nope" });
    const { container } = render(el());
    expect(container.firstChild).toBeNull();
  });

  describe("close", () => {
    it("the X calls onClose", () => {
      const { el, onClose } = setup();
      render(el());
      fireEvent.click(screen.getByRole("button", { name: "Close panel" }));
      expect(onClose).toHaveBeenCalledTimes(1);
    });

    it("has no Escape handling of its own", () => {
      const { el, onClose } = setup();
      render(el());
      // Escape belongs to the app, not the panel: neither the window nor the
      // panel's own button closes it.
      fireEvent.keyDown(window, { key: "Escape" });
      fireEvent.keyDown(document.body, { key: "Escape" });
      fireEvent.keyDown(screen.getByRole("button", { name: "Close panel" }), {
        key: "Escape",
      });
      expect(onClose).not.toHaveBeenCalled();
    });
  });

  describe("the slide", () => {
    const aside = (c: HTMLElement) =>
      c.querySelector<HTMLElement>("[data-skill-panel]")!;

    it("slides in at 340 wide over 250 ms, unless motion is reduced", () => {
      const { el } = setup();
      const { container } = render(el());
      expect(aside(container).classList.contains("skills-panel")).toBe(true);
      expect(aside(container).classList.contains("skills-panel-enter")).toBe(
        true,
      );
      expect(aside(container).style.width).toBe("340px");
      expect(aside(container).style.getPropertyValue("--skills-panel-ms")).toBe(
        "250ms",
      );
    });

    it("arrives at once under reduced motion", () => {
      const { el } = setup();
      const { container } = render(
        <MotionConfig reducedMotion="always">{el()}</MotionConfig>,
      );
      expect(aside(container).classList.contains("skills-panel")).toBe(true);
      expect(aside(container).classList.contains("skills-panel-enter")).toBe(
        false,
      );
    });

    it("covers the whole stage in the fullscreen mode", () => {
      const { el } = setup({ full: true });
      const { container } = render(el());
      expect(aside(container).style.width).toBe("100%");
    });
  });

  it("a new skill starts at the top", () => {
    const { el, props } = setup();
    const view = render(el());
    const aside =
      view.container.querySelector<HTMLElement>("[data-skill-panel]")!;
    // jsdom does no layout, so the element keeps the value it is given.
    let top = 50;
    Object.defineProperty(aside, "scrollTop", {
      configurable: true,
      get: () => top,
      set: (v: number) => {
        top = v;
      },
    });
    view.rerender(el({ ...props, skillId: "java" }));
    expect(h3("Java")).toBeTruthy();
    expect(top).toBe(0);
  });
});
