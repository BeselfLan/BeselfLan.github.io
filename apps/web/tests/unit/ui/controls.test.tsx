import { createRef } from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { Button } from "@/os/ui/Button";
import { Chip } from "@/os/ui/Chip";
import { Icon } from "@/os/ui/Icon";
import { SvgIcon } from "@/os/ui/SvgIcon";

describe("Chip", () => {
  it.each([true, false])("exposes its state: selected=%s", (selected) => {
    render(
      <Chip selected={selected} onClick={() => {}}>
        React
      </Chip>,
    );
    const chip = screen.getByRole("button", { name: "React" });
    expect(chip.getAttribute("aria-pressed")).toBe(String(selected));
  });

  it("a toggle follows a changed state", () => {
    const { rerender } = render(<Chip selected={false}>React</Chip>);
    const chip = () => screen.getByRole("button", { name: "React" });
    expect(chip().getAttribute("aria-pressed")).toBe("false");
    rerender(<Chip selected>React</Chip>);
    expect(chip().getAttribute("aria-pressed")).toBe("true");
  });

  it("a plain label is not a button", () => {
    render(<Chip>Project</Chip>);
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.getByText("Project").tagName).toBe("SPAN");
  });

  it("an action chip has no pressed state", () => {
    const onClick = vi.fn();
    render(<Chip onClick={onClick}>Filter</Chip>);
    const chip = screen.getByRole("button", { name: "Filter" });
    expect(chip.hasAttribute("aria-pressed")).toBe(false);
    fireEvent.click(chip);
    expect(onClick).toHaveBeenCalledTimes(1);
  });
});

