import { Car } from "../sim/Car";
import { Track } from "../sim/Track";
import { NeuralNetwork } from "./NeuralNetwork";
import {
  defaultTrainingSettings,
  type AiObservation,
  type TrainingSettings,
} from "./types";

const storageKey = "neurolap-ai-v2";
const sensorAngles = [
  -Math.PI / 2,
  -Math.PI / 3,
  -Math.PI / 6,
  0,
  Math.PI / 6,
  Math.PI / 3,
  Math.PI / 2,
];
const stalledGenerationSeconds = 6;
const meaningfulProgress = 0.5;
const stagnantLapLimit = 3;

const clamp = (value: number, min: number, max: number): number =>
  Math.max(min, Math.min(max, value));

export type TrainingAgent = {
  car: Car;
  brain: NeuralNetwork;
  reward: number;
  totalProgress: number;
  lapStartProgress: number;
  lastProgress: number;
  lapSeconds: number;
  laps: number;
  lapJustCompleted: boolean;
  lastLapWasRecord: boolean;
  lastLapSeconds: number | undefined;
  previousLapSeconds: number | undefined;
  active: boolean;
};

export type TrainingStatus = {
  generation: number;
  alive: number;
  population: number;
  generationBest: number;
  bestEver: number;
  completedLaps: number;
  generationBestLapSeconds: number | undefined;
  bestLapSeconds: number | undefined;
  leaderLapSeconds: number;
  stagnantLaps: number;
  leaderLastLapSeconds: number | undefined;
  leaderLapDeltaSeconds: number | undefined;
  generationBestDeltaSeconds: number | undefined;
  leaderDeltaVsRecord: number | undefined;
  running: boolean;
};

type SavedTraining = {
  brain: number[][];
  bestLapSeconds?: number;
};

/** Evolves a compact population locally; it never changes the Track or Car rules. */
export class TrainingManager {
  settings: TrainingSettings;
  readonly agents: TrainingAgent[] = [];
  running = false;
  generation = 0;
  bestEverReward = Number.NEGATIVE_INFINITY;
  bestBrain: NeuralNetwork | undefined;
  completedLaps = 0;
  private generationBestLapSeconds: number | undefined;
  bestLapSeconds: number | undefined;
  private generationBestDeltaSeconds: number | undefined;
  private pendingSettings: TrainingSettings | undefined;
  private bestGenerationProgress = 0;
  private stalledSeconds = 0;
  private stagnantLaps = 0;
  private lastLeaderDeltaVsRecord: number | undefined;
  private bestLapAgent: TrainingAgent | undefined;

  constructor(settings = defaultTrainingSettings) {
    const saved = TrainingManager.load();
    this.settings = { ...defaultTrainingSettings, ...settings };
    this.bestBrain = saved?.brain
      ? NeuralNetwork.fromJSON(saved.brain)
      : undefined;
  }

  start(track: Track, carWidth: number): void {
    if (!track.startPoint) return;
    if (this.agents.length === 0) this.createGeneration(track, carWidth);
    this.running = true;
  }

  pause(): void {
    this.running = false;
  }

  reset(
    track: Track,
    carWidth: number,
    clearSaved = false,
    resetLapRecord = clearSaved,
    resetSettings = false,
  ): void {
    this.agents.length = 0;
    this.generation = 0;
    this.completedLaps = 0;
    this.bestGenerationProgress = 0;
    this.stalledSeconds = 0;
    this.stagnantLaps = 0;
    this.lastLeaderDeltaVsRecord = undefined;
    this.pendingSettings = undefined;
    if (resetSettings) this.settings = { ...defaultTrainingSettings };
    if (clearSaved) {
      this.bestBrain = undefined;
      this.bestEverReward = Number.NEGATIVE_INFINITY;
      this.bestLapSeconds = undefined;
      this.generationBestDeltaSeconds = undefined;
      try {
        localStorage.removeItem(storageKey);
      } catch {
        /* storage is optional */
      }
    }
    if (resetLapRecord) {
      this.bestLapSeconds = undefined;
      this.bestEverReward = Number.NEGATIVE_INFINITY;
    }
    this.save();
    this.createGeneration(track, carWidth);
  }

  setSettings(next: TrainingSettings): void {
    const sanitized = TrainingManager.sanitizeSettings(next);
    if (this.agents.length === 0) {
      this.settings = sanitized;
    } else {
      this.pendingSettings = sanitized;
    }
  }

