"use client";

import * as m from "motion/react-m";
import type { ReactNode } from "react";
import { useShallow } from "zustand/react/shallow";
import "../boot/laptop.css";
import { isShutDown, laptopPose, OPEN_POSE } from "../boot/laptopPose";
import { PowerButton } from "../boot/PowerButton";
import { useOsReducedMotion } from "../store/reducedMotion";
import { useOS } from "../store";
import { bootContext } from "../store/boot";
import { OsMotion } from "../ui/OsMotion";
import { useScreenMode } from "./Screen";

// The laptop (plan 3.1, #75): a dark desk, seen from above, with a closed lid
// that opens over the `lid-opening` stage while the camera pushes in and
// levels off. `children` is the Screen, and it keeps a real size in the bezel.
//
// - The tree is the same in both modes. Fullscreen (D4) only changes
//   attributes, styles and `hidden`, so `Screen` and `BootSequence`'s stage
//   clock are never remounted by a resize or a rotation.
// - The pose comes from the boot stage (`laptopPose`), not from an animation
//   callback, so the lid never sets React state from outside `act`. #14 used
//   that table to close the lid at a shutdown, snap every pose under reduced
//   motion, and show a "Power on" button on the desk once the lid is shut. The
//   button is the last child of the root, outside the camera, and exists only
//   after a shutdown, so the server HTML never has it.
// - Settled means flat. Once the lid is open there is no perspective, no
//   `preserve-3d` and no transform on the camera or the lid, because
//   `Screen.toScreenPoint` reads the box's rect and a 3D context blurs text.
// - The body (#193): the base has a front edge and a plate under the keyboard,
//   and the lid has a front edge. The keyboard is hidden while the lid is
//   closed, so it cannot show through; `laptopPose` says when it switches.
// - `initial={false}` draws the pose from the first render, on the server too,
//   so the server HTML is the closed laptop, and a remount at a later stage
//   starts in that stage's pose.

// Wide enough that the look does not change with the viewport size.
const PERSPECTIVE = "180vmin";

const PRESERVE_3D = { transformStyle: "preserve-3d" } as const;

export function Laptop({ children }: { children: ReactNode }) {
  return (
    <OsMotion>
      <LaptopBody>{children}</LaptopBody>
    </OsMotion>
  );
}

function LaptopBody({ children }: { children: ReactNode }) {
  const fullscreen = useScreenMode() === "fullscreen";
  const stage = useOS((s) => s.boot.stage);
  // An object selector needs useShallow under zustand 5.
  const ctx = useOS(useShallow((s) => bootContext(s)));

  const reduced = useOsReducedMotion();
  const shutDown = useOS((s) => isShutDown(s.boot));

  const pose = fullscreen ? OPEN_POSE : laptopPose(stage, ctx, { reduced });
  const flat = pose.state === "open";

  return (
    <div
      data-laptop=""
      data-lid={pose.state}
      data-mode={fullscreen ? "fullscreen" : "laptop"}
      className="boot-laptop absolute inset-0 overflow-hidden"
      style={flat ? undefined : { perspective: PERSPECTIVE }}
    >
      <m.div
        data-laptop-camera=""
        className="boot-laptop-camera"
        initial={false}
        animate={pose.camera}
        transition={pose.transition}
        style={flat ? undefined : PRESERVE_3D}
      >
        <div
          data-laptop-base=""
          aria-hidden="true"
          className="boot-laptop-base"
          hidden={flat}
          style={flat ? undefined : PRESERVE_3D}
        >
          {/* Motion keeps the value itself, so the delay works when the base
              comes back from `display: none`; a CSS transition would not. */}
          <m.div
            data-laptop-deck=""
            aria-hidden="true"
            className="boot-laptop-deck"
            hidden={flat}
            initial={false}
            animate={pose.deck}
            transition={{ duration: 0, delay: pose.deckDelay }}
          />
          <div data-laptop-base-front="" className="boot-laptop-base-front" />
        </div>
        <m.div
          data-laptop-lid=""
          className="boot-laptop-lid"
          initial={false}
          animate={pose.lid}
          transition={pose.transition}
          style={flat ? undefined : PRESERVE_3D}
        >
          <div
            data-laptop-lid-back=""
            aria-hidden="true"
            className="boot-laptop-lid-back"
            hidden={flat}
          >
            <span className="boot-laptop-wordmark">beself</span>
          </div>
          <div
            data-laptop-lid-edge=""
            aria-hidden="true"
            className="boot-laptop-lid-edge"
            hidden={flat}
          />
          {/* Firefox ignores `backface-visibility` on an element with no
              transform of its own and draws the bezel over the closed lid
              (#193). The transform must be gone once the lid is open. */}
          <div
            data-laptop-bezel=""
            className="boot-laptop-bezel"
            style={{
              padding: fullscreen ? 0 : "var(--boot-laptop-bezel)",
              transform: flat ? undefined : "rotateY(0deg)",
            }}
          >
            <span
              data-laptop-webcam=""
              aria-hidden="true"
              className="boot-laptop-webcam"
              hidden={fullscreen}
            />
            <div data-laptop-screen="" className="boot-laptop-screen">
              {children}
            </div>
          </div>
        </m.div>
        <m.div
          data-laptop-lip=""
          aria-hidden="true"
          className="boot-laptop-lip"
          hidden={fullscreen}
          initial={false}
          animate={pose.lip}
          transition={pose.transition}
        />
      </m.div>
      {/* It shows when the lid has finished closing: after the pose's own
          transition, which is 0 in fullscreen and under reduced motion. */}
      {shutDown && <PowerButton delayMs={pose.transition.duration * 1000} />}
    </div>
  );
}
