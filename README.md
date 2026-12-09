# NeuroLap

NeuroLap is a browser-based 2D car-driving simulator. Drive using a keyboard or gamepad, draw and select closed circuits, or run a population of neural-network drivers evolved with a genetic algorithm.

## Features

- **Manual driving:** Keyboard and standard browser gamepad controls.
- **AI driving:** Multiple cars are controlled by small feed-forward neural networks and evolved using a genetic algorithm.
- **Track selection:** Three built-in circuits and a drawing tool for custom closed tracks.
- **Track validation:** Drawn tracks are checked for self-intersections and unusable road boundaries.
- **Telemetry:** Lap times for manual driving; generation, population, reward, lap, and sensor information for AI training.
- **Local persistence:** The custom track and best AI brain are saved in browser `localStorage`.
- **Rendering:** Top-down simulation rendered with the HTML Canvas 2D API.

## Driving controls

| Input | Action |
| --- | --- |
| `W` | Start driving / accelerate |
| `S` | Brake |
| `A` | Steer left |
| `D` | Steer right |
| `R` | Restart the run |
| `G` | Select the next connected gamepad |

Gamepad steering uses the left stick's horizontal axis. The standard gamepad trigger buttons provide acceleration and braking.

## AI training

Switch to AI mode, then select **Start** to run training. **Pause** stops training, and **Reset** resets the run and clears the saved best brain after confirmation. The settings panel controls population size, elite fraction, mutation rate and strength, crossover rate, simulation speed, sensor range, and reward values. Setting changes take effect at the next generation.

Each AI controller is an **11-input, 16-hidden-neuron, 2-output** fully connected network with `tanh` activations. Its inputs are seven wall-distance raycasts, speed, slip angle, steering, and a left/right clearance balance. The outputs control steering and throttle; negative throttle brakes because reverse is disabled for the simulation.

The genetic algorithm ranks agents by accumulated reward, preserves elites and the best saved brain, and fills the next generation with cloned or crossed-over parents followed by Gaussian weight mutation. Progress along the centerline is rewarded, proximity to walls reduces progress reward, and completing a lap earns a bonus. Collisions penalize and deactivate an agent. New generations are triggered by extinction, stalled progress, or repeated laps without improvement against the lap record.

Default training settings:

| Setting | Default |
| --- | ---: |
| Population size | 50 |
| Elite fraction | 0.10 |
| Mutation rate | 0.12 |
| Mutation strength | 0.35 |
| Crossover rate | 0.50 |
| Simulation speed | 1 |
| Sensor range | 280 px |
| Progress reward | 1 |
| Lap reward | 1,000 |
| Crash penalty | 50 |

The vehicle uses a lightweight kinematic bicycle-style movement model. It is not a high-fidelity vehicle or tire-physics simulation. AI training uses this same local simulation and runs in the browser.

## Tracks

The built-in **Grand Prix**, **Speedway Oval**, and **Technical** circuits are defined by fixed waypoints and smoothed with a closed Catmull–Rom spline. The drawing tool accepts a closed stroke and validates it before loading it as a track. The road is represented by a resampled centerline and left/right wall segments; the wall geometry is used for both collision checks and AI sensor raycasts.

Custom track points are saved in `localStorage` under `neurolap-track-v1`. The best AI brain is saved under `neurolap-ai-v2`.

## Technology

- React 19
- TypeScript
- Vite
- Tailwind CSS v4
- HTML Canvas 2D

## Getting started

Prerequisites: Node.js and npm.

```bash
npm install
npm run dev
```

Open the local URL printed by Vite.

## Available scripts

```bash
npm run dev      # Start the development server
npm run build    # Type-check and create a production build
npm run lint     # Run ESLint
npm run preview  # Preview the production build
```

## Project structure

```text
src/
├── ai/
│   ├── NeuralNetwork.ts   # Network inference, mutation, crossover, serialization
│   ├── TrainingManager.ts # Population, fitness scoring, and GA evolution
│   └── types.ts           # AI observations, controls, and training settings
├── input/
│   ├── GamepadInput.ts    # Browser Gamepad API input mapping
│   └── KeyboardInput.ts   # Keyboard input mapping
├── sim/
│   ├── Car.ts             # Vehicle state, movement, and rendering
│   ├── Track.ts           # Track geometry, validation, raycasts, collision, and laps
│   └── presetTracks.ts    # Built-in waypoint circuits
├── App.tsx                # Application UI, animation loop, and module integration
├── App.css                # Application interface styles
├── index.css              # Global styles
└── main.tsx               # React application entry point
```
