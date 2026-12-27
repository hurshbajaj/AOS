# AOS: Autonomous Orbital Sentinel

> [!TIP]
> **Audio Recommended:** Put on your headphones for the best experience while browsing the Live Deck at [AOS](https://aos.exun.co).

![The opening view](docs/shots/opening.png)

## Overview

AOS is a control room for satellites that runs entirely in a web page, with nothing to install. Open it and you see the real satellites currently circling the Earth, moving in real time on a 3D globe, alongside the ground stations that talk to them.

From there you can do most of what an operations team does. You can watch the strength of each satellite's radio link and see it weaken when a solar storm or flare gets in the way, and you can create such events yourself to test how a fleet copes. The console checks every satellite against the other objects in orbit for near misses and estimates how likely each collision is, and when one looks dangerous it works out the smallest engine nudge that avoids it. It predicts when each satellite will pass over each ground station and shows the blind stretches when no one is in contact, estimates how accurate satellite navigation will be, and shows space debris and meteor showers. A built-in forecaster predicts tomorrow's space weather, and an AI assistant called Sybil answers questions in plain English using the live data rather than guesses. Operators can also write their own rules and plug them into the engine, and drive the whole console by waving a hand at the webcam.

Underneath, the heavy calculation runs inside your browser instead of on a distant server, so the console responds instantly, and the same engine is open to anyone who wants to change it. I acknowledge that AOS isn't something that a large agency like NASA or ICEYE could use out of the box, but because its engine is extensible, transparent and flexible, with an open interface for plugging in your own code, it can be molded to fit whatever a particular team needs.

![The deck](docs/shots/deck.png)

## Quick start

You need Node 22.5 or later and a laptop. Phones and tablets get a page of their own.

```sh
npm run dev     # http://localhost:5173
npm test        # every quick check
npm run core    # rebuild the Rust engine, only if you changed it
```

There is nothing to install or build. The Rust engine is committed as a `.wasm` file and the forecaster is already trained. You need `cargo` only to change the engine or to let the server compile operator scripts, and `bwrap` for scripts with dependencies.

### Optional keys

AOS works with no `.env` at all. To turn on the extras, copy `.env.example` to `.env` and fill in what you want.

| For | Set | Without it |
| --- | --- | --- |
| Sybil | One of `GEMINI_API_KEY` `ANTHROPIC_API_KEY` `OPENAI_API_KEY` `GROQ_API_KEY` `OPENROUTER_API_KEY` | A keyword parser handles common commands and says that it is the fallback |
| Verification emails | `SMTP_HOST` `SMTP_USER` `SMTP_PASS` `MAIL_FROM` | The message is printed in the terminal and saved in `data/mail/` |
| Google sign-in | `GOOGLE_CLIENT_ID` `GOOGLE_CLIENT_SECRET` | Email and password still work |

`npm run models` lists the models your key can reach, and `AOS_MODEL` picks one. Keys stay on the server and never reach the browser.

> [!NOTE]
> Sign in via Google may be temporarily disabled while it goes through Google's application verification process.

## What inspired me

Space operations software tends to be either narrow, doing one job well, or static, showing a picture that never changes, and the pieces rarely talk to each other. Someone trying to understand a satellite network ends up juggling a tracker in one window, a weather report in another, a spreadsheet of ground stations in a third and a calculator for the risky moments. I wanted one place where all of it lives together: follow the real fleet, create hazards, check for collisions, ask questions and even change how the system itself works.

Three ideas hold the project together: Integration, Extensibility and, most importantly, Provenance.

- **Integration** means everything shares one world, so a solar storm you create changes link quality, drag on satellites and navigation accuracy at once instead of living in separate tools.
- **Extensibility** means nothing is locked in: operators can write their own hazards, rules and calculation methods and drop them into the engine, or feed in their own figures.
- **Provenance** means every number carries a label saying where it came from, whether it was observed, forecast, injected by the user, produced by a script or estimated by a model, so you always know how much to trust it.

Each of those three ideas is a concrete structural facet engraved deep into the infrastructure and code, rather than just some abstract ideology. I'd encourage you to compare what you find through the rest of this page with the above.

![The console, with a storm and a flare in play](docs/shots/console.png)

## How I built it

### Orbits, frames and geometry

Real satellites use SGP4 on CelesTrak TLEs, giving positions in the TEME inertial frame. Synthetic craft use my own J2 secular propagator: the node and perigee drift linearly, the mean anomaly advances at the mean motion, and Kepler's equation is solved by Newton–Raphson in at most six iterations.

```math
\dot\Omega = -\tfrac{3}{2} J_2\, n \left(\tfrac{R_E}{a(1-e^2)}\right)^2 \cos i \qquad \dot\omega = \tfrac{3}{4} J_2\, n \left(\tfrac{R_E}{a(1-e^2)}\right)^2 (5\cos^2 i - 1)
```

Positions are rotated through GMST (the IAU polynomial) to Earth-fixed coordinates, then converted to latitude, longitude and altitude on WGS84 with Bowring's closed form, which needs no iteration.

```math
\theta = \mathrm{atan2}(z\,a,\; p\,b), \quad \varphi = \mathrm{atan2}\!\left(z + e'^2 b \sin^3\theta,\; p - e^2 a \cos^3\theta\right), \quad h = \frac{p}{\cos\varphi} - N(\varphi)
```

Surface distance and bearing use haversine and great-circle formulas on a mean-radius sphere, so the ellipsoid matters only for altitude. Eclipses are governed by the beta angle, the Sun vector's elevation above the orbit plane, with planetary directions computed via Keplerian elements with per-century rates, solved by Newton iteration.

### Hazards as an algebra

A hazard consists broadly of a Footprint evaluated alongside an Envelope (gradient strength over time). Footprints are primitives such as caps, polygons and magnetic bands, composed with Union, Intersection and Without, each reporting a depth in [0, 1]: the maximum for union, the minimum for intersection, zero inside a cut. So a script can say "the auroral oval above 400 km but not over my stations" and still get a smooth falloff.

Wrap-around cases needed care: polygon ray casting unwraps longitudes relative to the test point so shapes crossing the antimeridian work, and a local-time window can run past midnight (18 h to 6 h). Envelopes (step, trapezoid, decay, Gaussian, recurring) give intensity = clamp(severity × envelope(t)). Effects combine commutatively, so hazard order never matters: health takes the minimum, drag the maximum, flags are unioned and link attenuations add. Flare attenuation is 20·s·(f_L/f)² dB, so L band suffers and Ka barely notices, and the storm oval edge sits at 67° − 2·Kp in magnetic latitude.

Link margin follows an ITU-style budget. Each band starts from a clear-sky figure and loses the free-space spreading beyond a reference range, then the atmosphere along the slant path: gaseous absorption from piecewise oxygen and nine-line water-vapour fits, rain from P.838-style coefficients interpolated in log frequency and scaled from the 0.01% worst case to the 5% level with the P.618 exponent, and ionospheric scintillation from equatorial and auroral terms that depend on magnetic latitude, local time, Kp and F10.7.

```math
\mathrm{FSPL} = 20\log_{10}\frac{4\pi d}{\lambda}, \qquad Q = \frac{1}{1+e^{-M/3}}
```

```math
M = M_{\mathrm{clear}} - (\mathrm{FSPL}-\mathrm{FSPL}_{\mathrm{ref}}) - A_{\mathrm{gas}} - A_{\mathrm{rain}} - A_{\mathrm{scint}} - A_{\mathrm{hazard}}
```

```math
A_{p} = A_{0.01}\left(\frac{p}{0.01}\right)^{-\left(0.655 + 0.033\ln p - 0.045\ln A_{0.01}\right)}, \qquad A_{0.01} = k R^{\alpha} L_s\, r, \qquad A_{\mathrm{scint}} = 13.75\, S_4^{1.26}
```

Drag uses a nine-row exponential atmosphere, ρ = ρ₀e^(−(h−h₀)/H), scaled by (F10.7/150)^0.6 and (1 + 0.012·ap), then a = ½ρv²/B for ballistic coefficient B.

### Conjunction screening

![Conjunction screening](docs/shots/screening.png)

Checking every satellite against every catalogue object at every instant is far too expensive, so screening is staged, each stage cheap compared with the next.

1. **Admission.** Two orbits can only meet if their altitude bands overlap (perigee of one ≤ apogee of the other + 50 km, both ways). This prunes the pair list once, before any propagation.
2. **Coarse sweep.** Every 90 s across 24 h, positions go into flat `Float64Array` buffers (struct-of-arrays) and each surviving pair remembers only its last three distances. A dip is flagged where the middle one is smaller than both neighbours, so memory stays constant and the inner loop allocates nothing.
3. **Fit.** Over 90 s, relative motion is nearly a straight line, so squared distance is a parabola, d²(t) = m² + v²(t − t₀)². Three samples a, b, c at −Δ, 0, +Δ pin it down exactly. Only dips with a fitted miss distance under 120 km continue.

```math
v^2 = \frac{a^2 + c^2 - 2b^2}{2\Delta^2}, \qquad t_0 = \frac{a^2 - c^2}{4\Delta v^2}, \qquad m^2 = b^2 - v^2 t_0^2
```

4. **Refine.** A golden-section search (ratio 0.618…) over ±90 s narrows the time of closest approach to 40 ms by default, re-propagating both objects at every probe.
5. **Probability.** The Foster method integrates a two-dimensional Gaussian over the combined hard-body circle of radius R, here by a midpoint rule on a 32 (radial) by 64 (angular) polar grid, with x = m + ρcosθ and y = ρsinθ.

```math
P_c = \iint_{\rho \le R} \frac{1}{2\pi\sigma_a\sigma_c} \exp\!\left[-\tfrac12\left(\frac{x^2}{\sigma_a^2} + \frac{y^2}{\sigma_c^2}\right)\right] \rho\, d\rho\, d\theta
```

Public TLEs carry no covariance, so the default models the error instead: 1 km at epoch, growing along-track by 2 km per day of element age and cross-track by 0.4 km per day, combined root-sum-square across the two objects against a 10 m hard body. Rust and JavaScript share the model and are tested to agree to 1e-9. Operators can still supply their own sigmas, as the shipped `covariance_screening` example does. In the browser the 24 hours are split across up to six Web Workers, with slices overlapping by two coarse steps and results de-duplicated by pair and time. The algorithm exists in JavaScript for the workers and in Rust behind the engine's `Screening` trait.

```math
\sigma_{\mathrm{along}} = \sqrt{1 + (2\,\mathrm{age})^2}, \qquad \sigma_{\mathrm{cross}} = \sqrt{1 + (0.4\,\mathrm{age})^2} \quad (\mathrm{km},\ \mathrm{age\ in\ days})
```

### Avoidance burns

![Nudge](docs/shots/nudge.png)

A flagged encounter ends in a plan, on a page called Nudge. An along-track burn changes the orbital period, so a Δv applied a lead time T before closest approach displaces the satellite by roughly 3·Δv·T along its track, and only that component of the miss vector moves. The planner finds the smallest burn that brings P_c under the 10⁻⁴ action threshold by doubling a bracket outward to 50 km, then bisecting 48 times, in both the prograde and retrograde directions, and keeps the cheaper one. The same relation, inverted, gives the burn-versus-lead-time cost curve and the deadline after which a given Δv budget can no longer reach the threshold.

```math
\mathbf{m}' = \mathbf{m} - d\,\hat{\mathbf{t}}, \qquad d \approx 3\,\Delta v\, T, \qquad \Delta v_{\min} = \frac{d^{*}}{3T}, \qquad P_c(\mathbf{m}'\!,\sigma_a,\sigma_c) = 10^{-4}
```

### Navigation error

Positioning accuracy is geometry times ranging noise. The user equivalent range error is a root-sum-square of clock, ephemeris, troposphere, multipath and receiver terms plus an ionospheric term that grows with storms, 7·(1 + 0.15·Kp) m. Geometry is the position dilution of precision, taken from the unit line-of-sight rows of every satellite in view, with a hand-written 4×4 Gauss–Jordan inverse using partial pivoting and a refusal to answer below four satellites. Tests pin it down: a spread constellation gives exactly 8/3, a tight cluster is over a hundred times worse, and a degenerate set returns nothing rather than a number.

```math
\mathrm{PDOP} = \sqrt{\mathrm{tr}\!\left[(H^{\mathsf T}H)^{-1}\right]_{3\times 3}}, \qquad H_i = [\hat x_i,\ \hat y_i,\ \hat z_i,\ 1], \qquad \sigma_{\mathrm{nav}} = \mathrm{PDOP}\cdot \mathrm{UERE}
```

### Passes and coverage

![Range](docs/shots/range.png)

Ground-station passes, on the Range page, reuse the same machinery. Elevation is sampled every 20 s through an ENU rotation, each horizon crossing is pinned by 40 bisection steps and each peak by golden-section search, and Doppler shift falls out as −(range rate / c) times the carrier. Clashes at one station are resolved greedily by peak elevation with a 120 s turnaround. Coverage then becomes interval arithmetic: passes are merged into a union, painted onto a 720-slot timeline as a depth count (blind, thin, held, deep), and each station is scored by the seconds only it covers, so a redundant station can be dropped without opening a blind gap.

### Debris and meteor showers

The debris cloud is propagated in a Worker and extrapolated linearly between its updates, so the view stays smooth at frame rate while the expensive step runs at a lower cadence. Nine meteor showers are driven by a triangular activity profile peaking at the peak date and scaled by the zenithal hourly rate, with each radiant rotated from equatorial to ecliptic coordinates through the obliquity, 23.4393°.

### The storm forecaster

The forecaster predicts tomorrow's maximum Kp and the probability that Kp reaches 5, using a 20→24→12→2 tanh network with Glorot initialisation, a linear Kp head and a sigmoid storm head. I wrote the forward pass, backpropagation and Adam by hand, seeded with Mulberry32 so runs reproduce. The loss is squared error plus twice the binary cross-entropy, with early stopping on validation RMSE + 4 × Brier.

The evaluation matters more than the architecture: a chronological split (train before 2005, validate 2005–2015, test from 2015) against climatology, persistence and a ridge regression, scored by RMSE, Brier score, skill = 1 − score/reference, and detection, false-alarm and critical-success rates. On held-out years it reaches an RMSE of 1.124 and a Brier score of 0.0727, which is 16.7% better than persistence and 25.5% better than climatology, with ridge nearly as close, and the model card says so. The engine also receives the RMSE, so a script can ask for kp + σ·rmse instead of treating the forecast as exact.

To retrain it, run `npm run data` and then `npm run train`.

### Sybil and the operator's own data

Sybil is a tool-using agent loop, not a chat wrapper. The browser sends typed tool definitions to a relay, runs whatever calls the model returns against the live simulation and feeds the results back for at most eight rounds, with the last round sent tool-free to force a plain answer. Results are clipped and history is trimmed without ever orphaning a tool result, one internal format is translated across Anthropic, OpenAI, Groq, Gemini and OpenRouter, and rate limits are met with exponential backoff with jitter, min(700 ms · 2^k · (1 + 0.4U), 20 s). Operator figures can be formulas, parsed by `formula.js`, a hand-written Pratt parser (right-associative `^`, lazy `if`, no `eval`) that builds an AST whose dependencies are resolved with circular definitions caught and named, so a formula written by an AI can only ever compute numbers.

Things to try:

```text
status
what's worst affected?
put a flare on the side facing Venus
has it been stormy lately?
write me a script that warns when Kp crosses 5
```

### Core: user code, sandboxed

![Core](docs/shots/core.png)

Operator scripts implement a `Script` trait with hooks for load, tick, hazard, screening and other events, can register hazard kinds and can replace any of the five algorithm slots. They are linked into the same WASM module as the engine, so a hazard's `affect_link` is an ordinary in-WASM call rather than a JavaScript crossing per link per frame. Running other people's Rust is the dangerous part, so the build is a two-stage pipeline in bubblewrap: `cargo vendor` fetches crates.io dependencies with the network on and executes nothing, then `cargo build --offline` for `wasm32-unknown-unknown` runs with every namespace unshared, no network, a cleared environment, read-only binds and CPU and file-size limits. At runtime the Rust host holds every hook to 50 ms, and two overruns halt and name that script, while a JavaScript frame watchdog stops an instance after 120 slow frames.

To write one:

1. Take a copy of the contract so your editor knows the types: `curl -O http://localhost:5173/api/scripting/aos-sim.tar.gz`
2. Write a script against it. [`storm_watch.rs`](examples/storm_watch.rs) is the one to start from, and [`examples/`](examples) has six more.
3. Upload the `.rs` file on the Core page, with its `Cargo.toml` if it has dependencies.
4. Build it. Compiler errors show beside the lines they mention.
5. Open the console. What your script adds is marked `SCR` with its name.

The whole interface is written up in [`docs/SCRIPTING.md`](docs/SCRIPTING.md), and the Docs page reads it straight from the crate.

![Docs](docs/shots/docs.png)

### Motion control and operator convenience

MediaPipe supplies 21 landmarks per hand and the rest is my own code, running locally. Each finger is scored from straightness and scale-free reach as 0.65·smoothstep(reach) + 0.35·smoothstep(straightness), postures are fuzzy products of those scores fused with MediaPipe's classifier at weight 0.45 and gated by hysteresis, and a One Euro filter with zoom = exp(−rate·dt) keeps control smooth and frame-rate independent. The feature prevents prolonged reliance on the mouse and poor hand posture.

| Posture | Effect |
| --- | --- |
| Open palm | Zoom in |
| Closed fist | Zoom out |
| Index finger out | Turn the way the finger points |
| Thumb out | Turn the way the thumb points |
| Both out | Turn halfway between the two |

The camera feed never leaves your computer, and nothing is recorded.

### Custom typography

An active console in practice boils down to mostly numbers, so I treated the typeface as part of the instrument. I built it from Satoshi with fontTools, adding tabular figures so columns don't shimmer as values update and a slashed zero so 0 and O can't be confused. Canvas text ignores OpenType features, so I baked both into the font itself. `scripts/buildfont.py` rebuilds it.

## Accounts

You don't need an account. With one, your consoles, hazards and conversations with Sybil are saved and shared with your team, and the satellite around the wordmark turns green.

- Sign up with an email and password, then confirm with the code that is emailed to you.
- Passwords are hashed with scrypt and a separate salt each. Sessions are random tokens in an `httpOnly` SameSite cookie, stored only as a hash, and last thirty days.
- Sign-in attempts are limited to eight every fifteen minutes, and requests from other sites are refused.
- Everything sits in one SQLite file under `data/`.

## What I learned

- **Fit the right quantity.** Squared satellite distance is an exact parabola under straight-line relative motion, so three samples give the closest approach.
- **Frames decide correctness.** A number is only right in the frame it was computed in (TEME, Earth-fixed, WGS84), so conversions belong in one tested place.
- **Compose with algebra.** Min, max and zero-inside-a-cut keep hazard depth in [0, 1] and effects order-independent.
- **Uncertainty is part of the answer.** A miss distance means little without its sigmas, and element age is what makes them grow, so risk, burns and navigation error all carry their error model.
- **Honest evaluation beats a bigger model.** A chronological split and baselines (persistence, climatology, ridge) showed the network's edge is real but modest.
- **Trust boundaries.** User code and model output are untrusted input, hence the build jail, the parser instead of `eval`, and tool-only figures.
- **Signal processing for interfaces.** Hysteresis, class margins and a One Euro filter turn a noisy classifier into a control.

## Challenges I faced

- **Scale in a browser tab.** Naive screening is O(n²) per step, fixed by altitude pruning, typed arrays and overlapping time slices across workers.
- **A real-time budget.** Hooks run inside an animation frame, so they get hard time budgets, and bulk data crosses to JavaScript as packed buffers.
- **Running untrusted Rust.** Compiling needs a network and executes code, so I split it into a network stage that runs nothing and an offline jailed stage.
- **Wrap-around bugs.** The antimeridian and magnetic local time at midnight both break naive tests, fixed by unwrapping longitudes and wrapping windows.
- **Two languages, one answer.** The collision probability exists in both Rust and JavaScript, so tests pin them to the same value to 1e-9.
- **Canvas ignores OpenType features.** I baked the alternates into the font's character map and drew the slashed zero into the outlines.

## Known gaps

- If CelesTrak can't be reached, AOS shows a synthetic constellation instead, and the log says so.
- Public TLEs come with no error figures, so collision odds rest on the modelled error described above.
- A script's `on_load` runs before the first forecast arrives, so read the forecast from `on_tick` or `on_weather`.

## Map of the repo

```text
index.html, src/*.js    the deck
orbital.html            the console            src/orbital/
nudge.html              avoidance burns        src/nudge/
passes.html             Range                  src/passes/, src/coverage/
core.html               operator scripts       src/core/
docs.html               the scripting manual   src/docs/
profile.html            accounts               src/profile/
404.html, device.html   the lost page, and the one for phones

core/aos-sim/           the scripting contract, types and traits only
core/aos-core/          the engine
core/aos-instance/      the wasm bundle: engine plus an operator's scripts
examples/               seven working scripts

scripts/serve.mjs       the server
scripts/api.mjs         accounts and saved work
scripts/llm.mjs         Sybil's relay to each provider
scripts/forge.mjs       the sandboxed script build
scripts/train-kp.mjs    trains the forecaster
test/                   the checks, npm test runs them
```

## Closing thoughts

Building a capable system is only half the job; making it reliable, understandable and honest is the other half. In AOS that principle is enforced by structure rather than by good intentions: provenance is a type, a figure Sybil quotes must come from a tool, a forecast ships with its baselines and its caveat, user code runs under a budget in a jail, and every known gap is written down. A system that admits what it doesn't know is more useful than one that just sounds certain.

## Credits

Earth textures are from NASA Visible Earth: Blue Marble Next Generation, Black Marble 2016 and a cloud composite. Satoshi is by Indian Type Foundry, through Fontshare. Satellite elements come from CelesTrak, space weather from NOAA SWPC, and the geomagnetic record from GFZ Potsdam.