  step(track: Track, deltaSeconds: number): void {
    if (!this.running || this.agents.length === 0 || track.length === 0) return;
    const dt = Math.min(deltaSeconds * this.settings.simulationSpeed, 0.1);
    let newLapRecord = false;
    for (const agent of this.agents) {
      if (!agent.active) continue;
      const observation = this.observe(track, agent);
      const controls = agent.brain.decide(observation);
      agent.car.steer = clamp(controls.steer, -1, 1);
      agent.car.throttle = clamp(controls.throttle, -1, 1);
      agent.car.update(dt);
      if (this.score(track, agent, observation, dt)) newLapRecord = true;
    }
    const leader = this.focusAgent() ?? this.leader();
    if (newLapRecord) {
      // An all-time record resets the stagnation counter.
      this.stagnantLaps = 0;
      this.lastLeaderDeltaVsRecord = 0;
    } else if (leader?.lapJustCompleted && leader.lastLapSeconds !== undefined) {
      const record = this.bestLapSeconds;
      const currentDeltaVsRecord =
        record !== undefined ? leader.lastLapSeconds - record : 0;

      // Delta vs record reduced if gap to record decreased vs previous run
      const deltaReduced =
        this.lastLeaderDeltaVsRecord === undefined ||
        currentDeltaVsRecord < this.lastLeaderDeltaVsRecord - 0.01;

      this.lastLeaderDeltaVsRecord = currentDeltaVsRecord;

      if (deltaReduced) {
        this.stagnantLaps = 0;
      } else {
        this.stagnantLaps += 1;
      }

      if (this.stagnantLaps >= stagnantLapLimit) {
        this.evolve(track);
        return;
      }
    }
    const survivors = this.agents.filter((agent) => agent.active);
    if (survivors.length === 0) {
      this.evolve(track);
      return;
    }
    const bestProgress = this.agents.reduce(
      (best, agent) => Math.max(best, agent.totalProgress),
      Number.NEGATIVE_INFINITY,
    );
    if (bestProgress > this.bestGenerationProgress + meaningfulProgress) {
      this.bestGenerationProgress = bestProgress;
      this.stalledSeconds = 0;
    } else {
      this.stalledSeconds += dt;
      if (this.stalledSeconds >= stalledGenerationSeconds) {
        this.evolve(track);
        return;
      }
    }
  }

  status(): TrainingStatus {
    const generationBest = this.agents.reduce(
      (best, agent) => Math.max(best, agent.reward),
      Number.NEGATIVE_INFINITY,
    );
    const leader = this.focusAgent() ?? this.leader();
    const leaderDeltaVsRecord =
      leader?.lastLapSeconds !== undefined && this.bestLapSeconds !== undefined
        ? leader.lastLapSeconds - this.bestLapSeconds
        : undefined;
    return {
      generation: this.generation,
      alive: this.agents.filter((agent) => agent.active).length,
      population: this.agents.length,
      generationBest: Number.isFinite(generationBest) ? generationBest : 0,
      bestEver: Number.isFinite(this.bestEverReward) ? this.bestEverReward : 0,
      completedLaps: this.completedLaps,
      generationBestLapSeconds: this.generationBestLapSeconds,
      bestLapSeconds: this.bestLapSeconds,
      leaderLapSeconds: leader?.lapSeconds ?? 0,
      stagnantLaps: this.stagnantLaps,
      leaderLastLapSeconds: leader?.lastLapSeconds,
      leaderLapDeltaSeconds:
        leader?.lastLapSeconds !== undefined &&
        leader.previousLapSeconds !== undefined
          ? leader.lastLapSeconds - leader.previousLapSeconds
          : undefined,
      generationBestDeltaSeconds: this.generationBestDeltaSeconds,
      leaderDeltaVsRecord,
      running: this.running,
    };
  }

  leader(): TrainingAgent | undefined {
    return this.agents.reduce<TrainingAgent | undefined>(
      (best, agent) => (!best || agent.reward > best.reward ? agent : best),
      undefined,
    );
  }

  /** Prefer the active car that owns the current track record for the camera. */
  focusAgent(): TrainingAgent | undefined {
    return this.bestLapAgent?.active ? this.bestLapAgent : this.leader();
  }

