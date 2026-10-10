/**
 * Multi-touch pedal/button zones. Each `[data-control]` element is independently
 * pressable, so gas, brake and item can be held together.
 *
 * There is no handbrake pad: holding **both** pedals engages the handbrake (real drifting is
 * throttle + handbrake), which keeps the big two-button right column clean.
 */
export interface ControlState {
  throttle: number;
  brake: number;
  handbrake: boolean;
  nitro: boolean;
  use: boolean;
}

export class TouchControls {
  readonly state: ControlState = { throttle: 0, brake: 0, handbrake: false, nitro: false, use: false };

  constructor(root: ParentNode) {
    for (const element of root.querySelectorAll<HTMLElement>("[data-control]")) {
      const control = element.dataset.control;
      if (control === undefined) {
        continue;
      }
      element.addEventListener("pointerdown", (event) => {
        event.preventDefault();
        element.classList.add("active");
        element.setPointerCapture?.(event.pointerId);
        this.set(control, true);
      });
      const release = (): void => {
        element.classList.remove("active");
        this.set(control, false);
      };
      element.addEventListener("pointerup", release);
      element.addEventListener("pointercancel", release);
      element.addEventListener("contextmenu", (event) => event.preventDefault());
    }
  }

  private set(control: string, down: boolean): void {
    switch (control) {
      case "throttle":
        this.state.throttle = down ? 1 : 0;
        break;
      case "brake":
        this.state.brake = down ? 1 : 0;
        break;
      case "handbrake":
        this.state.handbrake = down;
        break;
      case "nitro":
        this.state.nitro = down;
        break;
      case "use":
        this.state.use = down;
        break;
      default:
        break;
    }
    // Gesture: both pedals held together = handbrake (there is no handbrake pad).
    if (control === "throttle" || control === "brake") {
      this.state.handbrake = this.state.throttle > 0 && this.state.brake > 0;
    }
  }
}