describe("Button", () => {
  it('defaults to type="button"', () => {
    const onSubmit = vi.fn((e: { preventDefault(): void }) =>
      e.preventDefault(),
    );
    const { rerender } = render(
      <form onSubmit={onSubmit}>
        <Button>Go</Button>
      </form>,
    );
    const button = screen.getByRole("button", { name: "Go" });
    expect(button.getAttribute("type")).toBe("button");
    fireEvent.click(button);
    expect(onSubmit).not.toHaveBeenCalled();

    // The same button as a submit button does submit: the check can fail.
    rerender(
      <form onSubmit={onSubmit}>
        <Button type="submit">Go</Button>
      </form>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Go" }));
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it("forwards its ref and props", () => {
    const ref = createRef<HTMLButtonElement>();
    const onClick = vi.fn();
    render(
      <Button
        ref={ref}
        aria-label="Reload"
        className="mine"
        variant="primary"
        onClick={onClick}
        disabled
      />,
    );
    const button = screen.getByRole("button", { name: "Reload" });
    expect(ref.current).toBe(button);
    expect((button as HTMLButtonElement).disabled).toBe(true);
    expect(button.classList.contains("mine")).toBe(true);
    expect(button.classList.contains("bg-os-accent")).toBe(true);
    expect(button.classList.contains("focus-visible:outline-os-accent")).toBe(
      true,
    );
  });

  it("each variant looks different", () => {
    const { rerender } = render(<Button variant="default">x</Button>);
    const classOf = () => screen.getByRole("button").className;
    const seen = new Set([classOf()]);
    rerender(<Button variant="primary">x</Button>);
    seen.add(classOf());
    rerender(<Button variant="ghost">x</Button>);
    seen.add(classOf());
    expect(seen.size).toBe(3);
  });

  it("a disabled button ignores the pointer, so a tooltip around it hears the hover", () => {
    render(<Button disabled>x</Button>);
    expect(
      screen
        .getByRole("button")
        .classList.contains("disabled:pointer-events-none"),
    ).toBe(true);
  });

  it("aria-disabled keeps focus and ignores the press", () => {
    const spy = vi.fn();
    render(
      <Button aria-disabled onClick={spy}>
        Play
      </Button>,
    );
    const button = screen.getByRole("button", { name: "Play" });
    expect((button as HTMLButtonElement).disabled).toBe(false);

    act(() => button.focus());
    expect(document.activeElement).toBe(button);

    // A click is what Enter and Space fire. fireEvent returns false when the
    // event was cancelled.
    const notPrevented = fireEvent.click(button);
    expect(spy).not.toHaveBeenCalled();
    expect(notPrevented).toBe(false);
  });

  it("aria-disabled false is an ordinary button", () => {
    const spy = vi.fn();
    render(
      <Button aria-disabled={false} onClick={spy}>
        Play
      </Button>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Play" }));
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it("it looks disabled", () => {
    render(<Button aria-disabled>Play</Button>);
    const classes = screen.getByRole("button").classList;
    expect(classes.contains("aria-disabled:opacity-50")).toBe(true);
    // The pointer goes to the Tooltip wrapper around it, as for a disabled one.
    expect(classes.contains("aria-disabled:pointer-events-none")).toBe(true);
    expect(classes.contains("disabled:opacity-50")).toBe(true);
    expect(classes.contains("disabled:pointer-events-none")).toBe(true);
  });
});

describe("Icon", () => {
  const forms = {
    svg: (label?: string) => (
      <Icon label={label}>
        <path d="M0 0h24v24H0z" />
      </Icon>
    ),
    src: (label?: string) => <Icon src="/icons/apps/a.svg" label={label} />,
  };

  it.each(["svg", "src"] as const)(
    "is hidden from screen readers unless labelled: %s",
    (form) => {
      const { container, rerender } = render(forms[form]());
      expect(screen.queryByRole("img")).toBeNull();
      expect(container.firstElementChild?.getAttribute("aria-hidden")).toBe(
        "true",
      );

      rerender(forms[form]("Terminal"));
      const icon = screen.getByRole("img", { name: "Terminal" });
      expect(icon.hasAttribute("aria-hidden")).toBe(false);
    },
  );

  it("sizes both forms, defaulting to 16", () => {
    const { container, rerender } = render(forms.svg());
    expect(container.firstElementChild?.getAttribute("width")).toBe("16");
    rerender(<Icon src="/x.svg" size={32} />);
    expect(container.firstElementChild?.getAttribute("width")).toBe("32");
    expect(container.firstElementChild?.getAttribute("height")).toBe("32");
  });

  it("draws in the text colour", () => {
    const { container } = render(forms.svg());
    expect(container.firstElementChild?.getAttribute("stroke")).toBe(
      "currentColor",
    );
  });
});

describe("SvgIcon", () => {
  const SVG =
    '<svg xmlns="http://www.w3.org/2000/svg"><linearGradient id="a"></linearGradient>' +
    '<rect fill="url(#a)"></rect><use href="#a"></use></svg>';

  it("gives each picture ids of its own, and uses them", () => {
    const { container } = render(
      <>
        <SvgIcon svg={SVG} size={48} />
        <SvgIcon svg={SVG} size={48} />
      </>,
    );
    const ids = Array.from(
      container.querySelectorAll("[data-svg-icon]"),
      (picture) => {
        const id = picture.querySelector("linearGradient")!.id;
        expect(picture.querySelector("rect")!.getAttribute("fill")).toBe(
          `url(#${id})`,
        );
        expect(picture.querySelector("use")!.getAttribute("href")).toBe(
          `#${id}`,
        );
        return id;
      },
    );
    expect(ids).toHaveLength(2);
    expect(ids[0]).not.toBe(ids[1]);
  });

  it("is decoration of the given size", () => {
    const { container } = render(<SvgIcon svg={SVG} size={48} />);
    const picture = container.querySelector<HTMLElement>("[data-svg-icon]")!;
    expect(picture.getAttribute("aria-hidden")).toBe("true");
    expect(picture.style.width).toBe("48px");
    expect(picture.style.height).toBe("48px");
  });
});