  draw(context: CanvasRenderingContext2D, track?: Track): void {
    const leader = this.focusAgent();
    for (const agent of this.agents) {
      if (!agent.active) continue;
      agent.car.draw(context);
      if (agent === leader) {
        if (track) {
          context.save();
          context.lineWidth = 1;
          for (let index = 0; index < sensorAngles.length; index += 1) {
            const angle = agent.car.angle + sensorAngles[index];
            const distance = track.raycast(
              agent.car,
              angle,
              this.settings.sensorRange,
            );
            const ratio = distance / this.settings.sensorRange;
            context.strokeStyle =
              ratio < 0.2
                ? "rgba(239, 68, 68, 0.7)"
                : ratio < 0.5
                  ? "rgba(234, 179, 8, 0.5)"
                  : "rgba(74, 222, 128, 0.35)";
            context.beginPath();
            context.moveTo(agent.car.x, agent.car.y);
            context.lineTo(
              agent.car.x + Math.cos(angle) * distance,
              agent.car.y + Math.sin(angle) * distance,
            );
            context.stroke();
          }
          context.restore();
        }
        context.strokeStyle = "#facc15";
        context.lineWidth = 2;
        context.beginPath();
        context.arc(
          agent.car.x,
          agent.car.y,
          agent.car.length * 0.7,
          0,
          Math.PI * 2,
        );
        context.stroke();
      }
    }
  }

  private observe(track: Track, agent: TrainingAgent): AiObservation {
    const { car } = agent;
    const sensors = sensorAngles.map(
      (offset) =>
        track.raycast(car, car.angle + offset, this.settings.sensorRange) /
        this.settings.sensorRange,
    );
    const leftClearance = (sensors[0] + sensors[1] + sensors[2]) / 3;
    const rightClearance = (sensors[4] + sensors[5] + sensors[6]) / 3;
    return {
      sensors,
      speed: car.speed,
      slipAngle: car.slipAngle,
      steer: car.steer,
      clearanceBalance: clamp(rightClearance - leftClearance, -1, 1),
    };
  }

  private score(
    track: Track,
    agent: TrainingAgent,
    observation: AiObservation,
    dt: number,
  ): boolean {
    agent.lapJustCompleted = false;
    agent.lastLapWasRecord = false;
    const progress = track.progressAt(agent.car);
    let change = progress - agent.lastProgress;
    if (change < -track.length / 2) change += track.length;
    if (change > track.length / 2) change -= track.length;
    agent.lastProgress = progress;
    agent.totalProgress += change;
    agent.lapSeconds += dt;

    if (change > 0) {
      const minSensor = Math.min(...observation.sensors);
      // Encourage maintaining safety margin from track borders:
      const wallMarginMultiplier =
        minSensor < 0.12 ? 0.35 : minSensor < 0.22 ? 0.75 : 1.0;
      agent.reward +=
        change * this.settings.progressReward * wallMarginMultiplier;
    } else if (change < -0.2) {
      // Mild penalty for driving backwards
      agent.reward += change * this.settings.progressReward * 0.5;
    }

    let setLapRecord = false;
    if (agent.totalProgress - agent.lapStartProgress >= track.length * 0.95) {
      agent.reward += this.settings.lapReward;
      this.completedLaps += 1;
      agent.laps += 1;
      agent.lapJustCompleted = true;
      agent.previousLapSeconds = agent.lastLapSeconds;
      agent.lastLapSeconds = agent.lapSeconds;
      const recordBeforeLap = this.bestLapSeconds;
      if (
        this.generationBestLapSeconds === undefined ||
        agent.lapSeconds < this.generationBestLapSeconds
      ) {
        this.generationBestLapSeconds = agent.lapSeconds;
        this.generationBestDeltaSeconds =
          recordBeforeLap === undefined
            ? undefined
            : agent.lapSeconds - recordBeforeLap;
        this.stagnantLaps = 0;
      }
      agent.lapStartProgress += track.length;
      if (
        this.bestLapSeconds === undefined ||
        agent.lapSeconds < this.bestLapSeconds
      ) {
        agent.lastLapWasRecord = true;
        setLapRecord = true;
        this.bestLapSeconds = agent.lapSeconds;
        this.bestLapAgent = agent;
        // A new all-time lap record earns a second lap bonus.
        agent.reward += this.settings.lapReward;
        this.bestBrain = agent.brain.clone();
        this.save();
      }
      agent.lapSeconds = 0;
    } else if (track.collidesWithBody(agent.car.getBodyCorners())) {
      agent.reward -= this.settings.crashPenalty;
      agent.active = false;
    }
    return setLapRecord;
  }

