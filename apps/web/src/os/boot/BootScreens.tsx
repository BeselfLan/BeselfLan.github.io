import type { ReactNode } from "react";
import { BootLog } from "./BootLog";
import type { BootLine } from "./bootScript";
import { LoginCard } from "./LoginCard";
import { ShutdownLog } from "./ShutdownLog";
import type { BootStage } from "./stages";
import "./boot.css";

// What each boot stage shows on the screen (plan 3.2). The record is keyed by
// BootStage, so a new stage fails tsc until it has a view. A view is a plain
// function, not a component, because it is picked by stage during render.
//
// Every length comes from `durationMs`, which the caller reads from the stage
// table, so a changed table or a fast boot stays in step. Nothing here reads
// the clock or the browser: reduced motion arrives as a prop.

export interface ViewProps {
  /** The stage's duration, for the animation inside it. */
  durationMs: number;
  /** The lines printed so far. */
  lines: readonly BootLine[];
  /** Reduced motion (plan 3.4): no scanlines, and a backlight that only sits. */
  reduced: boolean;
  /** A press has sped this boot up (ADR-0029). */
  hurried: boolean;
}

const inMs = (ms: number) => ({ animationDuration: `${ms}ms` });

// Nothing over the black root: the stages with no screen of their own. `off`
// and `desktop` have none, and #75's lid opens over lid-opening.
const black = (): ReactNode => null;

function powerOn({ durationMs, reduced }: ViewProps): ReactNode {
  // Under reduced motion the backlight is a still gradient and there are no
  // scanlines, whatever the CSS says: the flag decides, not a media query.
  if (reduced) {
    return <div aria-hidden="true" className="boot-glow absolute inset-0" />;
  }
  return (
    <>
      <div
        aria-hidden="true"
        className="boot-glow boot-glow-animated absolute inset-0"
        style={inMs(durationMs)}
      />
      <div
        aria-hidden="true"
        className="boot-scanlines absolute inset-0"
        style={inMs(durationMs)}
      />
    </>
  );
}

/** What a press does on the logo screen right now (ADR-0029). */
function pressHint({ reduced, hurried }: ViewProps): string {
  if (reduced) return "Press any key to skip";
  return hurried ? "Press again to skip" : "Press any key to speed up";
}

function firmware(props: ViewProps): ReactNode {
  const { durationMs } = props;
  return (
    <div
      aria-hidden="true"
      className="absolute inset-0 flex flex-col items-center justify-center gap-6"
    >
      <span className="font-sans text-5xl font-bold tracking-wide text-os-panel-fg">
        BeselfOS
      </span>
      <div className="h-1 w-64 overflow-hidden rounded-full bg-white/10">
        <div
          data-boot-progress=""
          className="boot-fill h-full w-full origin-left bg-os-orange"
          style={inMs(durationMs)}
        />
      </div>
      {/* BootSequence listens for any key or press in this stage. */}
      <p className="text-sm text-os-panel-fg/70">{pressHint(props)}</p>
    </div>
  );
}

const logView = ({ lines }: ViewProps): ReactNode => <BootLog lines={lines} />;

// Only reached when settings.showLogin is on; it waits for a click.
const loginView = (): ReactNode => <LoginCard />;

// Power Off and Restart print the same console, ending in their own line.
const shuttingDown = ({ durationMs }: ViewProps): ReactNode => (
  <ShutdownLog stage="shutting-down" durationMs={durationMs} />
);
const restarting = ({ durationMs }: ViewProps): ReactNode => (
  <ShutdownLog stage="restarting" durationMs={durationMs} />
);

const VIEWS: Record<BootStage, (props: ViewProps) => ReactNode> = {
  off: black,
  "lid-opening": black,
  "power-on": powerOn,
  firmware,
  "boot-log": logView,
  login: loginView,
  // The fade is on the root, which BootSequence owns.
  "desktop-enter": logView,
  desktop: black,
  "shutting-down": shuttingDown,
  restarting,
};

/** The screen for `stage`, drawn inside the black root. */
export function BootScreen({
  stage,
  ...props
}: ViewProps & { stage: BootStage }): ReactNode {
  return VIEWS[stage](props);
}
