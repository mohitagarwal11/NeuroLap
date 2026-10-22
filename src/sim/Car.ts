const PIXELS_PER_METER = 8;

const clamp = (value: number, min: number, max: number): number =>
  Math.max(min, Math.min(max, value));

/**
 * Kinematic bicycle model. No tire slip, no weight transfer, no spin-outs.
 * Inputs: throttle in [-1, 1], steer in [-1, 1] (+1 = right on screen).
 * Speed is in m/s internally; position is in pixels.
 */
export class Car {
  x: number;
  y: number;
  angle = -Math.PI / 2;
  width: number;
  length: number;

  throttle = 0;
  steer = 0;
  surfaceGrip = 1; // 1 = asphalt, lower = slower and less steering (grass etc.)
  allowReverse = false; // keep false for NN training

  private v = 0; // signed forward speed (m/s)
  private appliedSteer = 0;

  readonly wheelbase = 3.6;
  readonly topSpeed = 80; // m/s (~290 km/h)
  readonly maxAccel = 14; // m/s^2, stays strong through the mid range
  readonly maxBrake = 45; // m/s^2 (~4.5g)
  readonly coastDecel = 3; // m/s^2 engine braking off the pedals
  readonly dragCoeff = 0.0006; // extra off-throttle decel per (m/s)^2
  readonly maxReverseSpeed = 8;

  readonly maxSteerAngle = 0.5; // rad at the wheels
  readonly steerRate = 15; // input units/s, ~0.07s to full lock
  // Caps cornering: above this the car understeers instead of spinning,
  // so the NN is forced to brake for corners and can't lose control.
  // F1-style: downforce means cornering grip grows with speed (v^2).
  readonly baseLateralAccel = 25; // m/s^2 at low speed (~2.5g)
  readonly downforceLateral = 0.004; // extra m/s^2 per (m/s)^2 (~5g at topSpeed)

  constructor(
    x: number,
    y: number,
    width = 2 * PIXELS_PER_METER,
    length = 4 * PIXELS_PER_METER,
  ) {
    this.x = x;
    this.y = y;
    this.width = width;
    this.length = length;
  }

  reset(x: number, y: number, angle = -Math.PI / 2): void {
    this.x = x;
    this.y = y;
    this.angle = angle;
    this.stop();
    this.throttle = 0;
    this.steer = 0;
    this.appliedSteer = 0;
  }

  stop(): void {
    this.v = 0;
  }

  get speed(): number {
    return this.v;
  }

  get speedKmh(): number {
    return this.v * 3.6;
  }

  /** Speed in 0..1, handy as an NN input. */
  get speedNormalized(): number {
    return this.v / this.topSpeed;
  }

  /** Kept for API compatibility; this model has no slip. */
  get slipAngle(): number {
    return 0;
  }

  update(deltaSeconds: number): void {
    const dt = clamp(deltaSeconds, 0, 0.1);
    if (dt === 0) return;

    const grip = clamp(this.surfaceGrip, 0.1, 1);
    const throttle = clamp(this.throttle, -1, 1);
    const steerTarget = clamp(this.steer, -1, 1);

    this.appliedSteer = this.moveTowards(
      this.appliedSteer,
      steerTarget,
      this.steerRate * dt,
    );

    // Longitudinal
    const vMax = this.topSpeed * grip;
    const prevV = this.v;
    let a = 0;

    if (throttle > 0 && prevV >= 0) {
      a = throttle * this.maxAccel * Math.max(0, 1 - (prevV / vMax) ** 2);
    } else if (throttle < 0 && prevV <= 0 && this.allowReverse) {
      a =
        throttle *
        this.maxAccel *
        Math.max(0, 1 + prevV / this.maxReverseSpeed);
    } else if (throttle !== 0) {
      // Pedal opposes current motion: brake
      a = -Math.sign(prevV) * this.maxBrake * Math.abs(throttle);
    }

    a -=
      Math.sign(prevV) *
      (this.coastDecel + this.dragCoeff * prevV * prevV) *
      (1 - Math.abs(throttle));

    // Bleed off excess speed on low-grip surfaces
    if (Math.abs(prevV) > vMax) {
      a -= Math.sign(prevV) * (Math.abs(prevV) - vMax) * 3;
    }

    this.v += a * dt;

    // Braking/coasting never pushes the car through zero into reverse
    if (prevV > 0 && this.v < 0 && !(throttle < 0 && this.allowReverse)) {
      this.v = 0;
    }
    if (prevV < 0 && this.v > 0 && throttle <= 0) {
      this.v = 0;
    }
    if (!this.allowReverse) this.v = Math.max(0, this.v);

    // Lateral: bicycle model with a speed-dependent steering limit
    const speedAbs = Math.abs(this.v);
    const latAccel =
      (this.baseLateralAccel + this.downforceLateral * speedAbs * speedAbs) *
      grip;
    const limit = Math.atan(
      (this.wheelbase * latAccel) / Math.max(speedAbs * speedAbs, 1e-3),
    );
    const delta = clamp(this.appliedSteer * this.maxSteerAngle, -limit, limit);
    const yawRate = (this.v / this.wheelbase) * Math.tan(delta);

    // Integrate (midpoint heading)
    const dAngle = yawRate * dt;
    const mid = this.angle + dAngle / 2;
    this.x += this.v * Math.cos(mid) * PIXELS_PER_METER * dt;
    this.y += this.v * Math.sin(mid) * PIXELS_PER_METER * dt;
    this.angle += dAngle;
  }

  private moveTowards(
    current: number,
    target: number,
    maximumChange: number,
  ): number {
    if (Math.abs(target - current) <= maximumChange) {
      return target;
    }

    return current + Math.sign(target - current) * maximumChange;
  }

  getBodyCorners(): readonly { x: number; y: number }[] {
    const cosine = Math.cos(this.angle);
    const sine = Math.sin(this.angle);

    const halfLength = this.length / 2;
    const halfWidth = this.width / 2;

    const localCorners = [
      { x: -halfLength, y: -halfWidth },
      { x: halfLength, y: -halfWidth },
      { x: halfLength, y: halfWidth },
      { x: -halfLength, y: halfWidth },
    ];

    return localCorners.map((corner) => ({
      x: this.x + corner.x * cosine - corner.y * sine,
      y: this.y + corner.x * sine + corner.y * cosine,
    }));
  }

  draw(context: CanvasRenderingContext2D): void {
    context.save();
    context.translate(this.x, this.y);
    context.rotate(this.angle);

    context.fillStyle = "#38bdf8";
    context.fillRect(
      -this.length / 2,
      -this.width / 2,
      this.length,
      this.width,
    );

    context.fillStyle = "#e0f2fe";
    context.fillRect(
      this.length / 8,
      -this.width / 2 + 4,
      this.length / 4,
      this.width - 8,
    );

    context.restore();
  }
}