  private evolve(track: Track, candidates = this.agents): void {
    const ranked = [...candidates].sort(
      (first, second) => second.reward - first.reward,
    );
    const champion = ranked[0];
    if (champion && champion.reward > this.bestEverReward) {
      this.bestEverReward = champion.reward;
      this.save();
    }
    if (this.pendingSettings) {
      this.settings = this.pendingSettings;
      this.pendingSettings = undefined;
      this.save();
    }
    const size = this.settings.populationSize;
    const eliteCount = Math.max(
      1,
      Math.round(size * this.settings.elitePercent),
    );
    const parents = ranked.slice(0, eliteCount);
    // The record-holder is always copied unchanged. Reward-ranked elites then
    // fill the remaining protected slots and provide crossover parents.
    const brains: NeuralNetwork[] = this.bestBrain
      ? [this.bestBrain.clone()]
      : [];
    for (const parent of parents) {
      if (brains.length >= eliteCount) break;
      brains.push(parent.brain.clone());
    }
    while (brains.length < size) {
      const first = parents[Math.floor(Math.random() * parents.length)].brain;
      const second = parents[Math.floor(Math.random() * parents.length)].brain;
      const child =
        Math.random() < this.settings.crossoverRate
          ? first.crossover(second)
          : first.clone();
      brains.push(
        child.mutate(
          this.settings.mutationRate,
          this.settings.mutationStrength,
        ),
      );
    }
    this.createGeneration(track, ranked[0]?.car.width ?? 16, brains);
  }

  private createGeneration(
    track: Track,
    carWidth: number,
    suppliedBrains?: readonly NeuralNetwork[],
  ): void {
    const start = track.startPoint;
    if (!start) return;
    this.agents.length = 0;
    this.generation += 1;
    this.generationBestLapSeconds = undefined;
    this.generationBestDeltaSeconds = undefined;
    this.bestGenerationProgress = 0;
    this.stalledSeconds = 0;
    this.stagnantLaps = 0;
    this.lastLeaderDeltaVsRecord = undefined;
    this.bestLapAgent = undefined;
    const brains =
      suppliedBrains ??
      Array.from({ length: this.settings.populationSize }, (_, index) => {
        if (!this.bestBrain) return new NeuralNetwork();
        if (index === 0) return this.bestBrain.clone();
        if (index < this.settings.populationSize * 0.8) {
          return this.bestBrain.mutate(
            this.settings.mutationRate,
            this.settings.mutationStrength,
          );
        }
        return new NeuralNetwork();
      });
    const startProgress = track.progressAt(start);
    for (const brain of brains) {
      const car = new Car(start.x, start.y, carWidth);
      car.reset(start.x, start.y, track.startingAngle());
      this.agents.push({
        car,
        brain,
        reward: 0,
        totalProgress: 0,
        lapStartProgress: 0,
        lastProgress: startProgress,
        lapSeconds: 0,
        laps: 0,
        lapJustCompleted: false,
        lastLapWasRecord: false,
        lastLapSeconds: undefined,
        previousLapSeconds: undefined,
        active: true,
      });
    }
  }

  private save(): void {
    try {
      if (this.bestBrain)
        localStorage.setItem(
          storageKey,
          JSON.stringify({
            brain: this.bestBrain.toJSON(),
          } satisfies SavedTraining),
        );
      else localStorage.removeItem(storageKey);
    } catch {
      /* storage is optional */
    }
  }

  private static load(): SavedTraining | undefined {
    try {
      const raw = localStorage.getItem(storageKey);
      if (!raw) return undefined;
      const parsed = JSON.parse(raw) as Partial<SavedTraining>;
      if (!parsed.brain || !NeuralNetwork.fromJSON(parsed.brain))
        return undefined;
      return { brain: parsed.brain as number[][] };
    } catch {
      return undefined;
    }
  }

  private static sanitizeSettings(
    settings: TrainingSettings,
  ): TrainingSettings {
    return {
      populationSize: Math.round(
        clamp(Number(settings.populationSize) || 50, 5, 100),
      ),
      elitePercent: clamp(Number(settings.elitePercent) || 0.1, 0.02, 0.5),
      mutationRate: clamp(Number(settings.mutationRate) || 0.12, 0, 1),
      mutationStrength: clamp(
        Number(settings.mutationStrength) || 0.35,
        0.01,
        2,
      ),
      crossoverRate: clamp(Number(settings.crossoverRate) || 0.5, 0, 1),
      simulationSpeed: clamp(Number(settings.simulationSpeed) || 1, 0.25, 6),
      sensorRange: clamp(Number(settings.sensorRange) || 280, 40, 600),
      progressReward: clamp(Number(settings.progressReward) || 1, 0.01, 20),
      lapReward: clamp(Number(settings.lapReward) || 1000, 10, 10_000),
      crashPenalty: clamp(Number(settings.crashPenalty) || 50, 0, 1_000),
    };
  }
}