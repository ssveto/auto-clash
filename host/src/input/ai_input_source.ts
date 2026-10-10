import type { AiCar, AiDriver, AiObstacle, AiTarget } from "../gameplay/ai_driver";
import type { InputSource } from "./input_source";
import { type PlayerInput } from "./player_input";

/**
 * InputSource that fills a `PlayerInput` from an `AiDriver` (police/rival cars). The host pushes the
 * car's current state, the pursuit target and any nearby cars to avoid in before each step; the
 * driver decides the controls. Nothing here knows about `Vehicle` — the AI is just another input
 * source.
 */
export class AiInputSource implements InputSource {
  private car: AiCar = { x: 0, z: 0, forwardX: 0, forwardZ: -1, speedMs: 0 };
  private target: AiTarget | undefined;
  private obstacles: AiObstacle[] = [];

  constructor(private readonly driver: AiDriver) {}

  setCar(car: AiCar): void {
    this.car = car;
  }

  setTarget(target: AiTarget | undefined): void {
    this.target = target;
  }

  setObstacles(obstacles: AiObstacle[]): void {
    this.obstacles = obstacles;
  }

  /** Pace scale for the driver (1 = full; police retreat <1, boost >1). */
  setSpeedScale(scale: number): void {
    this.driver.setSpeedScale(scale);
  }

  update(input: PlayerInput, dt: number): void {
    const result = this.driver.drive(this.car, dt, this.target, this.obstacles);
    input.steer = result.steer;
    input.throttle = result.throttle;
    input.brake = result.brake;
    input.handbrake = false;
    input.nitro = false;
    input.use = false;
  }
}
