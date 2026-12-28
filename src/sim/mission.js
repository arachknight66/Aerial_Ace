import { MAPS } from './maps.js';
import { MAP, setMap, valleyCenter } from './terrain.js';

// The campaign. A mission is flown south to north over one map, in sectors; each
// sector start is a checkpoint. What ends a sector is its goal:
//   (none)    reach the next sector
//   destroy   every ground target with `mark` is gone, then reach the next sector
//   hold      all waves have come and none is left
//   duel      the ace is down
//   escort    the friendly aircraft is alive when it crosses the line
//   scan      every archive with `mark` has been read from the air, then reach the next sector
// A `stealth` mission runs by the rules in stealth.js: nobody shoots until an alarm, and
// `patrols` walk a stretch of valley, between two distances, without knowing you are there.
// Fighter waves start at a distance (`at`) or, for hold and duel, at a time (`t`).

const river = (s, off = 0) => ({ s, off }); // metres from the river
const pad = (ds, dx) => ({ ds, dx }); // metres from the runway
const L = 'LANTERN', V = 'VARG', S = 'DR SAND', H = 'HALCYON', A = 'ASH';

export const MISSIONS = [
  {
    id: 'feet-wet', map: 'coast', title: 'Feet Wet', when: 'Karsk Coast, 05:40',
    objective: 'Fly the whole corridor, coast to coast. Shoot down the pilot who guards the far end.',
    brief: [
      'Eleven pilots have flown this coast since spring, each of them alone. None came back, and none were outflown. Each was met at the right place, at the right height, by a fighter that was already waiting.',
      'You are the twelfth. Your jet carries a recorder. Cross fifty-six kilometres of Directorate airspace and bring it out the other side.',
      'Your call sign is Ember and your controller is Lantern. This time somebody flies beside you: call sign Ash. One body is easy to predict and two can be solved. Nobody has ever solved three.',
    ],
    won: 'Feet wet. You made it.',
    outro: [
      'The recorder tells an odd story. Their radars lost you at the first ridge, yet the fighters kept arriving where you were about to be. Nobody was tracking you. Something was solving for you.',
      'A patrol found the wreck of Varg\'s jet on the hillside. The seat was gone, and so was Varg.',
    ],
    sectors: [
      { name: 'Feet Wet', start: 0, brief: 'Cross the coast. Two fighters are on patrol.',
        radio: [[1, L, 'Ember, Ash, Lantern. No other help from here to the north shore. Fifty-six kilometres.'], [6, A, 'Ash, on your right. You pick the fights, I will watch your tail.'], [12, L, 'Two contacts off the coast. They have seen you. Weapons free.']],
        fighters: [{ at: 900, ahead: 5200, count: 2, alt: 900 }], ground: [] },
      { name: 'The River Gate', start: 9000, brief: 'A radar station feeds the missile sites here. Destroy it, or stay low in the valley.',
        radio: [[1, L, 'You are inside their missile belt. Fly below the ridgeline and they lose you.'], [9, L, 'Kill the radar station and every launcher in this sector goes blind.']],
        fighters: [{ at: 12500, ahead: 5000, count: 2, alt: 1100 }],
        ground: [
          { kind: 'aaa', ...river(11800, -320) }, { kind: 'sam', ...river(13600, 520) }, { kind: 'radar', ...river(16000, -560) },
          { kind: 'aaa', ...river(16250, -300) }, { kind: 'sam', ...river(17800, -480) }, { kind: 'sam', ...river(19600, 500) },
        ] },
      { name: 'Karsk Airfield', start: 21000, brief: 'Their fighters come from this airfield. Expect four in the air.',
        radio: [[1, L, 'Karsk airfield on the nose. They are scrambling everything that flies.'], [14, L, 'Parked jets and fuel on the apron. Anything you burn now cannot chase you later.']],
        fighters: [{ at: 21600, ahead: 5200, count: 2, alt: 1200 }, { at: 24500, ahead: 5200, count: 2, alt: 1500 }],
        ground: [
          { kind: 'aaa', ...pad(-1300, -420) }, { kind: 'aaa', ...pad(1300, 430) }, { kind: 'aaa', ...pad(0, 520) }, { kind: 'sam', ...pad(-300, -540) },
          { kind: 'hangar', ...pad(-500, 330) }, { kind: 'hangar', ...pad(-330, 330) }, { kind: 'hangar', ...pad(-160, 330) },
          { kind: 'tank', ...pad(420, 350) }, { kind: 'tank', ...pad(480, 390) }, { kind: 'tank', ...pad(480, 310) },
          { kind: 'parked', ...pad(120, 210) }, { kind: 'parked', ...pad(180, 210) }, { kind: 'parked', ...pad(240, 210) }, { kind: 'parked', ...pad(300, 210) },
        ] },
      { name: 'The Throat', start: 32000, brief: 'A narrow gorge through the high range. Launchers line the ridges above it.',
        radio: [[1, L, 'The gorge is the only way under their radar. It is about as wide as it looks.'], [12, L, 'Three more behind the ridge. Pick your moment to climb.']],
        fighters: [{ at: 37500, ahead: 5500, count: 3, alt: 2300 }],
        ground: [
          { kind: 'aaa', ...river(34800, 160) }, { kind: 'sam', ...river(36200, 1250) }, { kind: 'aaa', ...river(38200, -170) },
          { kind: 'sam', ...river(39300, -1300) }, { kind: 'aaa', ...river(41000, 170) }, { kind: 'sam', ...river(42600, 900) },
        ] },
      { name: 'North Shore', start: 44000, goal: 'duel', brief: 'Varg, their best pilot, is between you and the sea. There is no way around him.',
        radio: [[1, L, 'Ember, the shore is twelve kilometres out. One flight in the way.'], [7, V, 'You burned my airfield to get here. Let us see what is left of you.'], [15, L, 'That is Varg. Do not turn your back on him. Shoot him down and go home.']],
        done: [[V, 'So. That is what is left of you.'], [L, 'Splash one ace. The sea is yours, Ember. Bring that recorder home.']],
        fighters: [{ at: 45200, ahead: 5200, count: 2, alt: 1500, ace: true }],
        ground: [{ kind: 'aaa', ...river(47000, 300) }, { kind: 'sam', ...river(49200, -700) }] },
    ],
  },
  {
    id: 'glass-road', map: 'desert', title: 'The Glass Road', when: 'Tamarisk Basin, 13:15',
    objective: 'Destroy the three relay towers in the canyon, then get out to the north.',
    brief: [
      'The recorder traced a signal south, to three relay towers in the Tamarisk Basin. The Directorate calls the system behind them Halcyon.',
      'Halcyon treats a jet as a problem in mechanics. Your speed, height and weight leave you only a few sensible paths, and it sends a fighter to the end of each one. It does not need to see you. It needs you to be sensible.',
      'Three towers, one canyon. Without them Halcyon goes blind in the west.',
    ],
    won: 'The basin is dark.',
    outro: [
      'With the towers down, Halcyon\'s fighters arrived at the wrong places all the way to the border.',
      'The voice on the open channel was real. Dr Mira Sand designed Halcyon\'s mathematics, believing it was for air traffic. She is being held at Skarn, at the head of a frozen fjord, and she wants to come home.',
    ],
    sectors: [
      { name: 'The Wadi', start: 0, brief: 'Follow the dry river north. A patrol of two is working the dunes.',
        radio: [[1, L, 'No rivers here and no clouds to speak of. The dry bed is your road.'], [9, L, 'Two on patrol. Halcyon has already told them where you will be. Be somewhere else.']],
        fighters: [{ at: 1200, ahead: 5200, count: 2, alt: 1000 }], ground: [{ kind: 'aaa', ...river(6800, 340) }] },
      { name: 'Three Towers', start: 8200, goal: 'destroy', brief: 'Three relay towers stand in the canyon. All three must fall.',
        radio: [[1, L, 'Relay towers, marked on your display. Guns or missiles, but get all three.'], [16, L, 'They are guarded from the mesa tops. The canyon floor is safer than it looks.']],
        done: [[L, 'That is all three. Halcyon just lost the west.'], [S, 'Do not acknowledge this. My name is Mira Sand. I wrote the thing that is hunting you.']],
        fighters: [{ at: 13500, ahead: 5200, count: 2, alt: 1600 }, { at: 18500, ahead: 5200, count: 2, alt: 1500 }],
        ground: [
          { kind: 'relay', mark: true, ...river(11600, 240) }, { kind: 'aaa', ...river(11100, -230) }, { kind: 'sam', ...river(13800, -900) },
          { kind: 'relay', mark: true, ...river(16200, -260) }, { kind: 'aaa', ...river(16700, 220) }, { kind: 'sam', ...river(18300, 950) },
          { kind: 'relay', mark: true, ...river(20800, 250) }, { kind: 'aaa', ...river(20300, -240) },
        ] },
      { name: 'Dust Strip', start: 23500, brief: 'An airstrip in the open. Three fighters are taking off to stop you.',
        radio: [[2, S, 'It minimises. That is all it does. The least action between where you are and where you want to be.'], [13, S, 'So waste something, pilot. It cannot price a gesture.'], [20, L, 'I do not know who that is. Ember, three jets off the strip.']],
        fighters: [{ at: 24200, ahead: 5400, count: 3, alt: 1300 }],
        ground: [
          { kind: 'aaa', ...pad(-1200, -400) }, { kind: 'aaa', ...pad(1200, 420) }, { kind: 'sam', ...pad(200, -540) }, { kind: 'hangar', ...pad(-420, 330) }, { kind: 'hangar', ...pad(-240, 330) },
          { kind: 'tank', ...pad(420, 350) }, { kind: 'parked', ...pad(100, 210) }, { kind: 'parked', ...pad(170, 210) },
        ] },
      { name: 'Way Out', start: 33500, brief: 'One more canyon to the border. Two fighters are coming down it.',
        radio: [[1, L, 'Border in twelve kilometres. Two coming the other way.']],
        fighters: [{ at: 35500, ahead: 5400, count: 2, alt: 1500 }], ground: [{ kind: 'aaa', ...river(37200, 220) }, { kind: 'sam', ...river(39800, -800) }, { kind: 'aaa', ...river(41800, -240) }] },
    ],
  },
  {
    id: 'cold-iron', map: 'fjord', title: 'Cold Iron', when: 'Skarn Fjord, 09:20',
    objective: 'Sink three corvettes and the cruiser Ostrava so that a transport can reach Skarn.',
    brief: [
      'A transport can land at Skarn and lift Dr Sand out, but not past four warships at anchor.',
      'Sea level is the only blind spot they have. Their missiles cannot see a jet at a hundred metres. Their guns can.',
      'Three corvettes in the outer fjord, one cruiser beyond the town. Sink them all.',
    ],
    won: 'The fjord is open.',
    outro: ['Four ships are on the bottom and the ice is closing over them. The transport leaves tonight, slow, unarmed and with you and Ash beside it.', 'Halcyon will have noticed. Everything you do teaches it something about you.'],
    sectors: [
      { name: 'The Mouth', start: 0, brief: 'Enter the fjord low. Two fighters circle the headland.',
        radio: [[1, L, 'Snow, low cloud and four warships. Stay near the water.'], [9, L, 'Two above the headland.']],
        fighters: [{ at: 1500, ahead: 5200, count: 2, alt: 1100 }], ground: [{ kind: 'sam', ...river(5600, 1700) }] },
      { name: 'Anchorage', start: 7600, goal: 'destroy', brief: 'Three corvettes at anchor. Their guns reach two kilometres.',
        radio: [[1, L, 'Three corvettes, marked. Missiles outrange their guns.']],
        done: [[L, 'Three down. The cruiser knows you are coming.']],
        fighters: [{ at: 12000, ahead: 5200, count: 2, alt: 1500 }],
        ground: [{ kind: 'ship', mark: true, ...river(10800, 330) }, { kind: 'ship', mark: true, ...river(13900, -300) }, { kind: 'ship', mark: true, ...river(16600, 260) }, { kind: 'aaa', ...river(18800, 1980) }] },
      { name: 'Ostrava', start: 19200, goal: 'destroy', brief: 'The cruiser Ostrava lies past the town. Stay below a hundred metres until you are close.',
        radio: [[1, L, 'Skarn on the right. Leave the town alone, our passenger is in it.'], [12, L, 'Ostrava on the nose. She fires missiles at anything above a hundred metres.']],
        done: [[L, 'Ostrava is burning. That is the way in.'], [V, 'I walked for two days through the snow, Ember. I had time to think about you.']],
        fighters: [{ at: 21500, ahead: 5400, count: 2, alt: 1500 }],
        ground: [{ kind: 'cruiser', mark: true, ...river(25200, 120) }, { kind: 'ship', ...river(23800, 0) }, { kind: 'aaa', ...river(18900, 2700) }] },
      { name: 'The Narrows', start: 28000, brief: 'Three fighters hold the narrows. Break through to the sea.',
        radio: [[1, L, 'Three more between you and open water.']],
        fighters: [{ at: 29000, ahead: 5400, count: 3, alt: 1700 }], ground: [{ kind: 'sam', ...river(32500, -1150) }, { kind: 'sam', ...river(36000, 1500) }] },
    ],
  },
  {
    id: 'passenger', map: 'fjord', hour: 'evening', exit: 40000, title: 'The Passenger', when: 'Skarn Fjord, 15:50, last light',
    objective: 'Escort the transport Heron Two out of the fjord. It cannot turn, climb or fight.',
    brief: [
      'Dr Sand is aboard. The transport flies at half your speed and in a straight line, which makes it the easiest problem Halcyon has ever been given.',
      'They will go for her, not for you. Stay close, meet them early, and turn back when they get past you.',
    ],
    won: 'She is out.',
    outro: [
      'Dr Sand slept for eleven hours and then asked for a blackboard.',
      'Halcyon runs in one building, under a dome in the middle of Vardholm. It can predict every pilot who wants to survive. She thinks that is its only assumption. To be sure, she has to read what it has written about you.',
    ],
    sectors: [
      { name: 'Slow Company', start: 2400, goal: 'escort', brief: 'Stay with Heron Two. Two fighters are coming for it.', ward: true,
        radio: [[1, L, 'Heron Two is airborne with one passenger. Stay with them.'], [8, S, 'Hello again. You are the one who flies badly on purpose. Thank you.'], [17, L, 'Two inbound, and they are not looking at you.']],
        fighters: [{ at: 4600, ahead: 5600, count: 2, alt: 1100 }], ground: [] },
      { name: 'Past Skarn', start: 14500, goal: 'escort', brief: 'Halfway. They are sending three this time.', ward: true,
        radio: [[2, S, 'May I ask you something? When you break left, is it because you decided to, or because of everything before it?'], [12, S, 'Halcyon says the second. I used to agree.'], [18, L, 'Three inbound. Philosophy later.']],
        fighters: [{ at: 16200, ahead: 5600, count: 3, alt: 1400 }], ground: [] },
      { name: 'Open Water', start: 28500, goal: 'escort', brief: 'The last narrows, then the sea. One more flight in the way.', ward: true,
        radio: [[1, V, 'You carry the woman who made it. Do you know what she calls you, Ember? The residual. What is left when the model has explained everything.'], [14, L, 'Two ahead, two behind them. Get her to the sea.']],
        done: [[L, 'Heron Two is feet wet. Well flown.']],
        fighters: [{ at: 29500, ahead: 5600, count: 2, alt: 1600 }, { at: 34500, ahead: 5600, count: 2, alt: 1500 }], ground: [] },
    ],
  },
  {
    id: 'unobserved', map: 'desert', hour: 'night', stealth: true, title: 'Unobserved', when: 'Tamarisk Basin, 02:10, moonlight',
    objective: 'Read the three archives in the canyon and leave the basin without being seen.',
    brief: [
      'Halcyon keeps three copies of what it knows about you, in archives buried under the Tamarisk Basin. Dr Sand needs to read them before anyone goes near the dome. Fly close to each mast with it ahead of you, and the recorder does the rest.',
      'A forecast is only as good as its last observation. After that the uncertainty grows, until you could be anywhere. So give it nothing. If the visit is noticed they will change the model, and the night was for nothing.',
      'Stay under a hundred and fifty metres and radar loses you in the ground. Keep out of the searchlights, stay behind the patrols, and leave the afterburner alone. Their guns are quiet until somebody is sure.',
    ],
    won: 'Nobody was here.',
    outro: [
      'The Directorate\'s log for that night has one entry for the Tamarisk Basin. Wind, light, from the west.',
      'Dr Sand read what Halcyon had written about you. It was very long, she said, and very accurate, and it was about somebody who wanted to live. She has started on a proof.',
    ],
    sectors: [
      { name: 'Moonset Road', start: 0, brief: 'Follow the wadi, low and without afterburner. One radar, one patrol.',
        radio: [[1, L, 'Radio discipline from here. You are two shadows and I never saw you.'], [7, A, 'Weapons cold. I will stay in your shadow until somebody shouts.'], [15, L, 'Radar ahead on the right. Stay under one-fifty and it sees only sand.']],
        fighters: [], patrols: [{ s: [5200, 8000], off: 500, alt: 620, count: 1 }],
        ground: [{ kind: 'radar', ...river(5000, 900) }, { kind: 'lamp', ...river(6600, -600), face: 2.4, swing: 0.9 }] },
      { name: 'Three Archives', start: 8200, goal: 'scan', brief: 'Pass near each amber mast with it ahead of you. Two seconds is enough.',
        radio: [[1, S, 'The masts are the archives. They were built to listen, so please do not shoot at them. It would not help.'], [13, S, 'It cannot be surprised by you. It can only be uninformed. Those are different things and tonight you are the second one.']],
        done: [[S, 'That is all of it. Three copies, and they agree. Do not let them know that I know.'], [L, 'North, quietly.']],
        fighters: [], patrols: [{ s: [12600, 15600], off: 150, alt: 520, count: 1 }, { s: [17300, 20200], off: -150, alt: 520, count: 1 }],
        ground: [
          { kind: 'archive', mark: true, ...river(11600, 240) }, { kind: 'lamp', ...river(12700, -260), face: 3.0, swing: 0.9 }, { kind: 'radar', ...river(13900, 620) },
          { kind: 'archive', mark: true, ...river(16200, -260) }, { kind: 'lamp', ...river(17300, 270), face: 3.3, swing: 0.9 }, { kind: 'sam', ...river(18300, 950) },
          { kind: 'archive', mark: true, ...river(20800, 250) }, { kind: 'radar', ...river(21900, -640) }, { kind: 'aaa', ...river(20300, -240) },
        ] },
      { name: 'Sleeping Field', start: 23500, brief: 'The airstrip, with its crews asleep. Go round the lights or between them.',
        radio: [[2, L, 'That is the strip you burned. They rebuilt it, and they added lights.'], [12, A, 'Eight pilots in those huts, all dreaming. Let us leave it that way.']],
        fighters: [], patrols: [{ s: [26000, 31500], off: -900, alt: 560, count: 2 }],
        ground: [
          { kind: 'lamp', ...pad(-1350, -480), face: 3.6, swing: 1 }, { kind: 'lamp', ...pad(1350, -480), face: 2.6, swing: 1 }, { kind: 'lamp', ...river(28200, -1500), face: 2.7, swing: 0.9 }, { kind: 'radar', ...pad(200, 620) },
          { kind: 'aaa', ...pad(0, 520) }, { kind: 'sam', ...pad(400, -560) }, { kind: 'hangar', ...pad(-420, 330) }, { kind: 'hangar', ...pad(-240, 330) }, { kind: 'tank', ...pad(420, 350) },
          { kind: 'parked', ...pad(100, 210) }, { kind: 'parked', ...pad(170, 210) }, { kind: 'parked', ...pad(240, 210) },
        ] },
      { name: 'Before Dawn', start: 33500, brief: 'The last canyon. Two lights, one radar and a patrol going your way.',
        radio: [[1, L, 'Border in twelve kilometres. Nobody has said a word about you all night.'], [16, V, 'Tower, this is Varg. The dust over the wadi is wrong. No. Log it as wind.']],
        fighters: [], patrols: [{ s: [37000, 41000], off: 0, alt: 540, count: 1 }],
        ground: [{ kind: 'lamp', ...river(36400, 280), face: 3.5, swing: 0.9 }, { kind: 'radar', ...river(38600, -760) }, { kind: 'lamp', ...river(41200, -300), face: 2.8, swing: 0.9 }, { kind: 'sam', ...river(39800, -900) }] },
    ],
  },
  {
    id: 'oracle', map: 'capital', title: 'The Oracle', when: 'Vardholm, 19:05',
    objective: 'Break through the defence belt and destroy the Halcyon dome in the city.',
    brief: [
      'Dr Sand read all three copies in one night. In the morning two proofs were on her blackboard. The first says that every pilot who wants to live flies a path of least action, and Halcyon can compute it. The second says that a system which predicts you by what you want cannot predict you once you stop wanting it.',
      'Below them she wrote: so do something beautiful and pointless.',
      'The dome is on the east bank in the middle of Vardholm. Two relays feed it. Kill all three. The city is lit and full of people, so put your shots where they belong.',
    ],
    won: 'Halcyon is silent.',
    outro: ['The dome burned for an hour. In the last second of its log, Halcyon listed your next position with a probability of one. You were not there.', 'Without it their air force is ordinary again. One pilot never needed it.'],
    sectors: [
      { name: 'The Belt', start: 0, brief: 'Launchers cover the pass. A radar station directs them.',
        radio: [[1, L, 'The whole belt runs off one radar. You know what to do.'], [9, H, 'Pilot designated Ember. You will turn left in four seconds.']],
        fighters: [{ at: 3000, ahead: 5400, count: 2, alt: 1300 }],
        ground: [{ kind: 'sam', ...river(4200, 620) }, { kind: 'aaa', ...river(5600, -260) }, { kind: 'radar', ...river(7600, 520) }, { kind: 'sam', ...river(8800, -650) }, { kind: 'aaa', ...river(10400, 280) }, { kind: 'sam', ...river(12000, 700) }] },
      { name: 'Home Field', start: 14500, brief: 'The capital\'s own airfield. Four fighters, in pairs.',
        radio: [[1, L, 'Their home field. Two up, two more behind.'], [12, H, 'Your fuel, your altitude and your fear are known. Three outcomes remain.']],
        fighters: [{ at: 15200, ahead: 5400, count: 2, alt: 1300 }, { at: 19500, ahead: 5400, count: 2, alt: 1500 }],
        ground: [
          { kind: 'aaa', ...pad(-1250, -420) }, { kind: 'aaa', ...pad(1250, 420) }, { kind: 'sam', ...pad(300, 540) }, { kind: 'hangar', ...pad(-500, 330) }, { kind: 'hangar', ...pad(-330, 330) }, { kind: 'hangar', ...pad(-160, 330) },
          { kind: 'tank', ...pad(420, 350) }, { kind: 'parked', ...pad(120, 210) }, { kind: 'parked', ...pad(190, 210) }, { kind: 'parked', ...pad(260, 210) },
        ] },
      { name: 'Halcyon', start: 26000, goal: 'destroy', brief: 'The dome and its two relays, in the middle of the city.',
        radio: [[1, S, 'That is the dome, on the east bank. I chose the colour. I am sorry about the colour.'], [10, H, 'One outcome remains.'], [16, S, 'Do not answer it. Roll, loop, anything. Be a bad problem.']],
        done: [[H, 'One outcome rem'], [S, 'It stopped in the middle of a word. I did not expect to mind.'], [L, 'Halcyon is off the air. North, Ember. Everyone is awake now.']],
        fighters: [{ at: 27000, ahead: 5400, count: 3, alt: 1500 }],
        ground: [
          { kind: 'relay', mark: true, ...river(29600, 420) }, { kind: 'dome', mark: true, ...river(33000, 520) }, { kind: 'relay', mark: true, ...river(34600, -420) },
          { kind: 'aaa', ...river(29900, -360) }, { kind: 'aaa', ...river(32700, -360) }, { kind: 'aaa', ...river(33700, 900) }, { kind: 'sam', ...river(35600, 700) },
        ] },
      { name: 'The Long Way Round', start: 37500, brief: 'Out through the northern hills. Three fighters in pursuit.',
        radio: [[2, V, 'You have broken the only thing in this country that understood you.'], [10, V, 'Come back to the coast, Ember. Where we started. Bring your friend. I will be alone.']],
        fighters: [{ at: 38500, ahead: 5400, count: 3, alt: 1500 }], ground: [{ kind: 'sam', ...river(42500, 900) }, { kind: 'aaa', ...river(45000, -260) }] },
    ],
  },
  {
    id: 'last-light', map: 'coast', hour: 'sunset', title: 'Last Light', when: 'Karsk Coast, sunset',
    objective: 'Clear the sky over Karsk. Then face Varg.',
    brief: [
      'A ceasefire starts at midnight. Varg has not signed it.',
      'What still flies has gathered over Karsk, where the first eleven were lost. Two waves, and then the one who called you here.',
      'Dr Sand asked us to pass this on. A path of least action is what a stone does. She would like you to come back by any other route.',
    ],
    won: 'Last light.',
    outro: [
      'Varg\'s seat fired this time too. A fishing boat found a parachute at dawn and nobody under it.',
      'The recorder from the first flight is in a museum now, with eleven names beside it and a sentence that Dr Sand chose. Everything that happened to them could be explained. That is not the same as saying it had to happen.',
      'You are asked, often, how you knew where to go. You always say the same thing. You did not. That was the point.',
    ],
    sectors: [
      { name: 'Over Karsk', start: 22500, goal: 'hold', brief: 'Hold the sky over the airfield. Two waves are coming.',
        radio: [[1, L, 'Everything they have left is over that airfield.'], [10, L, 'First wave. No machine is telling them where you are. Now it is only pilots.']],
        done: [[L, 'Sky is clear. Wait. One more, alone, from the north.']],
        fighters: [{ t: 4, ahead: 5200, count: 2, alt: 1400 }, { t: 14, ahead: 5400, count: 3, alt: 1700 }],
        ground: [{ kind: 'aaa', ...pad(-1300, -420) }, { kind: 'aaa', ...pad(1300, 430) }, { kind: 'sam', ...pad(-300, -540) }, { kind: 'parked', ...pad(120, 210) }, { kind: 'parked', ...pad(180, 210) }] },
      { name: 'Varg', start: 26000, goal: 'duel', last: 4, brief: 'One pilot. No Halcyon, no flight behind Varg, no missiles from the ground.',
        radio: [[2, V, 'Good evening, Ember. And Ash. Two of you. Good, it was never a fair problem.'], [11, V, 'It told me every time where you would be. I never once believed it. I came anyway, to see.'], [24, V, 'There. That turn. It would have cost you everything to be wrong, and you made it.']],
        done: [[V, 'No calculation for that. Good.'], [L, 'Ember, Lantern. It is over. Come home by any route you like.']],
        fighters: [{ t: 3, ahead: 5000, count: 1, alt: 1700, ace: true }], ground: [] },
    ],
  },
];

/** Marked targets, fighters and all else, with positions worked out for the map in play. */
export function place(g, map = MAP) {
  if (g.ds !== undefined) return { s: map.airfield.s + g.ds, x: map.airfield.x + 900 + g.dx };
  return { s: g.s, x: valleyCenter(g.s) + g.off };
}

export const openMission = (index) => { const m = MISSIONS[index]; setMap(m.map); return m; };
export const mapName = (id) => MAPS[id].name;

export function sectorAt(mission, s) {
  let i = 0;
  while (i + 1 < mission.sectors.length && s >= mission.sectors[i + 1].start) i++;
  return i;
}
