# Aerial Ace

A fighter jet combat game that runs entirely offline. Eleven pilots flew into Directorate
airspace and were met every time by a fighter already waiting. Something was solving for them.
You are the twelfth: seven missions over four maps, with your wingman Ash, against the machine that
predicts you and Varg, the pilot who never needed it.

![Ash going down in flames off the Karsk Coast](docs/dogfight.jpg)

## Play

The desktop version runs on 64-bit Linux and Windows, with no install and no network.
Get it from the [Releases page](https://github.com/arachknight66/Aerial_Ace/releases/latest), then:

- **Linux:** unpack `aerial-ace-linux-x64.tar.gz` and run `./aerial-ace` inside the folder.
- **Windows:** unzip `aerial-ace-windows-x64.zip` and open `Aerial Ace.exe`. It is not
  code-signed, so SmartScreen may ask you to confirm the first time.

It starts full screen; F11 switches to a window. The same game is also a single web page,
[`dist/aerial-ace.html`](dist/aerial-ace.html), for any browser with WebGL 2.

| Input | Simple controls (default) |
| --- | --- |
| Mouse, arrows or A D | Point where you want to fly |
| Left click or F | Cannon |
| Right click or E | Missile, once locked |
| Space | Flares |
| W or Shift / S | Afterburner / air brake |
| T or Tab | Next target (picked for you otherwise) |
| C (hold) / B (hold) / V | Watch target / look back / change view |
| G | Orders for Ash: attack my target, stay close, fight freely |
| P or Esc | Pause |

**Manoeuvres.** Hold Q (Z in Expert) and tap W A S D, or tap a gamepad's directional pad. Steer to take over.

| Taps | Manoeuvre | Taps | Manoeuvre |
| --- | --- | --- | --- |
| S S | Loop | W W | Cobra |
| S W | Immelmann | S S W | Kulbit |
| W S | Split S | S A or S D | J-turn |
| A A or D D | Barrel roll | A S or D S | Break turn with flares |

![A cobra over the Tamarisk Basin](docs/cobra.jpg)

**Water.** Dive at the sea and the jet flares out a few metres above it. Turn there, and the low wing cuts the
surface: it throws up a sheet of spray and leaves a foaming wake. A steep dive in Expert still ends badly.

![A wing cutting the sea off the coast](docs/spray.jpg)

Let go of the keys and the wings level and the height holds. The jet banks, levels out, chooses targets and avoids the ground by itself. **Settings → Controls →
Expert** gives you pitch, roll and rudder on W S A D and Q E, and turns most of that help off; the wings still level after half a second without input.
**Open Skies** on the menu is an endless dogfight over any map.
**Settings → Sun glare** sets how strongly the sun and lens dazzle.

![Skarn Fjord, the Tamarisk Basin, Vardholm and the Karsk Coast](docs/maps.jpg)

## Ash, your wingman

Ash flies in every mission, changing places as the flight goes on: abreast on either side, out in front, or high. Ash takes
the enemies you are not fighting, comes back when somebody gets on your tail, and clears launchers when the sky is empty.
Enemies and ground guns shoot at Ash as readily as at you. Nothing heals in the air. Under 25% Ash breaks off, and a checkpoint repairs
the damage if both of you get that far. Shot down, Ash is gone until you retry or start the next mission. Ash's kills score half points,
and Varg is left to you.

![Ash out in front on the way to the Karsk Coast](docs/wingman.jpg)

## Unobserved, the stealth mission

Mission five is flown by moonlight, to copy three archives without anyone knowing. The bar under the compass is how sure
they are that somebody is there. Stay under 165 m and radar cannot see you, keep out of the searchlight beams, stay
out of the cones in front of the patrols (drawn on the map), and leave the afterburner alone. Pass each amber mast with it
ahead of you for two seconds. If the alarm goes up, two fighters come for you; lose them or shoot them down and hide for 12 seconds to
call it off. Cadet forgives three alarms per sector, Pilot two and Ace one.

![Searchlights in the Tamarisk Basin](docs/unobserved.jpg)

## Controllers

Plug in or pair an Xbox, PlayStation, Nintendo or other controller and press a button. It works in the menus too, prompts change to the
names on your buttons, and **Settings → Controller** changes any button and turns vibration off.

| Xbox | PlayStation | Action | Xbox | PlayStation | Action |
| --- | --- | --- | --- | --- | --- |
| Left stick | Left stick | Fly | RT / LT | R2 / L2 | Afterburner / air brake |
| Right stick | Right stick | Look around | View | Share | Orders for Ash |
| A | Cross | Cannon | Left stick press | L3 | Watch target (hold) |
| B | Circle | Missile | Right stick press | R3 | Change view |
| X | Square | Flares | LB / RB | L1 / R1 | Rudder (Expert) |
| Y | Triangle | Next target | Menu | Options | Pause |

The directional pad taps out manoeuvres, with up as W and down as S.

## The physics

- **Flight:** lift, induced drag (C<sub>D</sub> = C<sub>D0</sub> + kC<sub>L</sub>²), transonic wave drag, stall,
  and an exponential atmosphere, integrated with a symplectic step. A fly-by-wire
  layer turns stick input into a load-factor command within −3.5 to 9 g.
- **Manoeuvres:** each is a short program for the flight computer. The cobra, kulbit and J-turn use thrust
  vectoring to turn the nose past the stall, and drag does the rest. The J-turn adds extra thrust to recover.
- **Control surfaces:** rudders, elevons, flaps, slats and tabs follow second-order, rate-limited hydraulic rams,
  mixed by a yaw damper and an aileron-rudder interconnect, and travel less as dynamic pressure rises.
- **Autopilot:** heading and climb errors ask for an acceleration, gravity is added, and the bank puts the lift
  along that sum. Zero error means wings level at 1 g, so level flight is the attractor of the whole system.
- **Energy:** the HUD shows specific energy height, E = h + v²/2g, and its rate of change.
- **Gunnery:** the lead circle solves |r + vt| = ut in the shooter's inertial frame.
- **Missiles:** proportional navigation, a = N·v<sub>rel</sub> × Ω, where Ω is the
  line-of-sight rotation rate, with real g and gimbal limits.
- **Enemy pilots:** each one simulates 11 manoeuvres about three seconds ahead (yo-yos, breaks,
  scissors, extensions and more), scores them against where you may go, and flies the best. They flank,
  call for help and dodge missiles, using the same airframe and equations as you.
- **Being seen:** radar follows the radar equation, so the range at which it notices you grows as the fourth root of
  the cross-section you show: a belly or an open air brake counts for more than a nose. Searchlights and patrols need a clear line of sight.
- **Wingman:** Ash thinks with the same simulation as the enemy pilots, plus rules for formation and for whom to help.
- **Land:** 300,000 simulated raindrops carve the mountains, moving soil downhill.
- **Scale:** one unit is one metre. The jet is 17 m long with a 12.9 m span, launchers, radars and fuel trucks are truck-sized,
  and trees, masts, ships and the 45 m runway are life-size too.

## The light

Every image is computed from physical models at run time. There are no texture, model or sound files.

- **Sky:** Rayleigh, Mie and ozone extinction integrated along each view ray. Sunlight, haze, exposure and
  image-based lighting all come from that one solution, so dawn reddens because the air path is longer.
- **Ocean:** a 256² inverse FFT of the JONSWAP wind-sea spectrum at three scales, run on the graphics card
  each frame with ω² = gk. Foam forms where the surface folds (Jacobian near zero), and
  Beer–Lambert absorption turns deep water blue. Screen-space reflections add the shore and the jets.
- **Wakes:** a 768 m square of sea around you also carries the wave equation, h″ = c²∇²h, and a foam density.
  Wings, jet wash, shells and explosions disturb it.
- **Clouds:** ray-marched through 3D noise with three orders of scattering and temporal accumulation.
  Their shadows cut crepuscular rays through the haze.
- **Particles:** 25,600 sparks, embers, dust and spray simulated on the graphics card with drag, buoyancy,
  divergence-free turbulence and bounces off the terrain.
- **Vapour:** air expanding round the jet cools, and water condenses where the cooling beats the dryness of the air. Near Mach 1
  that region swells back from the nose and stops dead at the shock, so a pale skirt flashes on for a moment in moist air
  and is gone. The same marched condensation streams off a hard-pulled wing.
- **Lens:** ambient occlusion, bloom on emissive light, motion blur from true per-aircraft motion,
  and an anamorphic lens with horizontal streaks.
- **Materials and forest:** generated metalness and roughness maps, and trees grown by branching rules.

![Condensation in front of the shock at Mach 0.99](docs/vapour.jpg)

If the frame rate stays below 45, the game lowers its resolution by itself. **Settings → Graphics → Low**
removes the forest and these effects, for older graphics chips. If a sortie stays slow even so, the next one
starts one graphics setting lower.

## Develop

```sh
npm install
npm run build        # writes dist/aerial-ace.html
npm run package      # builds the Linux and Windows downloads into release/
npm test             # physics, weapons, and a bot that flies the whole campaign
node tests/smoke.cjs # drives the built game in Chromium offline (needs Playwright)
node tests/smoke-pad.cjs # the same with nothing but a simulated controller
```

To publish a new version, raise `version` in `package.json`, update `.github/release-notes.md`, and run the **Release**
workflow from the Actions tab. It tests, builds and uploads both downloads.

`src/sim` is the game itself, with no rendering or DOM. `src/view` draws it with
three.js, `src/ui` handles input, sound and the HUD. Balance is in `src/sim/config.js`,
the campaign in `src/sim/mission.js`, Ash in `src/sim/wingman.js`, stealth in `src/sim/stealth.js`, the maps in `src/sim/maps.js`.

## License

Aerial Ace is released under the [MIT License](LICENSE).

All models, terrain, effects and sounds are generated by code. Bundled third-party
work: [three.js](https://threejs.org) and [Electron](https://www.electronjs.org) (MIT), and the
[B612](https://github.com/polarsys/b612) typeface (SIL Open Font License 1.1).
